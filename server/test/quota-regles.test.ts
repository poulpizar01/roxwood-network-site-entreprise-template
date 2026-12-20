// ENTREPRISE — quotas run et facture (run.ts, facture.ts, paie.ts statsEmployeSemaine, dot.ts salariesDot) : semaine de
// Paris aux changements d'heure, date du log, semaine verrouillée, ventes reçues deux fois, rattachement par le nom,
// mêmes exclusions (facturesComptees) partout, total d'équipe, semaine future. Base réelle : fiches « zz-test-q-* »,
// ventes du métier « zz-test-quota », factures « zz-test-quota … », semaines de 2024 qu'aucun autre test n'utilise.
import nodeTest, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { moduleActif } from '../src/socle/site.js';
import '../src/entreprise/index.js';   // d'abord : charge les modules dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { entreprise } from '../src/entreprise/index.js';
import { salariesDot } from '../src/entreprise/dot.js';
import { classementFactures, recevoirFactureMonitoring, totalFactures } from '../src/entreprise/facture.js';
import { statsEmployeSemaine } from '../src/entreprise/paie.js';
import { classementRuns, recevoirRun, totalRuns } from '../src/entreprise/run.js';
import { debutSemaineParis, finSemaineParis, instantLogBot, jourDeSemaineParis } from '../src/entreprise/texte.js';
import { semaineDe } from '../src/entreprise/verrou-semaine.js';

// les paiements constatés en jeu demandent le module « facturation » (site.json)
const test = moduleActif('facturation') ? nodeTest : nodeTest.skip;

const DISCORD = '990000000000001101', JOB = 'zz-test-quota', VERROU = new Date('2024-07-01T00:00:00Z');
let fiche = 0;

async function nettoyer() {
  await prisma.run.deleteMany({ where: { jobId: { startsWith: JOB } } });
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: JOB } } });
  await prisma.declarationDot.deleteMany({ where: { semaine: VERROU } });
  await prisma.employe.deleteMany({ where: { idUnique: { startsWith: 'zz-test-q-' } } });
}
before(async () => {
  declarerParametres(entreprise.parametres);   // comme au démarrage : les classements lisent l'objectif d'équipe
  await nettoyer();
  fiche = (await prisma.employe.create({ data: { idUnique: 'zz-test-q-a', idUniqueNormalise: 'zz-test-q-a', prenom: 'Zoé', nom: 'Zz-Quota', gradeCle: 'zz-test-q', discordId: DISCORD } })).id;
});
after(async () => { await nettoyer(); await prisma.$disconnect(); });

const vente = (logTimestamp: string, quantity: number, extra: Record<string, unknown> = {}) => ({
  guildId: '1', eventType: 'monitoring.sale', sentAt: new Date().toISOString(),
  payload: { jobId: JOB, playerDiscord: DISCORD, description: `zz ${logTimestamp} ${quantity}`, logTimestamp, parsed: { itemLabel: 'zz', quantity, totalPrice: quantity * 10, companyShare: 1 }, ...extra },
});
const paiement = (logTimestamp: string, amount: number, payerName = `${JOB} ${logTimestamp}`) => ({
  guildId: '1', eventType: 'monitoring.invoice', sentAt: new Date().toISOString(),
  payload: { jobId: JOB, playerDiscord: DISCORD, description: 'zz', logTimestamp, parsed: { payerName, amount, taxPercent: 0 } },
});
const unites = async (semaine: string) => (await classementRuns(semaine)).employes.find(e => e.id === fiche)?.unites;
const facture = async (semaine: string) => (await classementFactures(semaine)).employes.find(e => e.id === fiche)?.montant;

// ---------- semaine de Paris ----------
// [dimanche 23 h 59 59 heure de Paris, lundi 0 h heure de Paris, lundi de la première semaine, lundi de la seconde]
const BORDS = {
  hiver: ['2024-01-07T22:59:59.000Z', '2024-01-07T23:00:00.000Z', '2024-01-01', '2024-01-08'],
  'passage à l’heure d’été': ['2024-03-31T21:59:59.000Z', '2024-03-31T22:00:00.000Z', '2024-03-25', '2024-04-01'],
  'retour à l’heure d’hiver': ['2024-10-27T22:59:59.000Z', '2024-10-27T23:00:00.000Z', '2024-10-21', '2024-10-28'],
} as const;

test('dimanche 23 h 59 et lundi 0 h (heure de Paris) tombent dans deux semaines différentes, changements d’heure compris', () => {
  for (const [cas, [dimanche, lundi, s1, s2]] of Object.entries(BORDS)) {
    assert.equal(semaineDe(new Date(dimanche)), s1, `${cas} : dimanche`);
    assert.equal(semaineDe(new Date(lundi)), s2, `${cas} : lundi`);
    assert.equal(debutSemaineParis(s2).toISOString(), lundi, `${cas} : début de semaine = lundi 0 h de Paris`);
    assert.equal(finSemaineParis(debutSemaineParis(s1)).toISOString(), lundi, `${cas} : fin de semaine = lundi suivant 0 h`);
    assert.equal(jourDeSemaineParis(debutSemaineParis(s1)), s1);
  }
});

test('une vente et un paiement du dimanche 23 h 59 comptent dans leur semaine, ceux du lundi 0 h dans la suivante', async () => {
  for (const [dimanche, lundi, s1, s2] of Object.values(BORDS)) {
    await recevoirRun(vente(dimanche, 3)); await recevoirRun(vente(lundi, 5));
    await recevoirFactureMonitoring(paiement(dimanche, 300)); await recevoirFactureMonitoring(paiement(lundi, 500));
    assert.deepEqual([await unites(s1), await unites(s2)], [3, 5], `ventes ${s1} / ${s2}`);
    assert.deepEqual([await facture(s1), await facture(s2)], [300, 500], `paiements ${s1} / ${s2}`);
  }
});

// ---------- date du log ----------
test('date du log : jusqu’à 5 min dans le futur gardée, au-delà l’heure d’envoi ; avant 2020 ou illisible, l’heure d’envoi', () => {
  const envoi = new Date(Date.now() - 3_600_000).toISOString();
  const dans = (ms: number) => new Date(Date.now() + ms).toISOString();
  const proche = dans(4 * 60_000 + 50_000), loin = dans(5 * 60_000 + 10_000);
  assert.equal(instantLogBot({ logTimestamp: proche }, envoi).toISOString(), proche);
  assert.equal(instantLogBot({ logTimestamp: loin }, envoi).toISOString(), envoi);
  assert.equal(instantLogBot({ logTimestamp: '2020-01-01T00:00:00.000Z' }, envoi).toISOString(), '2020-01-01T00:00:00.000Z');
  assert.equal(instantLogBot({ logTimestamp: '2019-12-31T23:59:59.000Z' }, envoi).toISOString(), envoi);
  for (const illisible of ['03/04/2024 10:00', '2024-13-45T99:00:00Z', 42, null]) assert.equal(instantLogBot({ logTimestamp: illisible }, envoi).toISOString(), envoi, String(illisible));
});

// ---------- semaine verrouillée ----------
test('semaine verrouillée : la vente et le paiement du dimanche 23 h 59 sont ignorés, ceux du lundi 0 h suivant comptent', async () => {
  await prisma.declarationDot.create({ data: { semaine: VERROU, statut: 'auto', resume: {}, salaries: [], ecritures: [] } });
  const dimanche = '2024-07-07T21:59:59.000Z', lundi = '2024-07-07T22:00:00.000Z';   // été : Paris = UTC+2
  await recevoirRun(vente(dimanche, 4)); await recevoirRun(vente(lundi, 6));
  await recevoirFactureMonitoring(paiement(dimanche, 400)); await recevoirFactureMonitoring(paiement(lundi, 600));
  assert.equal(await prisma.run.count({ where: { jobId: JOB, quantite: 4 } }), 0, 'vente ignorée, déplacée nulle part');
  assert.equal(await prisma.facture.count({ where: { clientNom: `${JOB} ${dimanche}` } }), 0, 'paiement ignoré, déplacé nulle part');
  assert.deepEqual([await unites('2024-07-08'), await facture('2024-07-08')], [6, 600]);
});

// ---------- idempotence ----------
test('une même vente ou un même paiement reçus deux fois en même temps ne comptent qu’une fois', async () => {
  const log = '2024-08-06T10:00:00.000Z';
  await Promise.all([recevoirRun(vente(log, 7)), recevoirRun(vente(log, 7)), recevoirRun({ ...vente(log, 7), sentAt: new Date(Date.now() - 1000).toISOString() })]);
  await Promise.all([recevoirFactureMonitoring(paiement(log, 700)), recevoirFactureMonitoring(paiement(log, 700))]);
  assert.deepEqual([await unites('2024-08-05'), await facture('2024-08-05')], [7, 700]);
});

// ---------- rattachement par le nom ----------
test('vente sans ID Discord : nom du personnage, casse et accents ignorés ; faute de frappe ou fiche inactive : personne', async () => {
  const parNom = (sellerName: string, quantity: number) => recevoirRun(vente('2024-08-13T10:00:00.000Z', quantity, { playerDiscord: '', description: `zz nom ${sellerName}`, parsed: { itemLabel: 'zz', quantity, totalPrice: 10, companyShare: 1, sellerName } }));
  await prisma.employe.create({ data: { idUnique: 'zz-test-q-parti', idUniqueNormalise: 'zz-test-q-parti', prenom: 'Zz', nom: 'Parti-Quota', gradeCle: 'zz-test-q', statut: 'inactif' } });
  await parNom('ZOE ZZ QUOTA', 2);       // casse, accent et tiret différents
  await parNom('Zoe Zz-Qota', 3);        // faute de frappe
  await parNom('Zz Parti-Quota', 4);     // fiche inactive
  const runs = await prisma.run.findMany({ where: { jobId: JOB, description: { startsWith: 'zz nom' } }, orderBy: { quantite: 'asc' } });
  assert.deepEqual(runs.map(r => [r.quantite, r.employeId]), [[2, fiche], [3, null], [4, null]]);
});

test('un homonyme inactif n’empêche pas de créditer la seule fiche active de ce nom', async () => {
  await prisma.employe.create({ data: { idUnique: 'zz-test-q-homo', idUniqueNormalise: 'zz-test-q-homo', prenom: 'Zoé', nom: 'Zz-Quota', gradeCle: 'zz-test-q', statut: 'inactif' } });
  await recevoirRun(vente('2024-08-13T11:00:00.000Z', 9, { playerDiscord: '', description: 'zz homonyme', parsed: { itemLabel: 'zz', quantity: 9, totalPrice: 10, companyShare: 1, sellerName: 'Zoé Zz-Quota' } }));
  assert.equal((await prisma.run.findFirstOrThrow({ where: { jobId: JOB, description: 'zz homonyme' } })).employeId, fiche);
});

// ENTREPRISE.md, Ventes rattachées : une fiche inactive n'est jamais créditée, pas même par son ID Discord.
test('une fiche inactive n’est créditée ni d’une vente ni d’un paiement, même par son ID Discord', async () => {
  const PARTI = '990000000000001102';
  await prisma.employe.create({ data: { idUnique: 'zz-test-q-inactif', idUniqueNormalise: 'zz-test-q-inactif', prenom: 'Zz', nom: 'Inactif-Quota', gradeCle: 'zz-test-q', discordId: PARTI, statut: 'inactif' } });
  const log = '2024-08-27T10:00:00.000Z';
  await recevoirRun(vente(log, 12, { playerDiscord: PARTI, description: 'zz inactif' }));
  await recevoirFactureMonitoring({ ...paiement(log, 1200, `${JOB} inactif`), payload: { ...paiement(log, 1200, `${JOB} inactif`).payload, playerDiscord: PARTI } });
  assert.equal((await prisma.run.findFirstOrThrow({ where: { jobId: JOB, description: 'zz inactif' } })).employeId, null, 'vente');
  assert.equal((await prisma.facture.findFirstOrThrow({ where: { clientNom: `${JOB} inactif` } })).employeId, null, 'paiement');
});

test('une vente dont l’ID Discord ne désigne aucune fiche active est rattachée au nom du personnage', async () => {
  await recevoirRun(vente('2024-08-27T11:00:00.000Z', 13, { playerDiscord: '990000000000001199', description: 'zz id inconnu', parsed: { itemLabel: 'zz', quantity: 13, totalPrice: 10, companyShare: 1, sellerName: 'Zoé Zz-Quota' } }));
  assert.equal((await prisma.run.findFirstOrThrow({ where: { jobId: JOB, description: 'zz id inconnu' } })).employeId, fiche);
});

// ---------- ce qui compte, partout pareil ----------
test('devis, facture annulée, avoir et commande annulée : le même montant au classement, au simulateur de paie et à la DOT', async () => {
  const jour = new Date('2024-07-16T10:00:00Z'), base = { dateFacture: jour, employeId: fiche, source: 'manuel' };
  await prisma.facture.create({ data: { ...base, source: 'monitoring', clientNom: `${JOB} payée`, sousTotal: 1000, total: 1000, statutPaiement: 'PAID' } });
  await prisma.facture.create({ data: { ...base, clientNom: `${JOB} devis`, nature: 'devis', sousTotal: 5000, total: 5000, statutPaiement: 'EN_ATTENTE' } });
  await prisma.facture.create({ data: { ...base, clientNom: `${JOB} annulée`, sousTotal: 3000, total: 3000, statutPaiement: 'ANNULEE' } });
  const rembourse = await prisma.facture.create({ data: { ...base, clientNom: `${JOB} remboursée`, sousTotal: 2000, total: 2000, statutPaiement: 'ANNULEE' } });
  await prisma.facture.create({ data: { ...base, clientNom: `${JOB} avoir`, sousTotal: -2000, total: -2000, statutPaiement: 'PAYEE', avoirDeId: rembourse.id } });
  await prisma.facture.create({ data: { ...base, source: 'order', idBot: `${JOB}-cmd`, clientNom: `${JOB} commande`, sousTotal: 700, total: 700, statutPaiement: 'PAID', details: { status: 'CANCELLED' } } });
  const dot = (await salariesDot('2024-07-15')).agents.find(a => a.employeId === fiche)?.facture;
  assert.deepEqual(
    { classement: await facture('2024-07-15'), simulateur: (await statsEmployeSemaine(fiche, '2024-07-15')).factures, dot },
    { classement: 1000, simulateur: 1000, dot: 1000 },
  );
});

test('le total de l’équipe compte aussi les ventes et paiements rattachés à personne', async () => {
  const [r0, f0] = [(await classementRuns('2024-08-19')).uniteSemaine, (await classementFactures('2024-08-19')).montantSemaine];
  await recevoirRun(vente('2024-08-20T10:00:00.000Z', 11, { playerDiscord: '', description: 'zz orpheline', parsed: { itemLabel: 'zz', quantity: 11, totalPrice: 10, companyShare: 1, sellerName: 'Personne Inconnue' } }));
  await recevoirFactureMonitoring({ ...paiement('2024-08-20T10:00:00.000Z', 1100), payload: { ...paiement('2024-08-20T10:00:00.000Z', 1100).payload, playerDiscord: '' } });
  const [runs, factures] = [await classementRuns('2024-08-19'), await classementFactures('2024-08-19')];
  assert.deepEqual([runs.uniteSemaine - r0, factures.montantSemaine - f0], [11, 1100]);
  assert.ok(!runs.employes.some(e => e.unites === 11) && !factures.employes.some(e => e.montant === 1100), 'sur aucune ligne d’employé');
});

test('les totaux de l’Accueil sont ceux des classements', async () => {
  for (const lundi of ['2024-07-15', '2024-08-19']) {
    assert.equal(await totalRuns(lundi), (await classementRuns(lundi)).uniteSemaine);
    assert.equal(await totalFactures(lundi), (await classementFactures(lundi)).montantSemaine);
  }
});

test('une semaine future demandée est ramenée à la semaine en cours (classements et simulateur)', async () => {
  const courante = jourDeSemaineParis(debutSemaineParis());
  assert.equal((await classementRuns('2099-01-05')).debutSemaine, courante);
  assert.equal((await classementFactures('2099-01-05')).debutSemaine, courante);
  assert.equal((await statsEmployeSemaine(fiche, '2099-01-05')).debutSemaine, courante);
});
