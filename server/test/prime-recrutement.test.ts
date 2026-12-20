// ENTREPRISE — prime de recrutement (prime-recrutement.ts, rh.ts, dot.ts), base réelle : deux recrutements, désactivation,
// candidature incomplète, double et concurrence, recruteur introuvable puis assigné, changement de montant, droits, semaine
// verrouillée et fiche de paie publiée. Données « zz-test-prr » ; tout est retiré à la fin, les réglages remis.
// La déclaration de la semaine en cours est créée puis retirée : le test refuse de tourner si elle existe déjà.
import nodeTest, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { moduleActif } from '../src/socle/site.js';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerGrades } from '../src/socle/droits.js';
import { definirReglage, reglage } from '../src/socle/reglages.js';
import { construireEtVerrouiller, fichesPaiePubliees, publierFichesPaie, resumeDot, salariesDot, semaineCourante } from '../src/entreprise/dot.js';
import { attribuer, CLE_PRIME_RECRUTEMENT, lireMontant, noterTropVerses, primeDe, regularisationsRecrutement, sansRecruteur, semaineRetenue } from '../src/entreprise/prime-recrutement.js';
import { CLE_MODE } from '../src/entreprise/recrutement-mode.js';
import { historiqueDe, recevoirCandidature, REGLAGES_BOT, supprimerFiche } from '../src/entreprise/rh.js';
import { versDate } from '../src/entreprise/texte.js';

const test = moduleActif('dot') ? nodeTest : nodeTest.skip;
const P = 'zz-test-prr', G_DIR = 'zz-test-pd', G_BAS = 'zz-test-pb';
const D = { dir: '990000000000001401', camille: '990000000000001402', hugo: '990000000000001403' };
const CLES = [CLE_PRIME_RECRUTEMENT, CLE_MODE, REGLAGES_BOT.gradeArrivee, REGLAGES_BOT.questionIdentite, REGLAGES_BOT.questionPrenom, REGLAGES_BOT.questionNom, REGLAGES_BOT.questionIdUnique];
const avant = new Map<string, string | null>();
let camille = 0, hugo = 0, dir = 0, compteDir: Awaited<ReturnType<typeof prisma.compte.create>>;
let declaree = false;

async function nettoyer() {
  const fiches = (await prisma.employe.findMany({ where: { OR: [{ idUnique: { startsWith: P } }, { nom: { startsWith: P } }] }, select: { id: true } })).map(e => e.id);
  await prisma.primeRecrutement.deleteMany({ where: { OR: [{ employeId: { in: fiches } }, { recruteurId: { in: fiches } }] } });
  await prisma.historiqueEmploye.deleteMany({ where: { employeId: { in: fiches } } });
  await prisma.employe.deleteMany({ where: { id: { in: fiches } } });
  await prisma.arriveeBot.deleteMany({ where: { ticketId: { startsWith: P } } });
  await prisma.compte.deleteMany({ where: { discordId: D.dir } });
  await prisma.grade.deleteMany({ where: { cle: { in: [G_DIR, G_BAS] } } });
}

before(async () => {
  if (await prisma.declarationDot.findUnique({ where: { semaine: versDate(semaineCourante()) } })) throw new Error('La semaine en cours est déjà validée sur cette base : test non lancé.');
  await nettoyer();
  for (const c of CLES) avant.set(c, reglage(c) ?? null);
  await prisma.grade.createMany({ data: [{ cle: G_DIR, libelle: G_DIR, position: 970, permissions: ['rh-voir', 'rh-creer'] }, { cle: G_BAS, libelle: G_BAS, position: 979 }] });
  await chargerGrades();
  compteDir = await prisma.compte.create({ data: { discordId: D.dir, pseudo: P, statut: 'valide', gradeCle: G_DIR } });
  const fiche = async (suffixe: string, discordId: string, gradeCle: string) => (await prisma.employe.create({ data: { idUnique: `${P}-${suffixe}`, idUniqueNormalise: `${P}-${suffixe}`, prenom: 'Zz', nom: `${P}-${suffixe}`, gradeCle, discordId } })).id;
  dir = await fiche('dir', D.dir, G_DIR);
  camille = await fiche('camille', D.camille, G_BAS);
  hugo = await fiche('hugo', D.hugo, G_BAS);
  for (const [cle, v] of [[CLE_MODE, null], [REGLAGES_BOT.gradeArrivee, G_BAS], [REGLAGES_BOT.questionIdentite, 'Nom'], [REGLAGES_BOT.questionPrenom, null], [REGLAGES_BOT.questionNom, null], [REGLAGES_BOT.questionIdUnique, null], [CLE_PRIME_RECRUTEMENT, null]] as const) await definirReglage(cle, v);
});
after(async () => {
  if (declaree) await prisma.declarationDot.deleteMany({ where: { semaine: versDate(semaineCourante()) } });
  await nettoyer();
  for (const [c, v] of avant) await definirReglage(c, v);
  await chargerGrades(); await prisma.$disconnect();
});

let n = 0;
const envoi = (ticket: string, candidat: string, extra: Record<string, unknown> = {}) => recevoirCandidature({
  sentAt: new Date(Date.now() + ++n * 1000).toISOString(),
  payload: { ticketId: `${P}-${ticket}`, candidateId: candidat, status: 'ACCEPTED', answers: [{ question: 'Nom', answer: `Zz ${P}-${ticket}` }], ...extra },
} as Parameters<typeof recevoirCandidature>[0]);
const recrue = async (discordId: string) => (await prisma.employe.findUniqueOrThrow({ where: { discordId } })).id;
const du = async (id: number) => (await salariesDot(semaineCourante())).agents.find(a => a.employeId === id)!.recrutement;

test('montant saisi et semaine retenue', () => {
  assert.equal(lireMontant('500'), 500);
  for (const v of [-1, 1.5, '', null, 'x', 2_000_000]) assert.throws(() => lireMontant(v));
  assert.equal(semaineRetenue('2024-01-01', false, null, '2024-02-05'), '2024-01-01');
  assert.equal(semaineRetenue('2024-01-01', true, null, '2024-02-05'), '2024-02-05');
  assert.equal(semaineRetenue('2024-02-05', true, '2024-01-01', '2024-03-04'), '2024-01-01');   // déjà payé : jamais deux fois
});

test('trop-versé : né une fois, jamais redaté par les corrections suivantes', () => {
  const a = { recruteurId: 1, semaine: '2024-01-01' }, b = { recruteurId: 2, semaine: '2024-01-08' };
  const s2 = noterTropVerses([], [a], 2, '2024-01-08');   // A payé en semaine 1, la prime passe à B
  assert.deepEqual(s2, [{ recruteurId: 1, payee: '2024-01-01', signalee: '2024-01-08' }]);
  // semaine 2 validée, puis B → C : A reste signalé en semaine 2, seul B naît en semaine 3
  assert.deepEqual(noterTropVerses(s2, [a, b], 3, '2024-01-15'), [...s2, { recruteurId: 2, payee: '2024-01-08', signalee: '2024-01-15' }]);
  assert.deepEqual(noterTropVerses(s2, [a], 1, '2024-01-15'), s2);   // retour à A : rien de nouveau
  // A rétabli puis remplacé à nouveau : signalé de nouveau, avec la date du premier signalement
  assert.deepEqual(noterTropVerses(s2, [a], 2, '2024-01-22', 1), [{ recruteurId: 1, payee: s2[0].payee, signalee: '2024-01-22', dejaSignalee: '2024-01-08' }]);
});

test('prime désactivée : rien n’est enregistré, et l’activer ne paie pas le passé', async () => {
  await envoi('avant', '990000000000001410', { recruiterId: D.camille });
  await definirReglage(CLE_PRIME_RECRUTEMENT, '500');
  await envoi('avant', '990000000000001410', { recruiterId: D.camille });
  assert.equal(await primeDe(await recrue('990000000000001410')), null);
});

test('candidature incomplète : aucune fiche, aucune prime', async () => {
  await envoi('vide', '990000000000001411', { recruiterId: D.camille, answers: [] });
  assert.equal(await prisma.employe.findUnique({ where: { discordId: '990000000000001411' } }), null);
  assert.equal(await du(camille), 0);
});

test('deux recrutements, renvois et concurrence : 2 × 500, comptés une fois', async () => {
  await Promise.all([envoi('theo', '990000000000001412', { recruiterId: D.camille }), envoi('theo', '990000000000001412', { recruiterId: D.camille })]);
  await envoi('ines', '990000000000001413', { recruiterId: D.camille });
  await envoi('ines', '990000000000001413', { recruiterId: D.hugo });   // réassigné : ne remplace pas
  assert.deepEqual([await du(camille), await du(hugo)], [1000, 0]);
  const agent = (await salariesDot(semaineCourante())).agents.find(a => a.employeId === camille)!;
  assert.equal(agent.salaireTotal + agent.prime, 0, 'à part du salaire et de la prime');
  const agents = (await salariesDot(semaineCourante())).agents;
  assert.equal((await resumeDot(semaineCourante())).salairesSemaine, agents.reduce((s, a) => s + a.salaireTotal + a.commission + a.recrutement, 0));
});

test('nouveau montant : les embauches confirmées gardent le leur', async () => {
  await definirReglage(CLE_PRIME_RECRUTEMENT, '800');
  assert.equal(await du(camille), 1000);
  await definirReglage(CLE_PRIME_RECRUTEMENT, '500');
});

test('recruteur introuvable : à attribuer, puis assigné dans Discord après coup', async () => {
  await envoi('seul', '990000000000001414', { recruiterId: '990000000000001499' });
  const id = await recrue('990000000000001414');
  assert.ok((await sansRecruteur()).includes(id));
  await envoi('seul', '990000000000001414', { recruiterId: D.hugo });
  assert.equal(await du(hugo), 500);
});

test('recruteur retiré par les RH : un renvoi du bot ne le remet pas, même envoyé au même instant', async () => {
  const id = await recrue('990000000000001414');
  await attribuer(compteDir, id, { recruteurId: null, sansPrime: false, motif: 'À revoir' });
  await envoi('seul', '990000000000001414', { recruiterId: D.hugo });
  assert.equal((await primeDe(id))!.recruteurId, null);
  assert.equal((await primeDe(id))!.motif, 'À revoir');
  // une embauche encore sans décision : la main et le bot arrivent ensemble, le choix fait à la main reste
  await envoi('course', '990000000000001415', { recruiterId: '990000000000001499' });
  const course = await recrue('990000000000001415');
  await Promise.all([attribuer(compteDir, course, { recruteurId: camille, sansPrime: false, motif: '' }), envoi('course', '990000000000001415', { recruiterId: D.hugo })])
    .catch(e => assert.match(String(e), /motif/i));   // le bot passé en premier : remplacer exige alors un motif
  if ((await primeDe(course))!.recruteurId !== camille) await attribuer(compteDir, course, { recruteurId: camille, sansPrime: false, motif: 'x' });
  await attribuer(compteDir, course, { recruteurId: null, sansPrime: true, motif: 'zz' });
});

test('droits : ni soi-même ni un supérieur, motif exigé', async () => {
  const id = await recrue('990000000000001412');
  await assert.rejects(attribuer(compteDir, id, { recruteurId: dir, sansPrime: false, motif: 'x' }), /ne peut pas être choisi/);
  await assert.rejects(attribuer(compteDir, id, { recruteurId: hugo, sansPrime: false, motif: '' }), /motif/i);
  await assert.rejects(attribuer({ ...compteDir, gradeCle: G_BAS }, id, { recruteurId: hugo, sansPrime: false, motif: 'x' }));
  await attribuer(compteDir, id, { recruteurId: null, sansPrime: true, motif: 'Parti le jour même' });
  assert.equal(await du(camille), 500);
  await attribuer(compteDir, id, { recruteurId: camille, sansPrime: false, motif: 'Erreur' });
  assert.equal(await du(camille), 1000);
});

test('recruteur désactivé : sa prime de la semaine reste due', async () => {
  await prisma.employe.update({ where: { id: camille }, data: { statut: 'inactif', dateDepart: new Date() } });
  assert.equal(await du(camille), 1000);
  await prisma.employe.update({ where: { id: camille }, data: { statut: 'actif', dateDepart: null } });
});

test('semaine validée : fiche figée, correction payée plus tard, trop-versé signalé', async () => {
  const semaine = semaineCourante(), id = await recrue('990000000000001412');
  await construireEtVerrouiller(semaine, null, 'auto');
  declaree = true;
  await publierFichesPaie(semaine);
  await attribuer(compteDir, id, { recruteurId: hugo, sansPrime: false, motif: 'Entretien mené par Hugo' });
  const fiche = (await fichesPaiePubliees(camille)).find(f => f.semaine === semaine)!;
  assert.equal(fiche.recrutement, 1000);
  assert.ok((await primeDe(id))!.semaine > semaine);
  assert.deepEqual((await regularisationsRecrutement(semaine)).map(r => r.montant), [500]);
  await attribuer(compteDir, id, { recruteurId: camille, sansPrime: false, motif: 'Finalement non' });
  assert.equal((await primeDe(id))!.semaine, semaine, 'déjà payée : pas une seconde fois');
  assert.deepEqual(await regularisationsRecrutement(semaine), []);
  await attribuer(compteDir, id, { recruteurId: hugo, sansPrime: false, motif: 'Si, Hugo' });
  assert.deepEqual((await regularisationsRecrutement(semaine)).map(r => r.montant), [500], 'une seule ligne, pas une par correction');
  // la même correction, datée d'une semaine passée : une nouvelle correction ne la fait pas réapparaître ici
  const p = await prisma.primeRecrutement.findUniqueOrThrow({ where: { employeId: id } });
  await prisma.primeRecrutement.update({ where: { id: p.id }, data: { tropVerses: (p.tropVerses as object[]).map(t => ({ ...t, signalee: '2024-01-01' })) } });
  await attribuer(compteDir, id, { recruteurId: null, sansPrime: true, motif: 'Plus personne' });
  assert.deepEqual(await regularisationsRecrutement(semaine), []);
});

test('suppression de fiche : la recrue laisse la prime, le recruteur supprimé n’en touche plus', async () => {
  const id = await recrue('990000000000001413');
  await supprimerFiche(id);
  assert.equal((await primeDe(id))?.recruteurId, camille);
  const theo = await recrue('990000000000001412');   // sa fiche reste, son historique nomme Camille
  const historique = async () => (await historiqueDe(theo)).map(h => h.texte).join(' | ');
  assert.match(await historique(), /Recruteur : Zz zz-test-prr-camille, prime de/);
  await supprimerFiche(camille);
  assert.equal((await primeDe(id))?.recruteurId, null);
  assert.match(await historique(), /Recruteur : Fiche supprimée, prime de/);
  const brut = await prisma.historiqueEmploye.findMany({ where: { employeId: theo } });
  assert.ok(brut.every(h => !h.texte.includes('zz-test-prr-camille')), 'aucun nom gardé en base');
  // la fiche supprimée échappe au nettoyage par fiches : retirer sa ligne ici
  await prisma.primeRecrutement.deleteMany({ where: { employeId: id } });
});
