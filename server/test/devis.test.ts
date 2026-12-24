// ENTREPRISE — devis (facture.ts, devis.ts) : une facture marquée « devis » qui ne compte nulle part dans l'argent tant qu'elle n'est pas
// devenue facture. Bon pour accord du client (lien à jeton, même identité Discord que la confirmation de lecture) ou « Transformer en
// facture » à la main font passer la MÊME fiche à « facture » ; refus, expiration, demande d'origine. Base réelle, lignes « zz-test »
// retirées à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { botDiscordConfigure } from '../src/socle/discord.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { entreprise } from '../src/entreprise/index.js';
import { moduleActif } from '../src/socle/site.js';
import { chargerReglages, definirReglage, reglage } from '../src/socle/reglages.js';
import { CLES, CLE_SUITE_ACCORD, lignesDeDevis } from '../src/entreprise/boutique.js';
import { supprimerDemande } from '../src/entreprise/demandes.js';
import { devisExpire } from '../src/entreprise/devis.js';
import { MODULES } from '../src/entreprise/modules.js';
import { purgerDevis } from '../src/entreprise/purge.js';
import {
  commanderDevis, contenuMessageFacture, envoyerLienSignature, facturesComptees, infoLienSignature, refuserDevis, refuserDevisEnLigne, remettreDevisEnAttente,
  envoyerFactureManuel, SalonRequis, signerFacture, transformerDevis,
} from '../src/entreprise/facture.js';

const DISCORD = '990000000000000901', AUTRE = '990000000000000902';
const client = { id: DISCORD, pseudo: 'zz-test-client' };
after(async () => {
  await prisma.commande.deleteMany({ where: { nom: { startsWith: 'zz-test' } } });
  await prisma.salonClient.deleteMany({ where: { discordId: { in: [DISCORD, AUTRE] } } });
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

test('toute personne qui a le lien répond au devis, même établi pour une demande ou pour un client choisi', async () => {
  const autre = { id: AUTRE, pseudo: 'zz-test-autre' };
  const d = await demande(DISCORD);
  const accepte = await avecLien({ demandeId: d.id });
  await signerFacture(accepte.j, autre);
  const apres = await prisma.facture.findUniqueOrThrow({ where: { id: accepte.f.id } });
  assert.deepEqual([apres.nature, apres.signatureDiscordId], ['facture', AUTRE], 'le site garde qui a répondu');
  const refuse = await avecLien({ details: { articles: [], discordId: DISCORD, discordPseudo: 'zz-test-client' } });
  await refuserDevisEnLigne(refuse.j, autre);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: refuse.f.id } })).devisRefusePar, 'zz-test-autre');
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

test('la phrase qui accompagne le document : nature, total, suite en français, jamais un code de paiement', () => {
  const dire = (plus: object) => contenuMessageFacture({ id: 7, numeroFacture: '', total: 900, statutPaiement: 'EN_ATTENTE', ...plus });
  const dateEcheance = new Date('2020-01-01T00:00:00Z');
  assert.equal(dire({ nature: 'devis' }), 'Devis **n° 7** : 900 $.');
  assert.equal(dire({ nature: 'devis', statutPaiement: 'REFUSE' }), 'Devis **n° 7** : 900 $, refusé.');
  assert.equal(dire({ nature: 'devis', dateEcheance }), 'Devis **n° 7** : 900 $, expiré depuis le 01/01/2020.');
  assert.equal(dire({}), 'Facture **n° 7** : 900 $, à régler.');
  assert.equal(dire({ statutPaiement: 'UNPAID', dateEcheance }), 'Facture **n° 7** : 900 $, à régler avant le 01/01/2020.');
  assert.equal(dire({ statutPaiement: 'PAYEE' }), 'Facture **n° 7** : 900 $, déjà réglée.');
  assert.equal(dire({ avoirDeId: 3, statutPaiement: 'A_REMBOURSER' }), 'Avoir **n° 7** : 900 $.');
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

test('lien public et copie figée : de details, les seuls articles affichés, ni ID ni pseudo Discord', async () => {
  const { f, j } = await avecLien({ details: { discordId: DISCORD, discordPseudo: 'zz-test-client', articles: [{ name: 'a', quantity: 1, unitPrice: 2050, articleId: 7, weightGrams: 10 }] } });
  const attendu = { articles: [{ name: 'a', quantity: 1, unitPrice: 2050 }] };
  const publique = await infoLienSignature(j);
  assert.deepEqual(publique.details, attendu);
  assert.doesNotMatch(JSON.stringify(publique), new RegExp(`${DISCORD}|zz-test-client`));
  await signerFacture(j, client);
  const apres = await prisma.facture.findUniqueOrThrow({ where: { id: f.id } });
  assert.deepEqual((apres.signatureDocumentFige as { details: unknown }).details, attendu);
  assert.equal((apres.details as { discordId: string }).discordId, DISCORD, 'la fiche, elle, garde son client');
});

test('les clients Discord proposés à la saisie ferment avec le module « facturation »', () => {
  assert.ok(MODULES.facturation.api!.includes('/api/compta/clients'));
});

// ---------- devis → commande ----------
const articles = [{ name: 'Kit', quantity: 4, unitPrice: 800, weightGrams: 2500, articleId: 7 }, { name: 'Kit', quantity: 1, unitPrice: 700, articleId: 7 }, { name: 'Pose', quantity: 1, unitPrice: 500 }];
const commandable = { sousTotal: 4400, reduction: 440, total: 3960, details: { articles } };
async function enModeSite<T>(suite: string | null, faire: () => Promise<T>): Promise<T> {
  await chargerReglages();
  const avant = [reglage(CLES.mode), reglage(CLE_SUITE_ACCORD)] as const;
  await definirReglage(CLES.mode, 'site');
  await definirReglage(CLE_SUITE_ACCORD, suite);
  try { return await faire(); }
  finally { await definirReglage(CLES.mode, avant[0]); await definirReglage(CLE_SUITE_ACCORD, avant[1]); }
}

test('lignes d’un devis : prix et poids repris ; une ligne sans article du catalogue, ou en double, devient libre', () => {
  assert.deepEqual(lignesDeDevis({ articles })!.map(l => [l.articleId, l.quantite, l.prix, l.poidsGrammes]), [[7, 4, 800, 2500], [-1, 1, 700, null], [-2, 1, 500, null]]);
  assert.equal(lignesDeDevis({ articles: [] }), null);
  assert.equal(lignesDeDevis({ articles: [{ name: 'x', quantity: 10_000, unitPrice: 1 }] }), null);
});

test('« Transformer en commande » : prix et réduction du devis, devis figé, une seule commande', { skip: !moduleActif('boutique') }, () => enModeSite(null, async () => {
  const d = await devis(commandable);
  const [a, b] = await Promise.allSettled([commanderDevis(d.id, { reception: 'retrait' }, 0), commanderDevis(d.id, { reception: 'retrait' }, 0)]);
  assert.equal([a, b].filter(r => r.status === 'fulfilled').length, 1);
  const c = await prisma.commande.findFirstOrThrow({ where: { devisId: d.id } });
  assert.deepEqual([c.origine, c.statut, c.discordId, c.sousTotal, c.reduction, c.total], ['devis', 'recue', null, 4400, 440, 3960]);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: d.id } })).statutPaiement, 'COMMANDE');
  await assert.rejects(transformerDevis(d.id), /devenu une commande/);
  await assert.rejects(refuserDevis(d.id), /devenu une commande/);
  await assert.rejects(envoyerLienSignature(d.id), /devenu une commande/);
}));

test('accord du client avec « Créer une commande » : commande à son identité Discord, aucune facture', { skip: !moduleActif('boutique') }, () => enModeSite('commande', async () => {
  const { f, j } = await avecLien(commandable);
  const r = await signerFacture(j, client);
  assert.ok(r.commande);
  const c = await prisma.commande.findFirstOrThrow({ where: { devisId: f.id } });
  assert.deepEqual([c.discordId, c.total], [DISCORD, 3960]);
  const apres = await prisma.facture.findUniqueOrThrow({ where: { id: f.id } });
  assert.deepEqual([apres.nature, apres.statutPaiement, apres.signatureJeton], ['devis', 'COMMANDE', null]);
}));

test('accord donné par un collègue : la commande reste au client du devis', { skip: !moduleActif('boutique') }, () => enModeSite('commande', async () => {
  const { f, j } = await avecLien({ ...commandable, details: { articles, discordId: DISCORD, discordPseudo: 'zz-test-client' } });
  assert.equal((await signerFacture(j, { id: AUTRE, pseudo: 'zz-test-autre' })).suivie, false);
  const c = await prisma.commande.findFirstOrThrow({ where: { devisId: f.id } });
  assert.deepEqual([c.discordId, c.pseudoDiscord], [DISCORD, 'zz-test-client']);
  assert.match(JSON.stringify(c.journal), /accepté par @zz-test-autre/);
}));

test('en mode bot, un devis accepté devient une facture', () => enModeSite('commande', async () => {
  await definirReglage(CLES.mode, 'bot');
  const { f, j } = await avecLien({ ...commandable, details: { articles, discordId: DISCORD, discordPseudo: 'zz-test-client' } });
  assert.deepEqual(await signerFacture(j, client), {});
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).nature, 'facture');
}));

// ---------- salon du client à l'envoi (bot simulé) ----------
test('envoi à un client Discord : salon demandé s’il n’y en a aucun d’utilisable, saisi accepté, puis recréé par le site', { skip: (!botDiscordConfigure() && 'bot Discord non configuré') || (!moduleActif('boutique') && 'module boutique éteint') }, async () => {
  declarerParametres(entreprise.parametres);
  await chargerReglages();
  const cle = 'site.demandes_categorie_discord', avant = reglage(cle);
  const d = await devis({ details: { discordId: AUTRE, discordPseudo: 'zz-test-autre' } });
  try {
    await definirReglage(cle, null);
    // salon connu mais supprimé sur Discord, et aucune catégorie pour le recréer
    await prisma.salonClient.upsert({ where: { discordId: AUTRE }, create: { discordId: AUTRE, salonId: '999999999999999991' }, update: { salonId: '999999999999999991' } });
    await assert.rejects(envoyerFactureManuel(d.id, ''), SalonRequis);
    await assert.rejects(envoyerLienSignature(d.id), SalonRequis);
    assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: d.id } })).signatureJeton, null, 'rien n’est parti : aucun lien annoncé');
    await envoyerFactureManuel(d.id, '900000000000000202');
    await envoyerLienSignature(d.id, '900000000000000202');
    // le salon saisi est gardé avec le devis ; un autre document du même client n'en a pas : le site en recrée un
    await envoyerFactureManuel(d.id, '');
    await definirReglage(cle, '900000000000000101');
    await envoyerFactureManuel((await devis({ details: { discordId: AUTRE, discordPseudo: 'zz-test-autre' } })).id, '');
    assert.notEqual((await prisma.salonClient.findUniqueOrThrow({ where: { discordId: AUTRE } })).salonId, '999999999999999991');
  } finally { await definirReglage(cle, avant); }
});
