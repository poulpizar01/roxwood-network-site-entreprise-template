// ENTREPRISE — factures reçues du bot Discord entreprise (table factures) : commande boutique (webhook
// order.updated, renvoyée à chaque changement — validation, régénération — rattachée par idBot, jamais recréée) et
// facture de monitoring FiveM (webhook monitoring.invoice, un paiement constaté en jeu, sans identifiant du bot :
// dédoublonnage des renvois déjà assuré par le socle, comme pour monitoring.sale, entreprise/run.ts).
// Formes exactes vérifiées côté bot (src/services/orderLogService.ts, src/services/monitoringService.ts +
// monitoringParsers.ts), docs/webhooks.md.
import { objectifEquipe } from './ventes.js';
import crypto from 'node:crypto';
import { Prisma, type Facture } from '../generated/prisma/client.js';
import type { EvenementBot } from '../socle/contrat.js';
import { prisma } from '../socle/db.js';
import { reglage } from '../socle/reglages.js';
import { moduleActif } from '../socle/site.js';
import { gradeDe, tousLesGrades } from '../socle/droits.js';
import { ErreurDiscord, ID_DISCORD, posterMessage, type ImageJointe } from '../socle/discord.js';
import type { IdentiteVerifiee } from '../socle/routes/discord-leger.js';
import { config } from '../socle/config.js';
import { devisExpire } from './devis.js';
import { imageDocument } from './facture-image.js';
import { Refus } from './refus.js';
import { tauxCommission } from './commission.js';
import { nomComplet } from './rh.js';
import { salonIntrouvable } from './salon-discord.js';
import { annoncerCommande, clientDeDetails, creerCommandeDepuisDevis, lignesDeDevis, numeroCommande, raisonSansCommande, suiteAccord } from './boutique.js';
import { salonClient } from './salon-dossier.js';
import { debutSemaineParis, finSemaineParis, instantEvenement, instantLogBot, instantParis, jourDeSemaineParis, jourParis, texteBorne as texte } from './texte.js';
import { exigerSemainesOuvertes, semaineDe, verrouSemaine } from './verrou-semaine.js';

const entier = (v: unknown): number => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };
// taux de taxe d'un paiement en jeu : décimal (7,5 %), gardé à deux chiffres après la virgule
const taux = (v: unknown): number => { const n = Math.round(Number(v) * 100) / 100; return Number.isFinite(n) ? n : 0; };

// ---------- envoi d'une facture sur Discord : dans le salon du contrat seulement ----------
// Une facture liée à un contrat (créée depuis son échéancier) utilise le salon posé sur le contrat ; une facture sans
// contrat (paiement en jeu, saisie libre) n'en a pas : la personne qui envoie donne alors le salon, gardé avec le document (factures.salon_discord_id).
async function salonDuContrat(contratId: number | null): Promise<string | null> {
  if (!contratId) return null;
  return (await prisma.contrat.findUnique({ where: { id: contratId }, select: { salonDiscordId: true } }))?.salonDiscordId ?? null;
}
// salon où poster pour un document : celui de son contrat ; à défaut celui saisi à la main pour lui, puis celui de la demande.
// Seul le salon d'un contrat porte le repère « salon introuvable » (contratId renvoyé null pour celui d'une demande).
async function salonDuDocument(f: { contratId: number | null; salonDiscordId: string | null; demandeId: number | null; details?: unknown }, repondant?: string): Promise<{ salon: string | null; contratId: number | null }> {
  const duContrat = await salonDuContrat(f.contratId);
  if (duContrat) return { salon: duContrat, contratId: f.contratId };
  if (f.salonDiscordId) return { salon: f.salonDiscordId, contratId: null };
  const deDemande = f.demandeId === null ? null : (await prisma.demande.findUnique({ where: { id: f.demandeId }, select: { salonDiscordId: true } }))?.salonDiscordId ?? null;
  if (deDemande) return { salon: deDemande, contratId: null };
  // client choisi à la saisie : son salon, s'il existe déjà ; devis au nom seul : celui de la personne qui vient de répondre
  const discordId = clientDeDetails(f.details)?.discordId ?? repondant;
  return { salon: discordId ? (await prisma.salonClient.findUnique({ where: { discordId } }))?.salonId ?? null : null, contratId: null };
}
// marque ou efface le repère « salon introuvable » sur le contrat propriétaire du salon utilisé
async function marquerSalon(contratId: number, introuvable: boolean): Promise<void> {
  await prisma.contrat.update({ where: { id: contratId }, data: { salonIntrouvableLe: introuvable ? new Date() : null } }).catch(() => {});
}

// devis : une facture marquée « devis » (devis.ts), « En attente d'accord » jusqu'au bon pour accord du client
export { devisExpire };
const jourFr = (d: Date) => d.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });

// message qui accompagne l'image du document : l'essentiel en une phrase, le détail est dans l'image
export function contenuMessageFacture(f: { id: number; numeroFacture: string; total: number; statutPaiement: string; nature?: string; dateEcheance?: Date | null; avoirDeId?: number | null }): string {
  const devis = f.nature === 'devis', le = f.dateEcheance ? jourFr(f.dateEcheance) : '';
  const suite = devis
    ? (f.statutPaiement === 'REFUSE' ? 'refusé' : devisExpire({ nature: 'devis', statutPaiement: f.statutPaiement, dateEcheance: f.dateEcheance ?? null }) ? `expiré depuis le ${le}` : f.statutPaiement === 'EN_ATTENTE' && le ? `valable jusqu’au ${le}` : '')
    : f.avoirDeId ? '' : ['PAID', 'PAYEE'].includes(f.statutPaiement) ? 'déjà réglée' : `à régler${le ? ` avant le ${le}` : ''}`;
  return `${devis ? 'Devis' : f.avoirDeId ? 'Avoir' : 'Facture'} **${f.numeroFacture || `n° ${f.id}`}** : ${Math.round(f.total).toLocaleString('fr-FR')} $${suite && `, ${suite}`}.`;
}

// l'image du document, prête à joindre
async function documentJoint(f: Facture): Promise<ImageJointe> {
  return { nom: `${f.nature === 'devis' ? 'devis' : 'facture'}-${(f.numeroFacture || String(f.id)).replace(/[^\w-]+/g, '-')}.png`, contenu: await imageDocument(f) };
}
// envoi sans surveillance mal parti : la raison reste sur la fiche et compte dans « À traiter » de l'Accueil jusqu'à un envoi réussi ou
// « Ignorer ». En SQL : maj_le ne doit pas bouger (il date le remboursement d'un avoir).
export async function noterEnvoi(factureId: number, probleme: string | null): Promise<void> {
  await prisma.$executeRaw`UPDATE factures SET envoi_probleme = ${probleme?.slice(0, 500) ?? null} WHERE id = ${factureId} AND envoi_probleme IS DISTINCT FROM ${probleme?.slice(0, 500) ?? null}`
    .catch(e => console.error('[facture] suivi de l’envoi', e));
}
export const raisonEnvoi = (e: unknown): string => e instanceof ErreurDiscord || e instanceof Refus ? e.message : 'Une erreur inattendue est survenue : réessayez.';
// première phrase : ce que le client n'a pas reçu, titre du bandeau (facturation.js, banniereEnvoi) ; ensuite, la raison
export const RIEN_RECU = 'Message non reçu par le client.';
const SANS_IMAGE = 'Image non reçue par le client.';
const SANS_SALON = `${RIEN_RECU} Aucun salon Discord n’est connu pour lui.`;
// documents que le client n'a pas reçus (ou sans l'image) : combien, de quelle nature, et le plus ancien (à ouvrir en premier)
export async function documentsNonRecus(natures: string[]): Promise<{ nombre: number; texte: string; premier: number | null }> {
  const r = await prisma.facture.groupBy({ by: ['nature'], where: { envoiProbleme: { not: null }, nature: { in: natures }, statutPaiement: { not: 'ANNULEE' } }, _count: true, _min: { id: true } });
  const nombre = r.reduce((n, g) => n + g._count, 0), s = nombre > 1 ? 's' : '';
  const quoi = r.length > 1 ? 'factures et devis non reçus' : r[0]?.nature === 'devis' ? `devis non reçu${s}` : `facture${s} non reçue${s}`;
  return { nombre, texte: `${nombre} ${quoi} par le client`, premier: nombre ? Math.min(...r.map(g => g._min.id!)) : null };
}
// envoi que personne ne surveille (facturation automatique, réponse du client) : l'image est un plus. Si elle ne se dessine pas, ou si
// le bot n'a pas « Joindre des fichiers » (403), le message part seul plutôt que pas du tout.
export async function posterAvecDocument(f: Facture, poster: (image?: ImageJointe) => Promise<unknown>): Promise<void> {
  const image = await documentJoint(f).catch(e => { console.error(`[facture] image de ${f.numeroFacture || f.id} impossible à dessiner`, e); return undefined; });
  try {
    await poster(image);
    await noterEnvoi(f.id, image ? null : `${SANS_IMAGE} Elle n’a pas pu être créée.`);
  } catch (e) {
    await noterEnvoi(f.id, `${RIEN_RECU} ${raisonEnvoi(e)}`);
    if (!image || !(e instanceof ErreurDiscord) || e.statut !== 403) throw e;
    console.error(`[facture] ${f.numeroFacture || f.id} : ${e.message} Message envoyé sans l’image.`);
    await poster();
    await noterEnvoi(f.id, `${SANS_IMAGE} ${e.message}`);
  }
}

// limite de débit Discord (429) : rien n'a été posté, l'envoi repart après le délai demandé, deux fois au plus (comme
// socle/synchro-discord.ts). Pour les envois de la tâche seulement : une page n'attend pas.
export async function apresLimite<T>(envoi: () => Promise<T>, attendre = (ms: number): Promise<unknown> => new Promise(r => setTimeout(r, ms))): Promise<T> {
  for (let essai = 0; ; essai++) {
    try { return await envoi(); }
    catch (e) {
      if (!(e instanceof ErreurDiscord) || e.statut !== 429 || essai >= 2 || e.reessayerApres > 30) throw e;
      await attendre((e.reessayerApres + 1) * 1000);
    }
  }
}

// envoi automatique (echeanciers.ts) : la phrase, l'image et le lien personnel pour confirmer la lecture. Pas de salon sur
// le contrat = noté sur la facture (la facturation automatique a exigé un salon à l'activation, mais il a pu être retiré depuis)
export async function envoyerFactureSurDiscord(factureId: number): Promise<boolean> {
  const f = await prisma.facture.findUnique({ where: { id: factureId } });
  if (!f?.contratId) return false;
  if (!(await salonDuContrat(f.contratId))) { await noterEnvoi(f.id, `${RIEN_RECU} Le contrat n’a plus de salon Discord : renseignez-le sur sa fiche.`); return false; }
  await envoyerLienSignature(factureId, '', contenuMessageFacture(f));
  return true;
}

// aucun salon utilisable pour ce document : la page ouvre alors la saisie de son identifiant (réponse « salonRequis »)
export class SalonRequis extends Refus {}

type DocumentEnvoye = { id: number; contratId: number | null; salonDiscordId: string | null; demandeId: number | null; details?: unknown };
// salon du client Discord, vérifié et recréé au besoin (salon-dossier.ts) ; null : il ne peut pas y en avoir (bot absent,
// catégorie non réglée ou refusée par Discord). Une panne de Discord se dit comme telle : un salon saisi n'y changerait rien.
// Ouvrir le salon enchaîne plusieurs appels Discord, derrière les tâches en cours du même client : on n'attend pas jusqu'à
// la coupure de nginx (60 s), après laquelle l'envoi continuerait et un second clic enverrait deux messages. La création se
// poursuit : l'envoi suivant trouve le salon.
const ATTENTE_SALON_MS = 20_000;
async function sansTropAttendre<T>(tache: Promise<T>): Promise<T> {
  let minuterie: NodeJS.Timeout | undefined;
  const limite = new Promise<never>((_, refuser) => { minuterie = setTimeout(() => refuser(new Refus('Discord est lent : le salon du client n’est pas encore prêt et rien n’a été envoyé. Réessayez dans une minute.', 503)), ATTENTE_SALON_MS); });
  try { return await Promise.race([tache, limite]); }
  finally { clearTimeout(minuterie); }
}
async function salonDuClient(client: { discordId: string; pseudoDiscord: string }): Promise<string | null> {
  // sans « demandes » ni « boutique », pas de réglage de catégorie (parametres.ts) : seul un salon déjà connu peut servir
  if (!moduleActif('demandes') && !moduleActif('boutique')) return (await prisma.salonClient.findUnique({ where: { discordId: client.discordId } }))?.salonId ?? null;
  try { return await sansTropAttendre(salonClient(client.discordId, client.pseudoDiscord)); }
  catch (e) {
    if (!(e instanceof ErreurDiscord)) throw e;
    if (e.statut === 0 || e.statut === 429 || e.statut >= 500) throw new Refus('Discord ne répond pas pour le moment : réessayez dans un instant.', 502);
    return null;
  }
}

// poste là où le document peut partir. Salon du contrat : le seul, et le seul à porter le repère « introuvable ». Sans lui :
// le salon donné à la main (il doit pouvoir remplacer un salon supprimé), gardé avec le document ; sinon celui gardé, puis celui de
// la demande, puis celui du client.
// Un salon que Discord ne connaît plus (404) passe au suivant ; plus aucun : SalonRequis.
// Avec l'image du document, le client est mentionné s'il est connu.
async function posterDocument(f: DocumentEnvoye, salonManuel: string, texteMessage: string, quoi: string, image?: ImageJointe): Promise<void> {
  const demande = f.demandeId === null ? null : await prisma.demande.findUnique({ where: { id: f.demandeId }, select: { salonDiscordId: true, discordId: true, pseudoDiscord: true } });
  const client = clientDeDetails(f.details) ?? demande;
  const mention = image && client && ID_DISCORD.test(client.discordId) ? [client.discordId] : [];
  const content = mention.length ? `<@${mention[0]}> ${texteMessage}` : texteMessage;
  const poster = (salon: string) => posterMessage(salon, { content }, mention, image);
  const duContrat = await salonDuContrat(f.contratId);
  if (duContrat) {
    try { await poster(duContrat); }
    catch (e) {
      if (salonIntrouvable(e)) await marquerSalon(f.contratId!, true);
      throw e;
    }
    return marquerSalon(f.contratId!, false);
  }
  const saisi = salonManuel.trim();
  if (saisi && !ID_DISCORD.test(saisi)) throw new SalonRequis(`Identifiant invalide : indiquez l’identifiant du salon Discord où envoyer ${quoi} (15 à 22 chiffres).`);
  const sources = saisi ? [async () => saisi] : [
    async () => f.salonDiscordId,
    async () => demande?.salonDiscordId ?? null,
    async () => (client ? salonDuClient(client) : null),
  ];
  let disparu = false;
  for (const source of sources) {
    const salon = await source();
    if (!salon) continue;
    try {
      await poster(salon);
      if (saisi) await prisma.$executeRaw`UPDATE factures SET salon_discord_id = ${saisi} WHERE id = ${f.id}`;   // maj_le inchangé (noterEnvoi)
      return;
    }
    catch (e) {
      if (!salonIntrouvable(e)) throw e;
      disparu = true;
    }
  }
  throw new SalonRequis(disparu
    ? `Ce salon est introuvable sur Discord (supprimé, ou invisible au bot) : indiquez l’identifiant du salon où envoyer ${quoi}.`
    : `Indiquez l’identifiant du salon Discord où envoyer ${quoi}.`);
}

// envoi par une personne : l'image du document et une phrase ; rien n'est enregistré
export async function envoyerFactureManuel(factureId: number, salonManuel: string): Promise<void> {
  const f = await prisma.facture.findUnique({ where: { id: factureId } });
  if (!f) throw new Refus('Facture introuvable.', 404);
  await posterDocument(f, salonManuel, contenuMessageFacture(f), f.nature === 'devis' ? 'le devis' : 'la facture', await documentJoint(f));
  await noterEnvoi(f.id, null);
}

// contrats (parmi ceux donnés) qui ont un salon : pour afficher « Envoyer sur Discord » sans demander de salon, sans un
// appel par ligne
export async function contratsAvecSalon(contratIds: readonly number[]): Promise<Set<number>> {
  if (!contratIds.length) return new Set();
  return new Set((await prisma.contrat.findMany({ where: { id: { in: [...contratIds] }, salonDiscordId: { not: null } }, select: { id: true } })).map(c => c.id));
}

// ---------- signature par le client : accusé de lecture, prouvé par sa connexion Discord ----------
// Lien à usage unique, valable 7 jours, envoyé dans le salon du contrat. Le client relit la facture, se connecte avec
// Discord (identité vérifiée, jamais saisie) et confirme : le site garde une copie figée du document et qui l'a signé.
// Réservée aux factures qui ont un client identifié (contrat, ou saisie manuelle avec un nom) : un paiement constaté en
// jeu n'a personne à qui envoyer un lien. Ce n'est pas une signature au sens juridique, seulement une trace de lecture.
const VALIDITE_LIEN_MS = 7 * 24 * 3600e3;
export const factureSignable = (f: { contratId: number | null; source: string; clientNom: string; avoirDeId?: number | null }): boolean =>
  f.avoirDeId == null && (f.contratId !== null || (f.source === 'manuel' && f.clientNom.trim() !== ''));

// RIB de la facture : proposé depuis le réglage (onglet Réglages de la Facturation), modifiable sur chaque facture saisie à la main
export const CLE_RIB = 'facturation.rib';
export const RIB_MAX = 60;
export const ribParDefaut = (): string => reglage(CLE_RIB) ?? '';
export const lireRib = (v: unknown): string => String(v ?? '').trim().slice(0, RIB_MAX);

// champs figés au moment de la signature : ceux de l'aperçu de la facture (facture-image.ts) ; une
// correction après coup (date, statut) ne change pas rétroactivement ce que le client a lu
// de details, seulement ce que le document affiche (liste blanche) : ni ID ni pseudo Discord du client sur la page publique
const detailsDocument = (d: Prisma.JsonValue | null): Prisma.InputJsonValue | typeof Prisma.JsonNull => {
  const articles = (d as { articles?: unknown } | null)?.articles;
  return Array.isArray(articles) ? { articles: (articles as Article[]).map(a => ({ name: a?.name, quantity: a?.quantity, unitPrice: a?.unitPrice })) as Prisma.InputJsonValue } : Prisma.JsonNull;
};
export const champsDocument = (f: { nature: string; numeroFacture: string; clientNom: string; sousTotal: number; livraison: number; reduction: number; total: number; statutPaiement: string; rib: string; dateFacture: Date; dateEcheance: Date | null; details: Prisma.JsonValue | null; source: string }) => ({
  nature: f.nature, numeroFacture: f.numeroFacture, clientNom: f.clientNom, sousTotal: f.sousTotal, livraison: f.livraison,
  reduction: f.reduction, total: f.total, statutPaiement: f.statutPaiement, rib: f.rib, dateFacture: f.dateFacture,
  dateEcheance: f.dateEcheance, details: detailsDocument(f.details) as Prisma.InputJsonValue, source: f.source,
});

// lien envoyé dans le salon du contrat : un nouveau jeton à chaque envoi (un renvoi invalide le précédent non signé).
// Devis : le lien vaut jusqu'à la date de validité (fin de journée, heure de Paris), à défaut 7 jours ; il s'envoie dans le salon
// du contrat ou de la demande, sinon dans celui que la personne donne.
// `annonce` : phrase qui présente la facture quand elle part seule (envoi automatique), avec son image.
export async function envoyerLienSignature(factureId: number, salonManuel = '', annonce = ''): Promise<void> {
  const f = await prisma.facture.findUnique({ where: { id: factureId } });
  if (!f) throw new Refus('Facture introuvable.', 404);
  const devis = f.nature === 'devis';
  if (!factureSignable(f)) throw new Refus(`${devis ? 'Ce devis n’a pas de client identifié à qui envoyer un lien d’accord.' : 'Cette facture n’a pas de client identifié à qui envoyer un lien de signature.'}`, 403);
  if (devis && f.statutPaiement === 'REFUSE') throw new Refus('Ce devis est refusé : remettez-le en attente d’accord avant de demander l’accord du client.', 409);
  if (devis && devisExpire(f)) throw new Refus('Ce devis a expiré : changez sa date de validité avant de demander l’accord du client.', 409);
  if (f.statutPaiement === 'ANNULEE') throw new Refus('Une facture annulée ne se signe pas.', 409);
  if (f.signatureSigneeLe) throw new Refus('Cette facture est déjà signée.', 409);
  if (devis && f.statutPaiement === 'COMMANDE') throw new Refus('Ce devis est devenu une commande : la suite se gère dans Commandes.', 409);
  // une facture ne se signe que depuis le salon de son contrat ; un devis suit les salons possibles (posterDocument)
  if (!devis && !(await salonDuContrat(f.contratId))) throw new Refus('Aucun salon Discord n’est renseigné sur le contrat de cette facture : le lien y est envoyé.', 404);
  const jeton = crypto.randomBytes(24).toString('hex');
  const fin = devis && f.dateEcheance ? new Date(instantParis(jourParis(f.dateEcheance), '23:59').getTime() + 59_000) : new Date(Date.now() + VALIDITE_LIEN_MS);
  await prisma.facture.update({ where: { id: factureId }, data: { signatureJeton: jeton, signatureExpireLe: fin } });
  const lien = `${config.baseUrl}/gestion/facture-signature.html?jeton=${jeton}`;
  const numero = f.numeroFacture || `n° ${f.id}`;
  const content = devis
    ? `Devis ${numero} — merci de le relire et de donner votre accord, ou de le refuser, en ligne (connexion Discord, lien valable ${f.dateEcheance ? `jusqu’au ${jourFr(f.dateEcheance)}` : '7 jours'}) : ${lien}`
    : `${annonce ? `${annonce} Merci` : `Facture ${numero} — merci`} de la relire et de confirmer votre lecture en ligne (connexion Discord, lien valable 7 jours) : ${lien}`;
  try {
    if (annonce) await posterAvecDocument(f, image => apresLimite(() => posterDocument(f, salonManuel, content, 'le lien', image)));
    else await posterDocument(f, salonManuel, content, 'le lien');
  }
  catch (e) {
    // envoi raté (aucun salon, salon introuvable, Discord muet) : le lien d'avant (ou aucun) reste, la fiche n'annonce pas un envoi qui n'a pas eu lieu
    await prisma.facture.updateMany({ where: { id: factureId, signatureJeton: jeton }, data: { signatureJeton: f.signatureJeton, signatureExpireLe: f.signatureExpireLe } });
    throw e;
  }
}

// facture désignée par un lien : inconnu, déjà servi ou périmé répondent pareil (rien n'indique qu'un jeton a existé)
async function factureDuJeton(jeton: string) {
  const f = /^[0-9a-f]{48}$/.test(jeton) ? await prisma.facture.findUnique({ where: { signatureJeton: jeton } }) : null;
  if (!f || !f.signatureExpireLe || f.signatureExpireLe.getTime() < Date.now() || devisExpire(f)) throw new Refus('Ce lien n’existe pas, a déjà servi ou a expiré. Demandez-en un nouveau.', 404);
  return f;
}
// `id` : le numéro affiché quand le devis n'en a pas (la copie figée, elle, ne le garde pas)
export async function infoLienSignature(jeton: string) {
  const f = await factureDuJeton(jeton);
  const { statutPaiement: _s, source: _o, ...document } = champsDocument(f);   // non affichés par la page : ne partent pas
  return { ...document, id: f.id };
}

// client pour qui le devis a été établi : choisi à la saisie, sinon l'auteur de la demande ; null : nom seul. Toute personne qui a
// le lien peut répondre (un salon se partage à plusieurs), mais la commande qui en naît reste à lui.
async function clientDuDevis(f: { demandeId: number | null; details?: unknown }): Promise<{ discordId: string; pseudo: string } | null> {
  const c = clientDeDetails(f.details) ?? (f.demandeId === null ? null : await prisma.demande.findUnique({ where: { id: f.demandeId }, select: { discordId: true, pseudoDiscord: true } }));
  return c && { discordId: c.discordId, pseudo: c.pseudoDiscord };
}
// ce qui fait d'un devis une facture : même fiche, « en attente » de paiement, datée du jour, origine gardée
const DEVENIR_FACTURE = () => ({ nature: 'facture', statutPaiement: 'EN_ATTENTE', dateFacture: new Date(), issueDuDevis: true, devisRefuseLe: null, devisRefusePar: null, dateEcheance: null, commissionTaux: tauxCommission() });   // la validité du devis n'est pas une échéance de paiement (gardée dans la copie figée)
const pseudoSur = (p: string) => p.replace(/[\\*_~`|>@#[\]()-]/g, c => `\\${c}`);

// signature : copie figée du document + identité Discord du signataire, jeton effacé (usage unique), puis confirmation
// dans le salon du contrat. Conditionnée au jeton encore posé : deux signatures simultanées n'en valident qu'une.
// Un devis qui reçoit son bon pour accord devient aussitôt la facture, ou une commande selon le réglage « Après l'accord du
// client » (il reste alors un devis, au statut COMMANDE). Copie figée = le devis tel que le client l'a lu.
export async function signerFacture(jeton: string, identite: IdentiteVerifiee): Promise<{ commande?: string; suivie?: boolean }> {
  const f = await factureDuJeton(jeton);
  const devis = f.nature === 'devis';
  // réglage « Après l'accord du client » : une commande plutôt qu'une facture, quand c'est possible
  const lignes = devis && suiteAccord() === 'commande' && !raisonSansCommande() ? lignesDeDevis(f.details) : null;
  const client = (lignes && await clientDuDevis(f)) || { discordId: identite.id, pseudo: identite.pseudo.slice(0, 100) };
  const { count, commande } = await prisma.$transaction(async tx => {
    // un devis accepté devient une facture datée d'aujourd'hui : la semaine en cours ne doit pas être figée par la DOT
    if (devis && !lignes) await exigerSemainesOuvertes(tx, [new Date()], 'Votre accord ne peut pas être enregistré pour le moment : contactez l’entreprise dans votre salon Discord.');
    const { count } = await tx.facture.updateMany({
      where: { id: f.id, signatureJeton: jeton },
      data: { signatureSigneeLe: new Date(), signatureDocumentFige: champsDocument(f), signatureJeton: null, signatureExpireLe: null, signatureDiscordId: identite.id, signatureDiscordPseudo: identite.pseudo.slice(0, 100), ...(lignes ? { statutPaiement: 'COMMANDE' } : devis ? DEVENIR_FACTURE() : {}) },
    });
    const commande = count && lignes ? await creerCommandeDepuisDevis(tx, f, lignes, { client, compteId: null, journal: `Créée depuis le devis ${f.numeroFacture || `n° ${f.id}`}, accepté par @${identite.pseudo}` }) : null;
    return { count, commande };
  });
  if (!count) throw new Refus('Ce lien a déjà servi. Demandez-en un nouveau.', 404);
  if (commande) annoncerCommande(commande);
  const { salon, contratId } = await salonDuDocument(f, identite.id);
  if (salon) {
    const numero = f.numeroFacture || `n° ${f.id}`;
    try {
      await confirmerDansSalon(f.id, salon, devis ? `✅ Devis ${numero} : bon pour accord de ${pseudoSur(identite.pseudo)} (Discord). ${commande ? `La commande n° ${numeroCommande(commande.id)} est créée.` : `Il devient la facture ${numero}.`}` : messageLecture(f, identite.pseudo));
      if (contratId) await marquerSalon(contratId, false);
    } catch (e) {
      if (contratId && salonIntrouvable(e)) await marquerSalon(contratId, true);
      // la signature est déjà enregistrée : une panne Discord ne doit pas la faire échouer
      else console.error('[facture] confirmation de signature (salon)', e);
    }
  } else await noterEnvoi(f.id, SANS_SALON);
  return commande ? { commande: numeroCommande(commande.id), suivie: client.discordId === identite.id } : {};
}

// réponse du client, dans son salon : la phrase et l'image du document tel qu'il est maintenant (la facture née du devis accepté)
export async function confirmerDansSalon(factureId: number, salon: string | null, content: string): Promise<void> {
  if (!salon) return noterEnvoi(factureId, SANS_SALON);
  const f = await prisma.facture.findUniqueOrThrow({ where: { id: factureId } });
  await posterAvecDocument(f, image => posterMessage(salon, { content }, [], image));
}
export const messageLecture = (f: { id: number; numeroFacture: string }, pseudo: string) => `✅ Facture ${f.numeroFacture || `n° ${f.id}`} lue et confirmée par ${pseudoSur(pseudo)} (Discord).`;

// refus du devis par le client (même lien, identité Discord vérifiée) : le devis reste un devis, « Refusé », lien effacé
export async function refuserDevisEnLigne(jeton: string, identite: IdentiteVerifiee): Promise<void> {
  const f = await factureDuJeton(jeton);
  if (f.nature !== 'devis') throw new Refus('Seul un devis se refuse.', 409);
  const { count } = await prisma.facture.updateMany({
    where: { id: f.id, signatureJeton: jeton, nature: 'devis' },
    data: { statutPaiement: 'REFUSE', devisRefuseLe: new Date(), devisRefusePar: identite.pseudo.slice(0, 100), signatureJeton: null, signatureExpireLe: null },
  });
  if (!count) throw new Refus('Ce lien a déjà servi. Demandez-en un nouveau.', 404);
  const { salon, contratId } = await salonDuDocument(f);
  if (!salon) return;
  try {
    await posterMessage(salon, { content: `❌ Devis ${f.numeroFacture || `n° ${f.id}`} refusé par ${pseudoSur(identite.pseudo)} (Discord).` });
    if (contratId) await marquerSalon(contratId, false);
  } catch (e) {
    if (contratId && salonIntrouvable(e)) await marquerSalon(contratId, true);
    else console.error('[facture] refus de devis (salon)', e);
  }
}

// gestes de l'équipe sur un devis : conditionnés à l'état lu (updateMany), deux personnes qui agissent ensemble ne le font pas deux fois
async function devisOu404(id: number) {
  const f = await prisma.facture.findUnique({ where: { id } });
  if (!f) throw new Refus('Facture introuvable.', 404);
  if (f.nature !== 'devis') throw new Refus('Cette fiche est déjà une facture : rechargez la page.', 409);
  return f;
}
const dejaFait = () => new Refus('Ce devis vient d’être modifié par quelqu’un d’autre : rechargez la page.', 409);
// « Transformer en facture » : validation à la main (accord donné à l'oral, en jeu) ; le lien d'accord envoyé ne sert plus
export async function transformerDevis(id: number): Promise<void> {
  const f = await devisOu404(id);
  if (f.statutPaiement === 'REFUSE') throw new Refus('Ce devis est refusé : remettez-le en attente d’accord avant de le transformer en facture.', 409);
  if (f.statutPaiement === 'COMMANDE') throw new Refus('Ce devis est devenu une commande : sa facture se fait depuis Commandes.', 409);
  // devenu facture, il est daté d'aujourd'hui et entre dans les totaux de la semaine en cours : elle ne doit pas être figée
  await prisma.$transaction(async tx => {
    await exigerSemainesOuvertes(tx, [new Date()], 'La déclaration de cette semaine est verrouillée : le devis ne peut pas y devenir une facture.');
    const { count } = await tx.facture.updateMany({ where: { id, nature: 'devis', statutPaiement: 'EN_ATTENTE' }, data: { ...DEVENIR_FACTURE(), signatureJeton: null, signatureExpireLe: null } });
    if (!count) throw dejaFait();
  });
}
// « Transformer en commande » : accord donné hors du site, la suite se gère dans Commandes
export async function commanderDevis(id: number, b: Record<string, unknown>, compteId: number): Promise<{ id: number; numero: string }> {
  const raison = raisonSansCommande();
  if (raison) throw new Refus(raison === 'bot' ? 'Les commandes passent par le bot Discord : ce devis ne peut devenir qu’une facture.' : 'La boutique est désactivée sur ce site.', 409);
  const f = await devisOu404(id);
  if (f.statutPaiement === 'REFUSE') throw new Refus('Ce devis est refusé : remettez-le en attente d’accord d’abord.', 409);
  if (f.statutPaiement !== 'EN_ATTENTE') throw dejaFait();
  const lignes = lignesDeDevis(f.details);
  if (!lignes) throw new Refus('Ce devis n’a pas d’articles utilisables pour une commande (1 à 50 lignes).', 409);
  const reception = b.reception === 'livraison' ? 'livraison' : b.reception === 'retrait' ? 'retrait' : null;
  if (!reception) throw new Refus('Choisissez le retrait sur place ou la livraison.');
  const demande = f.demandeId === null ? null : await prisma.demande.findUnique({ where: { id: f.demandeId }, select: { discordId: true, pseudoDiscord: true } });
  const source = clientDeDetails(f.details) ?? demande;
  const compte = await prisma.compte.findUnique({ where: { id: compteId }, select: { nom: true, pseudo: true } });
  const commande = await prisma.$transaction(async tx => {
    const { count } = await tx.facture.updateMany({ where: { id, nature: 'devis', statutPaiement: 'EN_ATTENTE' }, data: { statutPaiement: 'COMMANDE', signatureJeton: null, signatureExpireLe: null } });
    if (!count) throw dejaFait();
    return creerCommandeDepuisDevis(tx, f, lignes, {
      client: source ? { discordId: source.discordId, pseudo: source.pseudoDiscord } : null, reception, precision: String(b.precision ?? '').trim().slice(0, 500), compteId,
      journal: `Créée depuis le devis ${f.numeroFacture || `n° ${f.id}`} par ${compte?.nom || compte?.pseudo || 'l’équipe'}`,
    });
  });
  annoncerCommande(commande);
  return { id: commande.id, numero: numeroCommande(commande.id) };
}
export async function refuserDevis(id: number): Promise<void> {
  const f = await devisOu404(id);
  if (f.statutPaiement === 'COMMANDE') throw new Refus('Ce devis est devenu une commande : il ne se refuse plus.', 409);
  if (f.statutPaiement !== 'EN_ATTENTE') throw new Refus('Ce devis est déjà refusé.', 409);
  const { count } = await prisma.facture.updateMany({ where: { id, nature: 'devis', statutPaiement: 'EN_ATTENTE' }, data: { statutPaiement: 'REFUSE', devisRefuseLe: new Date(), devisRefusePar: null, signatureJeton: null, signatureExpireLe: null } });
  if (!count) throw dejaFait();
}
export async function remettreDevisEnAttente(id: number): Promise<void> {
  const f = await devisOu404(id);
  if (f.statutPaiement !== 'REFUSE') throw new Refus('Ce devis n’est pas refusé.', 409);
  const { count } = await prisma.facture.updateMany({ where: { id, nature: 'devis', statutPaiement: 'REFUSE' }, data: { statutPaiement: 'EN_ATTENTE', devisRefuseLe: null, devisRefusePar: null } });
  if (!count) throw dejaFait();
}

// ce que la liste montre d'une signature, sans jamais renvoyer le jeton (secret d'accès) ni la copie figée
export function resumeSignature(f: { signatureJeton: string | null; signatureExpireLe: Date | null; signatureSigneeLe: Date | null; signatureDiscordPseudo: string | null }) {
  return {
    signeeLe: f.signatureSigneeLe, signeePar: f.signatureSigneeLe ? f.signatureDiscordPseudo : null,
    lienEnvoye: !!f.signatureJeton && !!f.signatureExpireLe && f.signatureExpireLe.getTime() > Date.now(),
  };
}

// ---------- catalogue de prestations : raccourci de saisie d'un article de facture, jamais obligatoire ----------
// Une prestation « Vendu sur la boutique » (module « boutique ») y apparaît avec sa photo (image d'apparence « article-<id> »),
// sa catégorie et sa description, dans l'ordre du catalogue.
export async function listerCatalogue() {
  const [articles, photos] = await Promise.all([
    prisma.catalogueFacture.findMany({ orderBy: [{ position: 'asc' }, { nom: 'asc' }], include: { categorie: { select: { nom: true } } } }),
    prisma.apparenceImage.findMany({ where: { cle: { startsWith: 'article-' } }, select: { cle: true, majLe: true } }),
  ]);
  const photo = new Map(photos.map(p => [p.cle, p.majLe.getTime()]));
  // la gestion lit la photo par sa route privée : une prestation hors boutique n'a pas d'adresse publique
  return articles.map(a => ({ ...a, categorie: a.categorie?.nom ?? '', photo: photo.has(`article-${a.id}`) ? `/api/compta/catalogue/${a.id}/photo?v=${photo.get(`article-${a.id}`)}` : null }));
}

async function champsCatalogue(b: Record<string, unknown>) {
  const nom = texte(b.nom, 200);
  if (!nom) throw new Refus('Donnez un nom à la prestation.');
  const prix = Math.round(Number(b.prix));
  if (!Number.isFinite(prix) || prix < 0 || prix > 2_147_483_647) throw new Refus('Le prix doit être un nombre positif.');
  // poids en grammes (la page saisit des kg) ; null l'efface, absent le laisse tel quel
  const poidsGrammes = b.poidsGrammes;
  if (poidsGrammes != null && (typeof poidsGrammes !== 'number' || !Number.isInteger(poidsGrammes) || poidsGrammes < 1 || poidsGrammes > 2_147_483_647)) {
    throw new Refus('Indiquez le poids en kg, au gramme près (par exemple 0,75), ou laissez le champ vide.');
  }
  return {
    nom, prix, enBoutique: b.enBoutique === true, disponible: b.disponible !== false,
    categorieId: await categorieOuNull(b.categorieId), description: texte(b.description, 160),
    ...(poidsGrammes === undefined ? {} : { poidsGrammes }),
  };
}
async function categorieOuNull(v: unknown): Promise<number | null> {
  if (v === null || v === undefined || v === '') return null;
  const c = await prisma.categorieCatalogue.findUnique({ where: { id: Number(v) || 0 } });
  if (!c) throw new Refus('Cette catégorie n’existe plus : rouvrez la fiche.', 409);
  return c.id;
}

// ---------- catégories du catalogue : gérées comme les types de contrat (nom seul, ordre alphabétique) ----------
export const listeCategoriesCatalogue = () => prisma.categorieCatalogue.findMany({ select: { id: true, nom: true }, orderBy: [{ position: 'asc' }, { nom: 'asc' }] });
function nomCategorie(v: unknown): string {
  const nom = texte(v, 40);
  if (!nom) throw new Refus('Donnez un nom à la catégorie.');
  return nom;
}
const categorieEnDouble = (e: unknown) => {
  if ((e as { code?: string }).code === 'P2002') throw new Refus('Une catégorie porte déjà ce nom.', 409);
  if ((e as { code?: string }).code === 'P2025') throw new Refus('Catégorie introuvable.', 404);
  throw e;
};
export async function ajouterCategorieCatalogue(v: unknown): Promise<void> {
  if (await prisma.categorieCatalogue.count() >= 30) throw new Refus('30 catégories au plus : regroupez-en avant d’en créer une autre.');
  await prisma.categorieCatalogue.create({ data: { nom: nomCategorie(v) } }).catch(categorieEnDouble);
}
export async function renommerCategorieCatalogue(id: number, v: unknown): Promise<void> {
  await prisma.categorieCatalogue.update({ where: { id }, data: { nom: nomCategorie(v) } }).catch(categorieEnDouble);
}
// les prestations de la catégorie restent, sans catégorie (onDelete: SetNull)
export async function supprimerCategorieCatalogue(id: number): Promise<void> {
  await prisma.categorieCatalogue.delete({ where: { id } }).catch(categorieEnDouble);
}

export async function ajouterArticleCatalogue(b: Record<string, unknown>) {
  if (await prisma.catalogueFacture.count() >= 200) throw new Refus('200 prestations au plus : retirez-en avant d’en ajouter une autre.');
  const position = (await prisma.catalogueFacture.aggregate({ _max: { position: true } }))._max.position ?? -1;
  return prisma.catalogueFacture.create({ data: { ...(await champsCatalogue(b)), position: position + 1 } });
}

export async function modifierArticleCatalogue(id: number, b: Record<string, unknown>): Promise<void> {
  try { await prisma.catalogueFacture.update({ where: { id }, data: await champsCatalogue(b) }); }
  catch (e) { if ((e as { code?: string }).code === 'P2025') throw new Refus('Prestation introuvable.', 404); throw e; }
}

// ordre de la poignée (glisser-déposer ou flèches) : la liste complète des identifiants, dans l'ordre voulu
export async function ordonnerCatalogue(ids: unknown): Promise<void> {
  const existants = (await prisma.catalogueFacture.findMany({ select: { id: true } })).map(a => a.id);
  if (!Array.isArray(ids) || ids.length !== existants.length || !existants.every(id => ids.includes(id))) throw new Refus('Le catalogue a changé entre-temps : rechargez la page.', 409);
  await prisma.$transaction(ids.map((id, position) => prisma.catalogueFacture.update({ where: { id: Number(id) }, data: { position } })));
}

// sa photo part au nettoyage du stockage comme un remplacement normal ; factures et commandes passées gardent nom et prix figés
export async function supprimerArticleCatalogue(id: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM catalogue_factures WHERE id = ${id} FOR UPDATE`;   // même verrou que changerImage : pas de photo orpheline
    const photo = await tx.apparenceImage.findUnique({ where: { cle: `article-${id}` } });
    if (photo) {
      await tx.apparenceImage.delete({ where: { cle: `article-${id}` } });
      await tx.imageRetiree.create({ data: { cle: photo.cleImage, url: photo.url, cleMini: photo.cleMini, urlMini: photo.urlMini } });
    }
    await tx.catalogueFacture.deleteMany({ where: { id } });
  });
}

// ---------- quota hebdomadaire de montant facturé, par grade (le palier choisi pour le grade, page Paie) ----------
// Un grade sans ligne n'a pas de quota (0, jamais « en retard »). Consultation : page Quota, onglets Quota facture et
// Classements (classementFactures ci-dessous).
export async function quotasFacture() {
  const lignes = await prisma.facturesQuotaGrade.findMany();
  const parGrade = new Map(lignes.map(l => [l.gradeCle, l.quota]));
  return tousLesGrades().map(g => ({ cle: g.cle, libelle: g.libelle, quota: parGrade.get(g.cle) ?? 0 }));
}

type Article = { name?: unknown; unitPrice?: unknown; quantity?: unknown; weightGrams?: unknown };

// Traitement de l'événement order.updated (entreprise.webhooks) : upsert sur l'identifiant de commande du bot — un
// renvoi (changement de statut, régénération de facture) remplace l'état précédent plutôt que d'en créer un second.
// Le bot n'envoie que l'ID Discord du client (pas de nom affiché) : clientNom le garde tel quel.
export async function recevoirFactureCommande(e: EvenementBot): Promise<void> {
  const p = e.payload as Record<string, unknown> | null;
  if (!p || typeof p !== 'object') { console.warn('[facture] événement order.updated ignoré : contenu absent'); return; }
  const idBot = texte(p.orderId, 100);
  if (!idBot) { console.warn('[facture] événement order.updated ignoré : pas de orderId'); return; }
  // bornée comme les réponses de candidature (rh.ts) : une commande à très nombreux articles ne doit pas gonfler
  // sans limite details.articles, réécrit en entier à chaque renvoi (changement de statut)
  const articles = (Array.isArray(p.items) ? p.items as Article[] : []).filter(a => a && typeof a === 'object').slice(0, 50).map(a => ({
    name: texte(a.name, 120),
    unitPrice: entier(a.unitPrice),
    quantity: entier(a.quantity),
    weightGrams: entier(a.weightGrams),
  }));
  const montants = [p.subtotal, p.deliveryFee, p.discountAmount, p.total].map(entier);
  if (montants.some(n => n < 0 || n > 2_147_483_647) || articles.some(a => a.unitPrice < 0 || a.unitPrice > 2_147_483_647 || a.quantity < 0 || a.quantity > 2_147_483_647)) {
    console.warn('[facture] événement order.updated ignoré : montant invalide');
    return;
  }
  const data = {
    source: 'order',
    numeroFacture: texte(p.invoiceNumber, 100),
    clientNom: texte(p.customerId, 200),
    sousTotal: entier(p.subtotal),
    livraison: entier(p.deliveryFee),
    reduction: entier(p.discountAmount),
    total: entier(p.total),
    statutPaiement: texte(p.paymentStatus, 20),
    details: {
      articles,
      ticketId: texte(p.ticketId, 100),
      channelId: texte(p.channelId, 100),
      confirmed: !!p.confirmed,
      status: texte(p.status, 20),
      discountPercent: entier(p.discountPercent),
      sentAt: e.sentAt,   // pour reconnaître une ancienne livraison arrivée après une plus récente
    },
  };
  // une nouvelle tentative du bot (après une panne) peut arriver après un événement plus récent (ou le même) : elle ne doit
  // pas le remplacer. Lecture et écriture sous un verrou par commande : deux livraisons simultanées ne se croisent pas.
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'order:' + idBot}))`;
    const existante = await tx.facture.findUnique({ where: { idBot }, select: { id: true, details: true, dateFacture: true } });
    const dernier = Date.parse(String((existante?.details as Record<string, unknown> | null)?.sentAt ?? ''));
    if (Number.isFinite(dernier) && dernier >= Date.parse(e.sentAt)) return;
    // semaine figée par la DOT (celle de la facture existante, ou de la date à créer) : un renvoi ne change plus ni montant ni statut
    const dateFacture = existante?.dateFacture ?? instantEvenement(p, e.sentAt);
    if (await verrouSemaine(tx, semaineDe(dateFacture))) { console.warn('[facture] événement order.updated ignoré : semaine verrouillée'); return; }
    // un avoir a déjà repris ses montants : les réécrire fausserait le net. Seul details suit (dont status : une annulation
    // écarte alors la facture et son avoir), montants et statut restent
    if (existante && await tx.facture.findUnique({ where: { avoirDeId: existante.id }, select: { id: true } })) {
      await tx.facture.update({ where: { id: existante.id }, data: { details: data.details } });
      console.warn(`[facture] order.updated reçu pour la facture n° ${existante.id}, qui a un avoir : montants et statut gardés, à vérifier`);
      return;
    }
    await tx.facture.upsert({ where: { idBot }, create: { idBot, dateFacture, ...data }, update: data });
  });
}

// Clé d'idempotence d'un paiement constaté en jeu : même logique que clesRun (run.ts) — clé « v2 » fondée sur messageId +
// embedIndex quand le bot les joint, sinon clé d'avant ; `anciens` : clés d'une ligne enregistrée avant la mise à jour.
export function clesFacture(p: Record<string, unknown>, sentAt: unknown, log: Date, discordId: string, montant: number): { idBot: string; anciens: string[] } {
  const parsed = (p.parsed ?? {}) as Record<string, unknown>;
  const h = (v: string) => 'inv-' + crypto.createHash('sha256').update(v).digest('hex').slice(0, 40);
  const v1 = h(JSON.stringify([log.toISOString(), discordId, p.jobId, parsed.payerName, montant]));
  // factures enregistrées avant l'abandon du repli sur sentAt : leur identifiant se calculait avec l'heure d'envoi
  const sentAncien = h([sentAt, discordId, parsed.amount, parsed.payerName, p.jobId, p.logTimestamp, p.description].map(v => String(v ?? '')).join('|'));
  const msg = String(p.messageId ?? ''), rang = p.embedIndex;
  if (/^\d{15,22}$/.test(msg) && typeof rang === 'number' && Number.isInteger(rang) && rang >= 0 && rang <= 100) {
    return { idBot: h(JSON.stringify(['v2', msg, rang])), anciens: [v1, sentAncien] };
  }
  return { idBot: v1, anciens: [sentAncien] };
}

// Traitement de l'événement monitoring.invoice (entreprise.webhooks) : paiement d'une facture constaté en jeu, lu par
// le bot dans un salon de monitoring FiveM (docs/webhooks.md). Pas d'identifiant du bot propre à l'événement : le
// dédoublonnage des renvois est déjà assuré par le socle (empreinte du corps, socle/routes/webhooks.ts).
// playerDiscord/playerName (même champs que monitoring.sale, entreprise/run.ts) identifient l'employé qui a
// enregistré le paiement en jeu, jamais le client : parsed.payerName (texte libre du log, sans identifiant fiable)
// ne sert qu'à l'affichage (clientNom).
export async function recevoirFactureMonitoring(e: EvenementBot): Promise<void> {
  const p = e.payload as Record<string, unknown> | null;
  const parsed = p?.parsed as Record<string, unknown> | null | undefined;
  // forme inattendue (description du log FiveM non reconnue par le bot) : ignorée, mais consignée — seule trace si
  // le bot change de format
  if (!p || typeof p !== 'object' || !parsed || typeof parsed !== 'object') {
    // seules les clés sont journalisées : la valeur peut porter des données personnelles (pseudo, description)
    console.warn('[facture] événement monitoring.invoice ignoré : forme inattendue', p && typeof p === 'object' ? Object.keys(p) : typeof p);
    return;
  }
  const discordId = texte(p.playerDiscord, 22);
  const nom = texte(p.playerName, 120).replace(/[`*_<>@]/g, '');
  // rattachement par ID Discord seulement : le pseudo en jeu est modifiable et pas garanti unique, un homonyme
  // créditerait la mauvaise fiche (donc son quota et sa paie). Une fiche inactive (employé parti) n'est jamais créditée.
  const employe = /^\d{15,22}$/.test(discordId) ? await prisma.employe.findFirst({ where: { discordId, statut: 'actif' } }) : null;
  // montant hors bornes (colonne entière) : donnée invalide, ignorée — un 500 ferait réessayer le bot dix fois pour rien
  const montant = entier(parsed.amount);
  if (montant <= 0 || montant > 2_147_483_647) {
    console.warn('[facture] événement monitoring.invoice ignoré : montant invalide');
    return;
  }
  // Le bot rejoue les paiements qu'une coupure lui a fait manquer avec un nouveau sentAt (docs/webhooks.md) : seul logTimestamp
  // identifie le log. Absent ou illisible : ignoré sans erreur (le bot ne réessaie pas) plutôt que de risquer un doublon.
  const log = typeof p.logTimestamp === 'string' ? new Date(p.logTimestamp) : null;
  if (!log || Number.isNaN(log.getTime())) { console.warn('[facture] événement monitoring.invoice ignoré : logTimestamp absent ou illisible'); return; }
  // empreinte : l'ID tel qu'avant `texteBorne`, pour que les logs déjà reçus gardent leur clé à l'octet près
  const { idBot, anciens } = clesFacture(p, e.sentAt, log, String(p.playerDiscord ?? '').trim().slice(0, 22), montant);
  for (const ancien of anciens) if (await prisma.facture.findUnique({ where: { idBot: ancien }, select: { id: true } })) return;
  const dateFacture = instantLogBot(p, e.sentAt);
  // semaine verrouillée par la DOT : paiement abandonné, ni ajouté à cette semaine ni déplacé dans une autre ; contrôle
  // refait sous le verrou de la semaine, dans la transaction de l'écriture (verrou-semaine.ts)
  const enregistree = await prisma.$transaction(async tx => {
    if (await verrouSemaine(tx, semaineDe(dateFacture))) return false;
    await tx.facture.create({
      data: {
        idBot,
        dateFacture,
        source: 'monitoring',
        clientNom: texte(parsed.payerName, 200),
        sousTotal: montant,
        total: montant,
        statutPaiement: 'PAID',
        employeId: employe?.id ?? null,
        details: {
          jobId: texte(p.jobId, 100),
          playerDiscord: discordId,
          playerName: nom,
          taxPercent: taux(parsed.taxPercent),
          description: texte(p.description, 500),
        },
      },
    });
    return true;
  }).catch(err => { if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return true; throw err; });   // déjà enregistré
  if (!enregistree) console.warn('[facture] événement monitoring.invoice ignoré : semaine verrouillée');
}

// Factures qui comptent dans les totaux (quota, classement, paie, DOT) : jamais un devis ; une facture annulée sans avoir (saisie manuelle
// passée à « annulée ») ne compte plus ; une annulée AVEC avoir reste comptée, et son avoir (montants négatifs) la compense.
// Une commande du bot annulée (details.status = CANCELLED) ne compte plus non plus, ni l'avoir émis avant son annulation (sinon
// le montant serait déduit deux fois). debut/fin (facultatifs) bornent la recherche des exclusions à la période de l'appelant,
// qui filtre lui-même dateFacture : sans eux, toute la table est relue.
export async function facturesComptees(debut?: Date, fin?: Date, db: Prisma.TransactionClient = prisma): Promise<Prisma.FactureWhereInput> {
  const plage = (col: 'f.date_facture' | 'a.date_facture') => debut && fin ? Prisma.sql`AND ${Prisma.raw(col)} >= ${debut} AND ${Prisma.raw(col)} < ${fin}` : Prisma.empty;
  // seules les annulées SANS avoir sont écartées : la liste reste courte, quel que soit le nombre d'avoirs de l'historique
  const exclues = await db.$queryRaw<{ id: number }[]>`SELECT f.id FROM factures f WHERE f.statut_paiement = 'ANNULEE' AND NOT EXISTS (SELECT 1 FROM factures a WHERE a.avoir_de_id = f.id) ${plage('f.date_facture')}
    UNION SELECT f.id FROM factures f WHERE f.source = 'order' AND f.details ->> 'status' = 'CANCELLED' ${plage('f.date_facture')}
    UNION SELECT a.id FROM factures a JOIN factures f ON f.id = a.avoir_de_id WHERE f.source = 'order' AND f.details ->> 'status' = 'CANCELLED' ${plage('a.date_facture')}`;
  // un devis ne compte nulle part : seule la facture qu'il deviendra compte (nature « facture »)
  return { id: { notIn: exclues.map(f => f.id) }, nature: 'facture' };
}

// total de l'équipe seul (Accueil) : le même que montantSemaine de classementFactures
export async function totalFactures(lundi: string): Promise<number> {
  const debut = debutSemaineParis(lundi), fin = finSemaineParis(debut);
  const r = await prisma.facture.aggregate({ where: { dateFacture: { gte: debut, lt: fin }, ...await facturesComptees(debut, fin) }, _sum: { total: true } });
  return r._sum.total ?? 0;
}

// ---------- classement et quota de facturation (page Quota, onglet Quota facture / Classements) ----------
// Seul un paiement constaté en jeu (monitoring.invoice, employeId résolu à la réception ci-dessus) crédite un
// employé : une commande boutique (order.updated) n'identifie que le client, et une facture saisie à la main depuis
// la gestion (compteId, l'auteur de la saisie) n'est pas nécessairement celui qui a encaissé en jeu. Le montant total
// de la semaine (team-wide, en tête de page) compte tout de même toutes les sources, comme classementRuns
// (entreprise/run.ts) compte toute vente, rattachée ou non à une fiche.
export async function classementFactures(semaineDemandee?: string) {
  const semaineCourante = debutSemaineParis();
  const debut = semaineDemandee ? debutSemaineParis(semaineDemandee) : semaineCourante;
  if (debut > semaineCourante) debut.setTime(semaineCourante.getTime());
  const fin = finSemaineParis(debut);
  const comptees = await facturesComptees(debut, fin);
  const [employes, factures, total, quotas] = await Promise.all([
    prisma.employe.findMany({ where: { statut: 'actif' } }),
    prisma.facture.groupBy({ by: ['employeId'], where: { dateFacture: { gte: debut, lt: fin }, employeId: { not: null }, ...comptees }, _sum: { total: true } }),
    prisma.facture.aggregate({ where: { dateFacture: { gte: debut, lt: fin }, ...comptees }, _sum: { total: true } }),
    quotasFacture(),
  ]);
  const montantParEmploye = new Map(factures.map(f => [f.employeId as number, f._sum.total ?? 0]));
  const quotaParGrade = new Map(quotas.map(q => [q.cle, q.quota]));
  const lignes = employes
    .map(e => {
      const montant = montantParEmploye.get(e.id) ?? 0;
      const quota = quotaParGrade.get(e.gradeCle) ?? 0;
      const g = gradeDe(e.gradeCle);
      return { id: e.id, nomComplet: nomComplet(e), grade: e.gradeCle, gradeLibelle: g?.libelle ?? e.gradeCle, position: g?.position ?? Number.MAX_SAFE_INTEGER, montant, quota };
    })
    .sort((a, b) => a.position - b.position || a.nomComplet.localeCompare(b.nomComplet, 'fr'));
  const classement = [...lignes].filter(l => l.montant > 0).sort((a, b) => b.montant - a.montant).slice(0, 5);
  return {
    debutSemaine: jourDeSemaineParis(debut),
    semaineCourante: jourDeSemaineParis(semaineCourante),
    montantSemaine: total._sum.total ?? 0,
    objectifEquipe: objectifEquipe('facture_objectif_hebdo'),
    employes: lignes.map(({ position, ...l }) => l),
    classement: classement.map(({ position, ...l }) => l),
  };
}
