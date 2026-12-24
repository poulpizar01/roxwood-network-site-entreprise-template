// ENTREPRISE — commandes de la boutique (boutique.ts, routes/boutique.ts) sur la base réelle : prix et frais figés à l'envoi,
// modification (ligne au prix d'origine, ajout au prix du catalogue, facture non réglée réécrite, facture payée bloquante),
// annulation (avoir « à rembourser », une seule fois), « Facturer de nouveau » après remboursement, 3 commandes « Reçue » au
// plus, mode bot ou site, droits des routes. Données « zz-test-cm », ID Discord 9900000000000013xx, semaine du 7 octobre
// 2024 verrouillée par ce test. Tout est retiré à la fin.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { moduleActif } from '../src/socle/site.js';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerGrades } from '../src/socle/droits.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { chargerReglages, definirReglage, reglage } from '../src/socle/reglages.js';
import { entreprise } from '../src/entreprise/index.js';
import { annulerCommande, annulerParClient, CLES, changerStatut, clientDesigne, clientsConnus, creerCommande, creerCommandeEquipe, facturerCommande, marquerRembourse, modifierCommande } from '../src/entreprise/boutique.js';
import { CLE_COMMISSION, commissionsSemaine } from '../src/entreprise/commission.js';
import { semaineDe } from '../src/entreprise/verrou-semaine.js';
import { facturesComptees } from '../src/entreprise/facture.js';
import { Refus } from '../src/entreprise/refus.js';
import { debutSemaineParis, jourDeSemaineParis, versDate } from '../src/entreprise/texte.js';
import { boutique } from '../src/entreprise/routes/boutique.js';

const NOM = 'zz-test-cm', VERROU = new Date('2024-10-07T00:00:00Z');
const D = { client: '990000000000001301', limite: '990000000000001302', course: '990000000000001303', voir: '990000000000001311', gerer: '990000000000001312' };
const GRADES = { voir: { cle: 'zz-test-cv', position: 989, permissions: ['commandes-voir'] }, gerer: { cle: 'zz-test-cg2', position: 989, permissions: ['commandes-voir', 'commandes'] } };
const refus = (statut: number) => (e: unknown) => e instanceof Refus && e.status === statut;
const id = (discordId: string) => ({ id: discordId, pseudo: NOM });
let kit = 0, huile = 0, srv: ReturnType<ReturnType<typeof express>['listen']>, url = '';
const comptes: Record<string, number> = {};
let modeAvant: string | null = null, ouverteAvant: string | null = null;

async function nettoyer() {
  const discords = Object.values(D);
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: NOM }, avoirDeId: { not: null } } });
  await prisma.facture.deleteMany({ where: { OR: [{ clientNom: { startsWith: NOM } }, { idBot: { startsWith: NOM } }] } });
  await prisma.commande.deleteMany({ where: { OR: [{ discordId: { in: discords } }, { nom: { startsWith: NOM } }] } });
  await prisma.employe.deleteMany({ where: { nom: { startsWith: NOM } } });
  await prisma.salonClient.deleteMany({ where: { discordId: { in: discords } } });
  await prisma.catalogueFacture.deleteMany({ where: { nom: { startsWith: NOM } } });
  await prisma.declarationDot.deleteMany({ where: { semaine: VERROU } });
  await prisma.compte.deleteMany({ where: { discordId: { in: discords } } });
  await prisma.grade.deleteMany({ where: { cle: { in: Object.values(GRADES).map(g => g.cle) } } });
}

before(async () => {
  declarerParametres(entreprise.parametres);
  await chargerReglages();
  modeAvant = reglage(CLES.mode);
  ouverteAvant = reglage(CLES.ouverte);
  if (ouverteAvant === '0') await definirReglage(CLES.ouverte, '1');   // boutique fermée sur la base du site : rouverte le temps du test
  if (modeAvant === 'bot') await definirReglage(CLES.mode, 'site');
  await nettoyer();
  kit = (await prisma.catalogueFacture.create({ data: { nom: `${NOM} kit`, prix: 100, enBoutique: true, disponible: true } })).id;
  huile = (await prisma.catalogueFacture.create({ data: { nom: `${NOM} huile`, prix: 40, enBoutique: false, disponible: true } })).id;
  await prisma.grade.createMany({ data: Object.values(GRADES).map(g => ({ cle: g.cle, libelle: g.cle, position: g.position, permissions: g.permissions })) });
  await chargerGrades();
  for (const nom of ['voir', 'gerer'] as const) comptes[nom] = (await prisma.compte.create({ data: { discordId: D[nom], pseudo: `${NOM}-${nom}`, statut: 'valide', gradeCle: GRADES[nom].cle } })).id;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { session: unknown }).session = { compteId: comptes[String(req.get('x-profil'))] }; next(); });
  app.use(boutique);
  srv = app.listen(0);
  url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
after(async () => {
  srv?.close();
  await nettoyer();
  await definirReglage(CLES.mode, modeAvant);
  await definirReglage(CLES.ouverte, ouverteAvant);
  await chargerGrades();
  await prisma.$disconnect();
});

const commander = (discordId = D.client, quantite = 2) => creerCommande({ nom: `${NOM} client`, idUnique: 'ZZ1', reception: 'retrait', lignes: [{ id: kit, quantite }] }, id(discordId));
const factureDe = async (commandeId: number) => prisma.facture.findUniqueOrThrow({ where: { id: (await prisma.commande.findUniqueOrThrow({ where: { id: commandeId } })).factureId! } });
// commande facturée puis payée (comme « Payée » dans Facturation)
async function commandePayee() {
  const c = await commander();
  const f = await facturerCommande(c.id, 0);
  await prisma.facture.update({ where: { id: f.id }, data: { statutPaiement: 'PAYEE' } });
  return { c, f: await prisma.facture.findUniqueOrThrow({ where: { id: f.id } }) };
}
const termine = (id: number) => prisma.commande.update({ where: { id }, data: { statut: 'terminee' } });   // ne compte plus dans la limite de 3 « Reçue »

// ---------- prix figés ----------
test('le prix est figé sur la commande à l’envoi : un prix changé ensuite ne touche ni la commande ni sa facture', async () => {
  const c = await commander();
  assert.deepEqual([c.sousTotal, c.total], [200, 200]);
  await prisma.catalogueFacture.update({ where: { id: kit }, data: { prix: 150 } });
  try {
    const f = await facturerCommande(c.id, 0);
    const facture = await prisma.facture.findUniqueOrThrow({ where: { id: f.id } });
    assert.equal(facture.total, 200);
    assert.equal((facture.details as { discordPseudo?: string }).discordPseudo, NOM, 'le pseudo suit : la gestion n’a jamais l’identifiant à sa place');
    assert.deepEqual((facture.details as { articles: { unitPrice: number }[] }).articles.map(a => a.unitPrice), [100]);
  } finally { await prisma.catalogueFacture.update({ where: { id: kit }, data: { prix: 100 } }); await termine(c.id); }
});

// ---------- modification ----------
test('modifier une commande : la ligne garde son prix, l’ajout prend celui du catalogue, la facture non réglée suit et sa lecture est à reconfirmer', async () => {
  const c = await commander();
  const f = await facturerCommande(c.id, 0);
  await prisma.facture.update({ where: { id: f.id }, data: { signatureSigneeLe: new Date(), signatureDiscordId: D.client } });
  await prisma.catalogueFacture.update({ where: { id: kit }, data: { prix: 150 } });
  try {
    await modifierCommande(c.id, { reception: 'livraison', livraison: 25, lignes: [{ articleId: kit, quantite: 3 }, { articleId: huile, quantite: 1 }] }, 0);
  } finally { await prisma.catalogueFacture.update({ where: { id: kit }, data: { prix: 100 } }); }
  const apres = await prisma.commande.findUniqueOrThrow({ where: { id: c.id } });
  assert.deepEqual([apres.sousTotal, apres.livraison, apres.total], [340, 25, 365], '3 × 100 (prix figé) + 1 × 40 + 25');
  const facture = await prisma.facture.findUniqueOrThrow({ where: { id: f.id } });
  assert.deepEqual([facture.sousTotal, facture.livraison, facture.total, facture.signatureSigneeLe], [340, 25, 365, null]);
  await termine(c.id);
});

test('une facture payée bloque la modification de la commande (PAYEE comme PAID)', async () => {
  for (const statut of ['PAYEE', 'PAID']) {
    const { c, f } = await commandePayee();
    await prisma.facture.update({ where: { id: f.id }, data: { statutPaiement: statut } });
    await assert.rejects(modifierCommande(c.id, { reception: 'retrait', lignes: [{ articleId: kit, quantite: 9 }] }, 0), refus(409), statut);
    assert.equal((await prisma.commande.findUniqueOrThrow({ where: { id: c.id } })).total, 200);
    assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).total, 200);
    await termine(c.id);
  }
});

test('une facture passée « Payée » pendant la modification n’est pas réécrite, et la commande ne change pas', async () => {
  const c = await commander();
  const f = await facturerCommande(c.id, 0);
  let modification: Promise<unknown> = Promise.resolve();
  // la ligne de la commande est tenue : la modification lit la facture « en attente », puis attend pour écrire
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT id FROM commandes WHERE id = ${c.id} FOR UPDATE`;
    modification = modifierCommande(c.id, { reception: 'retrait', lignes: [{ articleId: kit, quantite: 9 }] }, 0).then(() => 'réécrite', e => e);
    await new Promise(r => setTimeout(r, 500));
    await prisma.facture.update({ where: { id: f.id }, data: { statutPaiement: 'PAYEE' } });
  });
  assert.ok(refus(409)(await modification));
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).total, 200);
  assert.equal((await prisma.commande.findUniqueOrThrow({ where: { id: c.id } })).total, 200);
  await termine(c.id);
});

test('commande née d’un devis : la réduction suit le taux du devis, même après être tombée à zéro', async () => {
  const devis = await prisma.facture.create({ data: { source: 'manuel', nature: 'devis', clientNom: `${NOM} devis`, sousTotal: 1000, reduction: 100, total: 900, statutPaiement: 'COMMANDE' } });
  const c = await prisma.commande.create({ data: { origine: 'devis', devisId: devis.id, nom: `${NOM} devis`, reception: 'retrait', lignes: [{ articleId: -1, nom: 'Pose', prix: 1000, quantite: 1 }], sousTotal: 1000, reduction: 100, total: 900, journal: [] } });
  const modifier = async (prix: number) => {
    await modifierCommande(c.id, { reception: 'retrait', lignes: [{ articleId: -1, nom: 'Pose', prix, quantite: 1 }] }, 0);
    return (await prisma.commande.findUniqueOrThrow({ where: { id: c.id } })).total;
  };
  assert.equal(await modifier(4), 4);
  assert.equal(await modifier(1000), 900);
  await termine(c.id);
});

test('clients proposés : chaque source suit sa permission « consulter », la désignation par référence aussi', async () => {
  const c = await commander(D.client, 1);
  const compte = (gradeCle: string) => ({ gradeCle, proprietaire: false }) as Parameters<typeof clientsConnus>[0];
  const avec = compte(GRADES.voir.cle), sans = compte('zz-test-aucun');
  assert.ok((await clientsConnus(avec)).some(k => k.ref === `c${c.id}`));
  assert.deepEqual(await clientsConnus(sans), []);
  assert.equal((await clientDesigne({ ref: `c${c.id}` }, avec)).discordId, D.client);
  await assert.rejects(clientDesigne({ ref: `c${c.id}` }, sans), refus(409));
  await termine(c.id);
});

// ---------- annulation et remboursement ----------
test('annuler une commande payée crée un avoir « à rembourser » qui la compense, une seule fois même à deux', async () => {
  const { c, f } = await commandePayee();
  const r = await Promise.allSettled([annulerCommande(c.id, 'zz', 0), annulerCommande(c.id, 'zz', 0)]);
  assert.deepEqual(r.map(x => x.status).sort(), ['fulfilled', 'rejected']);
  const avoirs = await prisma.facture.findMany({ where: { avoirDeId: f.id } });
  assert.equal(avoirs.length, 1);
  assert.deepEqual([avoirs[0]!.statutPaiement, avoirs[0]!.total, avoirs[0]!.commandeId], ['A_REMBOURSER', -200, c.id]);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).statutPaiement, 'ANNULEE');
  const net = await prisma.facture.aggregate({ where: { AND: [{ id: { in: [f.id, avoirs[0]!.id] } }, await facturesComptees()] }, _sum: { total: true } });
  assert.equal(net._sum.total, 0, 'facture et avoir s’annulent dans les totaux');
});

test('annuler une commande non payée annule sa facture sans avoir ; le client n’annule plus une commande payée ni prise en charge', async () => {
  const c = await commander();
  const f = await facturerCommande(c.id, 0);
  await annulerCommande(c.id, null, 0);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).statutPaiement, 'ANNULEE');
  assert.equal(await prisma.facture.count({ where: { avoirDeId: f.id } }), 0);
  const payee = await commandePayee();
  await assert.rejects(annulerParClient(payee.c.id, id(D.client)), refus(409));
  await termine(payee.c.id);
  const prise = await commander();
  await changerStatut(prise.id, 'preparation', 0);
  await assert.rejects(annulerParClient(prise.id, id(D.client)), refus(409));
  await termine(prise.id);
});

test('« Facturer de nouveau » attend que le remboursement soit confirmé, puis la commande pointe sur la nouvelle facture', async () => {
  const { c, f } = await commandePayee();
  await annulerCommande(c.id, null, 0);
  await changerStatut(c.id, 'recue', 0);   // rétablie
  await assert.rejects(facturerCommande(c.id, 0), refus(409));
  await marquerRembourse(c.id, 0);
  const nouvelle = await facturerCommande(c.id, 0);
  assert.notEqual(nouvelle.id, f.id);
  assert.equal((await prisma.commande.findUniqueOrThrow({ where: { id: c.id } })).factureId, nouvelle.id);
  await termine(c.id);
});

test('facturer deux fois en même temps ne crée qu’une facture', async () => {
  const c = await commander();
  const r = await Promise.allSettled([facturerCommande(c.id, 0), facturerCommande(c.id, 0)]);
  assert.deepEqual(r.map(x => x.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(await prisma.facture.count({ where: { commandeId: c.id } }), 1);
  await termine(c.id);
});

// ENTREPRISE.md, Verrou de semaine : une semaine verrouillée est verrouillée.
test('une facture de commande d’une semaine verrouillée ne s’annule pas avec sa commande', async () => {
  const c = await commander();
  const f = await facturerCommande(c.id, 0);
  await prisma.facture.update({ where: { id: f.id }, data: { dateFacture: new Date('2024-10-08T10:00:00Z') } });
  await prisma.declarationDot.upsert({ where: { semaine: VERROU }, create: { semaine: VERROU, statut: 'auto', resume: {}, salaries: [], ecritures: [] }, update: {} });
  try {
    await assert.rejects(annulerCommande(c.id, null, 0), refus(409));
    assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).statutPaiement, 'EN_ATTENTE');
  } finally { await termine(c.id); }
});
test('une facture de commande d’une semaine verrouillée ne se réécrit pas quand la commande change', async () => {
  const c = await commander();
  const f = await facturerCommande(c.id, 0);
  await prisma.facture.update({ where: { id: f.id }, data: { dateFacture: new Date('2024-10-08T10:00:00Z') } });
  await prisma.declarationDot.upsert({ where: { semaine: VERROU }, create: { semaine: VERROU, statut: 'auto', resume: {}, salaries: [], ecritures: [] }, update: {} });
  try {
    await assert.rejects(modifierCommande(c.id, { reception: 'retrait', lignes: [{ articleId: kit, quantite: 9 }] }, 0), refus(409));
    assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).total, 200);
  } finally { await termine(c.id); }
});

test('une commande payée dans une semaine verrouillée s’annule encore : seul son avoir, daté d’aujourd’hui, entre dans les totaux', async () => {
  const { c, f } = await commandePayee();
  await prisma.facture.update({ where: { id: f.id }, data: { dateFacture: new Date('2024-10-08T10:00:00Z') } });
  await prisma.declarationDot.upsert({ where: { semaine: VERROU }, create: { semaine: VERROU, statut: 'auto', resume: {}, salaries: [], ecritures: [] }, update: {} });
  if (await prisma.declarationDot.findUnique({ where: { semaine: versDate(jourDeSemaineParis(debutSemaineParis())) } })) return;   // semaine en cours déjà figée sur cette base : l'avoir y serait refusé à juste titre
  await annulerCommande(c.id, null, 0);
  assert.equal((await prisma.facture.findFirstOrThrow({ where: { avoirDeId: f.id } })).statutPaiement, 'A_REMBOURSER');
});

// ---------- limite de commandes en attente ----------
test('une personne n’a pas plus de 3 commandes « Reçue » : la quatrième est refusée', async () => {
  for (let i = 0; i < 3; i++) await commander(D.limite, 1);
  await assert.rejects(commander(D.limite, 1), refus(409));
  assert.equal(await prisma.commande.count({ where: { discordId: D.limite, statut: 'recue' } }), 3);
});

// ENTREPRISE.md, Boutique : « 3 commandes "Reçue" au plus par personne », même envoyées en même temps.
test('des commandes envoyées en même temps n’en laissent jamais plus de 3 « Reçue »', async () => {
  for (let ronde = 0; ronde < 5; ronde++) {   // la course ne se montre pas à chaque fois : plusieurs rondes de 10 envois
    await Promise.allSettled(Array.from({ length: 10 }, () => commander(D.course, 1)));
    const recues = await prisma.commande.count({ where: { discordId: D.course, statut: 'recue' } });
    assert.ok(recues <= 3, `ronde ${ronde} : ${recues} commandes « Reçue »`);
    await prisma.commande.updateMany({ where: { discordId: D.course }, data: { statut: 'terminee' } });
  }
});

// ---------- facturation simultanée ----------
test('facturer pendant une annulation ou une modification ne laisse ni facture comptée sur une commande annulée, ni anciens montants', async () => {
  for (let ronde = 0; ronde < 6; ronde++) {
    const c = await commander();
    const autre = ronde % 3 === 0 ? annulerCommande(c.id, null, 0) : ronde % 3 === 1 ? annulerParClient(c.id, id(D.client))
      : modifierCommande(c.id, { reception: 'retrait', lignes: [{ articleId: kit, quantite: 5 }] }, 0);
    await Promise.allSettled([facturerCommande(c.id, 0), autre]);
    const apres = await prisma.commande.findUniqueOrThrow({ where: { id: c.id } });
    const vivantes = await prisma.facture.findMany({ where: { commandeId: c.id, statutPaiement: { not: 'ANNULEE' } } });
    if (apres.statut === 'annulee') assert.equal(vivantes.length, 0, `ronde ${ronde}`);
    else for (const f of vivantes) assert.equal(f.total, apres.total, `ronde ${ronde}`);
    await termine(c.id);
  }
});

// ---------- message au client ----------
test('un client sans salon : l’action se fait et l’équipe en est avertie', async () => {
  const c = await prisma.commande.create({ data: { discordId: D.voir, pseudoDiscord: NOM, nom: `${NOM} client`, idUnique: 'ZZ1', reception: 'retrait', lignes: [], sousTotal: 0, livraison: 0, total: 0, journal: [] } });
  assert.match(await changerStatut(c.id, 'preparation', 0) ?? '', /pas été prévenu/);
  assert.equal((await prisma.commande.findUniqueOrThrow({ where: { id: c.id } })).statut, 'preparation');
});

// ---------- mode bot ou site ----------
test('mode bot : la boutique du site refuse les commandes ; mode site : order.updated du bot est ignoré', { skip: !moduleActif('facturation') }, async () => {
  const commandeBot = { guildId: '', eventType: 'order.updated', sentAt: new Date().toISOString(), payload: { orderId: `${NOM}-bot`, paymentStatus: 'PAID', total: 10, subtotal: 10, customerId: NOM, items: [] } };
  await entreprise.webhooks['order.updated']!.traiter(commandeBot);
  assert.equal(await prisma.facture.count({ where: { idBot: `${NOM}-bot` } }), 0, 'mode site : ignoré');
  await definirReglage(CLES.mode, 'bot');
  try {
    await assert.rejects(commander(D.client, 1), refus(409));
    await entreprise.webhooks['order.updated']!.traiter(commandeBot);
    assert.equal(await prisma.facture.count({ where: { idBot: `${NOM}-bot` } }), 1, 'mode bot : la commande du bot est reçue');
  } finally { await definirReglage(CLES.mode, 'site'); }
});

// ---------- droits ----------
test('consulter les commandes ne permet pas de les traiter ; « commandes » ne règle pas la boutique', async () => {
  const c = await commander(D.client, 1);
  const appeler = (profil: string, methode: string, chemin: string, corps: unknown = {}) =>
    fetch(url + chemin, { method: methode, headers: { 'content-type': 'application/json', 'x-profil': profil }, body: methode === 'GET' ? undefined : JSON.stringify(corps) }).then(r => r.status);
  assert.equal(await appeler('voir', 'GET', '/api/commandes'), 200);
  for (const [methode, chemin] of [['POST', `/api/commandes/${c.id}/statut`], ['POST', `/api/commandes/${c.id}/annuler`], ['POST', `/api/commandes/${c.id}/facturer`], ['PUT', `/api/commandes/${c.id}/contenu`], ['POST', `/api/commandes/${c.id}/rembourser`], ['PUT', '/api/commandes/ouverture']]) {
    assert.equal(await appeler('voir', methode, chemin), 403, `${methode} ${chemin}`);
  }
  assert.equal(await appeler('gerer', 'PUT', '/api/commandes/reglages', { mode: 'site' }), 403);
  assert.equal((await prisma.commande.findUniqueOrThrow({ where: { id: c.id } })).statut, 'recue', 'rien n’a bougé');
  await termine(c.id);
});

// ---------- saisie par l'équipe ----------
const saisie = (cle: string, extra: Record<string, unknown> = {}) => ({ cle, client: 'nom', nom: `${NOM} comptoir`, reception: 'retrait', lignes: [{ articleId: kit, quantite: 2 }, { libre: true, nom: 'Pose', prix: 50, quantite: 1 }], ...extra });

test('saisie par l’équipe : boutique fermée permise, une seule commande par clé, prix du catalogue, aucun client Discord', async () => {
  await definirReglage(CLES.ouverte, '0');
  try {
    const cle = `zz-test-${Date.now()}`;
    const [a, b] = await Promise.all([creerCommandeEquipe(saisie(cle, { total: 1, prix: 1 }), comptes.gerer!), creerCommandeEquipe(saisie(cle), comptes.gerer!)]);
    assert.equal(a.id, b.id);
    const c = await prisma.commande.findUniqueOrThrow({ where: { id: a.id } });
    assert.deepEqual([c.origine, c.statut, c.discordId, c.total], ['saisie', 'recue', null, 250]);
    assert.match(JSON.stringify(c.journal), /Saisie par .*\(nom seul\)/);
    assert.equal(await prisma.commande.count({ where: { cleSaisie: cle } }), 1);
  } finally { await definirReglage(CLES.ouverte, '1'); }
});

test('saisie par l’équipe : refusée en mode bot, client et contenu contrôlés par le serveur', { skip: !moduleActif('facturation') }, async () => {
  await definirReglage(CLES.mode, 'bot');
  try { await assert.rejects(creerCommandeEquipe(saisie('zz-test-bot-1'), comptes.gerer!), refus(409)); }
  finally { await definirReglage(CLES.mode, 'site'); }
  await assert.rejects(creerCommandeEquipe(saisie('zz-test-mauvais-1', { client: 'discord' }), comptes.gerer!), refus(400));
  await assert.rejects(creerCommandeEquipe(saisie('zz-test-mauvais-2', { lignes: [] }), comptes.gerer!), refus(400));
  await assert.rejects(creerCommandeEquipe(saisie('x'), comptes.gerer!), refus(400));
});

test('facture d’une commande saisie : sans Discord, taux figé, commission due à l’émetteur choisi', async () => {
  const avant = reglage(CLE_COMMISSION);
  await definirReglage(CLE_COMMISSION, '50');
  try {
    const fiche = await prisma.employe.create({ data: { idUnique: 'zzcm', idUniqueNormalise: 'zz-test-cm', prenom: 'Zz', nom: `${NOM} fiche`, gradeCle: GRADES.voir.cle, discordId: '990000000000000077' } });
    const { id: commandeId } = await creerCommandeEquipe(saisie(`zz-test-f-${Date.now()}`), comptes.gerer!);
    const r = await facturerCommande(commandeId, comptes.gerer!, fiche.id);
    assert.deepEqual([r.sansDiscord, 'discordId' in r.document.details], [true, false]);
    const f = await prisma.facture.findUniqueOrThrow({ where: { id: r.id } });
    assert.deepEqual([f.commissionTaux, f.emetteurId, JSON.stringify(f.details).includes('discordId')], [50, fiche.id, false]);
    const semaine = semaineDe(f.dateFacture);
    assert.deepEqual((await commissionsSemaine(semaine)).get(fiche.id), [{ factureId: f.id, montant: 13 }]);
  } finally { await definirReglage(CLE_COMMISSION, avant); }
});
