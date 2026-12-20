// ENTREPRISE — hiérarchie des grades sur les routes RH (routes/rh.ts), vérifiée de bout en bout (base réelle, serveur
// Express éphémère) : fin de service, sanctions et réactivation ne touchent qu'une fiche d'un grade sous celui de
// l'acteur, et le grade d'un compte supérieur ne se change pas depuis sa fiche. Lignes de test préfixées « zz-test ».
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { prisma } from '../src/socle/db.js';
import { chargerGrades, completerPermissions } from '../src/socle/droits.js';
import { definirReglage } from '../src/socle/reglages.js';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { rh } from '../src/entreprise/routes/rh.js';
import { services } from '../src/entreprise/routes/services.js';

const GRADES = { sup: 'zz-test-sup', acteur: 'zz-test-act', bas: 'zz-test-bas', riche: 'zz-test-riche', sansVoir: 'zz-test-sv', admin: 'zz-test-adm' };
const D = { acteur: '990000000000000101', sup: '990000000000000102', bas: '990000000000000103', riche: '990000000000000104', sansVoir: '990000000000000105', admin: '990000000000000106' };
let srv: ReturnType<ReturnType<typeof express>['listen']>, url = '';
let ficheSup = 0, ficheBas = 0, sanctionSup = 0, typeId = 0;

before(async () => {
  await prisma.grade.createMany({ data: [
    { cle: GRADES.sup, libelle: 'Test sup', position: 899, permissions: [] },
    { cle: GRADES.acteur, libelle: 'Test acteur', position: 900, permissions: ['rh-voir', 'rh-modifier', 'rh-sanctionner', 'rh-reactiver', 'rh-creer', 'comptes'] },
    { cle: GRADES.bas, libelle: 'Test bas', position: 901, permissions: [] },
    { cle: GRADES.riche, libelle: 'Test riche', position: 902, permissions: ['webhooks'] },   // sous l'acteur, avec un droit qu'il n'a pas
    { cle: GRADES.sansVoir, libelle: 'Test sans voir', position: 898, permissions: ['rh-modifier'] },
    { cle: GRADES.admin, libelle: 'Test admin', position: 897, permissions: ['admin'] },
  ] });
  await chargerGrades();
  const acteur = await prisma.compte.create({ data: { discordId: D.acteur, pseudo: 'zz-test-acteur', statut: 'valide', gradeCle: GRADES.acteur } });
  await prisma.compte.create({ data: { discordId: D.sup, pseudo: 'zz-test-sup', statut: 'valide', gradeCle: GRADES.sup } });
  const fiche = (idUnique: string, gradeCle: string, extra = {}) =>
    prisma.employe.create({ data: { idUnique, idUniqueNormalise: idUnique, prenom: 'Test', nom: idUnique, gradeCle, ...extra } });
  ficheSup = (await fiche('zz-test-1', GRADES.sup)).id;
  ficheBas = (await fiche('zz-test-2', GRADES.bas)).id;
  // fiche inactive d'un grade bas reliée au compte supérieur : la réactiver lui donnerait le grade bas
  await fiche('zz-test-3', GRADES.bas, { statut: 'inactif', discordId: D.sup, dateDepart: new Date() });
  // un service ouvert à terminer (sans lui, terminerServiceDe répond 404, ce qui masquerait la règle testée)
  await prisma.service.createMany({ data: [ficheSup, ficheBas].map((employeId, i) => ({ serviceId: `zz-test-s${i}`, employeNom: 'Test', employeId, debut: new Date() })) });
  // fiche inactive dont le grade a été supprimé depuis (aucun grade de ce nom)
  await fiche('zz-test-4', 'zz-test-fantome', { statut: 'inactif', dateDepart: new Date() });
  typeId = (await prisma.typeSanction.create({ data: { nom: 'zz-test', couleur: '#aa0000' } })).id;
  sanctionSup = (await prisma.sanction.create({ data: { employeId: ficheSup, typeId, note: 'zz-test' } })).id;

  await fiche('zz-test-5', GRADES.riche);
  await fiche('zz-test-6', GRADES.riche, { statut: 'inactif', dateDepart: new Date() });
  await prisma.compte.create({ data: { discordId: D.sansVoir, pseudo: 'zz-test-sans-voir', statut: 'valide', gradeCle: GRADES.sansVoir } });

  // candidature du bot en suspens d'une personne dont le compte (grade supérieur) existe déjà : la traiter la rétrograderait
  await prisma.arriveeBot.create({ data: { ticketId: 'zz-test-ticket', discordId: D.sup, resultat: 'en_attente', accepteLe: '2026-11-01' } });
  await definirReglage('rh.grade_arrivee', GRADES.bas);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { session: unknown }).session = { compteId: Number(req.headers['x-compte'] ?? acteur.id) }; next(); });
  app.use(rh);
  app.use(services);
  srv = app.listen(0);
  url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});

after(async () => {
  srv?.close();
  await prisma.arriveeBot.deleteMany({ where: { ticketId: 'zz-test-ticket' } });
  await definirReglage('rh.grade_arrivee', '');
  await prisma.sanction.deleteMany({ where: { OR: [{ employeId: { in: [ficheSup, ficheBas] } }, { note: 'zz-test' }] } });
  await prisma.typeSanction.deleteMany({ where: { nom: 'zz-test' } });
  await prisma.service.deleteMany({ where: { employeId: { in: [ficheSup, ficheBas] } } });
  await prisma.employe.deleteMany({ where: { idUnique: { startsWith: 'zz-test' } } });
  await prisma.compte.deleteMany({ where: { discordId: { in: Object.values(D) } } });
  await prisma.grade.deleteMany({ where: { cle: { in: Object.values(GRADES) } } });
  await chargerGrades();
  await prisma.$disconnect();
});

const appeler = (methode: string, chemin: string, corps?: unknown) =>
  fetch(url + chemin, { method: methode, headers: { 'content-type': 'application/json' }, body: corps ? JSON.stringify(corps) : undefined });

test('terminer le service : refusé sur la fiche d’un grade supérieur, accepté sous le sien', async () => {
  assert.equal((await appeler('POST', `/api/rh/employes/${ficheSup}/service/terminer`)).status, 403);
  assert.equal((await prisma.service.findFirstOrThrow({ where: { employeId: ficheSup } })).fin, null, 'le service du supérieur reste ouvert');
  assert.equal((await appeler('POST', `/api/rh/employes/${ficheBas}/service/terminer`)).status, 200);
  assert.equal((await appeler('POST', '/api/rh/employes/999999999/service/terminer')).status, 404);
});

test('sanctions : ni ajout ni retrait sur la fiche d’un grade supérieur', async () => {
  assert.equal((await appeler('POST', `/api/rh/employes/${ficheSup}/sanctions`, { typeId, note: 'zz-test' })).status, 403);
  assert.equal((await appeler('DELETE', `/api/rh/employes/${ficheSup}/sanctions/${sanctionSup}`)).status, 403);
  assert.ok(await prisma.sanction.findUnique({ where: { id: sanctionSup } }), 'la sanction du supérieur existe encore');
  assert.equal((await appeler('POST', `/api/rh/employes/${ficheBas}/sanctions`, { typeId, note: 'zz-test' })).status, 201);
});

test('réactiver une fiche reliée à un compte supérieur ne change pas le grade de ce compte', async () => {
  const fiche = await prisma.employe.findFirstOrThrow({ where: { idUnique: 'zz-test-3' } });
  const r = await appeler('POST', `/api/rh/employes/${fiche.id}/reactiver`);
  assert.equal(r.status, 403);
  assert.equal((await prisma.compte.findUniqueOrThrow({ where: { discordId: D.sup } })).gradeCle, GRADES.sup);
  assert.equal((await prisma.employe.findUniqueOrThrow({ where: { id: fiche.id } })).statut, 'inactif');
});

test('réactiver une fiche dont le grade n’existe plus est refusé', async () => {
  const fiche = await prisma.employe.findFirstOrThrow({ where: { idUnique: 'zz-test-4' } });
  assert.equal((await appeler('POST', `/api/rh/employes/${fiche.id}/reactiver`)).status, 400);
  assert.equal((await prisma.employe.findUniqueOrThrow({ where: { id: fiche.id } })).statut, 'inactif');
});

test('PATCH du statut sur une fiche dont le grade n’existe plus est refusé comme /reactiver', async () => {
  const fiche = await prisma.employe.findFirstOrThrow({ where: { idUnique: 'zz-test-4' } });
  assert.equal((await appeler('PATCH', `/api/rh/employes/${fiche.id}`, { statut: 'actif' })).status, 400);
  assert.equal((await prisma.employe.findUniqueOrThrow({ where: { id: fiche.id } })).statut, 'inactif');
});

test('traiter une candidature du bot ne rétrograde pas un compte supérieur déjà relié à ce Discord', async () => {
  const a = await prisma.arriveeBot.findUniqueOrThrow({ where: { ticketId: 'zz-test-ticket' } });
  assert.equal((await appeler('POST', `/api/rh/bot/arrivees/${a.id}/traiter`)).status, 403);
  assert.equal((await prisma.compte.findUniqueOrThrow({ where: { discordId: D.sup } })).gradeCle, GRADES.sup);
  assert.equal((await prisma.arriveeBot.findUniqueOrThrow({ where: { id: a.id } })).resultat, 'en_attente');
});

test('relier ou réactiver une fiche exige de détenir les permissions de son grade, même non envoyé', async () => {
  const active = await prisma.employe.findFirstOrThrow({ where: { idUnique: 'zz-test-5' } });
  const partie = await prisma.employe.findFirstOrThrow({ where: { idUnique: 'zz-test-6' } });
  assert.equal((await appeler('PATCH', `/api/rh/employes/${active.id}`, { discordId: D.riche })).status, 403);
  assert.equal((await appeler('PATCH', `/api/rh/employes/${partie.id}`, { statut: 'actif' })).status, 403);
  assert.equal((await appeler('POST', `/api/rh/employes/${partie.id}/reactiver`)).status, 403);
  assert.equal((await prisma.employe.findUniqueOrThrow({ where: { id: active.id } })).discordId, null);
  assert.equal((await prisma.employe.findUniqueOrThrow({ where: { id: partie.id } })).statut, 'inactif');
  // ce qui ne donne le grade à personne reste permis
  assert.equal((await appeler('PATCH', `/api/rh/employes/${active.id}`, { prenom: 'Autre' })).status, 200);
});

test('Administrateur : il ne se réactive pas lui-même, ni par le bouton ni par le champ Statut', async () => {
  const { id } = await prisma.compte.create({ data: { discordId: D.admin, pseudo: 'zz-test-admin', statut: 'valide', gradeCle: GRADES.admin } });
  const fiche = await prisma.employe.create({ data: { idUnique: 'zz-test-7', idUniqueNormalise: 'zz-test-7', prenom: 'Test', nom: 'Admin', gradeCle: GRADES.bas, discordId: D.admin, statut: 'inactif', dateDepart: new Date() } });
  for (const [methode, chemin, corps] of [['POST', `/api/rh/employes/${fiche.id}/reactiver`, undefined], ['PATCH', `/api/rh/employes/${fiche.id}`, { statut: 'actif' }]] as const) {
    const r = await fetch(url + chemin, { method: methode, headers: { 'content-type': 'application/json', 'x-compte': String(id) }, body: corps && JSON.stringify(corps) });
    assert.equal(r.status, 403, `${methode} ${chemin}`);
  }
  assert.equal((await prisma.employe.findUniqueOrThrow({ where: { id: fiche.id } })).statut, 'inactif');
});

test('corriger ou ignorer une anomalie exige rh-voir avec rh-modifier', async () => {
  assert.ok(completerPermissions(['rh-modifier']).includes('rh-voir'));
  const { id } = await prisma.compte.findUniqueOrThrow({ where: { discordId: D.sansVoir } });
  for (const [methode, chemin] of [['PUT', '/api/services/999999999'], ['POST', '/api/services/999999999/ignorer']])
    assert.equal((await fetch(url + chemin, { method: methode, headers: { 'x-compte': String(id) } })).status, 403);
});

test('grade de repli : désactiver, supprimer ou délier une fiche qui ferait remonter le compte exige « comptes » et un grade sous le sien', async () => {
  const ROLE = '990000000000000190', PERSONNE = '990000000000000107', SANS = '990000000000000108';
  const cles = { haut: 'zz-test-role-haut', agent: 'zz-test-agent' };
  await prisma.grade.createMany({ data: [
    { cle: cles.haut, libelle: 'Test rôle haut', position: 896, permissions: [], roleDiscordId: ROLE },
    { cle: cles.agent, libelle: 'Test agent', position: 903, permissions: ['rh-voir', 'rh-modifier', 'rh-desactiver', 'rh-supprimer'] },
    { cle: 'zz-test-repli-bas', libelle: 'Test repli bas', position: 904, permissions: [] },
  ] });
  await chargerGrades();
  const { id } = await prisma.compte.create({ data: { discordId: SANS, pseudo: 'zz-test-sans-comptes', statut: 'valide', gradeCle: cles.agent } });
  const cible = await prisma.compte.create({ data: { discordId: PERSONNE, pseudo: 'zz-test-repli', statut: 'valide', gradeCle: 'zz-test-repli-bas', rolesDiscord: [ROLE] } });
  const fiche = await prisma.employe.create({ data: { idUnique: 'zz-test-8', idUniqueNormalise: 'zz-test-8', prenom: 'Test', nom: 'Repli', gradeCle: 'zz-test-repli-bas', discordId: PERSONNE } });
  const essais = [['POST', `/api/rh/employes/${fiche.id}/desactiver`, {}], ['PATCH', `/api/rh/employes/${fiche.id}`, { discordId: '' }], ['PATCH', `/api/rh/employes/${fiche.id}`, { statut: 'inactif' }], ['DELETE', `/api/rh/employes/${fiche.id}`, undefined]] as const;
  try {
    // le repli qui fait seulement perdre le grade (aucun rôle Discord) ne demande rien
    const parti = await prisma.compte.create({ data: { discordId: '990000000000000191', pseudo: 'zz-test-depart', statut: 'valide', gradeCle: 'zz-test-repli-bas' } });
    const sienne = await prisma.employe.create({ data: { idUnique: 'zz-test-9', idUniqueNormalise: 'zz-test-9', prenom: 'Test', nom: 'Depart', gradeCle: 'zz-test-repli-bas', discordId: parti.discordId } });
    assert.equal((await fetch(url + `/api/rh/employes/${sienne.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ discordId: '' }) })).status, 200);
    // sans « comptes », puis avec mais le rôle Discord mène au-dessus de l'acteur
    for (const compte of [String(id), undefined]) {
      for (const [methode, chemin, corps] of essais) {
        if (!compte && methode === 'DELETE') continue;   // l'acteur n'a pas rh-supprimer
        if (!compte && chemin.endsWith('desactiver')) continue;   // ni rh-desactiver
        const r = await fetch(url + chemin, { method: methode, headers: { 'content-type': 'application/json', ...(compte && { 'x-compte': compte }) }, body: corps && JSON.stringify(corps) });
        if (!compte && (corps as { statut?: string } | undefined)?.statut) continue;   // statut : refusé faute de rh-desactiver
        assert.equal(r.status, 409, `${methode} ${chemin} ${compte ?? 'acteur'}`);
      }
    }
    assert.equal((await prisma.compte.findUniqueOrThrow({ where: { id: cible.id } })).gradeCle, 'zz-test-repli-bas');
    const apres = await prisma.employe.findUniqueOrThrow({ where: { id: fiche.id } });
    assert.deepEqual([apres.statut, apres.discordId], ['actif', PERSONNE]);
    // sans rôle plus haut, rien ne change : le départ reste permis sans « comptes »
    await prisma.compte.update({ where: { id: cible.id }, data: { gradeCle: null, rolesDiscord: [] } });
    const r = await fetch(`${url}/api/rh/employes/${fiche.id}/desactiver`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-compte': String(id) }, body: '{}' });
    assert.equal(r.status, 200);
  } finally {
    const fiches = await prisma.employe.findMany({ where: { idUnique: { in: ['zz-test-8', 'zz-test-9'] } }, select: { id: true } });
    await prisma.historiqueEmploye.deleteMany({ where: { employeId: { in: fiches.map(f => f.id) } } });
    await prisma.employe.deleteMany({ where: { idUnique: { in: ['zz-test-8', 'zz-test-9'] } } });
    await prisma.compte.deleteMany({ where: { discordId: { in: [PERSONNE, SANS, '990000000000000191'] } } });
    await prisma.grade.deleteMany({ where: { cle: { in: [...Object.values(cles), 'zz-test-repli-bas'] } } });
    await chargerGrades();
  }
});

