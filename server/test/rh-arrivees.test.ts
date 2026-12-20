// ENTREPRISE — candidatures du bot et suppression de fiche (rh.ts) : liste « à traiter » complète, date de réception jamais
// repoussée, ID du recruteur gardé pour les seuls tickets en suspens, commissions de la fiche supprimée.
// Base réelle : lignes « zz-test-rha », semaines de 2022 qu'aucun autre test n'utilise ; réglages remis à la fin.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { definirReglage, reglage } from '../src/socle/reglages.js';
import { CLE_MODE } from '../src/entreprise/recrutement-mode.js';
import { arriveesBot, ecarter, recevoirCandidature, REGLAGES_BOT, supprimerFiche, traiterEnSuspens } from '../src/entreprise/rh.js';
import { versDate } from '../src/entreprise/texte.js';

const P = 'zz-test-rha', RECRUTEUR = '900000000000000941', SEMAINE_FIGEE = versDate('2022-03-07');
const CLES = [CLE_MODE, REGLAGES_BOT.questionIdentite, REGLAGES_BOT.questionPrenom, REGLAGES_BOT.questionNom];
const avant = new Map<string, string | null>();

async function nettoyer() {
  await prisma.arriveeBot.deleteMany({ where: { ticketId: { startsWith: P } } });
  await prisma.facture.deleteMany({ where: { numeroFacture: { startsWith: P } } });
  await prisma.declarationDot.deleteMany({ where: { semaine: SEMAINE_FIGEE } });
  await prisma.employe.deleteMany({ where: { idUnique: { startsWith: P } } });
}
before(async () => {
  await nettoyer();
  for (const c of CLES) { avant.set(c, reglage(c) ?? null); await definirReglage(c, null); }   // sans question réglée : « à traiter »
});
after(async () => {
  await nettoyer();
  for (const [c, v] of avant) await definirReglage(c, v);
  await prisma.$disconnect();
});

let n = 0;
const envoi = (ticket: string, status = 'ACCEPTED') => recevoirCandidature({
  guildId: '', eventType: 'recruitment.updated', sentAt: new Date(Date.now() + ++n * 1000).toISOString(),
  payload: { ticketId: `${P}-${ticket}`, candidateId: '900000000000000942', recruiterId: RECRUTEUR, status, answers: [{ question: 'Téléphone', answer: '555-0000' }] },
});
const ligne = (ticket: string) => prisma.arriveeBot.findUniqueOrThrow({ where: { ticketId: `${P}-${ticket}` } });
const vieillir = (ticket: string, jours: number) => prisma.arriveeBot.update({ where: { ticketId: `${P}-${ticket}` }, data: { recuLe: new Date(Date.now() - jours * 24 * 3600e3) } });

test('une candidature « à traiter » reste listée au-delà des 50 dernières', async () => {
  await envoi('vieux');
  await prisma.arriveeBot.createMany({ data: Array.from({ length: 55 }, (_, i) => ({ ticketId: `${P}-plein-${i}`, resultat: 'ecartee' })) });
  const { id } = await ligne('vieux');
  const liste = (await arriveesBot()).arrivees;
  assert.ok(liste.find(a => a.id === id)?.traitable);
  assert.equal(new Set(liste.map(a => a.id)).size, liste.length);
});

test('ni un renvoi ni « Retraiter » ne repoussent la réception ; réponses périmées pas reprises', async () => {
  const depart = (await vieillir('vieux', 10)).recuLe;
  await envoi('vieux');
  await traiterEnSuspens((await ligne('vieux')).id);
  assert.deepEqual((await ligne('vieux')).recuLe, depart);
  assert.ok((await ligne('vieux')).reponses);
  await vieillir('vieux', 31);
  await envoi('vieux');
  assert.equal((await ligne('vieux')).reponses, null);
});

test('ticket resté en attente plus de 30 jours, puis accepté : ses réponses comptent de l’acceptation', async () => {
  await envoi('attente', 'PENDING');
  await vieillir('attente', 40);
  await envoi('attente');
  const a = await ligne('attente');
  assert.ok(a.reponses && a.recuLe > new Date(Date.now() - 60_000));
});

test('refusée puis acceptée de nouveau après 30 jours : les nouvelles réponses sont gardées, « Retraiter » reste possible', async () => {
  await envoi('retour');
  await envoi('retour', 'REJECTED');
  await vieillir('retour', 40);
  await envoi('retour');
  const a = await ligne('retour');
  assert.ok(a.reponses && a.recuLe > new Date(Date.now() - 60_000));
});

test('ID du recruteur : gardé en suspens seulement', async () => {
  assert.equal((await ligne('attente')).recruteurDiscordId, RECRUTEUR);
  await ecarter((await ligne('attente')).id);
  assert.equal((await ligne('attente')).recruteurDiscordId, '');
  await envoi('entretien');
  await envoi('entretien', 'INTERVIEW');
  assert.equal((await ligne('entretien')).recruteurDiscordId, '');
});

test('fiche supprimée : ses commissions ouvertes partent, les figées restent ; son ID de recruteur aussi', async () => {
  const id = (await prisma.employe.create({ data: { idUnique: `${P}-1`, idUniqueNormalise: `${P}-1`, prenom: 'Zz', nom: P, gradeCle: 'zz-test-rha', discordId: RECRUTEUR } })).id;
  await envoi('suivi');
  assert.equal((await ligne('suivi')).recruteurDiscordId, RECRUTEUR);
  await prisma.declarationDot.create({ data: { semaine: SEMAINE_FIGEE, statut: 'auto', resume: {}, salaries: {}, ecritures: [] } });
  const facture = (suffixe: string, date: string) => prisma.facture.create({ data: { numeroFacture: `${P}-${suffixe}`, source: 'manuel', dateFacture: new Date(date), emetteurId: id, commissionTaux: 50 } });
  const figee = await facture('figee', '2022-03-09T12:00:00Z'), ouverte = await facture('ouverte', '2022-03-16T12:00:00Z');
  await supprimerFiche(id);
  const relire = (x: { id: number }) => prisma.facture.findUniqueOrThrow({ where: { id: x.id } });
  assert.equal((await relire(figee)).emetteurId, id);
  assert.equal((await relire(ouverte)).emetteurId, null);
  assert.equal((await ligne('suivi')).recruteurDiscordId, '');
});
