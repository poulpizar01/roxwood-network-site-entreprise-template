// ENTREPRISE — ventes en run par produit et ajoutées à la main (ventes.ts, run.ts) : deux produits, item inconnu,
// historique gardé, droits, double envoi, log tardif, correction, semaine validée ; Quota, Mon compte et DOT comparés.
// Base réelle : lignes « zz-test-v… », semaines de 2023 qu'aucun autre test n'utilise.
import nodeTest, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { moduleActif } from '../src/socle/site.js';
import '../src/entreprise/index.js';   // d'abord : charge les modules dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerGrades } from '../src/socle/droits.js';
import { salariesDot } from '../src/entreprise/dot.js';
import { supprimerFiche } from '../src/entreprise/rh.js';
import { statsEmployeSemaine } from '../src/entreprise/paie.js';
import { classementRuns, recevoirRun } from '../src/entreprise/run.js';
import { ajouterVente, anonymiserJournalVentes, detailVentes, droitSurVentes, enregistrerReglagesRun, lireReglagesRun, modifierVente, supprimerVente } from '../src/entreprise/ventes.js';

const test = moduleActif('quota') ? nodeTest : nodeTest.skip;

const G = { resp: 'zz-test-v-resp', admin: 'zz-test-v-adm', bas: 'zz-test-v-bas' };
const D = { resp: '990000000000001301', admin: '990000000000001302', vendeur: '990000000000001303' };
const JOB = 'zz-test-ventes', SEMAINE = '2023-05-08', VERROU = new Date('2023-05-15T00:00:00Z');
const fiche: Record<string, number> = {}, compte: Record<string, Awaited<ReturnType<typeof prisma.compte.create>>> = {};
let avant: { id: number; retire: boolean }[] = [], reglagesAvant: { cle: string; valeur: string }[] = [], vin = 0, jus = 0;

async function nettoyer() {
  await prisma.run.deleteMany({ where: { OR: [{ jobId: JOB }, { cleSaisie: { startsWith: 'zz-test-v' } }] } });
  await prisma.produitRun.deleteMany({ where: { nom: { startsWith: 'zz' } } });
  await prisma.declarationDot.deleteMany({ where: { semaine: VERROU } });
  await prisma.employe.deleteMany({ where: { idUnique: { startsWith: 'zz-test-v-' } } });
  await prisma.compte.deleteMany({ where: { discordId: { in: Object.values(D) } } });
  await prisma.grade.deleteMany({ where: { cle: { in: Object.values(G) } } });
}
before(async () => {
  await nettoyer();
  // les produits du site sont mis de côté le temps du test, puis remis
  avant = await prisma.produitRun.findMany({ select: { id: true, retire: true } });
  await prisma.produitRun.updateMany({ data: { retire: true } });
  reglagesAvant = await prisma.reglage.findMany({ where: { cle: { in: ['site.run_objectif_hebdo', 'site.facture_objectif_hebdo'] } } });
  await prisma.grade.createMany({ data: [
    { cle: G.admin, libelle: 'zz Admin', position: 880, permissions: ['admin'] },
    { cle: G.resp, libelle: 'zz Resp', position: 890, permissions: ['rh-voir', 'ventes'] },
    { cle: G.bas, libelle: 'zz Bas', position: 891, permissions: [] },
  ] });
  await chargerGrades();
  for (const [cle, grade] of [['admin', G.admin], ['resp', G.resp]] as const) compte[cle] = await prisma.compte.create({ data: { discordId: D[cle], pseudo: `zz-${cle}`, nom: `zz ${cle}`, statut: 'valide', gradeCle: grade } });
  for (const [cle, grade, discordId] of [['resp', G.resp, D.resp], ['admin', G.admin, D.admin], ['vendeur', G.bas, D.vendeur]] as const) {
    fiche[cle] = (await prisma.employe.create({ data: { idUnique: `zz-test-v-${cle}`, idUniqueNormalise: `zz-test-v-${cle}`, prenom: 'Zz', nom: `Vente ${cle}`, gradeCle: grade, discordId } })).id;
  }
});
after(async () => {
  await nettoyer();
  for (const p of avant) await prisma.produitRun.update({ where: { id: p.id }, data: { retire: p.retire } });
  await prisma.reglage.deleteMany({ where: { cle: { in: ['site.run_objectif_hebdo', 'site.facture_objectif_hebdo'] } } });
  if (reglagesAvant.length) await prisma.reglage.createMany({ data: reglagesAvant });
  await chargerGrades();
  await prisma.$disconnect();
});

let n = 0;
const log = (itemLabel: string, quantity: number, logTimestamp: string, sellerName = 'Zz Vente vendeur') => ({
  guildId: '1', eventType: 'monitoring.sale', sentAt: new Date().toISOString(),
  payload: { jobId: JOB, description: `zz ${++n}`, logTimestamp, parsed: { itemLabel, quantity, totalPrice: quantity * 10, companyShare: 1, sellerName } },
});
const ligne = async (semaine = SEMAINE) => (await classementRuns(semaine)).employes.find(e => e.id === fiche.vendeur)!;
const saisie = (extra: Record<string, unknown> = {}) => ({ cle: 'zz-test-v-0001', employeId: fiche.vendeur, produitId: vin, quantite: 60, jour: '2023-05-10', motif: 'Bot hors ligne', ...extra });
const detail = (acteur = compte.resp!, semaine = SEMAINE) => detailVentes(acteur, true, semaine, fiche.vendeur!);

test('deux produits : ventes rattachées par le nom de l’item, item inconnu compté et proposé, hors quota non additionné', async () => {
  await recevoirRun(log('zz Vin', 200, '2023-05-09T10:00:00.000Z'));   // avant que le produit existe
  await enregistrerReglagesRun({ produits: [{ nom: 'zz vin' }, { nom: 'zz Jus', compte: false }], objectifRun: '2000', objectifFacture: '' });
  [vin, jus] = (await lireReglagesRun()).produits.map(p => p.id) as [number, number];
  await recevoirRun(log('ZZ JUS', 40, '2023-05-09T11:00:00.000Z'));
  await recevoirRun(log('zz Raisin', 5, '2023-05-09T12:00:00.000Z'));
  const l = await ligne();
  assert.equal(l.unites, 205, 'vin (historique rattaché) + raisin inconnu ; le jus est hors quota');
  assert.deepEqual(l.produits.map(p => [p.nom, p.quantite, p.compte]), [['zz vin', 200, true], ['« zz Raisin »', 5, true], ['zz Jus', 40, false]]);
  assert.deepEqual((await lireReglagesRun()).nouveaux.filter(x => x.nom.startsWith('zz')), [{ nom: 'zz Raisin', ventes: 1 }]);
  assert.equal((await classementRuns(SEMAINE)).objectifEquipe, 2000);
  await assert.rejects(enregistrerReglagesRun({ produits: [{ nom: 'zz a' }, { nom: 'ZZ A' }] }), /même nom/);
});

test('renommer ou retirer un produit garde ses ventes passées', async () => {
  await enregistrerReglagesRun({ produits: [{ id: vin, nom: 'zz Vin rouge' }, { id: jus, nom: 'zz Jus', compte: true }] });
  assert.deepEqual((await ligne()).produits.map(p => p.nom), ['zz Vin rouge', 'zz Jus', '« zz Raisin »']);
  assert.equal((await ligne()).unites, 245, 'le jus recompte (semaine ouverte)');
});

test('droits : pas pour soi sauf administrateur, jamais un grade égal ou supérieur', async () => {
  assert.equal(droitSurVentes(compte.resp!, { discordId: D.vendeur, gradeCle: G.bas }), 'oui');
  assert.equal(droitSurVentes(compte.resp!, { discordId: D.resp, gradeCle: G.resp }), 'soi');
  assert.equal(droitSurVentes(compte.admin!, { discordId: D.admin, gradeCle: G.admin }), 'oui');
  assert.equal(droitSurVentes(compte.resp!, { discordId: D.admin, gradeCle: G.admin }), 'grade');
  assert.equal(droitSurVentes(compte.resp!, { discordId: null, gradeCle: G.bas }), 'relier');
  await assert.rejects(ajouterVente(compte.resp!, saisie({ employeId: fiche.resp })), /propres ventes/);
  await assert.rejects(ajouterVente(compte.resp!, saisie({ employeId: fiche.admin })), /égal ou supérieur/);
});

test('saisie à la main : double envoi, saisies invalides, correction, suppression et rétablissement', async () => {
  await assert.rejects(ajouterVente(compte.resp!, saisie({ quantite: 0 })), /quantité/);
  await assert.rejects(ajouterVente(compte.resp!, saisie({ jour: '2999-01-01' })), /date/);
  await assert.rejects(ajouterVente(compte.resp!, saisie({ motif: ' ' })), /à la main/);
  await assert.rejects(ajouterVente(compte.resp!, saisie({ produitId: null })), /produit/);
  await Promise.all([ajouterVente(compte.resp!, saisie()), ajouterVente(compte.resp!, saisie())]);
  assert.equal((await ligne()).unites, 305, 'une seule vente ajoutée');
  await assert.rejects(ajouterVente(compte.resp!, saisie({ quantite: 600 })), /déjà enregistrée, avec 60 unités/);
  const main = (await detail()).ventes.find(v => v.manuelle)!;
  await modifierVente(compte.resp!, main.id, saisie({ quantite: 10 }));
  assert.equal((await ligne()).unites, 255);
  await supprimerVente(compte.resp!, main.id, true);
  assert.equal((await ligne()).unites, 245);
  assert.equal((await detail()).ventes.find(v => v.id === main.id)!.supprimee, true);
  await supprimerVente(compte.resp!, main.id, false);
  assert.equal((await ligne()).unites, 255);
  assert.deepEqual((await detail()).ventes.find(v => v.id === main.id)!.journal.map(j => j.action), ['ajoutée', 'modifiée', 'supprimée', 'rétablie']);
});

test('vente du jeu : ni modifiée ni supprimée ; un vendeur non reconnu s’attribue', async () => {
  const duJeu = (await detail()).ventes.find(v => !v.manuelle)!;
  await assert.rejects(modifierVente(compte.resp!, duJeu.id, saisie()), /vient du jeu/);
  await assert.rejects(supprimerVente(compte.resp!, duJeu.id, true), /vient du jeu/);
  await recevoirRun(log('zz Vin rouge', 7, '2023-05-11T10:00:00.000Z', 'Zz Inconnu'));
  const inconnu = (await detailVentes(compte.resp!, true, SEMAINE, null)).ventes.find(v => v.recu?.vendeur === 'Zz Inconnu')!;
  assert.equal(inconnu.attribuable, true);
  await modifierVente(compte.resp!, inconnu.id, { employeId: fiche.vendeur, quantite: 999 });
  assert.equal((await ligne()).unites, 262, 'seul l’employé change, pas la quantité');
});

test('log tardif : la vente du jeu et la saisie comptent toutes deux, sans fusion ; Quota, simulateur et DOT d’accord', async () => {
  await recevoirRun(log('zz Vin rouge', 10, '2023-05-10T09:00:00.000Z'));
  const unites = (await ligne()).unites;
  assert.equal(unites, 272);
  assert.equal((await statsEmployeSemaine(fiche.vendeur!, SEMAINE)).runs, unites);
  assert.equal((await salariesDot(SEMAINE)).agents.find(a => a.employeId === fiche.vendeur)!.run, unites);
});

test('semaine validée : ni ajout, ni correction, ni suppression ; un réglage ne la réécrit pas', async () => {
  await ajouterVente(compte.resp!, saisie({ cle: 'zz-test-v-0002', jour: '2023-05-16', quantite: 8 }));
  const v = (await detail(compte.resp!, '2023-05-15')).ventes[0]!;
  await prisma.declarationDot.create({ data: { semaine: VERROU, statut: 'auto', resume: {}, salaries: [], ecritures: [] } });
  await assert.rejects(ajouterVente(compte.resp!, saisie({ cle: 'zz-test-v-0003', jour: '2023-05-17' })), /validée/);
  await assert.rejects(modifierVente(compte.resp!, v.id, saisie({ jour: '2023-05-10' })), /validée/);
  await assert.rejects(supprimerVente(compte.resp!, v.id, true), /validée/);
  assert.equal((await detail(compte.resp!, '2023-05-15')).figee, true);
  await enregistrerReglagesRun({ produits: [{ id: vin, nom: 'zz Vin rouge', compte: false }, { id: jus, nom: 'zz Jus' }] });
  assert.equal((await ligne('2023-05-15')).unites, 8, 'semaine validée : inchangée');
  assert.equal((await ligne()).unites, 45, 'semaine ouverte : le vin sort du quota');
});

test('produit retiré puis recréé : même produit, ses ventes des semaines ouvertes suivent le nouveau réglage', async () => {
  const autre = { id: jus, nom: 'zz Jus' };
  await enregistrerReglagesRun({ produits: [autre] });
  await enregistrerReglagesRun({ produits: [autre, { nom: 'ZZ VIN ROUGE' }] });
  assert.equal((await lireReglagesRun()).produits.find(p => p.nom === 'ZZ VIN ROUGE')!.id, vin);
  assert.ok((await ligne()).unites > 45, 'semaine ouverte : le vin recompte');
  assert.equal((await ligne('2023-05-15')).unites, 8, 'semaine validée : inchangée');
});

test('vente reçue pendant l’enregistrement des produits : elle attend et prend le nouveau réglage', async () => {
  const produits = (compte: boolean) => [{ id: vin, nom: 'ZZ VIN ROUGE', compte }, { id: jus, nom: 'zz Jus' }];
  const avant = (await ligne()).unites;
  await Promise.all([enregistrerReglagesRun({ produits: produits(false) }), recevoirRun(log('zz Vin rouge', 3, '2023-05-12T10:00:00.000Z'))]);
  const sansVin = (await ligne()).unites;
  assert.ok(sansVin < avant);
  assert.equal((await prisma.run.count({ where: { produitId: vin, horsQuota: false, creeLe: { gte: new Date('2023-05-08'), lt: new Date('2023-05-14') } } })), 0);
});

test('fiche supprimée : son nom quitte le journal d’une vente passée à un autre', async () => {
  const parti = (await prisma.employe.create({ data: { idUnique: 'zz-test-v-parti', idUniqueNormalise: 'zz-test-v-parti', prenom: 'Zz', nom: 'Vente parti', gradeCle: G.bas, discordId: '990000000000001304' } })).id;
  await ajouterVente(compte.resp!, saisie({ cle: 'zz-test-v-0004', employeId: parti }));
  const v = await prisma.run.findUniqueOrThrow({ where: { cleSaisie: 'zz-test-v-0004' } });
  await modifierVente(compte.resp!, v.id, saisie({ cle: 'zz-test-v-0004' }));
  const journal = async () => (await detail()).ventes.find(x => x.id === v.id)!.journal.map(j => j.detail).join(' | ');
  assert.match(await journal(), /Zz Vente parti → Zz Vente vendeur/);
  await supprimerFiche(parti);
  assert.match(await journal(), /Fiche supprimée → Zz Vente vendeur/);
  assert.doesNotMatch(JSON.stringify((await prisma.run.findUniqueOrThrow({ where: { id: v.id } })).journal), /parti/);
});

test('compte supprimé : ses corrections restent, sans son nom', async () => {
  await prisma.$transaction(tx => anonymiserJournalVentes(tx, compte.resp!.id));
  const journaux = (await detail()).ventes.flatMap(v => v.journal);
  assert.ok(journaux.length && journaux.every(j => j.par === ''));
});
