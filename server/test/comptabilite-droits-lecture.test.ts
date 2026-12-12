// ENTREPRISE — lecture et écriture séparées en comptabilité (factures, contrats, DOT, paie), avec les vraies clés du site,
// de bout en bout (base réelle, serveur Express éphémère) : un compte qui n'a que « consulter » lit mais ne modifie rien ;
// sans aucune des deux, rien ; chaque « agir » entraîne son « voir ». Lignes préfixées « zz-test », retirées à la fin.
import nodeTest, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { moduleActif } from '../src/socle/site.js';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerGrades, completerPermissions } from '../src/socle/droits.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { entreprise } from '../src/entreprise/index.js';
import { debutSemaineParis, jourDeSemaineParis, versDate } from '../src/entreprise/texte.js';
import { compta, retirerLigneReleve } from '../src/entreprise/routes/compta.js';
import { contrats } from '../src/entreprise/routes/contrats.js';
import { paie } from '../src/entreprise/routes/paie.js';

// un site qui éteint un de ces modules (site.json) n’a pas ces routes : tests sautés
const test = moduleActif('facturation') && moduleActif('contrats') && moduleActif('dot') ? nodeTest : nodeTest.skip;

const LECTEUR = ['factures-voir', 'contrats-voir', 'compta-voir', 'paie-voir'];
const PROFILS = {
  lecteur: { cle: 'zz-test-cl', position: 940, permissions: LECTEUR },
  gestionnaire: { cle: 'zz-test-cg', position: 941, permissions: [...LECTEUR, 'factures', 'contrats', 'compta', 'paie'] },
  aucun: { cle: 'zz-test-ca', position: 942, permissions: [] as string[] },
  // devis et catalogue ont leurs propres permissions, indépendantes de « factures »
  devis: { cle: 'zz-test-cd', position: 943, permissions: ['devis-voir', 'devis'] },
  catalogue: { cle: 'zz-test-cc', position: 944, permissions: ['catalogue'] },
};
const D = { lecteur: '990000000000000601', gestionnaire: '990000000000000602', aucun: '990000000000000603', devis: '990000000000000604', catalogue: '990000000000000605' } as const;
let srv: ReturnType<ReturnType<typeof express>['listen']>, url = '';
const ids: Record<string, number> = {};

before(async () => {
  declarerParametres(entreprise.parametres);   // comme au démarrage : les routes lisent des paramètres du site
  // restes d'un essai interrompu : sinon la création ci-dessous échouerait
  await prisma.compte.deleteMany({ where: { discordId: { in: Object.values(D) } } });
  await prisma.grade.deleteMany({ where: { cle: { in: Object.values(PROFILS).map(g => g.cle) } } });
  await prisma.grade.createMany({ data: Object.values(PROFILS).map(g => ({ cle: g.cle, libelle: g.cle, position: g.position, permissions: g.permissions })) });
  await chargerGrades();
  for (const nom of Object.keys(D) as (keyof typeof D)[])
    ids[nom] = (await prisma.compte.create({ data: { discordId: D[nom], pseudo: `zz-test-${nom}`, statut: 'valide', gradeCle: PROFILS[nom].cle } })).id;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { session: unknown }).session = { compteId: ids[String(req.get('x-profil'))] }; next(); });
  app.use(compta); app.use(contrats); app.use(paie);
  srv = app.listen(0);
  url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
after(async () => {
  srv?.close();
  await prisma.compte.deleteMany({ where: { discordId: { in: Object.values(D) } } });
  await prisma.grade.deleteMany({ where: { cle: { in: Object.values(PROFILS).map(g => g.cle) } } });
  await chargerGrades();
  await prisma.$disconnect();
});

const appeler = (profil: string, methode: string, chemin: string, corps?: unknown) =>
  fetch(url + chemin, { method: methode, headers: { 'content-type': 'application/json', 'x-profil': profil }, body: corps ? JSON.stringify(corps) : undefined });

// une lecture par domaine, et des écritures dont seule la garde de permission est testée. Un test ne modifie jamais de
// vraies données : pour le profil qui PEUT écrire, on n'envoie que des corps invalides (refusés après la garde) ;
// verrouiller et publier, qui réussiraient sur la semaine en cours, ne sont essayés que par des profils refusés.
const LECTURES = ['/api/compta/factures', '/api/contrats', '/api/compta/tablettes', '/api/compta/dot/resume', '/api/compta/dot/salaries', '/api/compta/dot/graphique', '/api/compta/dot/bareme', '/api/compta/dot/ecritures', '/api/paie/grades', '/api/paie/employes'];
const ECRITURES_SURES: [string, string, unknown][] = [
  ['POST', '/api/compta/factures', {}], ['POST', '/api/contrats', {}], ['POST', '/api/compta/tablettes', { colonnes: [], lignes: [] }],
  ['POST', '/api/compta/dot/ecritures', { type: 'invalide' }], ['PUT', '/api/paie/grades/zz-inexistant/salaire', {}],
];
const ECRITURES_REELLES: [string, string, unknown][] = [['POST', '/api/compta/dot/verrouiller', {}], ['POST', '/api/compta/dot/publier', {}], ['PUT', '/api/compta/dot/solde-bancaire', { montant: 1 }]];

test('chaque permission « agir » entraîne sa permission « voir »', () => {
  for (const cle of ['factures', 'devis', 'contrats', 'compta', 'paie']) assert.ok(completerPermissions([cle]).includes(`${cle}-voir`), cle);
});

test('consulter permet de lire, jamais d’écrire', async () => {
  for (const chemin of LECTURES) assert.equal((await appeler('lecteur', 'GET', chemin)).status, 200, `lecture ${chemin}`);   // 200 : ni refus ni erreur serveur déguisée
  for (const [methode, chemin, corps] of [...ECRITURES_SURES, ...ECRITURES_REELLES]) assert.equal((await appeler('lecteur', methode, chemin, corps)).status, 403, `écriture ${methode} ${chemin}`);
});

test('gérer permet d’écrire (la garde de permission ne bloque plus)', async () => {
  for (const [methode, chemin, corps] of ECRITURES_SURES) assert.notEqual((await appeler('gestionnaire', methode, chemin, corps)).status, 403, `écriture ${methode} ${chemin}`);
});

test('sans permission, ni lecture ni écriture', async () => {
  for (const chemin of LECTURES) assert.equal((await appeler('aucun', 'GET', chemin)).status, 403, `lecture ${chemin}`);
  for (const [methode, chemin, corps] of [...ECRITURES_SURES, ...ECRITURES_REELLES]) assert.equal((await appeler('aucun', methode, chemin, corps)).status, 403, `écriture ${methode} ${chemin}`);
});

test('devis : leur propre lecture et leur propre gestion, sans les factures', async () => {
  const natures = async (profil: string) => ((await (await appeler(profil, 'GET', '/api/compta/factures')).json()) as { factures: { nature: string }[] }).factures.map(f => f.nature);
  assert.ok((await natures('devis')).every(n => n === 'devis'), 'qui ne voit que les devis ne reçoit aucune facture');
  assert.ok((await natures('lecteur')).every(n => n === 'facture'), 'qui ne voit que les factures ne reçoit aucun devis');
  // la garde de nature passe avant la validation : corps vide, seul le droit décide
  assert.notEqual((await appeler('devis', 'POST', '/api/compta/factures', { nature: 'devis' })).status, 403);
  assert.equal((await appeler('devis', 'POST', '/api/compta/factures', {})).status, 403);
  assert.equal((await appeler('gestionnaire', 'POST', '/api/compta/factures', { nature: 'devis' })).status, 403);
  // transformer crée une facture : « devis » seul ne suffit pas, « factures » seul non plus
  assert.equal((await appeler('devis', 'POST', '/api/compta/factures/0/transformer')).status, 403);
  assert.equal((await appeler('gestionnaire', 'POST', '/api/compta/factures/0/transformer')).status, 403);
  assert.equal((await appeler('catalogue', 'GET', '/api/compta/factures')).status, 403);
});

test('catalogue : lu par qui saisit une facture ou un devis, tenu par « catalogue » seulement', async () => {
  for (const profil of ['gestionnaire', 'devis', 'catalogue']) assert.equal((await appeler(profil, 'GET', '/api/compta/catalogue')).status, 200, profil);
  assert.equal((await appeler('lecteur', 'GET', '/api/compta/catalogue')).status, 403);
  assert.notEqual((await appeler('catalogue', 'POST', '/api/compta/catalogue', {})).status, 403);   // corps vide : refusé après la garde
  for (const profil of ['gestionnaire', 'devis']) assert.equal((await appeler(profil, 'POST', '/api/compta/catalogue', {})).status, 403, profil);
});

test('prime ou « Payé » d’une fiche sans ID Discord : refusé hors propriétaire (auto-attribution indétectable)', async () => {
  const e = await prisma.employe.create({ data: { idUnique: 'zz-test-sans-discord', idUniqueNormalise: 'zz-test-sans-discord', prenom: 'Sans', nom: 'Discord', gradeCle: PROFILS.aucun.cle } });
  try {
    for (const [chemin, corps] of [[`/api/compta/dot/salaries/${e.id}/prime`, { montant: 5 }], [`/api/compta/dot/salaries/${e.id}/paye`, { paye: true }]]) {
      const r = await appeler('gestionnaire', 'PUT', chemin, corps);
      assert.equal(r.status, 409, chemin);
      assert.equal(((await r.json()) as { error: string }).error, 'Reliez d’abord la fiche à son compte Discord.');
    }
  } finally { await prisma.employe.delete({ where: { id: e.id } }); }
});

test('prime ou « Payé » : refusé sur la fiche d’un grade égal ou supérieur, permis sous le sien', async () => {
  const fiche = (cle: string, n: number) => prisma.employe.create({ data: { idUnique: `zz-test-hier-${n}`, idUniqueNormalise: `zz-test-hier-${n}`, prenom: 'Hier', nom: String(n), gradeCle: cle, discordId: `99000000000000070${n}` } });
  const [sup, egal, sous] = [await fiche(PROFILS.lecteur.cle, 1), await fiche(PROFILS.gestionnaire.cle, 2), await fiche(PROFILS.aucun.cle, 3)];
  try {
    for (const e of [sup, egal]) for (const [chemin, corps] of [[`/api/compta/dot/salaries/${e.id}/prime`, { montant: 5 }], [`/api/compta/dot/salaries/${e.id}/paye`, { paye: true }]])
      assert.equal((await appeler('gestionnaire', 'PUT', chemin, corps)).status, 403, chemin);
    // sous le grade : la garde passe, la prime invalide est refusée ensuite (400) sans rien écrire
    assert.equal((await appeler('gestionnaire', 'PUT', `/api/compta/dot/salaries/${sous.id}/prime`, { montant: -1 })).status, 400);
  } finally { await prisma.employe.deleteMany({ where: { id: { in: [sup.id, egal.id, sous.id] } } }); }
});

test('retirerLigneReleve : le nom se compare à la colonne du NOM, pas à la première ; relevé changé : refus', () => {
  const colonnes = ['Rang', 'Nom', 'Total entreprise'], lignes = [['1', 'Anna Roy', '100'], ['2', 'Luc Pin', '50']];
  assert.deepEqual(retirerLigneReleve(colonnes, lignes, 0, 'Anna Roy'), [lignes[1]]);
  assert.throws(() => retirerLigneReleve(colonnes, lignes, 0, '1'), /a changé/);   // l'ancien garde-fou comparait la colonne 0
  assert.throws(() => retirerLigneReleve(colonnes, lignes, 1, 'Anna Roy'), /a changé/);   // deux retraits simultanés : l'index a glissé
  assert.throws(() => retirerLigneReleve(colonnes, lignes, 5, null), /introuvable/);
  assert.deepEqual(retirerLigneReleve(['Prénom', 'X'], [['a', '1'], ['b', '2']], 1, 'b'), [['a', '1']]);   // sans colonne de nom : la première
});

test('avoir : refusé quand la semaine d’aujourd’hui est verrouillée, accepté sinon', async () => {
  const lundi = jourDeSemaineParis(debutSemaineParis());
  if (await prisma.declarationDot.findUnique({ where: { semaine: versDate(lundi) } })) return;   // vraie semaine déjà figée : pas touchée
  const f = await prisma.facture.create({ data: { source: 'manuel', clientNom: 'zz-test avoir', sousTotal: 100, total: 100, statutPaiement: 'PAYEE' } });
  await prisma.declarationDot.create({ data: { semaine: versDate(lundi), statut: 'auto', resume: {}, salaries: [], ecritures: [] } });
  try {
    assert.equal((await appeler('gestionnaire', 'POST', `/api/compta/factures/${f.id}/avoir`, {})).status, 409);
    assert.equal(await prisma.facture.count({ where: { avoirDeId: f.id } }), 0);
  } finally {
    await prisma.declarationDot.deleteMany({ where: { semaine: versDate(lundi) } });
    await prisma.facture.deleteMany({ where: { clientNom: 'zz-test avoir' } });
  }
});

test('aucune donnée réelle n’a été écrite par ces essais', async () => {
  const comptes = (await prisma.compte.findMany({ where: { discordId: { in: Object.values(D) } }, select: { id: true } })).map(c => c.id);
  assert.equal(await prisma.facture.count({ where: { compteId: { in: comptes } } }), 0);
  assert.equal(await prisma.contrat.count({ where: { compteId: { in: comptes } } }), 0);
  assert.equal(await prisma.importCompta.count({ where: { compteId: { in: comptes } } }), 0);
  assert.equal(await prisma.ecritureDot.count({ where: { compteId: { in: comptes } } }), 0);
  assert.equal(await prisma.declarationDot.count({ where: { compteId: { in: comptes } } }), 0);
});
