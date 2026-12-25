// ENTREPRISE — décision sur une absence (routes/agenda.ts) : le refus garde l'absence avec son motif et prévient l'auteur,
// elle n'est plus modifiable, deux décisions simultanées ne passent pas deux fois. Base réelle, lignes « zz-test » retirées.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { entreprise } from '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerGrades } from '../src/socle/droits.js';
import { config } from '../src/socle/config.js';
import { appelBot } from '../src/socle/discord.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { definirReglage, reglage } from '../src/socle/reglages.js';
import { agenda } from '../src/entreprise/routes/agenda.js';

const GRADES = { direction: { cle: 'zz-test-ad', position: 940 }, employe: { cle: 'zz-test-ae', position: 950 } };
const COMPTES = { direction: '990000000000000801', auteur: '990000000000000802', autre: '990000000000000803' } as const;
const ids: Record<string, number> = {};
let srv: ReturnType<ReturnType<typeof express>['listen']>, url = '';
const evenements: number[] = [];
// dates et type affichés par la page au moment de décider (ceux de absence())
const VUE = { jour: '2031-06-02', jour_fin: '2031-06-04', type_id: null };

const appel = async (profil: string, methode: string, chemin: string, corps?: object) => {
  const r = await fetch(`${url}${chemin}`, { method: methode, headers: { 'x-profil': profil, 'content-type': 'application/json', origin: 'http://localhost' }, body: corps ? JSON.stringify(corps) : undefined });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
};
const absence = async () => {
  const e = await prisma.evenementAgenda.create({ data: { titre: 'zz-test absence', jour: new Date('2031-06-02'), jourFin: new Date('2031-06-04'), destination: 'perso', compteId: ids.auteur, auteurNom: 'Auteur', statutAbsence: 'en_attente' } });
  evenements.push(e.id); return e;
};

before(async () => {
  await prisma.grade.createMany({ data: Object.values(GRADES).map(g => ({ cle: g.cle, libelle: g.cle, position: g.position, permissions: [] })) });
  await prisma.agendaDroitsGrade.create({ data: { gradeCle: GRADES.direction.cle, consulterTous: true, gererTous: true, creer: [], modifier: [], consulter: [] } });
  await chargerGrades();
  for (const [nom, d] of Object.entries(COMPTES)) ids[nom] = (await prisma.compte.create({ data: { discordId: d, pseudo: `zz-test-${nom}`, statut: 'valide', gradeCle: nom === 'direction' ? GRADES.direction.cle : GRADES.employe.cle } })).id;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { session: unknown }).session = { compteId: ids[String(req.get('x-profil'))] }; next(); });
  app.use(agenda);
  srv = app.listen(0);
  url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
after(async () => {
  srv?.close();
  await prisma.evenementAgenda.deleteMany({ where: { OR: [{ id: { in: evenements } }, { titre: { startsWith: 'zz-test' } }] } });
  await prisma.compte.deleteMany({ where: { discordId: { in: Object.values(COMPTES) } } });
  await prisma.agendaDroitsGrade.deleteMany({ where: { gradeCle: { in: Object.values(GRADES).map(g => g.cle) } } });
  await prisma.grade.deleteMany({ where: { cle: { in: Object.values(GRADES).map(g => g.cle) } } });
  await chargerGrades();
  await prisma.$disconnect();
});

test('refuser une absence : elle reste, avec son motif et la date de décision, et l’auteur est prévenu ou averti', async () => {
  const e = await absence();
  const r = await appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: false, motif: 'Période de forte activité' });
  assert.equal(r.status, 200);
  assert.equal(typeof r.json.avertissement, 'string', 'sans bot relié, le serveur dit que l’auteur n’a pas pu être prévenu');
  const apres = await prisma.evenementAgenda.findUniqueOrThrow({ where: { id: e.id } });
  assert.equal(apres.statutAbsence, 'refuse');
  assert.equal(apres.absenceMotifRefus, 'Période de forte activité');
  assert.ok(apres.absenceDecideLe);
  // l'auteur la voit encore (avec le motif), mais elle n'est plus modifiable ni supprimable par lui
  const vue = (await appel('auteur', 'GET', '/api/agenda?debut=2031-06-01&fin=2031-06-30')).json.evenements as { id: number; modifiable: boolean; absence_motif_refus: string }[];
  const lue = vue.find(x => x.id === e.id);
  assert.equal(lue?.absence_motif_refus, 'Période de forte activité');
  assert.equal(lue?.modifiable, false);
  assert.equal((await appel('auteur', 'PUT', `/api/agenda/${e.id}`, { titre: 'x' })).status, 403);
});

test('une absence décidée ne se décide pas deux fois, et on ne valide pas la sienne', async () => {
  const e = await absence();
  assert.equal((await appel('auteur', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: true })).status, 403);
  const [x, y] = await Promise.all([appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: true }), appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: false })]);
  assert.deepEqual([x.status, y.status].sort(), [200, 404]);
});

test('le motif est limité à 200 caractères et ignoré pour une approbation', async () => {
  const e = await absence();
  assert.equal((await appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: false, motif: 'x'.repeat(201) })).status, 400);
  assert.equal((await appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: true, motif: 'ignoré' })).status, 200);
  assert.equal((await prisma.evenementAgenda.findUniqueOrThrow({ where: { id: e.id } })).absenceMotifRefus, null);
});

test('une absence modifiée depuis sa lecture ne se décide pas (409) et reste en attente', async () => {
  const e = await absence();
  assert.equal((await appel('auteur', 'PUT', `/api/agenda/${e.id}`, { jour: '2031-06-02', jour_fin: '2031-06-28' })).status, 200);
  assert.equal((await appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: true })).status, 409);
  assert.equal((await appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { approuve: true })).status, 409, 'sans les dates lues');
  assert.equal((await prisma.evenementAgenda.findUniqueOrThrow({ where: { id: e.id } })).statutAbsence, 'en_attente');
});

test('une absence refusée n’est visible ni des autres employés ni modifiable', async () => {
  const e = await absence();
  await appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: false });
  const vue = (await appel('autre', 'GET', '/api/agenda?debut=2031-06-01&fin=2031-06-30')).json.evenements as { id: number }[];
  assert.equal(vue.some(x => x.id === e.id), false);
});

test('déclarer une absence : sans titre ni horaire, le titre se déduit ; modifier une absence approuvée la remet en attente', async () => {
  const r = await appel('auteur', 'POST', '/api/agenda', { absence: true, jour: '2031-07-07', jour_fin: '2031-07-08', notes: 'Congé' });
  assert.equal(r.status, 201);
  const id = r.json.id as number; evenements.push(id);
  const creee = await prisma.evenementAgenda.findUniqueOrThrow({ where: { id } });
  assert.equal(creee.titre, 'Absence');
  assert.equal(creee.statutAbsence, 'en_attente');
  assert.equal(creee.destination, 'perso');
  await appel('direction', 'POST', `/api/agenda/${id}/absence`, { jour: '2031-07-07', jour_fin: '2031-07-08', type_id: null, approuve: true });
  const m = await appel('auteur', 'PUT', `/api/agenda/${id}`, { jour: '2031-07-07', jour_fin: '2031-07-09', notes: 'Congé prolongé' });
  assert.equal(m.status, 200);
  const apres = await prisma.evenementAgenda.findUniqueOrThrow({ where: { id } });
  assert.equal(apres.statutAbsence, 'en_attente');
  assert.equal(apres.absenceDecideLe, null);
  assert.equal((await appel('auteur', 'POST', '/api/agenda', { absence: true, jour: '2031-07-09', jour_fin: '2031-07-08' })).status, 400, 'fin avant le début');
});

test('une absence approuvée se corrige et se supprime par qui valide : elle reste approuvée, l’auteur est averti ; un autre employé n’y touche pas', async () => {
  const e = await absence();
  await appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: true });
  const vue = async () => ((await appel('direction', 'GET', '/api/agenda?debut=2031-06-01&fin=2031-06-30')).json.evenements as { id: number; modifiable: boolean }[]).find(x => x.id === e.id);
  assert.equal((await vue())?.modifiable, true);
  assert.equal((await appel('autre', 'PUT', `/api/agenda/${e.id}`, { jour: '2031-06-02', jour_fin: '2031-06-05' })).status, 404, 'invisible pour un autre employé');
  const m = await appel('direction', 'PUT', `/api/agenda/${e.id}`, { jour: '2031-06-02', jour_fin: '2031-06-06', notes: 'Corrigée' });
  assert.equal(m.status, 200);
  const apres = await prisma.evenementAgenda.findUniqueOrThrow({ where: { id: e.id } });
  assert.equal(apres.statutAbsence, 'approuve', 'reste approuvée');
  assert.equal(apres.jourFin.toISOString().slice(0, 10), '2031-06-06');
  assert.ok(Array.isArray(m.json.avertissements) && m.json.avertissements.length, 'sans bot relié, le serveur dit que l’auteur n’a pas été prévenu');
  const d = await appel('direction', 'DELETE', `/api/agenda/${e.id}`);
  assert.equal(d.status, 200);
  assert.equal(await prisma.evenementAgenda.count({ where: { id: e.id } }), 0);
});

test('une absence en attente reste hors de portée de la modification par la direction (elle se décide, ne se réécrit pas)', async () => {
  const e = await absence();
  assert.equal((await appel('direction', 'PUT', `/api/agenda/${e.id}`, { jour: '2031-06-02', jour_fin: '2031-06-05' })).status, 403);
});

test('absence approuvée corrigée puis supprimée : l’auteur reçoit le message (faux bot), sans avertissement', { skip: !config.discord.simulation }, async () => {
  declarerParametres(entreprise.parametres ?? []);
  const e = await absence();
  await appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: true });
  const messages = async () => {
    const salon = await appelBot('POST', '/users/@me/channels', { recipient_id: COMPTES.auteur }) as { id: string };
    return ((await appelBot('GET', `/channels/${salon.id}/messages`)) as { content: string }[]).map(m => m.content).join('\n');
  };
  const m = await appel('direction', 'PUT', `/api/agenda/${e.id}`, { jour: '2031-06-02', jour_fin: '2031-06-09' });
  assert.deepEqual(m.json.avertissements, []);
  assert.match(await messages(), /\*\*modifiée\*\*.*toujours approuvée/);
  const m2 = await appel('direction', 'PUT', `/api/agenda/${e.id}`, { jour: '2031-06-02', jour_fin: '2031-06-09', notes: 'seules les notes' });
  assert.deepEqual(m2.json.avertissements, []);
  assert.match(await messages(), /\(type ou notes\)/);
  assert.deepEqual((await appel('direction', 'DELETE', `/api/agenda/${e.id}`)).json.avertissements, []);
  assert.match(await messages(), /\*\*supprimée\*\*/);
});

test('ticket partagé : la décision et l’événement sont enregistrés, rien ne part sans la confirmation montrée', { skip: !config.discord.simulation }, async () => {
  const cle = 'site.agenda_categories_tickets', avant = reglage(cle), categorie = '900000000000000103';
  declarerParametres(entreprise.parametres ?? []);
  const fiche = await prisma.employe.create({ data: { idUnique: 'zz-test-ag', idUniqueNormalise: 'zz-test-ag', prenom: 'Zz', nom: 'Invité', gradeCle: GRADES.employe.cle, discordId: COMPTES.auteur } });
  try {
    await prisma.agendaDroitsGrade.update({ where: { gradeCle: GRADES.direction.cle }, data: { creer: [GRADES.employe.cle] } });   // le droit d’inviter
    await definirReglage(cle, categorie);
    await appelBot('POST', `/guilds/${config.discord.guildId}/channels`, { name: 'ticket-zz-test', parent_id: categorie, permission_overwrites: [{ id: COMPTES.auteur, type: 1 }, { id: COMPTES.autre, type: 1 }] });
    type Demande = { texte: string; confirme: unknown } | null;
    const e = await absence();
    const r = await appel('direction', 'POST', `/api/agenda/${e.id}/absence`, { ...VUE, approuve: true });
    assert.match((r.json.aConfirmer as Demande)!.texte, /ticket-zz-test/);
    assert.equal((await prisma.evenementAgenda.findUniqueOrThrow({ where: { id: e.id } })).statutAbsence, 'approuve');
    const suite = `/api/agenda/${e.id}/absence/prevenir`;
    assert.ok((await appel('direction', 'POST', suite, { confirme: 'autre-chose' })).json.aConfirmer);
    assert.equal((await appel('auteur', 'POST', suite, { confirme: (r.json.aConfirmer as Demande)!.confirme })).status, 403);
    assert.equal((await appel('direction', 'POST', suite, { confirme: (r.json.aConfirmer as Demande)!.confirme })).json.aConfirmer, null);

    const cree = await appel('direction', 'POST', '/api/agenda', { titre: 'zz-test rendez-vous', jour: '2031-06-10', jour_fin: '2031-06-10', heure_debut: '10:00', heure_fin: '11:00', destination: 'perso', invites_employe_ids: [fiche.id] });
    assert.equal(cree.status, 201);
    evenements.push(cree.json.id as number);
    const invitation = () => prisma.invitationAgenda.findFirstOrThrow({ where: { evenementId: cree.json.id as number } });
    assert.equal((await invitation()).prevenu, '');
    const envoyer = (confirme: unknown) => appel('direction', 'POST', `/api/agenda/${cree.json.id}/prevenir`, { confirme });
    assert.ok((await envoyer({ [(await invitation()).id]: 'autre-chose' })).json.aConfirmer);
    assert.equal((await invitation()).prevenu, '');
    assert.equal((await envoyer((cree.json.aConfirmer as Demande)!.confirme)).json.aConfirmer, null);
    assert.equal((await invitation()).prevenu, 'ticket');
  } finally {
    await definirReglage(cle, avant ?? null);
    await prisma.employe.deleteMany({ where: { id: fiche.id } });
  }
});
