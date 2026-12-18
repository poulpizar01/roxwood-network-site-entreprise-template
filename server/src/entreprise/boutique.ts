// ENTREPRISE — boutique du site (module « boutique ») : le client choisit dans le catalogue de facturation (articles
// « Vendu sur la boutique »), se connecte avec Discord (identité prouvée, jamais saisie) et envoie sa commande ; rien
// n'est payé en ligne. L'équipe la suit dans gestion/commandes.html, la fait avancer, la facture (facture de source
// « boutique », envoyée dans le salon du client). Une commande payée puis annulée reçoit un avoir « à rembourser »,
// qui passe à « payé » quand l'équipe confirme avoir rendu la somme en jeu. Les commandes arrivent du bot Discord OU du
// site (Réglages des commandes), jamais des deux : en mode bot, la boutique du site est fermée et order.updated reprend.
import { Prisma, type Commande } from '../generated/prisma/client.js';
import { config } from '../socle/config.js';
import { prisma } from '../socle/db.js';
import { ID_DISCORD, posterMessage } from '../socle/discord.js';
import { definirReglage, reglage } from '../socle/reglages.js';
import { moduleActif } from '../socle/site.js';
import type { IdentiteVerifiee } from '../socle/routes/discord-leger.js';
// facture.ts se charge au moment de l'appel : il remonte jusqu'à index.ts (rh.ts → grades-imposes), et les routes du
// module sont importées par un await au chargement d'index.ts, qui ne se résoudrait jamais (ENTREPRISE.md, Modules)
const moduleFacture = () => import('./facture.js');
import { Refus } from './refus.js';
import { enArrierePlan, salonClient } from './salon-dossier.js';
import { exigerSemainesOuvertes } from './verrou-semaine.js';

export const STATUTS_COMMANDE = ['recue', 'preparation', 'prete', 'terminee', 'annulee'] as const;
export type StatutCommande = typeof STATUTS_COMMANDE[number];
const EN_COURS: StatutCommande[] = ['recue', 'preparation', 'prete', 'terminee'];
export const LIBELLES_STATUT: Record<StatutCommande, string> = { recue: 'Reçue', preparation: 'En préparation', prete: 'Prête', terminee: 'Terminée', annulee: 'Annulée' };
const QUANTITE_MAX = 20, LIGNES_MAX = 30, RECUES_MAX = 3;
const PAYEES = ['PAYEE', 'PAID'];

const texte = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
export const numeroCommande = (id: number) => String(id).padStart(4, '0');
// un nom de personnage contenant @everyone ou du Markdown s'affiche tel quel dans Discord
const brut = (s: string) => s.replace(/[\\*_~`|>@#[\]()-]/g, c => `\\${c}`);

// ---------- réglages (Commandes → Réglages des commandes ; ouverture en tête de la page Commandes) ----------
export const CLES = { mode: 'boutique.mode', ouverte: 'boutique.ouverte', message: 'boutique.message_fermee', frais: 'boutique.frais_livraison', offerte: 'boutique.livraison_offerte_des' };
export type ModeBoutique = 'bot' | 'site';
// « site » tant que rien n'est choisi : allumer le module, c'est vouloir la boutique du site
// sans le module « facturation », toujours le site : les commandes du bot arrivent en factures
export const modeBoutique = (): ModeBoutique => (moduleActif('boutique') && moduleActif('facturation') && reglage(CLES.mode) === 'bot' ? 'bot' : 'site');
const entierOu = (v: string | null, defaut: number | null) => (v === null || v === '' || !Number.isFinite(Number(v)) ? defaut : Number(v));
export function reglagesBoutique() {
  return {
    mode: modeBoutique(),
    facturation: moduleActif('facturation'),
    ouverte: reglage(CLES.ouverte) !== '0',
    message: reglage(CLES.message) ?? '',
    fraisLivraison: entierOu(reglage(CLES.frais), 0) as number,
    livraisonOfferteDes: entierOu(reglage(CLES.offerte), null),
  };
}
const montant = (v: unknown, nom: string): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 10_000_000) throw new Refus(`${nom} : un nombre entier positif.`);
  return n;
};
export async function definirReglagesBoutique(b: Record<string, unknown>): Promise<void> {
  if (b.mode !== 'bot' && b.mode !== 'site') throw new Refus('Choisissez d’où arrivent les commandes.');
  if (b.mode === 'bot' && !moduleActif('facturation')) throw new Refus('Les commandes du bot demandent la facturation, désactivée sur ce site.', 409);
  const frais = montant(b.fraisLivraison ?? 0, 'Frais de livraison');
  const offerte = b.livraisonOfferteDes === null || b.livraisonOfferteDes === '' || b.livraisonOfferteDes === undefined ? null : montant(b.livraisonOfferteDes, 'Livraison offerte à partir de');
  await definirReglage(CLES.mode, b.mode);
  await definirReglage(CLES.frais, String(frais));
  await definirReglage(CLES.offerte, offerte === null ? null : String(offerte));
}
export async function definirOuverture(b: Record<string, unknown>): Promise<void> {
  const ouverte = b.ouverte === true;
  await definirReglage(CLES.ouverte, ouverte ? '1' : '0');
  if (!ouverte) await definirReglage(CLES.message, texte(b.message, 200) || null);
}

// ---------- calcul d'une commande (pur, testé) : le serveur ne croit que les identifiants et les quantités ----------
type ArticleCatalogue = { id: number; nom: string; prix: number; poidsGrammes?: number | null; enBoutique: boolean; disponible: boolean };
// poids d'une unité en grammes, figé comme le prix (null : l'article n'en a pas ; absent : commande d'avant le poids)
export type LigneCommande = { articleId: number; nom: string; prix: number; poidsGrammes?: number | null; quantite: number };
export const fraisLivraison = (sousTotal: number, reception: string, r: { fraisLivraison: number; livraisonOfferteDes: number | null }) =>
  reception !== 'livraison' || (r.livraisonOfferteDes !== null && sousTotal >= r.livraisonOfferteDes) ? 0 : r.fraisLivraison;

export function calculerCommande(demandees: unknown, catalogue: ArticleCatalogue[], reception: string, r: { fraisLivraison: number; livraisonOfferteDes: number | null }) {
  if (!Array.isArray(demandees) || !demandees.length) throw new Refus('Votre panier est vide.');
  if (demandees.length > LIGNES_MAX) throw new Refus(`${LIGNES_MAX} articles différents au plus par commande.`);
  const parId = new Map(catalogue.map(a => [a.id, a]));
  const vus = new Set<number>();
  const lignes: LigneCommande[] = demandees.map(d => {
    const id = Number((d as { id?: unknown })?.id), quantite = Number((d as { quantite?: unknown })?.quantite);
    const a = parId.get(id);
    if (!a || !a.enBoutique) throw new Refus('Un article de votre panier n’est plus en vente : retirez-le, puis renvoyez la commande.', 409);
    if (!a.disponible) throw new Refus(`« ${a.nom} » est indisponible pour le moment : retirez-le, puis renvoyez la commande.`, 409);
    if (!Number.isInteger(quantite) || quantite < 1 || quantite > QUANTITE_MAX) throw new Refus(`Quantité de « ${a.nom} » : de 1 à ${QUANTITE_MAX}.`);
    if (vus.has(id)) throw new Refus('Un même article apparaît deux fois dans le panier.');
    vus.add(id);
    return { articleId: a.id, nom: a.nom, prix: a.prix, poidsGrammes: a.poidsGrammes ?? null, quantite };
  });
  const sousTotal = lignes.reduce((t, l) => t + l.prix * l.quantite, 0);
  const livraison = fraisLivraison(sousTotal, reception, r);
  return { lignes, sousTotal, livraison, total: sousTotal + livraison };
}

// modification par l'équipe (pure, testée) : une ligne déjà commandée garde son nom, son prix et son poids figés ; un article
// ajouté prend ceux du catalogue (toute prestation, vendue en ligne ou non : l'équipe ajoute ce qu'elle veut facturer)
export const QUANTITE_MAX_EQUIPE = 99;
export function lignesModifiees(demandees: unknown, actuelles: LigneCommande[], catalogue: { id: number; nom: string; prix: number; poidsGrammes?: number | null }[]): LigneCommande[] {
  if (!Array.isArray(demandees) || !demandees.length) throw new Refus('Une commande garde au moins un article : pour tout retirer, annulez-la.');
  if (demandees.length > LIGNES_MAX) throw new Refus(`${LIGNES_MAX} articles différents au plus par commande.`);
  const vus = new Set<number>();
  return demandees.map(d => {
    const id = Number((d as { articleId?: unknown })?.articleId), quantite = Number((d as { quantite?: unknown })?.quantite);
    const ligne = actuelles.find(l => l.articleId === id), a = catalogue.find(x => x.id === id);
    if (!ligne && !a) throw new Refus('Un article ajouté n’existe plus dans le catalogue : rechargez la page.', 409);
    const nom = ligne?.nom ?? a!.nom;
    if (!Number.isInteger(quantite) || quantite < 1 || quantite > QUANTITE_MAX_EQUIPE) throw new Refus(`Quantité de « ${nom} » : de 1 à ${QUANTITE_MAX_EQUIPE}.`);
    if (vus.has(id)) throw new Refus(`« ${nom} » apparaît deux fois.`);
    vus.add(id);
    return ligne ? { ...ligne, quantite } : { articleId: a!.id, nom: a!.nom, prix: a!.prix, poidsGrammes: a!.poidsGrammes ?? null, quantite };
  });
}

// ---------- catalogue public ----------
export async function articlesBoutique() {
  const [articles, photos] = await Promise.all([
    prisma.catalogueFacture.findMany({ where: { enBoutique: true }, orderBy: [{ position: 'asc' }, { nom: 'asc' }], include: { categorie: { select: { nom: true } } } }),
    prisma.apparenceImage.findMany({ where: { cle: { startsWith: 'article-' } }, select: { cle: true, majLe: true } }),
  ]);
  const photo = new Map(photos.map(p => [p.cle, p.majLe.getTime()]));
  return articles.map(a => ({
    id: a.id, nom: a.nom, prix: a.prix, poidsGrammes: a.poidsGrammes, categorie: a.categorie?.nom ?? '', description: a.description, disponible: a.disponible,
    photoMini: photo.has(`article-${a.id}`) ? `/assets/img/article-${a.id}-mini.webp?v=${photo.get(`article-${a.id}`)}` : null,   // grille : la grande (1 800 px) n'y sert à rien
  }));
}

// ---------- journal et messages au client ----------
// Étapes datées montrées au client (frise) : le journal porte le nom des employés, il ne sort jamais tel quel.
const ETAPES_JOURNAL: [string, string][] = [['Prise en charge', 'preparation'], ['En préparation', 'preparation'], ['Prête', 'prete'], ['Terminée', 'terminee'], ['Rétablie', 'retablie']];
export function etapesClient(journal: unknown): { etape: string; le: string }[] {
  return (Array.isArray(journal) ? journal : []).flatMap(e => {
    const { texte, le } = e as { texte?: string; le?: string };
    const etape = ETAPES_JOURNAL.find(([debut]) => String(texte ?? '').startsWith(debut))?.[1];
    return etape && le ? [{ etape, le }] : [];
  });
}
const entreeJournal = (texteEntree: string) => ({ le: new Date().toISOString(), texte: texteEntree });
const avecJournal = (c: Commande, texteEntree: string) => [...(Array.isArray(c.journal) ? c.journal : []), entreeJournal(texteEntree)] as Prisma.InputJsonValue;
const nomCompte = async (compteId: number) => {
  const c = await prisma.compte.findUnique({ where: { id: compteId }, select: { nom: true, pseudo: true } });
  return c?.nom || c?.pseudo || 'l’équipe';
};
// prévient le client dans son salon (mentionné, lui seul) ; un message qui ne part pas ne fait jamais échouer l'action :
// la phrase renvoyée (rien si le message est parti) le dit à l'équipe
async function aviser(c: { discordId: string }, message: string): Promise<string | undefined> {
  const salon = (await prisma.salonClient.findUnique({ where: { discordId: c.discordId } }))?.salonId;
  if (!salon) return 'Le client n’a pas été prévenu : il n’a pas de salon Discord.';
  try { await posterMessage(salon, { content: `<@${c.discordId}> ${message}` }, [c.discordId]); }
  catch (e) {
    console.error('[boutique] message au client', e);
    return 'Le message au client n’est pas parti : vérifiez son salon Discord, puis prévenez-le.';
  }
}

// ---------- commande du client ----------
// Discord refuse un message de plus de 2 000 caractères (30 lignes × noms de 200 : on peut les dépasser) : seule la
// liste des articles est abrégée, l'en-tête (mention) et la fin du message restent entiers.
export function messageCommande(discordId: string, id: number, lignes: { quantite: number; nom: string }[], total: number, reception: string): string {
  let liste = lignes.map(l => `${l.quantite} × ${brut(l.nom)}`).join(', ');
  if (liste.length > 1200) liste = `${liste.slice(0, 1200).replace(/\\$/, '')}…`;   // un antislash coupé en fin échapperait le « … »
  return `<@${discordId}> Commande n° ${numeroCommande(id)} reçue : ${liste} · ${total.toLocaleString('fr-FR')} $ (${reception === 'livraison' ? 'livraison' : 'retrait sur place'}). L’équipe vous écrit ici dès qu’elle la prend en charge.`;
}

export async function creerCommande(b: Record<string, unknown>, identite: IdentiteVerifiee | null) {
  if (!identite) throw new Refus('Connectez-vous avec Discord pour envoyer votre commande.', 401);
  const r = reglagesBoutique();
  if (r.mode !== 'site' || !r.ouverte) throw new Refus(r.message || 'La boutique est fermée pour le moment : réessayez plus tard.', 409);
  const nom = texte(b.nom, 80);
  if (!nom) throw new Refus('Indiquez le nom de votre personnage.');
  const idUnique = texte(b.idUnique, 40);
  if (!idUnique) throw new Refus('Indiquez l’ID Unique de votre personnage.');
  const reception = b.reception === 'livraison' ? 'livraison' : b.reception === 'retrait' ? 'retrait' : null;
  if (!reception) throw new Refus('Choisissez le retrait sur place ou la livraison.');
  const calcul = calculerCommande(b.lignes, await prisma.catalogueFacture.findMany(), reception, r);
  // compte et création sous un verrou par personne : des envois simultanés ne dépassent pas la limite de commandes « Reçue »
  const commande = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'commandes:' + identite.id}))`;
    if (await tx.commande.count({ where: { discordId: identite.id, statut: 'recue' } }) >= RECUES_MAX) {
      throw new Refus('Vous avez déjà plusieurs commandes en attente : l’équipe les prend en charge avant que vous puissiez en envoyer une autre.', 409);
    }
    return tx.commande.create({
      data: {
        discordId: identite.id, pseudoDiscord: identite.pseudo.slice(0, 100), nom, idUnique, reception, precision: texte(b.precision, 500),
        lignes: calcul.lignes, sousTotal: calcul.sousTotal, livraison: calcul.livraison, total: calcul.total,
        journal: [entreeJournal(`Passée par @${identite.pseudo}`)],
      },
    });
  });
  // le salon du client (partagé avec ses demandes) : la commande existe même si Discord ne répond pas, la fiche le signale
  enArrierePlan('boutique', async () => {
    const salon = await salonClient(identite.id, identite.pseudo);
    if (salon) await posterMessage(salon, { content: messageCommande(identite.id, commande.id, calcul.lignes, calcul.total, reception) }, [identite.id]);
  });
  return commande;
}

// « Mes commandes » : les commandes et les factures (avoirs compris) de la personne connectée, jamais celles d'un autre
export async function espaceClient(identite: IdentiteVerifiee) {
  const commandes = await prisma.commande.findMany({ where: { discordId: identite.id }, orderBy: { creeLe: 'desc' }, take: 50 });
  // toutes ses factures de la boutique, même remplacées (« Facturer de nouveau »), et leurs avoirs (qui reprennent details)
  // par commandeId (indexé) ; une facture dont la colonne serait restée vide est retrouvée par le lien de sa commande (factureId) ou de son avoir
  const ids = commandes.map(c => c.id), courantes = commandes.map(c => c.factureId).filter((id): id is number => id !== null);
  const factures = await prisma.facture.findMany({ where: { source: 'boutique', OR: [{ commandeId: { in: ids } }, { id: { in: courantes } }, { avoirDeId: { in: courantes } }] }, orderBy: { dateFacture: 'desc' }, take: 100 });
  const avoirDe = new Map(factures.filter(f => f.avoirDeId).map(a => [a.avoirDeId, a]));
  const salon = (await prisma.salonClient.findUnique({ where: { discordId: identite.id } }))?.salonId ?? null;
  return {
    facturation: moduleActif('facturation'),
    // « Ouvrir mon salon Discord » : l'adresse complète, le client ne connaît pas l'identifiant du serveur
    salon: salon ? `https://discord.com/channels/${config.discord.guildId}/${salon}` : null,
    commandes: commandes.map(({ discordId: _d, notes: _n, journal, annuleePar, ...c }) => {
      // payée sur la commande (sans facturation) : son ancienne facture annulée ne dit plus rien de l'argent
      const facture = c.payeeLe ? null : factures.find(f => f.id === c.factureId) ?? null;
      const avoir = facture ? avoirDe.get(facture.id) ?? null : null;
      return {
        ...c, numero: numeroCommande(c.id),
        annuleeParClient: annuleePar === 'client',
        etapes: etapesClient(journal),
        facture: facture && { id: facture.id, numero: facture.numeroFacture, statut: facture.statutPaiement, total: facture.total },
        avoir: avoir && { id: avoir.id, numero: avoir.numeroFacture, statut: avoir.statutPaiement, rembourseLe: PAYEES.includes(avoir.statutPaiement) ? avoir.majLe : null },
      };
    }),
    factures: factures.map(f => ({
      id: f.id, numero: f.numeroFacture, date: f.dateFacture, sousTotal: f.sousTotal, livraison: f.livraison, total: f.total, statut: f.statutPaiement,
      avoirDe: f.avoirDeId ? factures.find(o => o.id === f.avoirDeId)?.numeroFacture ?? null : null,
      avoirDeId: f.avoirDeId, avoir: avoirDe.get(f.id)?.numeroFacture ?? null, avoirId: avoirDe.get(f.id)?.id ?? null,
      details: detailsClient(f.details), majLe: f.majLe, lue: !!f.signatureSigneeLe,
    })),
  };
}

// ni discordId ni clés internes : seuls articles, réception et l'identifiant de SA commande servent à la page
export const detailsClient = (d: unknown): { articles: unknown; reception: unknown; commandeId: unknown } => {
  const o = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
  return { articles: o.articles, reception: o.reception, commandeId: o.commandeId };
};

// le client annule tant que l'équipe ne l'a pas prise en charge (statut « Reçue »)
export async function annulerParClient(id: number, identite: IdentiteVerifiee): Promise<void> {
  const c = await prisma.commande.findFirst({ where: { id, discordId: identite.id } });
  if (!c) throw new Refus('Commande introuvable.', 404);
  if (c.statut !== 'recue') throw new Refus('L’équipe a déjà pris votre commande en charge : écrivez-lui dans votre salon Discord pour l’annuler.', 409);
  await prisma.$transaction(async tx => {
    const facture = c.factureId ? await tx.facture.findUnique({ where: { id: c.factureId } }) : null;
    if (c.payeeLe || (facture && PAYEES.includes(facture.statutPaiement))) throw new Refus('Cette commande est déjà payée : écrivez à l’équipe dans votre salon Discord pour l’annuler.', 409);
    // facture d'une semaine déjà déclarée (verrouillée par la DOT) : elle ne sort plus des totaux de cette semaine
    if (facture && facture.statutPaiement !== 'ANNULEE') await exigerSemainesOuvertes(tx, [facture.dateFacture], 'Cette commande ne peut plus être annulée en ligne : écrivez à l’équipe dans votre salon Discord.');
    // factureId : une commande facturée entre-temps ne s'annule pas en laissant sa facture comptée
    const { count } = await tx.commande.updateMany({ where: { id, statut: 'recue', payeeLe: null, factureId: c.factureId }, data: { statut: 'annulee', annuleePar: 'client', annuleeLe: new Date(), motif: null, journal: avecJournal(c, 'Annulée par le client') } });
    if (!count) throw new Refus('Votre commande vient d’être modifiée par l’équipe : rechargez la page.', 409);
    if (facture) await tx.facture.update({ where: { id: facture.id }, data: { statutPaiement: 'ANNULEE' } });
  });
  await aviser(c, `Vous avez annulé la commande n° ${numeroCommande(id)}.`);
}

// accusé de lecture d'une facture par son client (bouton « Confirmer la lecture » de « Mes commandes ») : même trace que
// le lien de signature (copie figée du document, identité Discord), sans lien à jeton puisque l'identité est déjà prouvée
export async function confirmerLecture(factureId: number, identite: IdentiteVerifiee): Promise<void> {
  const commandes = await prisma.commande.findMany({ where: { discordId: identite.id }, select: { id: true, factureId: true } });
  const f = await prisma.facture.findFirst({ where: { id: factureId, source: 'boutique', avoirDeId: null, OR: [{ commandeId: { in: commandes.map(c => c.id) } }, { id: { in: commandes.map(c => c.factureId).filter((id): id is number => id !== null) } }] } });
  if (!f) throw new Refus('Facture introuvable.', 404);
  if (f.statutPaiement === 'ANNULEE') throw new Refus('Une facture annulée ne se confirme pas.', 409);
  await prisma.facture.updateMany({ where: { id: f.id, signatureSigneeLe: null }, data: { signatureSigneeLe: new Date(), signatureDocumentFige: (await moduleFacture()).champsDocument(f), signatureDiscordId: identite.id, signatureDiscordPseudo: identite.pseudo.slice(0, 100) } });
}

// ---------- gestion ----------
export async function listerCommandes() {
  // en cours, plus l'historique de l'année : la liste ne grossit pas sans fin
  const depuis = new Date(Date.now() - 365 * 86_400_000);
  const commandes = await prisma.commande.findMany({ where: { OR: [{ statut: { in: ['recue', 'preparation', 'prete'] } }, { creeLe: { gte: depuis } }] }, orderBy: { creeLe: 'desc' }, take: 1000 });
  const factureIds = commandes.map(c => c.factureId).filter((id): id is number => id !== null);
  const [factures, avoirs, salons] = await Promise.all([
    prisma.facture.findMany({ where: { id: { in: factureIds } }, select: { id: true, numeroFacture: true, statutPaiement: true } }),
    prisma.facture.findMany({ where: { avoirDeId: { in: factureIds } }, select: { id: true, numeroFacture: true, statutPaiement: true, avoirDeId: true, majLe: true } }),
    prisma.salonClient.findMany({ where: { discordId: { in: [...new Set(commandes.map(c => c.discordId))] } } }),
  ]);
  const salonDe = new Map(salons.map(s => [s.discordId, s.salonId]));
  return commandes.map(({ discordId, ...c }) => {
    const avoir = c.payeeLe ? undefined : avoirs.find(a => a.avoirDeId === c.factureId);
    return {
      ...c, numero: numeroCommande(c.id), salon: salonDe.get(discordId) ?? null,
      facture: c.payeeLe ? null : factures.find(f => f.id === c.factureId) ?? null,
      avoir: avoir ? { id: avoir.id, numeroFacture: avoir.numeroFacture, statutPaiement: avoir.statutPaiement, rembourseLe: PAYEES.includes(avoir.statutPaiement) ? avoir.majLe : null } : null,
    };
  });
}

async function commandeOu404(id: number) {
  const c = await prisma.commande.findUnique({ where: { id } });
  if (!c) throw new Refus('Commande introuvable.', 404);
  return c;
}

const MESSAGES: Partial<Record<StatutCommande, (n: string) => string>> = {
  recue: n => `Votre commande n° ${n} est de nouveau « Reçue ».`,
  preparation: n => `On s’occupe de votre commande n° ${n} : elle est en préparation.`,
  prete: n => `Votre commande n° ${n} est prête.`,
  terminee: n => `Votre commande n° ${n} est terminée. Merci !`,
};

// d'une étape à n'importe quelle autre (un glissé de travers se corrige en glissant de nouveau) ; depuis « Annulée » :
// rétablie en « Reçue » seulement. Conditionné à l'état lu : deux personnes qui agissent ensemble ne s'écrasent pas.
export async function changerStatut(id: number, statut: unknown, compteId: number): Promise<string | undefined> {
  const c = await commandeOu404(id);
  if (!EN_COURS.includes(statut as StatutCommande)) throw new Refus('Statut invalide.');
  const nouveau = statut as StatutCommande;
  if (c.statut === nouveau) return;
  if (c.statut === 'annulee' && nouveau !== 'recue') throw new Refus('Une commande annulée se rétablit d’abord en « Reçue ».', 409);
  const qui = await nomCompte(compteId);
  const retablie = c.statut === 'annulee';
  const { count } = await prisma.commande.updateMany({
    where: { id, statut: c.statut },
    data: {
      statut: nouveau, termineeLe: nouveau === 'terminee' ? new Date() : null,
      ...(retablie ? { annuleePar: null, annuleeLe: null, motif: null, ...(c.rembourseeLe ? { payeeLe: null, rembourseeLe: null } : {}) } : {}),
      journal: avecJournal(c, retablie ? `Rétablie par ${qui}` : c.statut === 'recue' && nouveau === 'preparation' ? `Prise en charge par ${qui}` : `${LIBELLES_STATUT[nouveau]} · ${qui}`),
    },
  });
  if (!count) throw new Refus('Cette commande vient d’être modifiée par quelqu’un d’autre : rechargez la page.', 409);
  return aviser(c, retablie ? `Votre commande n° ${numeroCommande(id)} est rétablie : l’équipe la reprend.` : MESSAGES[nouveau]!(numeroCommande(id)));
}

// annulation par l'équipe : une facture non réglée est annulée ; une facture payée reçoit un avoir « à rembourser »
export async function annulerCommande(id: number, motifBrut: unknown, compteId: number): Promise<string | undefined> {
  const c = await commandeOu404(id);
  if (c.statut === 'annulee') throw new Refus('Cette commande est déjà annulée : rechargez la page.', 409);
  const motif = texte(motifBrut, 200) || null, qui = await nomCompte(compteId);
  await prisma.$transaction(async tx => {
    const f = c.factureId ? await tx.facture.findUnique({ where: { id: c.factureId } }) : null;
    const aFacture = !!f && f.statutPaiement !== 'ANNULEE';
    const avoir = aFacture && PAYEES.includes(f.statutPaiement) && !(await tx.facture.findFirst({ where: { avoirDeId: f.id }, select: { id: true } }));
    // payée : la facture reste comptée (son avoir la compense) et l'avoir, daté d'aujourd'hui, entre dans la semaine en cours ;
    // non payée : la facture sort des totaux de SA semaine. La semaine touchée ne doit pas être figée par la DOT.
    if (aFacture) await exigerSemainesOuvertes(tx, [avoir ? new Date() : f!.dateFacture], avoir
      ? 'La déclaration de cette semaine est verrouillée : l’avoir, daté d’aujourd’hui, ne peut pas y être ajouté.'
      : 'La facture de cette commande est dans une semaine déjà déclarée (verrouillée) : la commande ne peut plus être annulée.');
    const { count } = await tx.commande.updateMany({ where: { id, statut: c.statut, factureId: c.factureId }, data: { statut: 'annulee', annuleePar: qui, annuleeLe: new Date(), motif, termineeLe: null, journal: avecJournal(c, `Annulée par ${qui}`) } });
    if (!count) throw new Refus('Cette commande vient d’être modifiée par quelqu’un d’autre : rechargez la page.', 409);
    if (!f || !aFacture) return;
    if (avoir) {
      await tx.facture.create({
        data: {
          source: 'boutique', avoirDeId: f.id, commandeId: f.commandeId ?? c.id, numeroFacture: `AVOIR-${f.numeroFacture || f.id}`, clientNom: f.clientNom,
          sousTotal: -f.sousTotal, livraison: -f.livraison, reduction: -f.reduction, total: -f.total,
          statutPaiement: 'A_REMBOURSER', compteId, details: f.details ?? Prisma.JsonNull,
        },
      });
    }
    // conditionnel : un statut changé entre la lecture et ici (paiement, autre annulation) ferait un avoir faux ou manquant
    const maj = await tx.facture.updateMany({ where: { id: f.id, statutPaiement: f.statutPaiement }, data: { statutPaiement: 'ANNULEE' } });
    if (!maj.count) throw new Refus('La facture de cette commande vient d’être modifiée : rechargez la page.', 409);
  });
  return aviser(c, `Votre commande n° ${numeroCommande(id)} est annulée par l’équipe.${motif ? ` Motif : ${brut(motif)}` : ''}`);
}

// facture de la commande (articles et livraison figés), envoyée dans le salon du client ; « Facturer de nouveau » après
// une annulation rétablie : la précédente reste dans Facturation, annulée
export async function facturerCommande(id: number, compteId: number) {
  const qui = await nomCompte(compteId);   // lu avant la transaction : une seconde connexion, prise en la tenant, pourrait manquer au pool
  const { facture, c } = await prisma.$transaction(async tx => {
    // commande lue sous verrou de ligne : une annulation ou une modification simultanée passe avant ou après, jamais au milieu
    await tx.$executeRaw`SELECT id FROM commandes WHERE id = ${id} FOR UPDATE`;
    const c = await tx.commande.findUnique({ where: { id } });
    if (!c) throw new Refus('Commande introuvable.', 404);
    if (c.statut === 'annulee') throw new Refus('Une commande annulée ne se facture pas : rétablissez-la d’abord.', 409);
    const lignes = (Array.isArray(c.lignes) ? c.lignes : []) as LigneCommande[];
    const actuelle = c.factureId ? await tx.facture.findUnique({ where: { id: c.factureId }, select: { statutPaiement: true } }) : null;
    if (actuelle && actuelle.statutPaiement !== 'ANNULEE') throw new Refus('Cette commande est déjà facturée : rechargez la page.', 409);
    await exigerSemainesOuvertes(tx, [new Date()], 'La déclaration de cette semaine est verrouillée : la facture, datée d’aujourd’hui, ne peut pas y être ajoutée.');
    // un remboursement encore dû sur l'ancienne facture se règle d'abord : la commande ne pointe ensuite plus que sur la nouvelle
    if (c.factureId && await tx.facture.findFirst({ where: { avoirDeId: c.factureId, statutPaiement: 'A_REMBOURSER' }, select: { id: true } })) {
      throw new Refus('Le remboursement de l’ancienne facture est encore à faire : confirmez-le avant de facturer de nouveau.', 409);
    }
    const f = await tx.facture.create({
      data: {
        source: 'boutique', commandeId: c.id, clientNom: c.nom, sousTotal: c.sousTotal, livraison: c.livraison, reduction: 0, total: c.total,
        statutPaiement: c.payeeLe ? 'PAYEE' : 'EN_ATTENTE', compteId,
        details: { commandeId: c.id, discordId: c.discordId, reception: c.reception, articles: lignes.map(l => ({ name: l.nom, quantity: l.quantite, unitPrice: l.prix })) },
      },
    });
    const numero = `F-${f.dateFacture.getFullYear()}-${String(f.id).padStart(3, '0')}`;
    await tx.commande.update({ where: { id }, data: { factureId: f.id, payeeLe: null, journal: avecJournal(c, `Facturée (${numero}) par ${qui}`) } });
    return { c, facture: await tx.facture.update({ where: { id: f.id }, data: { numeroFacture: numero } }) };
  });
  // la facture existe même si le message ne part pas : « Envoyer sur Discord » reste possible depuis Facturation
  const salon = await salonClient(c.discordId, c.pseudoDiscord).catch(() => null);
  const { contenuMessageFacture } = await moduleFacture();
  let envoyee = false;
  if (salon) {
    try { await posterMessage(salon, { content: `<@${c.discordId}> Facture de la commande n° ${numeroCommande(id)}, ${c.payeeLe ? 'déjà réglée' : 'à régler à la réception'} :\n${contenuMessageFacture(facture)}` }, [c.discordId]); envoyee = true; }
    catch (e) { console.error('[boutique] envoi de la facture', e); }
  }
  return { id: facture.id, numero: facture.numeroFacture, envoyee };
}

// l'équipe a rendu la somme en jeu : l'avoir « à rembourser » passe à payé (le client voit « Remboursée »)
export async function marquerRembourse(id: number, compteId: number): Promise<string | undefined> {
  const c = await commandeOu404(id);
  if (c.payeeLe) {   // payée sur la commande, sans facture ni avoir
    const { count } = await prisma.commande.updateMany({ where: { id, statut: 'annulee', rembourseeLe: null }, data: { rembourseeLe: new Date(), journal: avecJournal(c, `Remboursement confirmé par ${await nomCompte(compteId)}`) } });
    if (!count) throw new Refus('Rien à rembourser sur cette commande : rechargez la page.', 409);
    return aviser(c, `Le remboursement de la commande n° ${numeroCommande(id)} (${c.total.toLocaleString('fr-FR')} $) est confirmé.`);
  }
  const avoir = c.factureId ? await prisma.facture.findFirst({ where: { avoirDeId: c.factureId } }) : null;
  if (!avoir || avoir.statutPaiement !== 'A_REMBOURSER') throw new Refus('Rien à rembourser sur cette commande : rechargez la page.', 409);
  const qui = await nomCompte(compteId);
  await prisma.$transaction(async tx => {
    const { count } = await tx.facture.updateMany({ where: { id: avoir.id, statutPaiement: 'A_REMBOURSER' }, data: { statutPaiement: 'PAYEE' } });
    if (!count) throw new Refus('Ce remboursement vient d’être confirmé par quelqu’un d’autre.', 409);
    await tx.commande.update({ where: { id }, data: { journal: avecJournal(c, `Remboursement confirmé par ${qui}`) } });
  });
  return aviser(c, `Le remboursement de la commande n° ${numeroCommande(id)} (${(-avoir.total).toLocaleString('fr-FR')} $) est confirmé.`);
}

// retour en arrière sur un remboursement confirmé par erreur (« Annuler » de la notification)
export async function annulerRemboursement(id: number): Promise<void> {
  const c = await commandeOu404(id);
  if (c.payeeLe) {
    const { count } = await prisma.commande.updateMany({ where: { id, rembourseeLe: { not: null } }, data: { rembourseeLe: null } });
    if (!count) throw new Refus('Rien à annuler : rechargez la page.', 409);
    return;
  }
  const avoir = c.factureId ? await prisma.facture.findFirst({ where: { avoirDeId: c.factureId, source: 'boutique' } }) : null;
  if (!avoir || !PAYEES.includes(avoir.statutPaiement)) throw new Refus('Rien à annuler : rechargez la page.', 409);
  await prisma.facture.update({ where: { id: avoir.id }, data: { statutPaiement: 'A_REMBOURSER' } });
}

// sans le module « facturation » : « Payée » se coche sur la commande. Une facture encore vivante (créée avant l'arrêt du
// module) reste la seule trace de l'argent : c'est son statut qui change.
export async function marquerPayee(id: number, payee: boolean, compteId: number): Promise<void> {
  if (moduleActif('facturation')) throw new Refus('Le paiement se suit sur la facture, dans Facturation.', 409);
  const c = await commandeOu404(id);
  if (c.statut === 'annulee') throw new Refus('Une commande annulée ne change plus de paiement : rétablissez-la d’abord.', 409);
  const f = c.factureId ? await prisma.facture.findUnique({ where: { id: c.factureId } }) : null;
  const journal = avecJournal(c, `${payee ? 'Marquée payée' : 'Marquée non payée'} par ${await nomCompte(compteId)}`);
  await prisma.$transaction(async tx => {
    const surFacture = !c.payeeLe && f && f.statutPaiement !== 'ANNULEE';
    const { count } = await tx.commande.updateMany({ where: { id, statut: c.statut, payeeLe: c.payeeLe }, data: { journal, ...(surFacture ? {} : { payeeLe: payee ? new Date() : null }) } });
    if (!count) throw new Refus('Cette commande vient d’être modifiée par quelqu’un d’autre : rechargez la page.', 409);
    if (surFacture) await tx.facture.update({ where: { id: f.id }, data: { statutPaiement: payee ? 'PAYEE' : 'EN_ATTENTE' } });
  });
}

export async function modifierNotes(id: number, notes: unknown): Promise<void> {
  await commandeOu404(id);
  await prisma.commande.update({ where: { id }, data: { notes: texte(notes, 2000) } });
}

// l'équipe change les articles, les quantités ou la livraison d'une commande en cours. Une facture non réglée suit la
// commande (montants et articles réécrits, lecture à reconfirmer) ; une facture payée bloque : on annule la commande
// (avoir) plutôt que de réécrire ce qui a été encaissé.
export async function modifierCommande(id: number, b: Record<string, unknown>, compteId: number): Promise<string | undefined> {
  const c = await commandeOu404(id);
  if (!['recue', 'preparation', 'prete'].includes(c.statut)) throw new Refus('Seule une commande en cours se modifie.', 409);
  const reception = b.reception === 'livraison' ? 'livraison' : b.reception === 'retrait' ? 'retrait' : null;
  if (!reception) throw new Refus('Choisissez le retrait sur place ou la livraison.');
  const livraison = reception === 'retrait' ? 0 : montant(b.livraison ?? 0, 'Frais de livraison');
  const lignes = lignesModifiees(b.lignes, (Array.isArray(c.lignes) ? c.lignes : []) as LigneCommande[], await prisma.catalogueFacture.findMany({ select: { id: true, nom: true, prix: true, poidsGrammes: true } }));
  const sousTotal = lignes.reduce((t, l) => t + l.prix * l.quantite, 0), total = sousTotal + livraison;
  const qui = await nomCompte(compteId);
  await prisma.$transaction(async tx => {
    const f = c.factureId ? await tx.facture.findUnique({ where: { id: c.factureId } }) : null;
    if (c.payeeLe) throw new Refus('La commande est déjà payée : ses articles ne changent plus. Annulez-la, puis remboursez le client : il pourra en passer une nouvelle.', 409);
    if (f && PAYEES.includes(f.statutPaiement)) throw new Refus('La facture est déjà payée : elle ne se réécrit pas. Annulez la commande (un avoir rembourse le client) : le client pourra en passer une nouvelle.', 409);
    if (f && f.statutPaiement !== 'ANNULEE') await exigerSemainesOuvertes(tx, [f.dateFacture], 'La facture de cette commande est dans une semaine déjà déclarée (verrouillée) : la commande ne peut plus être modifiée.');
    const { count } = await tx.commande.updateMany({
      where: { id, statut: c.statut, factureId: c.factureId, payeeLe: c.payeeLe },
      data: { lignes, reception, sousTotal, livraison, total, journal: avecJournal(c, `Modifiée par ${qui} (total ${total.toLocaleString('fr-FR')} $)`) },
    });
    if (!count) throw new Refus('Cette commande vient d’être modifiée par quelqu’un d’autre : rechargez la page.', 409);
    if (f && f.statutPaiement !== 'ANNULEE') {
      const details = { ...(f.details && typeof f.details === 'object' ? f.details as Record<string, unknown> : {}), reception, articles: lignes.map(l => ({ name: l.nom, quantity: l.quantite, unitPrice: l.prix })) };
      await tx.facture.update({
        where: { id: f.id },
        data: { sousTotal, livraison, total, details, signatureJeton: null, signatureExpireLe: null, signatureSigneeLe: null, signatureDocumentFige: Prisma.JsonNull, signatureDiscordId: null, signatureDiscordPseudo: null },
      });
    }
  });
  return aviser(c, `Votre commande n° ${numeroCommande(id)} a été modifiée par l’équipe : nouveau total ${total.toLocaleString('fr-FR')} $${c.factureId ? ', facture mise à jour' : ''}. Le détail est dans « Mes commandes ».`);
}

// secours quand le salon n'a pas pu s'ouvrir à l'envoi (bot absent, catégorie non réglée)
export async function creerSalonCommande(id: number): Promise<string> {
  const c = await commandeOu404(id);
  const salon = await salonClient(c.discordId, c.pseudoDiscord);
  if (!salon) throw new Refus('Le salon n’a pas pu être créé : le bot Discord doit être relié et la catégorie des salons clients réglée dans Paramètres → Discord.', 409);
  return salon;
}

// salon choisi à la main (identifiant collé depuis Discord) : c'est celui du client, partagé avec ses demandes
export async function definirSalonCommande(id: number, v: unknown, compteId: number): Promise<void> {
  const c = await commandeOu404(id);
  const salonId = String(v ?? '').trim();
  if (!ID_DISCORD.test(salonId)) throw new Refus('Identifiant de salon Discord invalide : 15 à 22 chiffres (clic droit sur le salon → « Copier l’identifiant »).');
  await prisma.salonClient.upsert({ where: { discordId: c.discordId }, create: { discordId: c.discordId, salonId }, update: { salonId } });
  await prisma.commande.update({ where: { id }, data: { journal: avecJournal(c, `Salon du client réglé par ${await nomCompte(compteId)}`) } });
}

// tuiles de l'Accueil
export const nombreCommandesRecues = () => prisma.commande.count({ where: { statut: 'recue' } });
export const nombreRemboursements = async () => (await prisma.facture.count({ where: { source: 'boutique', statutPaiement: 'A_REMBOURSER' } }))
  + await prisma.commande.count({ where: { statut: 'annulee', payeeLe: { not: null }, rembourseeLe: null } });
