// ENTREPRISE — module « stock » : lecture des logs du bot (vrais logs anonymisés, donnees/logs-coffres.json), quantités, renvois et
// désordre, numéros de suite, accès aux coffres (chaque route), objets regroupés, inventaires, purge. Base réelle ; coffres reconnus
// à leur salon 7999…, numéro « zz-… » et objets « zz … », retirés à la fin.
import nodeTest, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { moduleActif } from '../src/socle/site.js';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import type { Compte } from '../src/generated/prisma/client.js';
import { prisma } from '../src/socle/db.js';
import { chargerGrades } from '../src/socle/droits.js';
import { dateMouvement, lireMouvement, recevoirMouvement } from '../src/entreprise/stock-reception.js';
import { DELAI_MANQUANT_MS, coffresARegler, enregistrerInventaire, etatStock, historiqueStock, oublierCompteStock, oublierPersonneStock, purgerStock, reglerCoffre, regrouperObjet, renommerObjet, retirerGradeStock, separerObjet } from '../src/entreprise/stock.js';

const test = moduleActif('stock') ? nodeTest : nodeTest.skip;
const MIN = 60_000, HEURE = 60 * MIN, JOUR = 24 * HEURE;
const comptes: Record<string, Compte> = {};

// ---- faux bot : un ID de message Discord contient son heure ----
let rangMsg = 0;
const idMessage = (t: number) => String(((BigInt(t) - 1420070400000n) << 22n) + BigInt(++rangMsg));
type Log = { salon?: string; numero?: string | null; position?: string | null; objet?: string; sens?: 'entree' | 'sortie'; n?: number; t: number; suite?: number | null; qui?: string; discordId?: string; messageId?: string; embedIndex?: number; etat?: string; serie?: string };
const evenement = (l: Log) => {
  const messageId = l.messageId ?? idMessage(l.t), inconnu = l.etat === 'inconnu';
  return { guildId: 'x', eventType: 'monitoring.storage', sentAt: new Date().toISOString(), payload: { description: 'phrase du log', messageId, embedIndex: l.embedIndex ?? 0, mouvement: {
    version: 1, etat: l.etat ?? 'reconnu', salonId: l.salon ?? '799900000000000000',
    coffre: l.numero !== undefined || l.position !== undefined ? { type: 'entreprise', numero: l.numero ?? null, position: l.position ?? null } : { type: 'supplementaire' },
    objet: inconnu ? null : { nom: l.objet ?? 'zz carton', cle: null, serie: l.serie ?? null }, sens: inconnu ? null : l.sens ?? 'entree', quantite: inconnu ? null : l.n ?? 1,
    auteur: { discordId: l.discordId ?? null, personnage: l.qui ?? 'Zoé Zztest' }, date: new Date(l.t).toISOString(), dateSource: 'log', messageId, embedIndex: l.embedIndex ?? 0, suite: l.suite ?? null } } };
};
const recevoir = (l: Log) => recevoirMouvement(evenement(l));
let rangSalon = 0;
const salon = () => `7999${String(++rangSalon).padStart(14, '0')}`;
const coffre = async (s: string, nom = `zz ${s.slice(-4)}`, grades: string[] | null = null) => { const k = await prisma.coffreStock.findUniqueOrThrow({ where: { salonId: s } }); await reglerCoffre(comptes.admin, k.id, { nom, grades }); return k.id; };
const etat = async (id: number, c = comptes.admin) => { const e = await etatStock(c); return Object.fromEntries(e.objets.flatMap(o => o.coffres.filter(x => x.id === id).map(x => [o.nom, x.inv === null ? `? +${x.dep} -${x.ret}` : x.inv + x.dep - x.ret]))); };
const objet = async (cleNom: string) => (await prisma.objetStock.findUniqueOrThrow({ where: { cleNom } })).id;
let rangCle = 0;
const inventaire = async (id: number, lignes: [string, number, number?][], plus = {}, c = comptes.admin) =>
  enregistrerInventaire(c, { cle: `zz-test-${++rangCle}-${Date.now()}`, coffre: id, ouvertIlYa: 0, lignes: await Promise.all(lignes.map(async ([o, quantite, ilYa = 0]) => ({ objet: await objet(o), quantite, ilYa }))), ...plus });

async function nettoyer() {
  const coffres = (await prisma.coffreStock.findMany({ where: { OR: [{ salonId: { startsWith: '7999' } }, { numero: { startsWith: 'zz-' } }, { position: { startsWith: 'zz-' } }] } })).map(k => k.id);
  await prisma.mouvementStock.deleteMany({ where: { OR: [{ coffreId: { in: coffres } }, { objet: { cleNom: { startsWith: 'zz ' } } }, { personne: 'Zoé Zztest' }] } });
  await prisma.objetStock.deleteMany({ where: { OR: [{ cleNom: { startsWith: 'zz ' } }, { mouvements: { none: {} }, creeLe: { gte: debut } }] } });
  await prisma.coffreStock.deleteMany({ where: { id: { in: coffres } } });
  await prisma.compte.deleteMany({ where: { discordId: { startsWith: 'zz-stock' } } });
  await prisma.grade.deleteMany({ where: { cle: { startsWith: 'zz-stock' } } });
}
const debut = new Date();
before(async () => {
  await nettoyer();
  const grades: Record<string, string[]> = { chef: ['stock-voir', 'stock', 'webhooks'], employe: ['stock-voir', 'stock', 'webhooks'], rien: [] };
  for (const [g, permissions] of Object.entries(grades)) await prisma.grade.create({ data: { cle: `zz-stock-${g}`, libelle: `Zz ${g}`, position: 900, permissions } });
  await chargerGrades();
  for (const g of ['admin', ...Object.keys(grades)]) comptes[g] = await prisma.compte.create({ data: { discordId: `zz-stock-${g}`, pseudo: `zz-${g}`, nom: `Zz ${g}`, statut: 'valide', proprietaire: g === 'admin', gradeCle: g === 'admin' ? null : `zz-stock-${g}` } });
});
after(async () => { await nettoyer(); await chargerGrades(); await prisma.$disconnect(); });

test('les vrais logs, traduits par le bot, sont tous lus : reconnus, inconnus gardés, armurerie ignorée', () => {
  const { logs } = JSON.parse(readFileSync(new URL('./donnees/logs-coffres.json', import.meta.url), 'utf8'));
  for (const l of logs) {
    const lu = lireMouvement({ description: l.message.description, mouvement: { version: 1, ...l.attendu, salonId: '799900000000000001', date: l.message.horodatage ?? new Date().toISOString(), messageId: idMessage(Date.now()), embedIndex: 2, suite: 5 } });
    if (l.attendu.etat === 'armurerie') { assert.equal(lu, null, l.cas); continue; }
    assert.ok(lu?.coffre, l.cas);
    if (l.attendu.etat === 'inconnu') { assert.equal(lu.mouvement, null, l.cas); continue; }
    assert.deepEqual(lu.mouvement, { objet: l.attendu.objet.nom, serie: l.attendu.objet.serie, sens: l.attendu.sens, quantite: l.attendu.quantite }, l.cas);
    assert.deepEqual([lu.embedIndex, lu.suite, lu.personne], [2, 5, l.attendu.auteur.personnage], l.cas);
  }
});
test('contenu inattendu : jamais une erreur, gardé comme non compris', async () => {
  for (const p of [null, 5, {}, { mouvement: 'x' }, { mouvement: { version: 2, etat: 'reconnu' } }, { mouvement: { version: 1, etat: 'reconnu', coffre: { type: 'supplementaire' }, objet: { nom: 'x' }, sens: 'entree', quantite: 1e300 } }, { mouvement: { version: 1, etat: 'reconnu', quantite: -3, embedIndex: -1, messageId: 'abc', suite: 1.5 } }]) {
    const lu = lireMouvement(p); assert.ok(lu); assert.equal(lu.mouvement, null);
  }
  const messageId = idMessage(Date.now());
  await recevoirMouvement({ guildId: 'x', eventType: 'monitoring.storage', sentAt: '', payload: { messageId, description: 'ancien bot\0', embedIndex: 0 } });
  const m = await prisma.mouvementStock.findFirstOrThrow({ where: { messageId } });
  assert.deepEqual([m.sens, m.texte], ['inconnu', 'ancien bot']);
  await prisma.mouvementStock.delete({ where: { id: m.id } });
});
test('heure : celle du log, corrigée par l’ID du message quand elle s’en écarte, jamais future', () => {
  const t = Date.UTC(2026, 10, 3, 12), id = idMessage(t), fin = t + JOUR;
  assert.equal(dateMouvement(new Date(t - 4000).toISOString(), id, fin).getTime(), t - 4000);
  assert.equal(dateMouvement(new Date(t - HEURE).toISOString(), id, fin).getTime(), t);   // fuseau faux
  assert.equal(dateMouvement('hier', id, fin).getTime(), t);
  assert.equal(dateMouvement(new Date(t + 5 * MIN).toISOString(), null, t).getTime(), t);
});

test('même stock dans tous les ordres d’arrivée, renvois compris, même un mois après', async () => {
  const T = Date.now() - 40 * JOUR;
  const logs: Log[] = [{ n: 10, t: T }, { n: 4, sens: 'sortie', t: T + HEURE }, { n: 7, t: T + 3 * HEURE }, { n: 7, t: T + 3 * HEURE }, { n: 2, sens: 'sortie', t: T + 4 * HEURE }].map((l, i) => ({ ...l, suite: i + 1 }) as Log);
  const resultats = [];
  for (const ordre of [[0, 1, 2, 3, 4], [4, 3, 2, 1, 0], [2, 0, 4, 1, 3]]) {
    const s = salon(), copies = logs.map(l => ({ ...l, salon: s, messageId: idMessage(l.t) }));
    for (const i of ordre) await recevoir(copies[i]);
    const id = await coffre(s);
    await inventaire(id, [['zz carton', 100, Date.now() - (T + 2 * HEURE)]]).catch(() => 0);   // plafonné à 24 h : posé en base
    await prisma.mouvementStock.updateMany({ where: { coffreId: id, sens: 'inventaire' }, data: { date: new Date(T + 2 * HEURE) } });
    for (const l of copies) await recevoir(l);   // tout renvoyé
    await recevoir({ ...copies[2], embedIndex: 1 });   // autre cadre du même message : un autre mouvement
    resultats.push((await etat(id))['zz carton']);
  }
  assert.deepEqual(resultats, [119, 119, 119]);   // 100 + 7 + 7 − 2, + 7 du cadre voisin
});
test('deux livraisons simultanées du même log : un seul mouvement ; grands nombres exacts', async () => {
  const s = salon(), l = { salon: s, objet: 'zz argent', n: 2_374_864_000, t: Date.now() - HEURE, messageId: idMessage(Date.now() - HEURE) };
  await Promise.all([1, 2, 3, 4].map(() => recevoir(l)));
  for (let i = 0; i < 3; i++) await recevoir({ ...l, messageId: undefined });
  const id = await coffre(s); assert.equal((await etat(id))['zz argent'], '? +9499456000 -0');
});

test('numéros de suite : un trou se signale après une heure, se referme seul, ou une fois tout compté', async () => {
  const s = salon(), T = Date.now() - 5 * HEURE;
  await recevoir({ salon: s, suite: 40, t: T }); await recevoir({ salon: s, suite: 41, t: T + MIN, objet: 'zz radio' });
  await recevoir({ salon: s, suite: 45, t: T + HEURE });
  const id = await coffre(s), alerte = async () => (await etatStock(comptes.admin)).coffres.find(k => k.id === id)!.alerte;
  assert.equal(await alerte(), null);   // le bot peut encore le renvoyer
  await prisma.trouStock.updateMany({ where: { coffreId: id }, data: { detecteLe: new Date(Date.now() - DELAI_MANQUANT_MS - 1000) } });
  assert.deepEqual([(await alerte())!.de.getTime(), (await alerte())!.a.getTime()], [T + MIN, T + HEURE]);
  await recevoir({ salon: s, suite: 43, t: T + 2 * MIN });
  assert.deepEqual((await prisma.trouStock.findMany({ where: { coffreId: id }, orderBy: { suiteDe: 'asc' } })).map(t => [t.suiteDe, t.suiteA]), [[42, 42], [44, 44]]);
  await recevoir({ salon: s, suite: 44, t: T + 2 * MIN }); assert.ok(await alerte());
  await recevoir({ salon: s, suite: 42, t: T + 2 * MIN }); assert.equal(await alerte(), null);
  // un autre trou, réglé par l'inventaire de TOUS les objets
  await recevoir({ salon: s, suite: 50, t: T + 2 * HEURE });
  await prisma.trouStock.updateMany({ where: { coffreId: id }, data: { detecteLe: new Date(T) } });
  await inventaire(id, [['zz carton', 5]]); assert.ok(await alerte());
  const o = (await etatStock(comptes.admin)).objets.flatMap(x => x.coffres.filter(k => k.id === id).map(k => [x.nom, k.recompter]));
  assert.deepEqual(Object.fromEntries(o), { 'zz carton': false, 'zz radio': true });
  await inventaire(id, [['zz radio', 1]]); assert.equal(await alerte(), null);
  // un objet apparu ensuite ne rouvre pas l'alerte réglée
  await recevoir({ salon: s, suite: 51, t: Date.now(), objet: 'zz neuf' }); assert.equal(await alerte(), null);
});
test('numéros de suite : base du bot remise en arrière, renvois : aucune fausse alerte ; log non compris signalé', async () => {
  const s = salon(), T = Date.now() - HEURE, connus: Log[] = [];
  for (let i = 1; i <= 6; i++) { const l = { salon: s, suite: i, t: T + i, messageId: idMessage(T + i) }; connus.push(l); await recevoir(l); }
  const id = (await prisma.coffreStock.findUniqueOrThrow({ where: { salonId: s } })).id, trous = () => prisma.trouStock.count({ where: { coffreId: id } });
  await recevoir(connus[2]); await recevoir(connus[5]); assert.equal(await trous(), 0);
  await recevoir({ salon: s, suite: 3, t: T + 100 }); await recevoir({ salon: s, suite: 4, t: T + 101 }); assert.equal(await trous(), 0);
  await recevoir({ salon: s, suite: 5, t: T + 102, etat: 'inconnu' });
  await coffre(s);
  const k = (await etatStock(comptes.admin)).coffres.find(x => x.id === id)!;
  assert.equal(k.alerte?.cause, 'incompris');
  await inventaire(id, [['zz carton', 8]]);
  assert.equal((await etatStock(comptes.admin)).coffres.find(x => x.id === id)!.alerte, null);
});
test('coffre d’entreprise : numéro, position en secours, rapprochés comme le fait le bot', async () => {
  const T = Date.now() - HEURE;
  await recevoir({ position: 'zz-1, 2, 3', t: T, n: 3 }); await recevoir({ numero: 'zz-100', position: 'zz-1, 2, 3', t: T, n: 4 }); await recevoir({ position: 'zz-1, 2, 3', t: T, n: 5 });
  const k = await prisma.coffreStock.findMany({ where: { numero: 'zz-100' }, include: { mouvements: true } });
  assert.equal(k.length, 1); assert.equal(k[0].mouvements.length, 3);
  // coffre connu sans numéro puis reconnu comme un coffre déjà numéroté : un seul reste, réservé si l'un des deux l'était
  await recevoir({ position: 'zz-9, 9, 9', t: T });
  const vieux = await prisma.coffreStock.findUniqueOrThrow({ where: { position: 'zz-9, 9, 9' } });
  await reglerCoffre(comptes.admin, vieux.id, { nom: 'zz vieux', grades: ['zz-stock-chef'] });
  await recevoir({ numero: 'zz-100', position: 'zz-9, 9, 9', t: T });
  const f = await prisma.coffreStock.findUniqueOrThrow({ where: { numero: 'zz-100' }, include: { mouvements: true } });
  assert.deepEqual([f.position, f.mouvements.length, f.nom, f.reserve, f.grades], ['zz-9, 9, 9', 5, 'zz vieux', true, ['zz-stock-chef']]);
});

test('inventaire : heure du comptage, double clic, comptage simultané, saisies refusées', async () => {
  const s = salon(); await recevoir({ salon: s, n: 50, t: Date.now() - HEURE });
  const id = await coffre(s);
  await recevoir({ salon: s, n: 3, t: Date.now() - 5 * MIN });   // déposé après le comptage, avant l'enregistrement
  await inventaire(id, [['zz carton', 20, 10 * MIN]]);
  assert.equal((await etat(id))['zz carton'], 23);
  await recevoir({ salon: s, n: 99, t: Date.now() - 30 * MIN }); assert.equal((await etat(id))['zz carton'], 23);   // en retard, déjà compté
  await recevoir({ salon: s, n: 30, sens: 'sortie', t: Date.now() }); assert.equal((await etat(id))['zz carton'], -7);
  const cle = 'zz-test-double-clic'; await Promise.all([1, 2, 3].map(() => inventaire(id, [['zz carton', 8]], { cle })));
  assert.equal(await prisma.mouvementStock.count({ where: { inventaireCle: cle } }), 1);
  // Alice ouvre l'écran, Bob enregistre, puis Alice : prévenue, rien d'écrit sans confirmation
  const r = await inventaire(id, [['zz carton', 9]], { ouvertIlYa: MIN }, comptes.chef);
  assert.deepEqual([r.concurrents.length, r.concurrents[0].quantite, r.concurrents[0].personne], [1, 8, 'Zz admin']); assert.equal((await etat(id))['zz carton'], 8);
  await inventaire(id, [['zz carton', 9]], { ouvertIlYa: MIN, confirme: true }, comptes.chef); assert.equal((await etat(id))['zz carton'], 9);
  for (const q of [-1, 1.5, 1e13, NaN]) await assert.rejects(inventaire(id, [['zz carton', q]]), /nombre entier/);
  await assert.rejects(inventaire(id, []), /au moins un objet/);
});
test('objets : même nom écrit autrement, regroupement qui s’annule, inventaire du groupe', async () => {
  const s = salon(), T = Date.now() - HEURE;
  await recevoir({ salon: s, objet: 'zz Bidon d’éssence', n: 5, t: T }); await recevoir({ salon: s, objet: 'ZZ bidon  d\'essence', n: 2, t: T }); await recevoir({ salon: s, objet: 'zz jerrican', n: 4, t: T });
  const id = await coffre(s), a = await objet('zz bidon d\'essence'), b = await objet('zz jerrican');
  assert.deepEqual(await etat(id), { 'zz Bidon d’éssence': '? +7 -0', 'zz jerrican': '? +4 -0' });
  await inventaire(id, [['zz bidon d\'essence', 7], ['zz jerrican', 4]]);
  await assert.rejects(renommerObjet(comptes.admin, b, 'ZZ BIDON d\'essence'), /regroupez-les/);
  await regrouperObjet(comptes.admin, a, b); assert.deepEqual(await etat(id), { 'zz Bidon d’éssence': 11 });
  await recevoir({ salon: s, objet: 'zz jerrican', n: 1, sens: 'sortie', t: Date.now() }); assert.equal((await etat(id))['zz Bidon d’éssence'], 10);
  await inventaire(id, [['zz bidon d\'essence', 30]]); assert.equal((await etat(id))['zz Bidon d’éssence'], 30);
  await assert.rejects(inventaire(id, [['zz jerrican', 1]]), /regroupé/);
  assert.equal((await historiqueStock(comptes.admin, { objet: String(a), coffre: String(id), action: 'inventaire' })).total, 3);   // la ligne interne ne s'affiche pas
  await separerObjet(comptes.admin, b); assert.deepEqual(await etat(id), { 'zz Bidon d’éssence': 30, 'zz jerrican': 0 });
});

test('nouvel objet : ni le renommer ni le regrouper ne suffit, seul un inventaire lève l’alerte', async () => {
  const s = salon(), T = Date.now() - HEURE;
  await recevoir({ salon: s, objet: 'zz inédit', n: 5, t: T }); await recevoir({ salon: s, objet: 'zz inedit bis', n: 2, t: T });
  const id = await coffre(s), a = await objet('zz inedit'), b = await objet('zz inedit bis'), neuf = async (o: number) => !!(await etatStock(comptes.admin)).objets.find(x => x.id === o)?.neuf;
  await renommerObjet(comptes.admin, a, 'zz inédit corrigé'); assert.equal(await neuf(a), true);
  await regrouperObjet(comptes.admin, a, b); assert.equal(await neuf(a), true);
  await separerObjet(comptes.admin, b); assert.deepEqual([await neuf(a), await neuf(b)], [true, true]);
  await inventaire(id, [['zz inedit', 5]]); assert.deepEqual([await neuf(a), await neuf(b)], [false, true]);
});
test('accès : aucune route ne laisse voir un coffre réservé ou sans nom', async () => {
  const [ouvert, reserve, anonyme] = [salon(), salon(), salon()], T = Date.now() - 2 * HEURE;
  await recevoir({ salon: ouvert, t: T, objet: 'zz commun', n: 1 });
  for (const x of [reserve, anonyme]) { await recevoir({ salon: x, t: T, objet: 'zz commun', n: 100, suite: 1 }); await recevoir({ salon: x, t: T, objet: 'zz secret', n: 100, suite: 9, qui: 'Zoé Zztest' }); }
  await recevoirMouvement((x => ({ ...x, payload: { ...x.payload, description: 'zz secret en clair' } }))(evenement({ salon: reserve, etat: 'inconnu', t: T, suite: 10 })));
  const idOuvert = await coffre(ouvert, 'zz ouvert'), idReserve = await coffre(reserve, 'zz chambre forte', ['zz-stock-chef']), idAnonyme = (await prisma.coffreStock.findUniqueOrThrow({ where: { salonId: anonyme } })).id;
  await prisma.trouStock.updateMany({ where: { coffreId: { in: [idReserve, idAnonyme] } }, data: { detecteLe: new Date(T) } });
  const commun = await objet('zz commun'), secret = await objet('zz secret');

  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as { session?: unknown }).session = { compteId: Number(req.get('x-compte')), destroy: () => 0 }; next(); });
  app.use((await import('../src/entreprise/routes/stock.js')).stock, (await import('../src/entreprise/routes/accueil.js')).accueil);
  const serveur = app.listen(0); await new Promise(ok => serveur.once('listening', ok));
  const appel = async (qui: string, methode: string, chemin: string, corps?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${(serveur.address() as AddressInfo).port}${chemin}`, { method: methode, headers: { 'x-compte': String(comptes[qui].id), 'content-type': 'application/json' }, body: corps ? JSON.stringify(corps) : undefined });
    return { statut: r.status, texte: await r.text() };
  };
  const ligne = (o: number) => ({ cle: `zz-test-acces-${o}`, coffre: idReserve, ouvertIlYa: 0, lignes: [{ objet: o, quantite: 1, ilYa: 0 }] });
  const routes: [string, string, unknown?][] = [
    ['GET', '/api/stock'], ['GET', '/api/stock/historique'], ['GET', `/api/stock/historique?coffre=${idReserve}`], ['GET', '/api/stock/historique?q=secret'], ['GET', `/api/stock/historique?objet=${secret}`],
    ['PUT', `/api/stock/objets/${secret}`, { nom: 'zz autre' }], ['POST', `/api/stock/objets/${commun}/groupe`, { avec: secret }], ['DELETE', `/api/stock/objets/${secret}/groupe`],
    ['POST', '/api/stock/inventaires', ligne(commun)], ['POST', '/api/stock/inventaires', { ...ligne(secret), coffre: idOuvert }], ['POST', `/api/stock/coffres/${idReserve}/comptage`, {}],
    ['GET', '/api/stock/coffres'], ['PUT', `/api/stock/coffres/${idReserve}`, { nom: 'zz pris', grades: null }], ['PUT', `/api/stock/coffres/${idOuvert}`, { nom: 'zz chambre forte', grades: null }], ['GET', '/api/stock/incompris'], ['GET', '/api/accueil/a-traiter'],
  ];
  try {
    for (const [m, u, c] of routes) {
      const r = await appel('employe', m, u, c);
      assert.doesNotMatch(r.texte, /zz (chambre forte|secret)/, `${m} ${u}`);
      if (u !== '/api/accueil/a-traiter') assert.ok([401, 403].includes((await appel('rien', m, u, c)).statut), `${m} ${u} sans permission`);
      if (m === 'POST' || u.endsWith('/groupe') || u.includes(`/${idReserve}`) || u.includes(`/objets/`)) assert.ok(r.statut >= 400, `${m} ${u} → ${r.statut}`);
    }
    await appel('admin', 'PUT', `/api/stock/coffres/${idOuvert}`, { nom: 'zz ouvert', grades: null });
    const vu = JSON.parse((await appel('employe', 'GET', '/api/stock')).texte), o = vu.objets.find((x: { id: number }) => x.id === commun);
    assert.equal(vu.partiel, true); assert.deepEqual(o.coffres.map((k: { id: number; dep: number }) => [k.id, k.dep]), [[idOuvert, 1]]);
    assert.ok(!vu.coffres.some((k: { id: number }) => k.id === idReserve || k.id === idAnonyme));
    const chef = JSON.parse((await appel('chef', 'GET', '/api/stock')).texte);
    assert.ok(chef.coffres.find((k: { id: number; alerte: unknown }) => k.id === idReserve).alerte);
    assert.ok(!(await appel('admin', 'GET', '/api/stock')).texte.includes(`"id":${idAnonyme},"nom":""`));
    assert.equal((await appel('admin', 'PUT', `/api/stock/objets/${commun}`, { nom: 'zz commun' })).statut, 200);
  } finally { serveur.closeAllConnections(); serveur.close(); }
  // grade supprimé : retiré des accès, le coffre reste réservé
  await prisma.$transaction(tx => retirerGradeStock(tx, 'zz-stock-chef'));
  const k = await prisma.coffreStock.findUniqueOrThrow({ where: { id: idReserve } });
  assert.deepEqual([k.reserve, k.grades], [true, []]);
  assert.ok(!(await etatStock(comptes.chef)).coffres.some(x => x.id === idReserve)); assert.ok((await etatStock(comptes.admin)).coffres.some(x => x.id === idReserve));
  assert.equal((await coffresARegler(comptes.chef)).coffres.find(x => x.id === idReserve)!.nom, null);
});

test('purge et données personnelles : aucune quantité ne change, les noms partent', async () => {
  const s = salon(), T = Date.now() - 800 * JOUR;
  await recevoir({ salon: s, objet: 'zz compte', n: 9, t: T }); await recevoir({ salon: s, objet: 'zz compte', n: 9, t: T + 3 * JOUR });
  await recevoir({ salon: s, objet: 'zz jamais', n: 6, t: T, discordId: '799900000000000777', qui: 'Zoé Zztest' }); await recevoir({ salon: s, objet: 'zz jamais', n: 2, sens: 'sortie', t: Date.now() - JOUR, qui: 'zoe  zztest'.replace('  ', ' ') });
  await recevoir({ salon: s, etat: 'inconnu', t: Date.now() - 40 * JOUR });
  const id = await coffre(s);
  await inventaire(id, [['zz compte', 4]]); await inventaire(id, [['zz compte', 5]]);
  const [i1, i2] = await prisma.mouvementStock.findMany({ where: { coffreId: id, sens: 'inventaire' }, orderBy: { id: 'asc' } });
  await prisma.mouvementStock.update({ where: { id: i1.id }, data: { date: new Date(T + JOUR) } }); await prisma.mouvementStock.update({ where: { id: i2.id }, data: { date: new Date(T + 2 * JOUR) } });
  const avant = await etat(id); assert.deepEqual(avant, { 'zz compte': 14, 'zz jamais': '? +6 -2' });
  await purgerStock(); assert.deepEqual(await etat(id), avant);
  const reste = await prisma.mouvementStock.findMany({ where: { coffreId: id }, orderBy: { id: 'asc' } });
  assert.deepEqual(reste.map(m => [m.sens, m.personne, m.texte]), [['entree', '', ''], ['entree', '', ''], ['sortie', 'zoe zztest', ''], ['inconnu', '', ''], ['inventaire', '', '']]);
  await prisma.$transaction(tx => oublierPersonneStock(tx, null, 'Zoé ZZtest')); assert.equal(await prisma.mouvementStock.count({ where: { coffreId: id, personne: { not: '' } } }), 0);
  await inventaire(id, [['zz compte', 1]]); await prisma.$transaction(tx => oublierCompteStock(tx, comptes.admin.discordId));
  assert.equal(await prisma.mouvementStock.count({ where: { coffreId: id, OR: [{ personne: { not: '' } }, { discordId: { not: null } }] } }), 0);
  assert.equal((await etat(id))['zz compte'], 1);
});

test('calcul gardé en mémoire : chaque écriture se relit aussitôt, et le filtre des coffres reste appliqué après lui', async () => {
  const s = salon(), t = Date.now() - HEURE;
  await recevoir({ salon: s, objet: 'zz memoire', n: 3, t });
  const id = await coffre(s, 'zz memoire reservee', ['zz-stock-chef']);
  assert.equal((await etat(id))['zz memoire'], '? +3 -0');
  await recevoir({ salon: s, objet: 'zz memoire', n: 2, t: t + MIN });
  assert.equal((await etat(id))['zz memoire'], '? +5 -0');
  await inventaire(id, [['zz memoire', 40]]);
  assert.equal((await etat(id))['zz memoire'], 40);   // lecture d'administrateur : le calcul de tous les coffres est en mémoire
  const vu = await etatStock(comptes.employe);
  assert.ok(!vu.coffres.some(k => k.id === id) && !vu.objets.some(o => o.nom === 'zz memoire' || o.coffres.some(k => k.id === id)));
});
