// ENTREPRISE — devis (facture.ts, devis.ts) : une facture marquée « devis » qui ne compte nulle part dans l'argent tant qu'elle n'est pas
// devenue facture. Bon pour accord du client (lien à jeton, même identité Discord que la confirmation de lecture) ou « Transformer en
// facture » à la main font passer la MÊME fiche à « facture » ; refus, expiration, demande d'origine. Base réelle, lignes « zz-test »
// retirées à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { supprimerDemande } from '../src/entreprise/demandes.js';
import { devisExpire } from '../src/entreprise/devis.js';
import { purgerDevis } from '../src/entreprise/purge.js';
import {
  contenuMessageFacture, envoyerLienSignature, facturesComptees, infoLienSignature, refuserDevis, refuserDevisEnLigne, remettreDevisEnAttente,
  signerFacture, transformerDevis,
} from '../src/entreprise/facture.js';

const DISCORD = '990000000000000901', AUTRE = '990000000000000902';
const client = { id: DISCORD, pseudo: 'zz-test-client' };
after(async () => {
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: 'zz-test' } } });
  await prisma.demande.deleteMany({ where: { discordId: { in: [DISCORD, AUTRE] } } });
  await prisma.$disconnect();
});

const unJour = 24 * 3600e3;
const jeton = () => [...Array(48)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
async function devis(extra: Record<string, unknown> = {}) {
  return prisma.facture.create({ data: { source: 'manuel', nature: 'devis', clientNom: 'zz-test devis', numeroFacture: 'zz-test', sousTotal: 2050, total: 2050, statutPaiement: 'EN_ATTENTE', ...extra } });
}
const avecLien = (extra: Record<string, unknown> = {}) => { const j = jeton(); return devis({ signatureJeton: j, signatureExpireLe: new Date(Date.now() + unJour), ...extra }).then(f => ({ f, j })); };
const demande = (discordId: string) => prisma.demande.create({ data: { type: 'devis', nom: 'zz-test demandeur', discordId, pseudoDiscord: 'zz-test', message: 'Bonjour' } });

test('un devis ne compte dans aucun total : seule la facture qu’il devient compte', async () => {
  const d = await devis({ clientNom: 'zz-test totaux devis' });
  const somme = async () => (await prisma.facture.aggregate({ where: { clientNom: 'zz-test totaux devis', ...(await facturesComptees()) }, _sum: { total: true } }))._sum.total;
  assert.equal(await somme(), null, 'le devis n’entre pas dans le chiffre d’affaires');
  await transformerDevis(d.id);
  assert.equal(await somme(), 2050, 'devenu facture, il compte');
});

test('bon pour accord : le même enregistrement devient une facture en attente, avec la preuve de l’accord et l’origine', async () => {
  const { f, j } = await avecLien({ dateFacture: new Date(Date.now() - 20 * unJour), dateEcheance: new Date(Date.now() + 10 * unJour) });
  assert.equal((await infoLienSignature(j)).nature, 'devis');
  assert.equal((await infoLienSignature(j)).id, f.id);
  await signerFacture(j, client);
  const apres = await prisma.facture.findUniqueOrThrow({ where: { id: f.id } });
  assert.equal(apres.nature, 'facture');
  assert.equal(apres.statutPaiement, 'EN_ATTENTE');
  assert.equal(apres.issueDuDevis, true);
  assert.equal(apres.dateEcheance, null, 'la validité du devis ne devient pas une échéance de paiement');
  assert.ok(Date.now() - apres.dateFacture.getTime() < 60_000, 'datée du jour');
  assert.equal(apres.signatureJeton, null, 'lien à usage unique');
  assert.equal(apres.signatureDiscordPseudo, 'zz-test-client');
  assert.equal((apres.signatureDocumentFige as { nature: string }).nature, 'devis', 'la copie gardée est le devis tel que le client l’a lu');
  await assert.rejects(signerFacture(j, client), /n’existe pas|déjà servi/);
});

test('refus en ligne : le devis reste un devis, refusé, sans lien ; il ne compte toujours pas', async () => {
  const { f, j } = await avecLien();
  await refuserDevisEnLigne(j, client);
  const apres = await prisma.facture.findUniqueOrThrow({ where: { id: f.id } });
  assert.equal(apres.nature, 'devis');
  assert.equal(apres.statutPaiement, 'REFUSE');
  assert.equal(apres.devisRefusePar, 'zz-test-client');
  assert.equal(apres.signatureJeton, null);
  await assert.rejects(signerFacture(j, client), /n’existe pas|déjà servi/);
});

test('un devis établi pour une demande ne reçoit de réponse que de la personne qui l’a envoyée', async () => {
  const d = await demande(DISCORD);
  const { f, j } = await avecLien({ demandeId: d.id });
  await assert.rejects(signerFacture(j, { id: AUTRE, pseudo: 'zz-test-autre' }), /autre personne/);
  await assert.rejects(refuserDevisEnLigne(j, { id: AUTRE, pseudo: 'zz-test-autre' }), /autre personne/);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).nature, 'devis', 'rien n’a changé');
  await signerFacture(j, client);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).nature, 'facture');
});

test('validité : passée sa date un devis est expiré, son lien ne marche plus et on n’en envoie plus', async () => {
  const hier = new Date(`${new Date(Date.now() - unJour).toISOString().slice(0, 10)}T00:00:00Z`);
  const demain = new Date(`${new Date(Date.now() + unJour).toISOString().slice(0, 10)}T00:00:00Z`);
  assert.equal(devisExpire({ nature: 'devis', statutPaiement: 'EN_ATTENTE', dateEcheance: hier }), true);
  assert.equal(devisExpire({ nature: 'devis', statutPaiement: 'EN_ATTENTE', dateEcheance: demain }), false);
  assert.equal(devisExpire({ nature: 'devis', statutPaiement: 'EN_ATTENTE', dateEcheance: null }), false, 'sans date : jamais expiré');
  assert.equal(devisExpire({ nature: 'devis', statutPaiement: 'REFUSE', dateEcheance: hier }), false, 'un devis refusé est refusé, pas expiré');
  assert.equal(devisExpire({ nature: 'facture', statutPaiement: 'EN_ATTENTE', dateEcheance: hier }), false, 'une facture a une échéance, pas une validité');
  const { j } = await avecLien({ dateEcheance: hier });
  await assert.rejects(infoLienSignature(j), /expiré/);
  const sans = await devis({ dateEcheance: hier });
  await assert.rejects(envoyerLienSignature(sans.id, '123456789012345678'), /expiré/);
});

test('gestes de l’équipe : refuser, remettre en attente, transformer (jamais un devis refusé, jamais deux fois)', async () => {
  const d = await devis();
  await refuserDevis(d.id);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: d.id } })).statutPaiement, 'REFUSE');
  await assert.rejects(refuserDevis(d.id), /déjà refusé/);
  await assert.rejects(transformerDevis(d.id), /refusé/);
  await remettreDevisEnAttente(d.id);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: d.id } })).statutPaiement, 'EN_ATTENTE');
  await transformerDevis(d.id);
  const f = await prisma.facture.findUniqueOrThrow({ where: { id: d.id } });
  assert.equal(f.nature, 'facture');
  assert.equal(f.issueDuDevis, true);
  await assert.rejects(transformerDevis(d.id), /déjà une facture/);
  await assert.rejects(refuserDevis(d.id), /déjà une facture/);
});

test('transformer efface le lien d’accord envoyé : il ne sert plus', async () => {
  const { f, j } = await avecLien();
  await transformerDevis(f.id);
  await assert.rejects(infoLienSignature(j), /n’existe pas/);
});

test('supprimer une demande détache ses devis et factures, qui restent', async () => {
  const d = await demande(DISCORD);
  const f = await devis({ demandeId: d.id });
  await supprimerDemande(d.id);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).demandeId, null);
});

test('le message Discord d’un devis dit « Devis » et son état, jamais le code de paiement', () => {
  const base = { id: 7, numeroFacture: '', clientNom: 'zz-test', total: 900, nature: 'devis' };
  assert.match(contenuMessageFacture({ ...base, statutPaiement: 'EN_ATTENTE' }), /\*\*Devis n° 7\*\*[\s\S]*Statut : En attente d’accord/);
  assert.match(contenuMessageFacture({ ...base, statutPaiement: 'REFUSE' }), /Statut : Refusé/);
  assert.match(contenuMessageFacture({ ...base, statutPaiement: 'EN_ATTENTE', dateEcheance: new Date('2020-01-01T00:00:00Z') }), /Statut : Expiré/);
  assert.match(contenuMessageFacture({ id: 7, numeroFacture: '', clientNom: 'zz-test', total: 900, statutPaiement: 'EN_ATTENTE' }), /\*\*Facture n° 7\*\*[\s\S]*Statut : EN_ATTENTE/, 'une facture reste inchangée');
});

test('purge : un devis refusé ou expiré depuis plus de 30 jours disparaît ; accepté, récent ou sans date, il reste', async () => {
  const il = (jours: number) => new Date(Date.now() - jours * unJour);
  const ancienRefus = await devis({ clientNom: 'zz-test devis purge', statutPaiement: 'REFUSE', devisRefuseLe: il(31) });
  const recentRefus = await devis({ clientNom: 'zz-test devis purge', statutPaiement: 'REFUSE', devisRefuseLe: il(5) });
  const ancienExpire = await devis({ clientNom: 'zz-test devis purge', dateEcheance: il(40) });
  const recentExpire = await devis({ clientNom: 'zz-test devis purge', dateEcheance: il(10) });
  const sansDate = await devis({ clientNom: 'zz-test devis purge' });
  const factureIssue = await devis({ clientNom: 'zz-test devis purge', nature: 'facture', issueDuDevis: true, dateEcheance: il(40) });
  await purgerDevis();
  const restent = new Set((await prisma.facture.findMany({ where: { id: { in: [ancienRefus.id, recentRefus.id, ancienExpire.id, recentExpire.id, sansDate.id, factureIssue.id] } }, select: { id: true } })).map(f => f.id));
  assert.deepEqual([ancienRefus.id, ancienExpire.id].filter(i => restent.has(i)), [], 'refusé et expiré depuis plus de 30 jours : effacés');
  assert.deepEqual([recentRefus.id, recentExpire.id, sansDate.id, factureIssue.id].filter(i => !restent.has(i)), [], 'récents, sans date et facture issue d’un devis : gardés');
});
