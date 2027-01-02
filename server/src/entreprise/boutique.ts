// ENTREPRISE — boutique du site (module « boutique ») : le client choisit dans le catalogue de facturation (articles
// « Vendu sur la boutique »), se connecte avec Discord (identité prouvée, jamais saisie) et envoie sa commande ; rien
// n'est payé en ligne. L'équipe la suit dans gestion/commandes.html, la fait avancer, la facture (facture de source
// « boutique », envoyée dans le salon du client). Une commande payée puis annulée reçoit un avoir « à rembourser »,
// qui passe à « payé » quand l'équipe confirme avoir rendu la somme en jeu. Les commandes arrivent du bot Discord OU du
// site (Commandes → Réglages), jamais des deux : en mode bot, la boutique du site est fermée et order.updated reprend.
import { Prisma, type Commande } from '../generated/prisma/client.js';
import { config } from '../socle/config.js';
import { prisma } from '../socle/db.js';
import { appelBot, botDiscordConfigure, ErreurDiscord, ID_DISCORD, posterMessage } from '../socle/discord.js';
import { definirReglage, reglage } from '../socle/reglages.js';
import { peut } from '../socle/droits.js';
import { moduleActif } from '../socle/site.js';
import { tauxCommission, tracerEmetteur, verifierEmetteur } from './commission.js';
import type { IdentiteVerifiee } from '../socle/routes/discord-leger.js';
// facture.ts se charge au moment de l'appel : il remonte jusqu'à index.ts (rh.ts → grades-imposes), et les routes du
// module sont importées par un await au chargement d'index.ts, qui ne se résoudrait jamais (ENTREPRISE.md, Modules)
const moduleFacture = () => import('./facture.js');
import { Refus } from './refus.js';
import { accueillir, enArrierePlan, salonClient, tenterSalon } from './salon-dossier.js';
import { brut, encadre, lireRole } from './salon-message.js';
import { exigerSemainesOuvertes } from './verrou-semaine.js';

export const STATUTS_COMMANDE = ['recue', 'preparation', 'prete', 'terminee', 'annulee'] as const;
export type StatutCommande = typeof STATUTS_COMMANDE[number];
const EN_COURS: StatutCommande[] = ['recue', 'preparation', 'prete', 'terminee'];
export const LIBELLES_STATUT: Record<StatutCommande, string> = { recue: 'Reçue', preparation: 'En préparation', prete: 'Prête', terminee: 'Terminée', annulee: 'Annulée' };
const QUANTITE_MAX = 20, LIGNES_MAX = 30, RECUES_MAX = 3;
const PAYEES = ['PAYEE', 'PAID'];

const texte = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
export const numeroCommande = (id: number) => String(id).padStart(4, '0');

// ---------- réglages (Commandes → Réglages ; ouverture en tête de la page Commandes) ----------
export const CLES = { mode: 'boutique.mode', ouverte: 'boutique.ouverte', message: 'boutique.message_fermee', frais: 'boutique.frais_livraison', offerte: 'boutique.livraison_offerte_des', role: 'boutique.role_notifie' };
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
    roleNotifie: reglage(CLES.role) ?? '',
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
  const role = b.roleNotifie === undefined ? undefined : lireRole(b.roleNotifie);   // absent : liste des rôles pas encore chargée, rien à changer
  await definirReglage(CLES.mode, b.mode);
  await definirReglage(CLES.frais, String(frais));
  await definirReglage(CLES.offerte, offerte === null ? null : String(offerte));
  if (role !== undefined) await definirReglage(CLES.role, role);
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
  // colonnes entières : au-delà, l'écriture échouerait en 500
  if (sousTotal + livraison > 2_147_483_647) throw new Refus('Le total de la commande dépasse 2 147 483 647 $ : réduisez les quantités.');
  return { lignes, sousTotal, livraison, total: sousTotal + livraison };
}

// saisie et modification par l'équipe (pures, testées). Une ligne déjà commandée garde son nom, son prix et son poids
// figés ; un article ajouté prend ceux du catalogue (toute prestation, vendue en ligne ou non, disponible ou non : l'équipe
// ajoute ce qu'elle veut facturer). Une ligne libre (hors catalogue, articleId négatif) se saisit et se modifie en entier.
export const QUANTITE_MAX_EQUIPE = 9999, LIGNES_MAX_EQUIPE = 50;
const PRIX_MAX = 10_000_000, POIDS_MAX = 1_000_000_000, TOTAL_MAX = 1_000_000_000;
export function lignesModifiees(demandees: unknown, actuelles: LigneCommande[], catalogue: { id: number; nom: string; prix: number; poidsGrammes?: number | null }[]): LigneCommande[] {
  if (!Array.isArray(demandees) || !demandees.length) throw new Refus('Une commande garde au moins un article : pour tout retirer, annulez-la.');
  if (demandees.length > LIGNES_MAX_EQUIPE) throw new Refus(`${LIGNES_MAX_EQUIPE} lignes au plus par commande.`);
  const vus = new Set<number>();
  let libre = Math.min(0, ...actuelles.map(l => l.articleId));
  return demandees.map(d => {
    const o = (d ?? {}) as { articleId?: unknown; quantite?: unknown; libre?: unknown; nom?: unknown; prix?: unknown; poidsGrammes?: unknown };
    const quantite = Number(o.quantite);
    const nouvelleLibre = o.libre === true && o.articleId === undefined;
    const id = nouvelleLibre ? --libre : Number(o.articleId);
    const ligne = actuelles.find(l => l.articleId === id), a = id > 0 ? catalogue.find(x => x.id === id) : undefined;
    const estLibre = nouvelleLibre || (id < 0 && !!ligne);
    if (!estLibre && !ligne && !a) throw new Refus('Un article ajouté n’existe plus dans le catalogue : rechargez la page.', 409);
    let base: Omit<LigneCommande, 'quantite'>;
    if (estLibre) {
      const nom = texte(o.nom, 200), prix = Number(o.prix);
      const poids = o.poidsGrammes === null || o.poidsGrammes === undefined || o.poidsGrammes === '' ? null : Number(o.poidsGrammes);
      if (!nom) throw new Refus('Donnez un nom à chaque ligne libre.');
      if (o.prix === '' || !Number.isInteger(prix) || prix < 0 || prix > PRIX_MAX) throw new Refus(`Prix de « ${nom} » : un nombre entier positif.`);
      if (poids !== null && (!Number.isInteger(poids) || poids < 1 || poids > POIDS_MAX)) throw new Refus(`Poids de « ${nom} » : un poids positif, ou rien.`);
      base = { articleId: id, nom, prix, poidsGrammes: poids };
    } else base = ligne ?? { articleId: a!.id, nom: a!.nom, prix: a!.prix, poidsGrammes: a!.poidsGrammes ?? null };
    if (!Number.isInteger(quantite) || quantite < 1 || quantite > QUANTITE_MAX_EQUIPE) throw new Refus(`Quantité de « ${base.nom} » : de 1 à ${QUANTITE_MAX_EQUIPE}.`);
    if (vus.has(id)) throw new Refus(`« ${base.nom} » apparaît deux fois.`);
    vus.add(id);
    return { ...base, quantite };
  });
}
// réduction d'une commande modifiée : au taux de son devis d'origine, pas du montant arrondi précédent (il dérive, et
// tombé à zéro ne revient jamais)
export const reductionProportionnelle = (articles: number, origine: { sousTotal: number; reduction: number }) =>
  (origine.sousTotal ? Math.round(articles * origine.reduction / origine.sousTotal) : 0);
export function totaux(lignes: LigneCommande[], livraison: number, reduction = 0) {
  const sousTotal = lignes.reduce((t, l) => t + l.prix * l.quantite, 0);
  const total = sousTotal - reduction + livraison;
  if (sousTotal > TOTAL_MAX || total > TOTAL_MAX) throw new Refus('Montant trop élevé : vérifiez les quantités et les prix.');
  return { sousTotal, total };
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
// `compteId` : l'employé qui a fait le geste, pour retirer son nom à la suppression de son compte ; jamais envoyé à la page
export type EntreeJournal = { le: string; texte: string; compteId?: number };
const entreeJournal = (texteEntree: string, compteId?: number | null): EntreeJournal => ({ le: new Date().toISOString(), texte: texteEntree, ...(compteId ? { compteId } : {}) });
const avecJournal = (c: Commande, texteEntree: string, compteId?: number) => [...(Array.isArray(c.journal) ? c.journal : []), entreeJournal(texteEntree, compteId)] as Prisma.InputJsonValue;

// compte supprimé : son nom quitte le suivi d'une commande. Une ligne porte son compteId ; plus ancienne, seule la
// première (saisie ou devis, `saisieParId`) se retrouve : les autres n'ont que le nom, qui ne désigne personne à coup sûr.
export function sansAuteur(c: { journal: unknown; saisieParId: number | null; annuleePar: string | null }, compteId: number) {
  const journal = (Array.isArray(c.journal) ? c.journal : []) as EntreeJournal[];
  const sienne = (e: EntreeJournal, rang: number) => e.compteId === compteId || (e.compteId === undefined && rang === 0 && c.saisieParId === compteId);
  const derniere = journal.map(e => e.texte.startsWith('Annulée par ')).lastIndexOf(true);
  return {
    journal: journal.map((e, rang) => sienne(e, rang)
      ? { le: e.le, texte: e.texte.replace(/ (par|·) .*?(?= pour @| \(nom seul\)$| \(total [^)]*\)$|$)/, ' $1 un compte supprimé') }
      : e),
    annuleePar: c.annuleePar !== 'client' && journal[derniere]?.compteId === compteId ? null : c.annuleePar,
  };
}
export async function oublierAuteurCommandes(tx: Prisma.TransactionClient, compteId: number): Promise<void> {
  const commandes = await tx.commande.findMany({ where: { OR: [{ saisieParId: compteId }, { journal: { array_contains: [{ compteId }] } }] } });
  for (const c of commandes) await tx.commande.update({ where: { id: c.id }, data: sansAuteur(c, compteId) });
}
const nomCompte = async (compteId: number) => {
  const c = await prisma.compte.findUnique({ where: { id: compteId }, select: { nom: true, pseudo: true } });
  return c?.nom || c?.pseudo || 'l’équipe';
};
// prévient le client dans son salon (mentionné, lui seul) ; un message qui ne part pas ne fait jamais échouer l'action :
// la phrase renvoyée (rien si le message est parti) le dit à l'équipe
async function aviser(c: { discordId: string | null }, message: string): Promise<string | undefined> {
  if (!c.discordId) return;   // nom seul : rien à envoyer, l'équipe prévient le client en jeu
  const salon = (await prisma.salonClient.findUnique({ where: { discordId: c.discordId } }))?.salonId;
  if (!salon) return 'Le client n’a pas été prévenu : il n’a pas de salon Discord.';
  try { await posterMessage(salon, { content: `<@${c.discordId}> ${message}` }, [c.discordId]); }
  catch (e) {
    console.error('[boutique] message au client', e);
    return 'Le message au client n’est pas parti : vérifiez son salon Discord, puis prévenez-le.';
  }
}

// ---------- commande du client ----------
// récapitulatif posté dans le salon (pur, testé) ; une liste d'articles trop longue pour Discord est abrégée par encadre
export function encadreCommande(c: Pick<Commande, 'id' | 'discordId' | 'nom' | 'idUnique' | 'reception' | 'precision' | 'lignes' | 'sousTotal' | 'reduction' | 'livraison' | 'total'>) {
  const dollars = (n: number) => `${n.toLocaleString('fr-FR')} $`;
  const detail = c.reduction > 0 || c.livraison > 0;   // sinon le sous-total répète le total
  return encadre('Commande', `n° ${numeroCommande(c.id)}`, {
    lignes: (c.lignes as LigneCommande[]).map(l => `${l.quantite} × ${brut(l.nom)}`),
    champs: [
      ['Client', brut(c.nom)], ['Discord', c.discordId && `<@${c.discordId}>`], ['ID unique', brut(c.idUnique)],
      ['Réception', c.reception === 'livraison' ? 'Livraison' : 'Retrait sur place'],
      ['Sous-total', detail ? dollars(c.sousTotal) : null], ['Réduction', c.reduction > 0 ? `− ${dollars(c.reduction)}` : null],
      ['Frais de livraison', c.livraison > 0 ? dollars(c.livraison) : null], ['Total', dollars(c.total)],
    ],
    texte: ['Précisions', brut(c.precision)],
  });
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
  annoncerCommande(commande);
  return commande;
}

// ---------- saisie par l'équipe (« Nouvelle commande ») ----------
export const reception = (v: unknown): 'retrait' | 'livraison' => {
  if (v !== 'retrait' && v !== 'livraison') throw new Refus('Choisissez le retrait sur place ou la livraison.');
  return v;
};
export type ClientDiscord = { discordId: string; pseudo: string };

export type CompteDroits = Parameters<typeof peut>[0];
// chaque source de clients n'est lue que par qui peut la consulter : la liste ne contourne ni « Consulter les commandes »
// ni « Consulter les demandes », et les documents suivent leur nature (devis ou facture)
const sourcesClients = (compte: CompteDroits | undefined) => ({
  commandes: !!compte && peut(compte, 'commandes-voir'),
  demandes: !!compte && moduleActif('demandes') && peut(compte, 'demandes-voir'),
  natures: compte ? [...(peut(compte, 'factures-voir') ? ['facture'] : []), ...(peut(compte, 'devis-voir') ? ['devis'] : [])] : [],
});

// clients connus : « c12 » (commande 12), « d4 » (demande 4) ou « f7 » (document 7) ; l'identifiant Discord ne sort jamais
// vers la gestion
export async function clientsConnus(compte: CompteDroits) {
  const voit = sourcesClients(compte);
  const [commandes, demandes, documents] = await Promise.all([
    voit.commandes ? prisma.commande.findMany({ where: { discordId: { not: null } }, orderBy: { creeLe: 'desc' }, take: 1000, select: { id: true, discordId: true, pseudoDiscord: true, nom: true, idUnique: true } }) : [],
    voit.demandes ? prisma.demande.findMany({ orderBy: { creeLe: 'desc' }, take: 1000, select: { id: true, discordId: true, pseudoDiscord: true, nom: true } }) : [],
    prisma.facture.findMany({ where: { source: 'manuel', nature: { in: voit.natures }, details: { path: ['discordId'], not: Prisma.AnyNull } }, orderBy: { id: 'desc' }, take: 500, select: { id: true, clientNom: true, details: true } }),
  ]);
  const vus = new Map<string, { ref: string; pseudo: string; nom: string; idUnique: string }>();
  for (const c of commandes) if (!vus.has(c.discordId!)) vus.set(c.discordId!, { ref: `c${c.id}`, pseudo: c.pseudoDiscord ?? '', nom: c.nom, idUnique: c.idUnique });
  for (const d of demandes) if (!vus.has(d.discordId)) vus.set(d.discordId, { ref: `d${d.id}`, pseudo: d.pseudoDiscord, nom: d.nom, idUnique: '' });
  for (const f of documents) { const c = clientDeDetails(f.details); if (c && !vus.has(c.discordId)) vus.set(c.discordId, { ref: `f${f.id}`, pseudo: pseudoClient(f.details) ?? '', nom: f.clientNom, idUnique: '' }); }
  return [...vus.values()].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

// client jamais venu : l'identifiant collé est vérifié par le bot (membre du serveur), le pseudo vient de Discord
export async function verifierClient(v: unknown): Promise<ClientDiscord> {
  const discordId = String(v ?? '').trim();
  if (!ID_DISCORD.test(discordId)) throw new Refus('Identifiant Discord invalide : 15 à 22 chiffres (clic droit sur le client → « Copier l’identifiant »).');
  if (!botDiscordConfigure()) throw new Refus('Le bot Discord doit être relié pour vérifier un identifiant : choisissez un client de la liste, ou tapez son nom et choisissez «\u00a0Utiliser … sans compte Discord\u00a0».', 409);
  let m: { user?: { username?: string } } | null;
  try { m = await appelBot('GET', `/guilds/${config.discord.guildId}/members/${discordId}`) as typeof m; }
  catch (e) {
    if (e instanceof ErreurDiscord && e.statut === 404) throw new Refus('Cette personne n’est pas membre du serveur Discord : vérifiez l’identifiant, ou tapez son nom et choisissez «\u00a0Utiliser … sans compte Discord\u00a0».', 409);
    throw new Refus('Discord ne répond pas : réessayez, ou tapez son nom et choisissez «\u00a0Utiliser … sans compte Discord\u00a0».', 502);
  }
  return { discordId, pseudo: (m?.user?.username || discordId).slice(0, 100) };
}

// une référence se devine par son numéro : elle suit les mêmes droits que la liste
export async function clientDesigne(b: { ref?: unknown; discordId?: unknown }, compte: CompteDroits | undefined): Promise<ClientDiscord> {
  const ref = /^([cdf])(\d{1,9})$/.exec(String(b.ref ?? ''));
  if (!ref) {
    if (!b.discordId) throw new Refus('Choisissez le client dans la liste, ou saisissez son identifiant Discord.');
    return verifierClient(b.discordId);
  }
  const id = Number(ref[2]);
  const voit = sourcesClients(compte);
  const source = ref[1] === 'c' ? voit.commandes ? await prisma.commande.findUnique({ where: { id }, select: { discordId: true, pseudoDiscord: true } }) : null
    : ref[1] === 'd' ? voit.demandes ? await prisma.demande.findUnique({ where: { id }, select: { discordId: true, pseudoDiscord: true } }) : null
    : clientDeDetails((await prisma.facture.findFirst({ where: { id, source: 'manuel', nature: { in: voit.natures } }, select: { details: true } }))?.details);
  if (!source?.discordId) throw new Refus('Ce client n’est plus dans la liste : rechargez la page.', 409);
  return { discordId: source.discordId, pseudo: source.pseudoDiscord ?? source.discordId };
}
// client Discord gardé sur un devis ou une facture saisis à la main (details) ; jamais renvoyé tel quel à la gestion
export function clientDeDetails(details: unknown): { discordId: string; pseudoDiscord: string } | null {
  const d = (details && typeof details === 'object' ? details : {}) as { discordId?: unknown; discordPseudo?: unknown };
  return typeof d.discordId === 'string' && ID_DISCORD.test(d.discordId) ? { discordId: d.discordId, pseudoDiscord: String(d.discordPseudo ?? d.discordId) } : null;
}
// pseudo montrable à la gestion : jamais l'identifiant, que clientDeDetails prend à défaut de pseudo (usage interne)
export function pseudoClient(details: unknown): string | null {
  const c = clientDeDetails(details);
  return c && c.pseudoDiscord !== c.discordId ? c.pseudoDiscord : null;
}
async function clientChoisi(b: Record<string, unknown>, compte: CompteDroits | undefined): Promise<ClientDiscord | null> {
  if (b.client === 'nom') return null;
  if (b.client !== 'discord') throw new Refus('Choisissez « Compte Discord » ou « Nom seul ».');
  return clientDesigne(b, compte);
}

// ---------- devis → commande (accord du client ou « Transformer en commande ») ----------
export const CLE_SUITE_ACCORD = 'facturation.suite_accord_devis';
export type SuiteAccord = 'facture' | 'commande';
export const suiteAccord = (): SuiteAccord => (reglage(CLE_SUITE_ACCORD) === 'commande' ? 'commande' : 'facture');
// le choix « commande » reste enregistré quand il devient impossible : le devis crée alors la facture
export const raisonSansCommande = (): 'module' | 'bot' | null => (!moduleActif('boutique') ? 'module' : modeBoutique() !== 'site' ? 'bot' : null);

// lignes de la commande d'après les articles du devis (null : pas de quoi faire une commande)
export function lignesDeDevis(details: unknown): LigneCommande[] | null {
  const articles = (details as { articles?: unknown } | null)?.articles;
  if (!Array.isArray(articles) || !articles.length || articles.length > LIGNES_MAX_EQUIPE) return null;
  const pris = new Set<number>();
  let libre = 0;
  const lignes: LigneCommande[] = [];
  for (const a of articles as { name?: unknown; quantity?: unknown; unitPrice?: unknown; weightGrams?: unknown; articleId?: unknown }[]) {
    const quantite = Number(a.quantity), prix = Number(a.unitPrice);
    if (!Number.isInteger(quantite) || quantite < 1 || quantite > QUANTITE_MAX_EQUIPE || !Number.isInteger(prix) || prix < 0) return null;
    // un même article du catalogue deux fois (deux prix) : la seconde ligne est traitée comme une ligne libre
    let articleId = Number(a.articleId);
    if (!Number.isInteger(articleId) || articleId < 1 || pris.has(articleId)) articleId = --libre;
    pris.add(articleId);
    lignes.push({ articleId, nom: String(a.name ?? 'Article'), prix, poidsGrammes: Number(a.weightGrams) > 0 ? Number(a.weightGrams) : null, quantite });
  }
  return lignes;
}

type DevisSource = { id: number; numeroFacture: string; clientNom: string; sousTotal: number; livraison: number; reduction: number; total: number };
export async function creerCommandeDepuisDevis(tx: Prisma.TransactionClient, devis: DevisSource, lignes: LigneCommande[], o: { client: ClientDiscord | null; reception?: 'retrait' | 'livraison'; precision?: string; compteId: number | null; journal: string }) {
  // en retrait sur place, aucun frais de livraison : ceux du devis sortent de la commande (et donc de sa facture)
  const mode = o.reception ?? (devis.livraison > 0 ? 'livraison' : 'retrait');
  const livraison = mode === 'retrait' ? 0 : devis.livraison;
  return tx.commande.create({
    data: {
      origine: 'devis', devisId: devis.id, saisieParId: o.compteId, discordId: o.client?.discordId ?? null, pseudoDiscord: o.client?.pseudo ?? null,
      nom: (devis.clientNom || o.client?.pseudo || 'Client').slice(0, 80), reception: mode, precision: o.precision ?? '',
      lignes, sousTotal: devis.sousTotal, reduction: devis.reduction, livraison, total: devis.total - devis.livraison + livraison,
      journal: [entreeJournal(o.journal, o.compteId)],
    },
  });
}
// le salon du client, ou la raison de son absence gardée sur la commande
async function ouvrirSalonCommande(c: { id: number; pseudoDiscord: string | null }, discordId: string) {
  const r = await tenterSalon('demandes_categorie_discord', () => salonClient(discordId, c.pseudoDiscord ?? discordId));
  await prisma.commande.updateMany({ where: { id: c.id }, data: { salonProbleme: r.probleme } });
  return r;
}
// commande passée, saisie ou née d'un devis : le salon du client et son premier message (elle existe même si Discord ne répond pas)
export function annoncerCommande(c: Commande): void {
  const { discordId } = c;
  if (!discordId) return;
  enArrierePlan('boutique', async () => {
    const { salon } = await ouvrirSalonCommande(c, discordId);
    if (salon) await accueillir(salon, discordId, 'Bonjour ! Voici le récapitulatif de votre commande. L’équipe vous répond dans ce salon.', { encadre: encadreCommande(c), role: reglage(CLES.role) });
  });
}

// vrai si l'envoi porte ce que la commande a enregistré. Le prix d'une ligne du catalogue ne se compare pas (il est relu
// par le serveur, et a pu changer entre-temps) ; une ligne libre se compare en entier.
export function memeSaisie(c: { discordId: string | null; nom: string; idUnique: string; reception: string; precision: string; notes: string; lignes: unknown }, b: Record<string, unknown>, discordId: string | null): boolean {
  const saisies = Array.isArray(b.lignes) ? b.lignes as Record<string, unknown>[] : [];
  const lignes = c.lignes as LigneCommande[];
  return c.discordId === discordId && c.nom === texte(b.nom, 80) && c.idUnique === texte(b.idUnique, 40) && c.reception === b.reception
    && c.precision === texte(b.precision, 500) && c.notes === texte(b.notes, 2000) && saisies.length === lignes.length
    && lignes.every((l, i) => {
      const s = saisies[i] ?? {};
      if (Number(s.quantite) !== l.quantite) return false;
      if (l.articleId > 0) return Number(s.articleId) === l.articleId;
      return s.libre === true && texte(s.nom, 200) === l.nom && Number(s.prix) === l.prix && (Number(s.poidsGrammes) || null) === (l.poidsGrammes ?? null);
    });
}
// clé déjà vue : double envoi (même contenu), ou formulaire corrigé après une réponse perdue (refusé, jamais « enregistré »)
async function saisieDejaRecue(cleSaisie: string, b: Record<string, unknown>, compte: CompteDroits | undefined): Promise<{ id: number; existante: boolean } | null> {
  const c = await prisma.commande.findUnique({ where: { cleSaisie } });
  if (!c) return null;
  // sans appel à Discord : un identifiant collé se compare tel quel
  const discordId = b.client !== 'discord' ? null : b.ref ? (await clientDesigne(b, compte)).discordId : String(b.discordId ?? '').trim();
  if (!memeSaisie(c, b, discordId)) throw new Refus(`Cette commande est déjà enregistrée (n° ${numeroCommande(c.id)}), avec un autre contenu : fermez ce formulaire, rechargez la page et ouvrez-la pour la corriger.`, 409);
  return { id: c.id, existante: true };
}

// saisie boutique fermée comprise. La clé de saisie, tirée à l'ouverture du formulaire, fait qu'un double clic ou un
// envoi rejoué renvoie la commande déjà créée.
export async function creerCommandeEquipe(b: Record<string, unknown>, compteId: number, compte?: CompteDroits): Promise<{ id: number; existante: boolean; avertissement?: string }> {
  const r = reglagesBoutique();
  if (r.mode !== 'site') throw new Refus('Les commandes arrivent par le bot Discord : la saisie depuis la gestion est fermée.', 409);
  const cleSaisie = String(b.cle ?? '');
  if (!/^[\w-]{8,64}$/.test(cleSaisie)) throw new Refus('Saisie incomplète : fermez le formulaire et recommencez.');
  const deja = await saisieDejaRecue(cleSaisie, b, compte);
  if (deja) return deja;
  const client = await clientChoisi(b, compte);
  const nom = texte(b.nom, 80);
  if (!nom) throw new Refus(client ? 'Indiquez le nom du personnage.' : 'Indiquez le nom du client.');
  const mode = reception(b.reception);
  const lignes = lignesModifiees(b.lignes, [], await prisma.catalogueFacture.findMany({ select: { id: true, nom: true, prix: true, poidsGrammes: true } }));
  const livraison = fraisLivraison(lignes.reduce((t, l) => t + l.prix * l.quantite, 0), mode, r);
  const { sousTotal, total } = totaux(lignes, livraison);
  const qui = await nomCompte(compteId);
  let commande: Commande;
  try {
    commande = await prisma.commande.create({
      data: {
        discordId: client?.discordId ?? null, pseudoDiscord: client?.pseudo ?? null, origine: 'saisie', saisieParId: compteId, cleSaisie,
        nom, idUnique: texte(b.idUnique, 40), reception: mode, precision: texte(b.precision, 500), notes: texte(b.notes, 2000),
        lignes, sousTotal, livraison, total,
        journal: [entreeJournal(`Saisie par ${qui}${client ? ` pour @${client.pseudo}` : ' (nom seul)'}`, compteId)],
      },
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
    const simultanee = await saisieDejaRecue(cleSaisie, b, compte);
    if (!simultanee) throw e;
    return simultanee;
  }
  annoncerCommande(commande);
  return { id: commande.id, existante: false };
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
    // liste explicite (mes-commandes.js, et boutique.js pour le nom et l'ID Unique) : une colonne ajoutée à la table reste privée
    commandes: commandes.map(c => {
      // payée sur la commande (sans facturation) : son ancienne facture annulée ne dit plus rien de l'argent
      const facture = c.payeeLe ? null : factures.find(f => f.id === c.factureId) ?? null;
      const avoir = facture ? avoirDe.get(facture.id) ?? null : null;
      return {
        id: c.id, numero: numeroCommande(c.id), nom: c.nom, idUnique: c.idUnique, statut: c.statut, reception: c.reception,
        lignes: (c.lignes as LigneCommande[]).map(l => ({ nom: l.nom, prix: l.prix, quantite: l.quantite })),
        reduction: c.reduction, livraison: c.livraison, total: c.total, motif: c.motif,
        creeLe: c.creeLe, annuleeLe: c.annuleeLe, payeeLe: c.payeeLe, rembourseeLe: c.rembourseeLe,
        annuleeParClient: c.annuleePar === 'client',
        etapes: etapesClient(c.journal),
        facture: facture && { id: facture.id, numero: facture.numeroFacture, statut: facture.statutPaiement, total: facture.total },
        avoir: avoir && { id: avoir.id, numero: avoir.numeroFacture, statut: avoir.statutPaiement, rembourseLe: PAYEES.includes(avoir.statutPaiement) ? avoir.majLe : null },
      };
    }),
    factures: factures.map(f => ({
      id: f.id, numero: f.numeroFacture, date: f.dateFacture, sousTotal: f.sousTotal, reduction: f.reduction, livraison: f.livraison, total: f.total, statut: f.statutPaiement,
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
  const { count } = await prisma.facture.updateMany({ where: { id: f.id, signatureSigneeLe: null }, data: { signatureSigneeLe: new Date(), signatureDocumentFige: (await moduleFacture()).champsDocument(f), signatureDiscordId: identite.id, signatureDiscordPseudo: identite.pseudo.slice(0, 100) } });
  if (!count) return;   // déjà confirmée : une seule image
  const salon = (await prisma.salonClient.findUnique({ where: { discordId: identite.id } }))?.salonId ?? null;
  enArrierePlan('boutique', async () => { const m = await moduleFacture(); await m.confirmerDansSalon(f.id, salon, m.messageLecture(f, identite.pseudo)); });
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
    prisma.salonClient.findMany({ where: { discordId: { in: [...new Set(commandes.flatMap(c => c.discordId ?? []))] } } }),
  ]);
  const salonDe = new Map(salons.map(s => [s.discordId, s.salonId]));
  const [saisies, devis] = await Promise.all([
    fichesDesComptes(commandes.flatMap(c => c.saisieParId ?? [])),
    prisma.facture.findMany({ where: { id: { in: commandes.flatMap(c => c.devisId ?? []) } }, select: { id: true, numeroFacture: true, sousTotal: true, reduction: true } }),
  ]);
  return commandes.map(({ discordId, cleSaisie: _k, saisieParId, devisId, ...c }) => {
    const avoir = c.payeeLe ? undefined : avoirs.find(a => a.avoirDeId === c.factureId);
    return {
      ...c, journal: (c.journal as EntreeJournal[]).map(({ le, texte }) => ({ le, texte })),
      numero: numeroCommande(c.id), salon: (discordId && salonDe.get(discordId)) || null,
      emetteurPropose: (saisieParId && saisies.get(saisieParId)) || null,
      devis: devisId ? (d => ({ id: devisId, numero: d?.numeroFacture || null, sousTotal: d?.sousTotal ?? 0, reduction: d?.reduction ?? 0 }))(devis.find(d => d.id === devisId)) : null,
      facture: c.payeeLe ? null : factures.find(f => f.id === c.factureId) ?? null,
      avoir: avoir ? { id: avoir.id, numeroFacture: avoir.numeroFacture, statutPaiement: avoir.statutPaiement, rembourseLe: PAYEES.includes(avoir.statutPaiement) ? avoir.majLe : null } : null,
    };
  });
}

// compte → fiche RH active (même compte Discord) : l'émetteur proposé pour la facture d'une commande saisie
async function fichesDesComptes(ids: number[]): Promise<Map<number, number>> {
  if (!ids.length) return new Map();
  const comptes = await prisma.compte.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, discordId: true } });
  const fiches = await prisma.employe.findMany({ where: { statut: 'actif', discordId: { in: comptes.flatMap(c => c.discordId ?? []) } }, select: { id: true, discordId: true } });
  return new Map(comptes.flatMap(c => { const f = fiches.find(x => x.discordId === c.discordId); return f ? [[c.id, f.id] as const] : []; }));
}
export async function emetteursPossibles() {
  const fiches = await prisma.employe.findMany({ where: { statut: 'actif', discordId: { not: null } }, orderBy: [{ prenom: 'asc' }, { nom: 'asc' }], select: { id: true, prenom: true, nom: true } });
  return fiches.map(f => ({ id: f.id, nom: `${f.prenom} ${f.nom}` }));
}
export const commissionPourcent = () => tauxCommission() / 10;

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
      journal: avecJournal(c, retablie ? `Rétablie par ${qui}` : c.statut === 'recue' && nouveau === 'preparation' ? `Prise en charge par ${qui}` : `${LIBELLES_STATUT[nouveau]} · ${qui}`, compteId),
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
    const { count } = await tx.commande.updateMany({ where: { id, statut: c.statut, factureId: c.factureId }, data: { statut: 'annulee', annuleePar: qui, annuleeLe: new Date(), motif, termineeLe: null, journal: avecJournal(c, `Annulée par ${qui}`, compteId) } });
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
export async function facturerCommande(id: number, compteId: number, emetteur: unknown = null) {
  const emetteurId = emetteur === null || emetteur === undefined || emetteur === '' ? null : await verifierEmetteur(emetteur);
  const taux = tauxCommission();   // figé sur la facture, avec ou sans émetteur
  if (emetteurId !== null && !taux) throw new Refus('Aucune commission à verser : le taux se règle dans Facturation → Réglages.', 409);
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
        source: 'boutique', commandeId: c.id, clientNom: c.nom, sousTotal: c.sousTotal, livraison: c.livraison, reduction: c.reduction, total: c.total,
        commissionTaux: taux, ...(emetteurId === null ? {} : { emetteurId, emetteurJournal: tracerEmetteur(null, compteId, emetteurId) }),
        statutPaiement: c.payeeLe ? 'PAYEE' : 'EN_ATTENTE', compteId,
        details: { commandeId: c.id, ...(c.discordId ? { discordId: c.discordId, discordPseudo: c.pseudoDiscord } : {}), reception: c.reception, articles: lignes.map(l => ({ name: l.nom, quantity: l.quantite, unitPrice: l.prix })) },
      },
    });
    const numero = `F-${f.dateFacture.getFullYear()}-${String(f.id).padStart(3, '0')}`;
    await tx.commande.update({ where: { id }, data: { factureId: f.id, payeeLe: null, journal: avecJournal(c, `Facturée (${numero}) par ${qui}`, compteId) } });
    return { c, facture: await tx.facture.update({ where: { id: f.id }, data: { numeroFacture: numero } }) };
  });
  // un envoi raté ne défait rien : la facture existe, « Envoyer sur Discord » reste possible depuis Facturation
  let raison: string | null = null;
  if (c.discordId) {
    const m = await moduleFacture();
    try { await m.envoyerFactureManuel(facture.id, ''); }
    catch (e) {
      raison = m.raisonEnvoi(e);
      console.error(`[boutique] facture ${facture.numeroFacture} non envoyée : ${raison}`);
      await m.noterEnvoi(facture.id, `${m.RIEN_RECU} ${raison}`);
    }
  }
  return { id: facture.id, numero: facture.numeroFacture, sansDiscord: !c.discordId, envoyee: !!c.discordId && !raison, raison };
}

// l'équipe a rendu la somme en jeu : l'avoir « à rembourser » passe à payé (le client voit « Remboursée »)
export async function marquerRembourse(id: number, compteId: number): Promise<string | undefined> {
  const c = await commandeOu404(id);
  if (c.payeeLe) {   // payée sur la commande, sans facture ni avoir
    const { count } = await prisma.commande.updateMany({ where: { id, statut: 'annulee', rembourseeLe: null }, data: { rembourseeLe: new Date(), journal: avecJournal(c, `Remboursement confirmé par ${await nomCompte(compteId)}`, compteId) } });
    if (!count) throw new Refus('Rien à rembourser sur cette commande : rechargez la page.', 409);
    return aviser(c, `Le remboursement de la commande n° ${numeroCommande(id)} (${c.total.toLocaleString('fr-FR')} $) est confirmé.`);
  }
  const avoir = c.factureId ? await prisma.facture.findFirst({ where: { avoirDeId: c.factureId } }) : null;
  if (!avoir || avoir.statutPaiement !== 'A_REMBOURSER') throw new Refus('Rien à rembourser sur cette commande : rechargez la page.', 409);
  const qui = await nomCompte(compteId);
  await prisma.$transaction(async tx => {
    const { count } = await tx.facture.updateMany({ where: { id: avoir.id, statutPaiement: 'A_REMBOURSER' }, data: { statutPaiement: 'PAYEE' } });
    if (!count) throw new Refus('Ce remboursement vient d’être confirmé par quelqu’un d’autre.', 409);
    await tx.commande.update({ where: { id }, data: { journal: avecJournal(c, `Remboursement confirmé par ${qui}`, compteId) } });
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
  const journal = avecJournal(c, `${payee ? 'Marquée payée' : 'Marquée non payée'} par ${await nomCompte(compteId)}`, compteId);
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
  const mode = reception(b.reception);
  const livraison = mode === 'retrait' ? 0 : montant(b.livraison ?? 0, 'Frais de livraison');
  const lignes = lignesModifiees(b.lignes, (Array.isArray(c.lignes) ? c.lignes : []) as LigneCommande[], await prisma.catalogueFacture.findMany({ select: { id: true, nom: true, prix: true, poidsGrammes: true } }));
  const devis = c.devisId ? await prisma.facture.findUnique({ where: { id: c.devisId }, select: { sousTotal: true, reduction: true } }) : null;
  // devis disparu (purge) : il ne reste que le rapport porté par la commande
  const reduction = reductionProportionnelle(lignes.reduce((t, l) => t + l.prix * l.quantite, 0), devis?.sousTotal ? devis : c);
  const { sousTotal, total } = totaux(lignes, livraison, reduction);
  const qui = await nomCompte(compteId);
  await prisma.$transaction(async tx => {
    const f = c.factureId ? await tx.facture.findUnique({ where: { id: c.factureId } }) : null;
    if (c.payeeLe) throw new Refus('La commande est déjà payée : ses articles ne changent plus. Annulez-la, puis remboursez le client : il pourra en passer une nouvelle.', 409);
    if (f && PAYEES.includes(f.statutPaiement)) throw new Refus('La facture est déjà payée : elle ne se réécrit pas. Annulez la commande (un avoir rembourse le client) : le client pourra en passer une nouvelle.', 409);
    if (f && f.statutPaiement !== 'ANNULEE') await exigerSemainesOuvertes(tx, [f.dateFacture], 'La facture de cette commande est dans une semaine déjà déclarée (verrouillée) : la commande ne peut plus être modifiée.');
    const { count } = await tx.commande.updateMany({
      where: { id, statut: c.statut, factureId: c.factureId, payeeLe: c.payeeLe },
      data: { lignes, reception: mode, sousTotal, reduction, livraison, total, journal: avecJournal(c, `Modifiée par ${qui} (total ${total.toLocaleString('fr-FR')} $)`, compteId) },
    });
    if (!count) throw new Refus('Cette commande vient d’être modifiée par quelqu’un d’autre : rechargez la page.', 409);
    if (f && f.statutPaiement !== 'ANNULEE') {
      const details = { ...(f.details && typeof f.details === 'object' ? f.details as Record<string, unknown> : {}), reception: mode, articles: lignes.map(l => ({ name: l.nom, quantity: l.quantite, unitPrice: l.prix })) };
      // conditionnel : une facture passée « Payée » dans Facturation depuis la lecture ne se réécrit pas
      const maj = await tx.facture.updateMany({
        where: { id: f.id, statutPaiement: f.statutPaiement },
        data: { sousTotal, reduction, livraison, total, details, signatureJeton: null, signatureExpireLe: null, signatureSigneeLe: null, signatureDocumentFige: Prisma.JsonNull, signatureDiscordId: null, signatureDiscordPseudo: null },
      });
      if (!maj.count) throw new Refus('La facture de cette commande vient d’être modifiée : rechargez la page.', 409);
    }
  });
  return aviser(c, `Votre commande n° ${numeroCommande(id)} a été modifiée par l’équipe : nouveau total ${total.toLocaleString('fr-FR')} $${c.factureId ? ', facture mise à jour' : ''}. Le détail est dans « Mes commandes ».`);
}

// secours quand le salon n'a pas pu s'ouvrir à l'envoi (bot absent, catégorie non réglée)
export async function creerSalonCommande(id: number): Promise<string> {
  const c = await commandeOu404(id);
  if (!c.discordId) throw new Refus('Cette commande est au nom seul : sans compte Discord, pas de salon.', 409);
  const { salon, probleme } = await ouvrirSalonCommande(c, c.discordId);
  if (!salon) throw new Refus(`Le salon n’a pas pu s’ouvrir. ${probleme}`, 409);
  if (c.statut === 'recue') annoncerCommande(c);   // son premier message n'est jamais parti
  return salon;
}

// salon choisi à la main (identifiant collé depuis Discord) : c'est celui du client, partagé avec ses demandes
export async function definirSalonCommande(id: number, v: unknown, compteId: number): Promise<void> {
  const c = await commandeOu404(id);
  const salonId = String(v ?? '').trim();
  if (!ID_DISCORD.test(salonId)) throw new Refus('Identifiant de salon Discord invalide : 15 à 22 chiffres (clic droit sur le salon → « Copier l’identifiant »).');
  if (!c.discordId) throw new Refus('Cette commande est au nom seul : sans compte Discord, pas de salon.', 409);
  await prisma.salonClient.upsert({ where: { discordId: c.discordId }, create: { discordId: c.discordId, salonId }, update: { salonId } });
  await prisma.commande.update({ where: { id }, data: { journal: avecJournal(c, `Salon du client réglé par ${await nomCompte(compteId)}`, compteId) } });
}

// tuiles de l'Accueil
export const nombreCommandesRecues = () => prisma.commande.count({ where: { statut: 'recue' } });
export const nombreRemboursements = async () => (await prisma.facture.count({ where: { source: 'boutique', statutPaiement: 'A_REMBOURSER' } }))
  + await prisma.commande.count({ where: { statut: 'annulee', payeeLe: { not: null }, rembourseeLe: null } });
