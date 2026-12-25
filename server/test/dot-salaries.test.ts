// ENTREPRISE — tableau des salariés d'une semaine de la DOT (dot.ts, salariesDot), sur la base réelle : un employé
// parti pendant ou après la semaine y figure encore (sa paie ne se perd pas), pas celui arrivé après sa fin ni celui
// parti avant son début. Lignes de test préfixées « zz-test », retirées à la fin.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les modules dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { definirReglage, reglage } from '../src/socle/reglages.js';
import { CLE_SOLDE_BANCAIRE, ecrireSemaine, resumeDot, salariesDot, salariesDotEnCours, salariesDotPartage, semaineCourante } from '../src/entreprise/dot.js';
import { caBrutReleve, montantReleve } from '../src/entreprise/stats/releve.js';
import { servicesEnSuspensSemaine } from '../src/entreprise/services.js';

const SEMAINE = '2026-11-02';   // lundi, semaine du 2 au 8 novembre
const jour = (iso: string) => new Date(`${iso}T00:00:00Z`);
const fiches = [
  { cle: 'actif', statut: 'actif', arrivee: '2026-01-05', depart: null },
  { cle: 'parti-pendant', statut: 'inactif', arrivee: '2026-01-05', depart: '2026-11-05' },
  { cle: 'parti-apres', statut: 'inactif', arrivee: '2026-01-05', depart: '2026-11-20' },
  { cle: 'parti-avant', statut: 'inactif', arrivee: '2026-01-05', depart: '2026-10-20' },
  { cle: 'arrive-apres', statut: 'actif', arrivee: '2026-11-10', depart: null },
  // les deux dimanches et le lundi qui bordent la semaine
  { cle: 'arrive-dimanche', statut: 'actif', arrivee: '2026-11-08', depart: null },
  { cle: 'arrive-lundi-suivant', statut: 'actif', arrivee: '2026-11-09', depart: null },
  { cle: 'parti-lundi', statut: 'inactif', arrivee: '2026-01-05', depart: '2026-11-02' },
  { cle: 'parti-dimanche-avant', statut: 'inactif', arrivee: '2026-01-05', depart: '2026-11-01' },
];

before(async () => {
  for (const f of fiches) await prisma.employe.create({ data: { idUnique: `zz-test-${f.cle}`, idUniqueNormalise: `zz-test-${f.cle}`, prenom: 'Test', nom: f.cle, gradeCle: 'zz-test',
    statut: f.statut, dateArrivee: jour(f.arrivee), dateDepart: f.depart ? jour(f.depart) : null } });
});
after(async () => {
  await prisma.service.deleteMany({ where: { serviceId: { startsWith: 'zz-test-' } } });
  await prisma.employe.deleteMany({ where: { idUnique: { startsWith: 'zz-test-' } } });
  await prisma.$disconnect();
});

test('salariesDot : actifs et partis pendant ou après la semaine, pas les arrivés après ni les partis avant', async () => {
  const noms = new Set((await salariesDot(SEMAINE)).agents.map(a => a.nom));
  const presents = (cle: string) => noms.has(`Test ${cle}`);
  assert.deepEqual(
    fiches.map(f => [f.cle, presents(f.cle)]),
    [['actif', true], ['parti-pendant', true], ['parti-apres', true], ['parti-avant', false], ['arrive-apres', false],
      ['arrive-dimanche', true], ['arrive-lundi-suivant', false], ['parti-lundi', true], ['parti-dimanche-avant', false]],
  );
});

test('servicesEnSuspensSemaine : ouverts et en anomalie de la semaine, d’une fiche, hors des autres semaines', async () => {
  const fiche = await prisma.employe.findFirstOrThrow({ where: { idUnique: 'zz-test-actif' } });
  const dans = new Date('2026-11-04T10:00:00Z'), hors = new Date('2026-11-12T10:00:00Z');
  await prisma.service.createMany({ data: [
    { serviceId: 'zz-test-ouvert', employeNom: 'x', employeId: fiche.id, debut: dans },                                          // compte : ouvert
    { serviceId: 'zz-test-anomalie', employeNom: 'x', employeId: fiche.id, debut: dans, fin: new Date('2026-11-04T12:00:00Z'), anomalie: 'cloture_auto' },   // compte : anomalie
    { serviceId: 'zz-test-normal', employeNom: 'x', employeId: fiche.id, debut: dans, fin: new Date('2026-11-04T12:00:00Z') },   // terminé et sain : non
    { serviceId: 'zz-test-autre-semaine', employeNom: 'x', employeId: fiche.id, debut: hors },                                  // une autre semaine : non
    { serviceId: 'zz-test-sans-fiche', employeNom: 'x', employeId: null, debut: dans },                                          // sans fiche : non
  ] });
  assert.deepEqual(await servicesEnSuspensSemaine(SEMAINE), { ouverts: 1, anomalies: 1 });
});

test('salariesDotPartage : les ouvertures simultanées d’une même semaine partagent un seul calcul', async () => {
  const a = salariesDotPartage(SEMAINE), b = salariesDotPartage(SEMAINE);
  assert.equal(a, b);
  assert.ok((await a).agents.some(x => x.nom === 'Test actif'));
  assert.notEqual(salariesDotPartage('2026-10-26'), a, 'une autre semaine a son propre calcul');
});

test('salariesDotEnCours : un calcul en cours est repris, jamais après sa fin ni après une saisie', async () => {
  const a = salariesDotEnCours(SEMAINE);
  assert.equal(salariesDotEnCours(SEMAINE), a);
  await a;
  const b = salariesDotEnCours(SEMAINE);
  assert.notEqual(b, a, 'un résultat fini ne se garde pas');
  await ecrireSemaine(semaineCourante(), async () => {});
  const c = salariesDotEnCours(SEMAINE);
  assert.notEqual(c, b, 'une saisie oublie le calcul en cours');
  await Promise.all([b, c]);
});

test('CA brut : somme des lignes arrondies, comme le CA total réalisé de chaque salarié', () => {
  const lignes = [['A', '10,50'], ['B', '10,50'], ['C', '10,50']];
  assert.equal(caBrutReleve(['Nom', 'Total entreprise'], lignes), lignes.reduce((s, l) => s + Math.round(montantReleve(l[1])), 0));   // 33, pas 32
});

test('sous la première tranche : 0 $ d’impôt, sans taxe de richesse', async () => {
  const semaine = '2020-03-02', avant = reglage(CLE_SOLDE_BANCAIRE) ?? '';
  const ecriture = await prisma.ecritureDot.create({ data: { semaine: jour(semaine), type: 'recette', dateEcriture: '02/03/2020', justificatif: 'zz-test', montant: 99 } });
  try {
    await definirReglage(CLE_SOLDE_BANCAIRE, '5000000');
    const r = await resumeDot(semaine, { agents: [], tabletteTrouvee: false });
    assert.deepEqual([r.beneficeImposable, r.tauxImposition, r.tauxRichesse, r.montantImpots], [99, 0, 0, 0]);
  } finally {
    await prisma.ecritureDot.delete({ where: { id: ecriture.id } });
    await definirReglage(CLE_SOLDE_BANCAIRE, avant);
  }
});
