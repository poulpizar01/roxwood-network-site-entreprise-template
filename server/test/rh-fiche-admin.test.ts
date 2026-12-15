// ENTREPRISE — un Administrateur crée et modifie sa propre fiche (identité, grade jamais au-dessus du sien) ; tout le
// reste de sa fiche (départ, suppression, sanctions, service) et les autres comptes restent sous la règle stricte.
// Base réelle, serveur Express éphémère, lignes préfixées « zz-test ».
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { prisma } from '../src/socle/db.js';
import { chargerGrades } from '../src/socle/droits.js';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { rh } from '../src/entreprise/routes/rh.js';

const G = { haut: 'zz-test-fa-haut', admin: 'zz-test-fa-adm', bas: 'zz-test-fa-bas', rh: 'zz-test-fa-rh' };
const D = { admin: '990000000000000201', rh: '990000000000000202' };
const ID = { admin: '9900021', rh: '9900022' };
const compte: Record<string, number> = {};
let srv: ReturnType<ReturnType<typeof express>['listen']>, url = '';
let typeId = 0;

before(async () => {
  await prisma.grade.createMany({ data: [
    { cle: G.haut, libelle: 'Haut', position: 880, permissions: [] },
    { cle: G.admin, libelle: 'Admin', position: 890, permissions: ['admin'] },
    { cle: G.bas, libelle: 'Bas', position: 891, permissions: [] },
    { cle: G.rh, libelle: 'RH', position: 892, permissions: ['rh-voir', 'rh-creer', 'rh-modifier', 'rh-desactiver', 'rh-sanctionner'] },
  ] });
  await chargerGrades();
  compte.admin = (await prisma.compte.create({ data: { discordId: D.admin, pseudo: 'zz-test-adm', statut: 'valide', gradeCle: G.admin } })).id;
  compte.rh = (await prisma.compte.create({ data: { discordId: D.rh, pseudo: 'zz-test-rh', statut: 'valide', gradeCle: G.rh } })).id;
  typeId = (await prisma.typeSanction.create({ data: { nom: 'zz-test-fa', couleur: '#aa0000' } })).id;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { session: unknown }).session = { compteId: compte[String(req.headers['x-profil'])] }; next(); });
  app.use(rh);
  srv = app.listen(0);
  url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});

after(async () => {
  srv?.close();
  await prisma.sanction.deleteMany({ where: { note: 'zz-test-fa' } });
  await prisma.typeSanction.deleteMany({ where: { nom: 'zz-test-fa' } });
  await prisma.employe.deleteMany({ where: { idUnique: { in: Object.values(ID) } } });
  await prisma.compte.deleteMany({ where: { discordId: { in: Object.values(D) } } });
  await prisma.grade.deleteMany({ where: { cle: { in: Object.values(G) } } });
  await chargerGrades();
  await prisma.$disconnect();
});

const appeler = (profil: string, methode: string, chemin: string, corps?: unknown) =>
  fetch(url + chemin, { method: methode, headers: { 'content-type': 'application/json', 'x-profil': profil }, body: corps ? JSON.stringify(corps) : undefined });
const fiche = (profil: 'admin' | 'rh', grade: string) => ({ prenom: 'Zz', nom: 'Test', idUnique: ID[profil], grade, discordId: D[profil], dateArrivee: '2026-01-05' });
const lire = (profil: 'admin' | 'rh') => prisma.employe.findFirstOrThrow({ where: { idUnique: ID[profil] } });

test('sans la permission Administrateur, on ne crée pas sa propre fiche', async () => {
  assert.equal((await appeler('rh', 'POST', '/api/rh/employes', fiche('rh', G.bas))).status, 403);
});

// le grade de la fiche active devient celui du compte (gradesImposes) : créer sa fiche à son propre grade garde ses droits
test('Administrateur : sa fiche se crée avec son ID Discord, à son grade ou en dessous, jamais au-dessus', async () => {
  assert.equal((await appeler('admin', 'POST', '/api/rh/employes', fiche('admin', G.haut))).status, 403);
  const cree = await appeler("admin", "POST", "/api/rh/employes", fiche("admin", G.admin));
  assert.equal(cree.status, 201, await cree.clone().text());
  assert.equal((await lire("admin")).gradeCle, G.admin);
});

test('Administrateur : modifie l’identité de sa fiche, garde son grade, ne monte pas au-dessus', async () => {
  const f = await lire('admin');
  const r = await appeler('admin', 'PATCH', `/api/rh/employes/${f.id}`, { prenom: 'Corrigé', grade: G.admin });
  assert.equal(r.status, 200, await r.clone().text());
  const apres = await lire('admin');
  assert.equal(apres.prenom, 'Corrigé');
  assert.equal(apres.gradeCle, G.admin);
  assert.equal((await appeler('admin', 'PATCH', `/api/rh/employes/${f.id}`, { grade: G.haut })).status, 403);
  assert.equal((await lire('admin')).gradeCle, G.admin);
});

test('Administrateur : ni départ, ni suppression, ni sanction, ni changement de son ID Discord sur sa propre fiche', async () => {
  const f = await lire('admin');
  assert.equal((await appeler('admin', 'PATCH', `/api/rh/employes/${f.id}`, { statut: 'inactif' })).status, 403);
  assert.equal((await appeler('admin', 'POST', `/api/rh/employes/${f.id}/desactiver`)).status, 403);
  assert.equal((await appeler('admin', 'DELETE', `/api/rh/employes/${f.id}`)).status, 403);
  assert.equal((await appeler('admin', 'POST', `/api/rh/employes/${f.id}/sanctions`, { typeId, note: 'zz-test-fa' })).status, 403);
  assert.equal((await appeler('admin', 'PATCH', `/api/rh/employes/${f.id}`, { discordId: '990000000000000299' })).status, 403);
  assert.equal((await lire('admin')).statut, 'actif');
});

test('la fiche détaillée dit qu’elle est la sienne ; un autre profil RH ne reçoit pas ce drapeau', async () => {
  const f = await lire('admin');
  const rep = await appeler('admin', 'GET', `/api/rh/employes/${f.id}`);
  assert.equal(rep.status, 200, await rep.clone().text());
  const moi = await rep.json() as { propreFicheAdmin: boolean; modifiable: boolean };
  assert.deepEqual([moi.propreFicheAdmin, moi.modifiable], [true, true]);
  const autre = await (await appeler('rh', 'GET', `/api/rh/employes/${f.id}`)).json() as { propreFicheAdmin: boolean };
  assert.equal(autre.propreFicheAdmin, false);
});

test('Administrateur : se baisser de grade est permis, et le compte suit la fiche (plus de droits Administrateur ensuite)', async () => {
  const f = await lire('admin');
  assert.equal((await appeler('admin', 'PATCH', `/api/rh/employes/${f.id}`, { grade: G.bas })).status, 200);
  assert.equal((await prisma.compte.findUniqueOrThrow({ where: { id: compte.admin } })).gradeCle, G.bas);
  assert.equal((await appeler('admin', 'PATCH', `/api/rh/employes/${f.id}`, { grade: G.admin })).status, 403, 'plus Administrateur : il ne se remonte pas');
});
