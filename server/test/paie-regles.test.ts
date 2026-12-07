// ENTREPRISE — règles de la paie (paie.ts, dot.ts salariesDot) : bornes des paliers, palier le plus haut atteint, quota
// lié à un palier, paie à l'heure, grade ACTUEL tant que la semaine n'est pas verrouillée, prime hors du salaire.
// Base réelle : grades « zz-test-p* », fiche « zz-test-paie-r », palier de seuil 987 654 (aucun vrai palier si haut),
// semaine du 10 juin 2024 (aucun autre test ne la verrouille). Tout est retiré à la fin.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les modules dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerGrades } from '../src/socle/droits.js';
import { construireEtVerrouiller, salariesDot } from '../src/entreprise/dot.js';
import { calculerPaie, definirPaliersCommuns, definirQuotaGrade, normaliserPaliers, paliersCommuns, primeDePalier } from '../src/entreprise/paie.js';
import { Refus } from '../src/entreprise/refus.js';

const P = [{ seuil: 10, prime: 50 }, { seuil: 20, prime: 120 }, { seuil: 30, prime: 200 }];
const refus = (statut: number) => (e: unknown) => e instanceof Refus && e.status === statut;

// ---------- fonctions pures ----------

test('un palier se déclenche au seuil exact, pas un en dessous ; au-dessus du dernier, le dernier', () => {
  for (const [valeur, attendu] of [[9, 0], [10, 50], [11, 50], [19, 50], [20, 120], [29, 120], [30, 200], [31, 200], [2_147_483_647, 200]] as const) {
    assert.equal(primeDePalier(P, valeur), attendu, `valeur ${valeur}`);
  }
});

test('une activité nulle ou négative (avoir plus gros que le facturé) ne touche aucune prime', () => {
  assert.equal(primeDePalier(P, 0), 0);
  assert.equal(primeDePalier(P, -500), 0);
  assert.equal(primeDePalier([{ seuil: 0, prime: 0 }, ...P], -1), 0);
});

test('la prime ne dépend pas de l’ordre des paliers reçus', () => {
  assert.equal(primeDePalier([...P].reverse(), 25), 120);
});

// ENTREPRISE.md, Paie : « seul le palier le plus haut atteint compte » — sa prime, même si un palier plus bas en versait une
// plus grosse (normaliserPaliers accepte des primes qui ne croissent pas avec le seuil).
test('le palier le plus haut atteint fixe la prime, même si un palier plus bas en verse une plus grosse', () => {
  assert.equal(primeDePalier([{ seuil: 20, prime: 100 }, { seuil: 30, prime: 50 }], 35), 50);
});

test('prime run et prime facture s’additionnent, et une seule peut être atteinte', () => {
  const base = { salaireFixe: 0, salaireActif: true, paliersRun: P, paliersFacture: P };
  assert.deepEqual(calculerPaie({ ...base, runs: 30, factures: 9 }), { salaireBase: 0, primeRun: 200, primeFacture: 0, total: 200 });
  assert.deepEqual(calculerPaie({ ...base, runs: 0, factures: 10 }), { salaireBase: 0, primeRun: 0, primeFacture: 50, total: 50 });
  assert.equal(calculerPaie({ ...base, salaireFixe: 1000, runs: 20, factures: 30 }).total, 1320);
});

test('un palier de seuil 0 avec une prime est refusé, même saisi « 0,4 » (arrondi à 0)', () => {
  assert.throws(() => normaliserPaliers([{ seuil: '0.4', prime: 10 }]), Refus);
  assert.throws(() => normaliserPaliers([{ seuil: 0.4, prime: 10 }]), Refus);
  assert.deepEqual(normaliserPaliers([{ seuil: 0, prime: 0.4 }]), [{ seuil: 0, prime: 0 }], 'prime arrondie à 0 : un simple quota');
});

test('un seuil ou une prime négatifs, ou au-delà d’un million, sont refusés', () => {
  for (const p of [{ seuil: -1, prime: 0 }, { seuil: 1, prime: -1 }, { seuil: 1_000_001, prime: 0 }, { seuil: 1, prime: 1_000_001 }]) {
    assert.throws(() => normaliserPaliers([p]), Refus, JSON.stringify(p));
  }
  assert.deepEqual(normaliserPaliers([{ seuil: 1_000_000, prime: 1_000_000 }]), [{ seuil: 1_000_000, prime: 1_000_000 }]);
});

// ---------- base réelle ----------
const G_HAUT = 'zz-test-ph', G_BAS = 'zz-test-pb', G_SANS = 'zz-test-ps', SEUIL = 987_654;
const SEMAINE = '2024-06-10', SEMAINE_FIGEE = '2024-06-17';
let employeId = 0;
// definirPaliersCommuns réussi (essai de course) réécrit ce réglage réel : remis tel quel à la fin
let primesVitrine: { cle: string; valeur: string } | null = null;

async function nettoyer() {
  await prisma.declarationDot.deleteMany({ where: { semaine: { in: [new Date(`${SEMAINE_FIGEE}T00:00:00Z`)] } } });
  const ids = (await prisma.employe.findMany({ where: { idUnique: 'zz-test-paie-r' }, select: { id: true } })).map(e => e.id);
  await prisma.primeEmployeSemaine.deleteMany({ where: { employeId: { in: ids } } });
  await prisma.service.deleteMany({ where: { serviceId: { startsWith: 'zz-test-paie-' } } });
  await prisma.employe.deleteMany({ where: { idUnique: 'zz-test-paie-r' } });
  await prisma.runsQuotaGrade.deleteMany({ where: { gradeCle: { in: [G_HAUT, G_BAS, G_SANS] } } });
  await prisma.remunerationGrade.deleteMany({ where: { gradeCle: { in: [G_HAUT, G_BAS, G_SANS] } } });
  await prisma.palierPrime.deleteMany({ where: { seuil: SEUIL } });
  await prisma.grade.deleteMany({ where: { cle: { in: [G_HAUT, G_BAS, G_SANS] } } });
}

before(async () => {
  primesVitrine = await prisma.reglage.findUnique({ where: { cle: 'paie.primes_vitrine' } });
  await nettoyer();
  await prisma.grade.createMany({ data: [
    { cle: G_HAUT, libelle: 'Test paie haut', position: 980 }, { cle: G_BAS, libelle: 'Test paie bas', position: 981 }, { cle: G_SANS, libelle: 'Test paie sans', position: 982 },
  ] });
  await chargerGrades();
  await prisma.remunerationGrade.createMany({ data: [
    { gradeCle: G_HAUT, salaireFixe: 2000, salaireActif: true, tauxHoraire: 0 },
    { gradeCle: G_BAS, salaireFixe: 1000, salaireActif: true, tauxHoraire: 60 },
  ] });
  employeId = (await prisma.employe.create({ data: { idUnique: 'zz-test-paie-r', idUniqueNormalise: 'zz-test-paie-r', prenom: 'Zz', nom: 'Paie-Regles', gradeCle: G_BAS, dateArrivee: new Date('2024-01-01T00:00:00Z') } })).id;
  // 90 minutes de service comptées en paie dans chacune des deux semaines (aucune anomalie)
  await prisma.service.createMany({ data: [
    { serviceId: 'zz-test-paie-1', employeId, debut: new Date('2024-06-11T10:00:00Z'), fin: new Date('2024-06-11T11:30:00Z') },
    { serviceId: 'zz-test-paie-2', employeId, debut: new Date('2024-06-18T10:00:00Z'), fin: new Date('2024-06-18T11:30:00Z') },
  ] });
});
after(async () => {
  await nettoyer();
  if (primesVitrine) await prisma.reglage.upsert({ where: { cle: primesVitrine.cle }, create: primesVitrine, update: { valeur: primesVitrine.valeur } });
  else await prisma.reglage.deleteMany({ where: { cle: 'paie.primes_vitrine' } });
  await chargerGrades(); await prisma.$disconnect();
});

const ligne = async (iso: string) => (await salariesDot(iso)).agents.find(a => a.employeId === employeId)!;

test('un grade avec taux horaire paie les minutes de service ; sans taux (ou sans ligne de rémunération), 0 à l’heure', async () => {
  assert.equal((await ligne(SEMAINE)).salaireTotal, 1000 + 90, 'grade bas : 1 000 + 90 min × 60 $/h');
  await prisma.employe.update({ where: { id: employeId }, data: { gradeCle: G_SANS } });
  try { assert.equal((await ligne(SEMAINE)).salaireTotal, 0, 'grade sans ligne de rémunération : ni salaire ni heure'); }
  finally { await prisma.employe.update({ where: { id: employeId }, data: { gradeCle: G_BAS } }); }
});

test('semaine non verrouillée : une promotion en cours de semaine s’applique à toute la semaine', async () => {
  await prisma.employe.update({ where: { id: employeId }, data: { gradeCle: G_HAUT } });
  try { assert.equal((await ligne(SEMAINE)).salaireTotal, 2000, 'grade haut : 2 000, sans taux horaire'); }
  finally { await prisma.employe.update({ where: { id: employeId }, data: { gradeCle: G_BAS } }); }
});

test('semaine verrouillée : le salaire figé ne suit plus le grade', async () => {
  await construireEtVerrouiller(SEMAINE_FIGEE, null, 'validee');
  await prisma.employe.update({ where: { id: employeId }, data: { gradeCle: G_HAUT } });
  try {
    const figee = await prisma.declarationDot.findUniqueOrThrow({ where: { semaine: new Date(`${SEMAINE_FIGEE}T00:00:00Z`) } });
    const moi = (figee.salaries as { agents: { employeId: number; salaireTotal: number }[] }).agents.find(a => a.employeId === employeId);
    assert.equal(moi?.salaireTotal, 1090, 'figé au grade du verrouillage');
  } finally { await prisma.employe.update({ where: { id: employeId }, data: { gradeCle: G_BAS } }); }
});

test('la prime saisie n’entre pas dans salaireTotal : la fiche de paie vaut salaireTotal + prime', async () => {
  await prisma.primeEmployeSemaine.create({ data: { employeId, semaine: new Date(`${SEMAINE}T00:00:00Z`), montant: 500 } });
  const l = await ligne(SEMAINE);
  assert.deepEqual([l.salaireTotal, l.prime], [1090, 500]);
});

test('un quota est 0 ou le seuil d’un palier existant', async () => {
  await assert.rejects(definirQuotaGrade(G_BAS, 'run', SEUIL), refus(400));
  await prisma.palierPrime.create({ data: { domaine: 'run', seuil: SEUIL, prime: 1 } });
  await assert.rejects(definirQuotaGrade(G_BAS, 'facture', SEUIL), refus(400), 'le palier run ne sert pas de quota facture');
  await definirQuotaGrade(G_BAS, 'run', SEUIL);
  assert.equal((await prisma.runsQuotaGrade.findUniqueOrThrow({ where: { gradeCle: G_BAS } })).quota, SEUIL);
  await definirQuotaGrade(G_BAS, 'run', 0);
  assert.equal((await prisma.runsQuotaGrade.findUniqueOrThrow({ where: { gradeCle: G_BAS } })).quota, 0);
});

test('un palier qui sert de quota à un grade ne peut pas être retiré (et rien n’est écrit)', async () => {
  await prisma.palierPrime.upsert({ where: { domaine_seuil: { domaine: 'run', seuil: SEUIL } }, create: { domaine: 'run', seuil: SEUIL, prime: 1 }, update: {} });
  await definirQuotaGrade(G_BAS, 'run', SEUIL);
  const avant = await paliersCommuns();
  const sans = { run: avant.run.filter(p => p.seuil !== SEUIL), facture: avant.facture };
  await assert.rejects(definirPaliersCommuns(sans, true), refus(409));
  assert.deepEqual(await paliersCommuns(), avant, 'les paliers de tous restent tels quels');
  await definirQuotaGrade(G_BAS, 'run', 0);
});

// ENTREPRISE.md, Paie : « un seuil qui sert de quota à un grade ne se retire pas », même quand les deux gestes arrivent ensemble.
test('retirer un palier et le choisir comme quota en même temps ne laisse jamais un quota sans palier', async () => {
  const avant = await paliersCommuns();
  const sans = { run: avant.run.filter(p => p.seuil !== SEUIL), facture: avant.facture };
  for (let i = 0; i < 20; i++) {
    await prisma.palierPrime.upsert({ where: { domaine_seuil: { domaine: 'run', seuil: SEUIL } }, create: { domaine: 'run', seuil: SEUIL, prime: 1 }, update: {} });
    await definirQuotaGrade(G_BAS, 'run', 0);
    await Promise.allSettled([definirPaliersCommuns(sans, true), definirQuotaGrade(G_BAS, 'run', SEUIL)]);
    const quota = (await prisma.runsQuotaGrade.findUnique({ where: { gradeCle: G_BAS } }))?.quota ?? 0;
    const palier = await prisma.palierPrime.findUnique({ where: { domaine_seuil: { domaine: 'run', seuil: SEUIL } } });
    assert.ok(quota === 0 || palier, `essai ${i} : quota ${quota} sans palier`);
  }
});
