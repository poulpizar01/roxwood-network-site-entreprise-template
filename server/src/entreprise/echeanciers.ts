// ENTREPRISE — échéanciers (tables echeanciers / echeances), deux usages :
// - « facturation » : une échéance par période d'un contrat client (un seul échéancier par contrat, tenu à jour par
//   synchroniserEcheancierContrat, appelée depuis contrats.ts), ou un plan libre (partenaire saisi à la main). Chaque
//   échéance se facture une fois (« Facturer », avant ou après sa date) ; une facture annulée, ou annulée par un avoir,
//   libère son échéance : son statut se dérive de la facture, rien à réécrire. Seule trace gardée : `dejaFacturee`,
//   posée à la première facture liée et jamais retirée (la facturation automatique ne refait pas cette échéance).
// - « paiement » : règlement en plusieurs fois d'UNE facture déjà émise ; chaque échéance se marque réglée à la main
//   (aucune information de paiement partiel ne nous parvient du bot).
// La reprise des contrats d'avant les échéanciers (reprendreContratsExistants) ne modifie, ne crée ni ne supprime
// aucune facture : elle ne fait que relier les périodes déjà facturées à leur facture.
import { tauxCommission } from './commission.js';
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../socle/db.js';
import { debutPeriode, indexPeriode, periode, type Periodicite } from './contrats-periodes.js';
import { envoyerFactureSurDiscord, ribParDefaut } from './facture.js';
import { Refus } from './refus.js';
import { jourParis, jourValide, versDate, versJour } from './texte.js';
import { exigerSemainesOuvertes } from './verrou-semaine.js';

export const TYPES_ECHEANCIER = ['facturation', 'paiement'] as const;
export type TypeEcheancier = typeof TYPES_ECHEANCIER[number];
export const RYTHMES = ['journalier', 'hebdomadaire', 'mensuel'] as const;
export type Rythme = typeof RYTHMES[number];

const texte = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const STATUTS_PAYES = ['PAID', 'PAYEE'];
const AVANCE_RECONDUCTION = 12;   // échéances générées d'avance pour un contrat sans date de fin
const ENTIER_MAX = 2_147_483_647;
export const JOURS_MAX_CONTRAT = 3660;   // ≈ 10 ans : ancienneté et durée au-delà desquelles rien n'est généré
const LOT_FACTURATION = 120;   // factures par transaction : bien sous son délai de 5 s
const DELAI_REPRISE = 10 * 60e3;   // reprise d'un contrat : des milliers de périodes, une requête ou deux chacune
const AFFICHEES = 60;   // échéances passées, et à venir, gardées dans la réponse de la liste

// ---- pur : répartition d'un total en N échéances, générateur de dates ----
// La dernière échéance absorbe l'arrondi : la somme des parts est toujours exactement égale au total.
export function repartir(total: number, nombre: number): number[] {
  if (nombre <= 0) return [];
  const part = Math.floor(total / nombre);
  const parts = new Array(nombre).fill(part);
  parts[nombre - 1] = total - part * (nombre - 1);
  return parts;
}

// dates des N échéances à partir de `premiere`, au rythme choisi (même calendrier que les contrats)
export function datesGenerees(premiere: string, rythme: Rythme, nombre: number): string[] {
  return Array.from({ length: nombre }, (_, i) => debutPeriode(premiere, rythme as Periodicite, i));
}

// ---- lecture ----
type FactureLue = { id: number; numeroFacture: string; statutPaiement: string };
type EcheanceLigne = {
  id: number; datePrevue: Date; periodeDebut: Date | null; periodeFin: Date | null; montant: number; note: string;
  factureId: number | null; dejaFacturee: boolean; payeeLe: Date | null; moyenPaiement: string; facture?: FactureLue | null;
};

// une facture « libère » son échéance quand elle est annulée ou qu'un avoir l'annule
const libere = (e: { factureId: number | null; facture?: FactureLue | null }, avoirs: ReadonlySet<number>): boolean =>
  e.factureId !== null && (e.facture?.statutPaiement === 'ANNULEE' || avoirs.has(e.factureId));
// l'échéance tient encore une facture en vigueur : elle ne se modifie ni ne se refacture
const verrouillee = (e: { factureId: number | null; facture?: FactureLue | null }, avoirs: ReadonlySet<number>): boolean =>
  e.factureId !== null && !libere(e, avoirs);

async function facturesAvecAvoir(ids: (number | null)[]): Promise<Set<number>> {
  const liste = ids.filter((x): x is number => x !== null);
  if (!liste.length) return new Set();
  return new Set((await prisma.facture.findMany({ where: { avoirDeId: { in: liste } }, select: { avoirDeId: true } })).map(a => a.avoirDeId!));
}

function statutEcheance(type: TypeEcheancier, e: EcheanceLigne, aujourdhui: string, avoirs: ReadonlySet<number>) {
  const prevue = versJour(e.datePrevue);
  if (type === 'paiement') return e.payeeLe ? 'payee' : prevue > aujourdhui ? 'a-venir' : 'a-regler';
  if (!verrouillee(e, avoirs)) return prevue > aujourdhui ? 'a-venir' : 'a-facturer';
  return e.facture && STATUTS_PAYES.includes(e.facture.statutPaiement) ? 'payee' : 'facturee';
}

function versEcheance(type: TypeEcheancier, e: EcheanceLigne, aujourdhui: string, avoirs: ReadonlySet<number>) {
  const active = verrouillee(e, avoirs);
  return {
    id: e.id, datePrevue: versJour(e.datePrevue),
    periodeDebut: e.periodeDebut ? versJour(e.periodeDebut) : null, periodeFin: e.periodeFin ? versJour(e.periodeFin) : null,
    montant: e.montant, note: e.note,
    factureId: active ? e.factureId : null, facture: active && e.facture ? { id: e.facture.id, numeroFacture: e.facture.numeroFacture } : null,
    dejaFacturee: e.dejaFacturee, payeeLe: e.payeeLe, moyenPaiement: e.moyenPaiement,
    statut: statutEcheance(type, e, aujourdhui, avoirs),
  };
}

const INCLURE_ECHEANCES = { echeances: { orderBy: [{ datePrevue: 'asc' as const }, { id: 'asc' as const }], include: { facture: { select: { id: true, numeroFacture: true, statutPaiement: true } } } } };
const INCLURE_FACTURE_PAIEMENT = { facture: { select: { id: true, numeroFacture: true, clientNom: true, sousTotal: true, livraison: true, reduction: true, total: true, dateFacture: true, dateEcheance: true, statutPaiement: true } } };

// `montantFacture` / `montantRegle` (jamais `facture` / `regle` seuls) : pas de collision avec la relation `facture`
// de l'échéancier (la facture réglée en plusieurs fois)
function totaux(type: TypeEcheancier, echeances: ReturnType<typeof versEcheance>[]) {
  const prevu = echeances.reduce((s, e) => s + e.montant, 0);
  const montantRegle = echeances.filter(e => e.statut === 'payee').reduce((s, e) => s + e.montant, 0);
  if (type === 'paiement') return { prevu, montantRegle, reste: prevu - montantRegle };
  const montantFacture = echeances.filter(e => ['facturee', 'payee'].includes(e.statut)).reduce((s, e) => s + e.montant, 0);
  // reste = ce qui est dû maintenant (échéances échues non facturées) : les périodes à venir ne sont pas encore à facturer
  return { prevu, montantFacture, montantRegle, reste: echeances.filter(e => e.statut === 'a-facturer').reduce((s, e) => s + e.montant, 0) };
}

// réponse bornée pour les plans d'un contrat (un contrat journalier gagne 365 échéances par an) ; un plan manuel reste entier,
// sinon ses échéances lointaines ne seraient plus modifiables : tout ce qui reste à facturer, les dernières passées
// et les prochaines. Les totaux se calculent avant, sur la liste entière.
function echeancesAffichees<T extends { statut: string }>(liste: T[]): T[] {
  const gardees = new Set([
    ...liste.filter(e => e.statut === 'facturee' || e.statut === 'payee').slice(-AFFICHEES),
    ...liste.filter(e => e.statut === 'a-venir').slice(0, AFFICHEES),
  ]);
  return liste.filter(e => e.statut === 'a-facturer' || gardees.has(e));
}

export async function listerEcheanciers() {
  const aujourdhui = jourParis();
  const lignes = await prisma.echeancier.findMany({
    orderBy: { creeLe: 'desc' },
    take: 1000,   // limite connue : borne la réponse ; au-delà de 1 000 échéanciers, paginer la liste
    include: { ...INCLURE_ECHEANCES, ...INCLURE_FACTURE_PAIEMENT, contrat: { select: { id: true, partenaire: true } } },
  });
  const avoirs = await facturesAvecAvoir(lignes.flatMap(l => l.echeances.map(x => x.factureId)));
  // compteId (auteur de la saisie) reste côté serveur ; `details` n'est jamais sélectionné (discordId, ticket, salon du bot)
  return lignes.map(({ echeances, compteId: _auteur, ...e }) => {
    const liste = echeances.map(x => versEcheance(e.type as TypeEcheancier, x, aujourdhui, avoirs));
    // un plan de paiement reste entier : 120 versements au plus, et la page doit voir ceux déjà réglés
    const affichees = e.type === 'paiement' || !e.contrat ? liste : echeancesAffichees(liste);
    return { ...e, echeances: affichees, nombreEcheances: liste.length, ...totaux(e.type as TypeEcheancier, liste), aFacturerOuARegler: liste.some(x => x.statut === 'a-facturer' || x.statut === 'a-regler') };
  });
}

async function echeancierOu404(id: number, db: Prisma.TransactionClient = prisma) {
  const e = await db.echeancier.findUnique({ where: { id }, include: INCLURE_ECHEANCES });
  if (!e) throw new Refus('Échéancier introuvable.', 404);
  return e;
}

// bloque la suppression d'une facture réglée en plusieurs fois (routes/compta.ts) : la facture reste le document de
// référence du plan, la supprimer laisserait les échéances déjà réglées sans quittance possible
export async function planPaiementDeFacture(factureId: number) {
  return prisma.echeancier.findUnique({ where: { factureId }, select: { id: true } });
}

// ---- intégration contrats.ts : échéancier d'un contrat client, affiché dans sa fiche ----
export async function echeanciersDeContrats(contratIds: number[]) {
  const carte = new Map<number, { id: number; echeances: ReturnType<typeof versEcheance>[]; aFacturer: { nombre: number; montant: number } | null }>();
  if (!contratIds.length) return carte;
  const aujourdhui = jourParis();
  const lignes = await prisma.echeancier.findMany({ where: { contratId: { in: contratIds } }, include: INCLURE_ECHEANCES });
  const avoirs = await facturesAvecAvoir(lignes.flatMap(l => l.echeances.map(x => x.factureId)));
  for (const { echeances, contratId, id } of lignes) {
    const liste = echeances.map(x => versEcheance('facturation', x, aujourdhui, avoirs));
    const dues = liste.filter(x => x.statut === 'a-facturer');
    carte.set(contratId!, { id, echeances: liste, aFacturer: dues.length ? { nombre: dues.length, montant: dues.reduce((s, x) => s + x.montant, 0) } : null });
  }
  return carte;
}

// verrou de modification (contrats.ts) : dès qu'une échéance a porté une facture, le rythme et la date de début ne
// changent plus (les échéances émises se calent dessus), même si cette facture a été annulée ou supprimée depuis
export async function contratAEcheancesFacturees(contratId: number): Promise<boolean> {
  return (await prisma.echeance.count({ where: { dejaFacturee: true, echeancier: { contratId } } })) > 0;
}

// Accueil, « À traiter » : contrats clients actifs avec au moins une échéance due et non facturée (ou libérée)
export async function nombreContratsAFacturer(): Promise<number> {
  // une seule requête : l'Accueil ne relit pas l'historique des échéances facturées. Libérée = sans facture, annulée ou compensée par un avoir (libere)
  const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(DISTINCT es.contrat_id) AS n
    FROM echeances e
    JOIN echeanciers es ON es.id = e.echeancier_id
    LEFT JOIN factures f ON f.id = e.facture_id
    WHERE e.date_prevue <= ${versDate(jourParis())} AND es.type = 'facturation' AND es.contrat_id IS NOT NULL
      AND (e.facture_id IS NULL OR f.statut_paiement = 'ANNULEE' OR EXISTS (SELECT 1 FROM factures a WHERE a.avoir_de_id = e.facture_id))`;
  return Number(n);
}

// ---- création (libre, sans contrat) ----
function lireGenerateur(b: Record<string, unknown>): { dates: string[]; montants: number[] } | null {
  if (!b.premiere || !b.nombre) return null;
  if (!jourValide(b.premiere)) throw new Refus('La première date est invalide (jj/mm/aaaa).');
  const nombre = Math.round(Number(b.nombre));
  if (!Number.isInteger(nombre) || nombre < 1 || nombre > 120) throw new Refus('Le nombre d’échéances doit être entre 1 et 120.');
  if (!RYTHMES.includes(b.rythme as Rythme)) throw new Refus('Choisissez le rythme : journalier, hebdomadaire ou mensuel.');
  const total = Math.round(Number(b.montantTotal));
  if (!Number.isFinite(total) || total <= 0 || total > ENTIER_MAX) throw new Refus('Le montant total doit être un nombre positif.');
  if (total < nombre) throw new Refus('Le montant doit couvrir au moins 1 $ par échéance.');
  return { dates: datesGenerees(b.premiere as string, b.rythme as Rythme, nombre), montants: repartir(total, nombre) };
}

export async function creerEcheancierLibre(b: Record<string, unknown>, compteId: number) {
  const partenaire = texte(b.partenaire, 200);
  if (!partenaire) throw new Refus('Le nom du client est obligatoire.');
  const genere = lireGenerateur(b);
  return prisma.echeancier.create({
    data: {
      type: 'facturation', partenaire, notes: texte(b.notes, 500), compteId,
      echeances: genere ? { create: genere.dates.map((datePrevue, i) => ({ datePrevue: versDate(datePrevue), montant: genere.montants[i] })) } : undefined,
    },
  });
}

// Paiement en plusieurs fois d'une facture déjà émise : la facture reste le document de référence (jamais recréée ni
// supprimée), l'échéancier n'est que son plan de règlement.
export async function creerEcheancierPaiement(factureId: number, b: Record<string, unknown>, compteId: number) {
  // facture verrouillée jusqu'à la création : son total ne change pas entre sa lecture et le plan
  const creer = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM factures WHERE id = ${factureId} FOR UPDATE`;
    const facture = await tx.facture.findUnique({ where: { id: factureId } });
    if (!facture) throw new Refus('Facture introuvable.', 404);
    if (facture.nature === 'devis') throw new Refus('Un devis ne se paie pas en plusieurs fois : transformez-le d’abord en facture.', 409);
    if (facture.avoirDeId !== null || facture.statutPaiement === 'ANNULEE') throw new Refus('Un avoir, ou une facture annulée, ne se paie pas en plusieurs fois.');
    if (STATUTS_PAYES.includes(facture.statutPaiement)) throw new Refus('Cette facture est déjà payée.', 409);
    if (await tx.facture.findFirst({ where: { avoirDeId: factureId }, select: { id: true } })) throw new Refus('Cette facture est annulée par un avoir : elle ne se paie plus.', 409);
    if (await tx.echeancier.count({ where: { factureId } })) throw new Refus('Un plan de règlement existe déjà pour cette facture.', 409);
    const genere = lireGenerateur({ ...b, montantTotal: facture.total });
    if (!genere) throw new Refus('Indiquez la première date, le nombre d’échéances et le rythme.');
    return tx.echeancier.create({
      data: {
        type: 'paiement', partenaire: facture.clientNom, notes: texte(b.notes, 500), compteId, factureId,
        echeances: { create: genere.dates.map((datePrevue, i) => ({ datePrevue: versDate(datePrevue), montant: genere.montants[i] })) },
      },
    });
  };
  try { return await prisma.$transaction(creer); } catch (e) {
    // factureId unique en base : une seconde requête presque simultanée (double clic) échoue proprement ici
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new Refus('Un plan de règlement existe déjà pour cette facture.', 409);
    throw e;
  }
}

export async function supprimerEcheancier(id: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await verrouillerEcheancier(tx, id);
    const e = await echeancierOu404(id, tx);
    if (e.contratId !== null) throw new Refus('L’échéancier d’un contrat suit le contrat : modifiez le contrat plutôt que de le supprimer.', 409);
    if (e.type === 'paiement' && e.echeances.some(x => x.payeeLe)) throw new Refus('Annulez les règlements avant de supprimer cet échéancier.', 409);
    await tx.echeancier.delete({ where: { id } });
  });
}

// ---- une échéance ----
function lireEcheance(b: Record<string, unknown>) {
  if (!jourValide(b.datePrevue)) throw new Refus('La date est invalide (jj/mm/aaaa).');
  const montant = Math.round(Number(b.montant));
  if (!Number.isFinite(montant) || montant <= 0 || montant > ENTIER_MAX) throw new Refus('Le montant doit être un nombre positif.');
  return { datePrevue: versDate(b.datePrevue as string), montant, note: texte(b.note, 200) };
}

export async function ajouterEcheance(echeancierId: number, b: Record<string, unknown>) {
  const e = await echeancierOu404(echeancierId);
  if (e.type === 'paiement') throw new Refus('Le total du plan de paiement doit rester égal à la facture.', 409);
  if (e.contratId !== null) throw new Refus('Les échéances d’un contrat suivent son calendrier : modifiez le contrat pour en ajouter.', 409);
  return prisma.echeance.create({ data: { echeancierId, ...lireEcheance(b) } });
}

async function echeanceModifiable(id: number) {
  const e = await prisma.echeance.findUnique({ where: { id }, include: { facture: { select: { id: true, numeroFacture: true, statutPaiement: true } } } });
  if (!e) throw new Refus('Échéance introuvable.', 404);
  if (e.payeeLe || verrouillee(e, await facturesAvecAvoir([e.factureId]))) throw new Refus('Cette échéance a déjà été facturée ou réglée : elle ne se modifie plus.', 409);
  return e;
}

export async function modifierEcheance(id: number, b: Record<string, unknown>): Promise<void> {
  const e = await echeanceModifiable(id);
  const donnees = lireEcheance(b);
  const plan = await prisma.echeancier.findUnique({ where: { id: e.echeancierId }, select: { type: true } });
  if (plan?.type === 'paiement' && donnees.montant !== e.montant) throw new Refus('Le total du plan de paiement doit rester égal à la facture.', 409);
  // une échéance de période de contrat garde sa date prévue (le premier jour de sa période) : seul son montant change
  await prisma.echeance.update({ where: { id }, data: e.periodeDebut ? { montant: donnees.montant, note: donnees.note } : donnees });
}

export async function supprimerEcheance(id: number): Promise<void> {
  const e = await echeanceModifiable(id);
  const echeancier = await prisma.echeancier.findUnique({ where: { id: e.echeancierId }, select: { contratId: true, type: true } });
  if (echeancier?.type === 'paiement') throw new Refus('Ce versement fait partie du total de la facture.', 409);
  if (echeancier?.contratId !== null) throw new Refus('Une échéance de contrat ne se supprime pas : mettez fin au contrat ou changez ses dates.', 409);
  await prisma.echeance.delete({ where: { id } });
}

// « Nouveau montant à partir du … » : toutes les échéances non encore facturées à partir de cette date (facturation
// seulement : le montant d'un paiement en plusieurs fois est fixé par le total de la facture qu'il règle)
export async function ajusterMontantAPartirDe(echeancierId: number, date: unknown, montant: unknown): Promise<void> {
  const e = await echeancierOu404(echeancierId);
  if (e.type !== 'facturation') throw new Refus('Seul un échéancier de facturation accepte un nouveau montant.');
  if (!jourValide(date)) throw new Refus('La date est invalide (jj/mm/aaaa).');
  const m = Math.round(Number(montant));
  if (!Number.isFinite(m) || m <= 0 || m > ENTIER_MAX) throw new Refus('Le montant doit être un nombre positif.');
  const avoirs = await facturesAvecAvoir(e.echeances.map(x => x.factureId));
  const libres = e.echeances.filter(x => !verrouillee({ factureId: x.factureId, facture: x.facture }, avoirs) && versJour(x.datePrevue) >= (date as string)).map(x => x.id);
  await prisma.echeance.updateMany({ where: { id: { in: libres } }, data: { montant: m } });
}

// ajoute `nombre` échéances après la dernière, au même montant et au rythme donné (plan libre uniquement : celles d'un
// contrat suivent son calendrier)
export async function etendre(echeancierId: number, nombre: number, rythme: unknown): Promise<void> {
  if (!Number.isInteger(nombre) || nombre < 1 || nombre > 60) throw new Refus('Le nombre d’échéances à ajouter doit être entre 1 et 60.');
  if (!RYTHMES.includes(rythme as Rythme)) throw new Refus('Choisissez le rythme : journalier, hebdomadaire ou mensuel.');
  const e = await echeancierOu404(echeancierId);
  if (e.type === 'paiement') throw new Refus('Le total du plan de paiement doit rester égal à la facture.', 409);
  if (e.contratId !== null) throw new Refus('Les échéances d’un contrat suivent son calendrier : modifiez le contrat pour le prolonger.', 409);
  if (!e.echeances.length) throw new Refus('Ajoutez d’abord au moins une échéance pour fixer le montant et le rythme.');
  const derniere = e.echeances[e.echeances.length - 1];
  const dates = datesGenerees(versJour(derniere.datePrevue), rythme as Rythme, nombre + 1).slice(1);
  await prisma.echeance.createMany({ data: dates.map(datePrevue => ({ echeancierId, datePrevue: versDate(datePrevue), montant: derniere.montant })) });
}

// ---- facturer : une facture par échéance choisie (jamais deux fois la même, factureId verrouille la ligne) ----
// `ids` vide : toutes les échéances dues (non facturées ou libérées, date prévue passée ou du jour). Une sélection
// précise peut inclure une échéance pas encore due. compteId null : sans auteur humain (facturation automatique, 9.3).
// Par paquets, une transaction chacun (un contrat ancien a des milliers d'échéances) : un paquet en échec laisse les
// précédents facturés, et `crees` (rempli après chaque paquet enregistré) les donne à l'appelant malgré l'erreur.
export async function facturerEcheances(echeancierId: number, ids: number[], compteId: number | null, crees: number[] = []): Promise<number[]> {
  const e = await echeancierOu404(echeancierId);
  if (e.type !== 'facturation') throw new Refus('Seul un échéancier de facturation se facture.');
  const aujourdhui = jourParis();
  const avoirs = await facturesAvecAvoir(e.echeances.map(x => x.factureId));
  const libres = e.echeances.filter(x => !verrouillee(x, avoirs));
  // sans auteur humain (facturation automatique) : jamais une échéance déjà facturée une fois (annulée, supprimée ou couverte par un avoir)
  const choisies = ids.length ? libres.filter(x => ids.includes(x.id)) : libres.filter(x => versJour(x.datePrevue) <= aujourdhui && (compteId !== null || !x.dejaFacturee));
  if (!choisies.length) throw new Refus(ids.length ? 'Une échéance choisie a déjà été facturée. Rechargez la page.' : 'Aucune échéance n’est due pour le moment.', ids.length ? 409 : 400);
  if (ids.length && choisies.length < new Set(ids).size) throw new Refus('Une échéance choisie a déjà été facturée ou n’existe plus. Rechargez la page.', 409);
  const facturerLot = (lot: typeof choisies) => prisma.$transaction(async tx => {
    if (e.contratId !== null) await tx.$queryRaw`SELECT id FROM contrats WHERE id = ${e.contratId} FOR UPDATE`;
    // factures datées d'aujourd'hui : la semaine en cours ne doit pas être figée par la DOT (contrat verrouillé d'abord, comme la saisie)
    await exigerSemainesOuvertes(tx, [new Date()], 'La déclaration de cette semaine est verrouillée : les échéances ne peuvent pas y être facturées.');
    const factures: number[] = [];
    for (const x of lot) {
      const f = await tx.facture.create({
        data: {
          source: 'manuel', clientNom: e.partenaire, sousTotal: x.montant, livraison: 0, reduction: 0, total: x.montant,
          statutPaiement: 'EN_ATTENTE', compteId, dateFacture: new Date(), rib: ribParDefaut(), commissionTaux: tauxCommission(),
          contratId: e.contratId, periodeDebut: x.periodeDebut, periodeFin: x.periodeFin,
        },
      });
      // plan libre refacturé : la facture libérée garde son échéance, pour ne pas se rétablir à côté de la nouvelle (retablirEcheance).
      // Rétablie entre-temps, elle ne libère plus rien : on arrête. Facture verrouillée avant l'échéance, comme au rétablissement
      if (e.contratId === null && x.factureId !== null) {
        if (!await garderEcheance(tx, x.factureId, x.id)) throw new Refus('Une facture annulée vient d’être rétablie. Rechargez la page.', 409);
      }
      // reconditionné sur l'état lu (non facturée ou libérée, même montant) : un double clic, une nouvelle tentative
      // simultanée ou un montant ajusté entre deux paquets ne facture jamais deux fois ni à l'ancien prix
      const { count } = await tx.echeance.updateMany({ where: { id: x.id, factureId: x.factureId, dejaFacturee: x.dejaFacturee, montant: x.montant }, data: { factureId: f.id, dejaFacturee: true } });
      if (!count) throw new Refus('Une échéance choisie a déjà été facturée ou modifiée. Rechargez la page.', 409);
      factures.push(f.id);
    }
    return factures;
  });
  try {
    for (let i = 0; i < choisies.length; i += LOT_FACTURATION) crees.push(...await facturerLot(choisies.slice(i, i + LOT_FACTURATION)));
  } catch (err) {
    if (err instanceof Refus && crees.length) throw new Refus(`${crees.length} facture(s) créée(s), puis arrêt. ${err.message}`, 409);
    throw err;
  }
  return crees;
}

// facture libérée (annulée ou couverte par un avoir) : l'échéance qu'elle quitte est gardée dans ses détails. En SQL : maj_le ne bouge pas
const garderEcheance = (tx: Prisma.TransactionClient, factureId: number, echeanceId: number) => tx.$executeRaw`
  UPDATE factures SET details = (CASE WHEN jsonb_typeof(details) = 'object' THEN details ELSE '{}'::jsonb END) || jsonb_build_object('echeanceId', ${echeanceId}::int)
  WHERE id = ${factureId} AND (statut_paiement = 'ANNULEE' OR EXISTS (SELECT 1 FROM factures a WHERE a.avoir_de_id = ${factureId}))`;
// échéance d'un plan libre dont cette facture, annulée, a été refacturée ailleurs
export const echeanceDeDetails = (d: unknown): number | null => {
  const id = (d as { echeanceId?: unknown } | null)?.echeanceId;
  return typeof id === 'number' ? id : null;
};
// Rétablir une facture annulée d'un plan libre : refusé si son échéance porte une autre facture en vigueur, sinon elle la reprend
export async function retablirEcheance(tx: Prisma.TransactionClient, factureId: number): Promise<void> {
  await tx.$queryRaw`SELECT id FROM factures WHERE id = ${factureId} FOR UPDATE`;
  const f = await tx.facture.findUniqueOrThrow({ where: { id: factureId }, select: { details: true, total: true } });
  const id = echeanceDeDetails(f.details);
  if (id === null) return;
  await tx.$queryRaw`SELECT id FROM echeances WHERE id = ${id} FOR UPDATE`;
  const e = await tx.echeance.findUnique({ where: { id }, include: { facture: { select: { id: true, numeroFacture: true, statutPaiement: true } } } });
  if (!e || e.factureId === factureId) return;
  const avoirs = new Set((await tx.facture.findMany({ where: { avoirDeId: e.factureId ?? -1 }, select: { avoirDeId: true } })).map(a => a.avoirDeId!));
  if (verrouillee(e, avoirs)) throw new Refus(`Cette échéance a été refacturée (facture ${e.facture!.numeroFacture || `n° ${e.factureId}`}) : annulez d’abord cette autre facture.`, 409);
  if (e.factureId !== null) await garderEcheance(tx, e.factureId, id);   // celle qu'elle remplace ne se rétablira pas à son tour
  await tx.echeance.update({ where: { id }, data: { factureId, montant: f.total, dejaFacturee: true } });
}

// ---- facturation automatique (option « facturationAutomatique » du contrat, contrats.ts) ----
// Chaque heure : facture seule les échéances dues d'un contrat CLIENT EN COURS qui l'a activée, puis poste chaque
// facture créée dans le salon du contrat (exigé à l'activation). Un contrat terminé n'est jamais facturé seul : ses
// périodes restantes se facturent à la main. La facture est créée même si l'envoi Discord échoue (elle reste à
// envoyer à la main) ; un envoi en échec n'est jamais retenté seul, pour ne pas poster deux fois.
export async function facturerEtEnvoyerAutomatique(): Promise<{ facturees: number; envoyees: number; erreurs: number }> {
  // seuls les échéanciers qui ont du dû à facturer seul : l'historique n'est pas relu chaque heure
  const echeanciers = await prisma.echeancier.findMany({
    where: {
      type: 'facturation', contrat: { facturationAutomatique: true, statut: 'actif', partie: 'client' },
      echeances: { some: { dejaFacturee: false, factureId: null, datePrevue: { lte: versDate(jourParis()) } } },
    },
    select: { id: true },
  });
  let facturees = 0, envoyees = 0, erreurs = 0;
  for (const { id } of echeanciers) {
    const crees: number[] = [];   // les paquets enregistrés avant une erreur sont envoyés quand même
    try { await facturerEcheances(id, [], null, crees); }
    catch (err) { erreurs++; console.error(`[echeanciers] facturation automatique (échéancier ${id})`, err); }
    facturees += crees.length;
    for (const factureId of crees) {
      try { if (await envoyerFactureSurDiscord(factureId)) envoyees++; }
      catch (err) { erreurs++; console.error(`[echeanciers] envoi Discord automatique (facture ${factureId})`, err); }
    }
  }
  return { facturees, envoyees, erreurs };
}

// `apres` : la reprise des contrats (planifierEcheanciers) — sans elle, des périodes déjà facturées seraient refacturées
export function planifierFacturationAutomatique(apres: Promise<unknown>): void {
  // une passe longue (Discord qui limite les envois) ne doit pas chevaucher la suivante : deux envois simultanés doubleraient les messages
  let enCours = false;
  const run = () => { if (enCours) return; enCours = true; passe().finally(() => { enCours = false; }); };
  const passe = () => facturerEtEnvoyerAutomatique()
    .then(({ facturees, envoyees, erreurs }) => { if (facturees || erreurs) console.log(`[echeanciers] facturation automatique : ${facturees} facture(s) créée(s), ${envoyees} envoyée(s) sur Discord${erreurs ? `, ${erreurs} erreur(s)` : ''}`); })
    .catch(e => console.error('[echeanciers] facturation automatique', e));
  // une minute après la fin de la reprise des contrats, puis toutes les heures
  void apres.finally(() => { setTimeout(run, 60e3).unref(); setInterval(run, 3600e3).unref(); });
}

// ---- paiement en plusieurs fois : réglé à la main seulement ----
// Marquer réglée ne crée aucune facture : seule la facture d'origine change de statut, une fois toutes ses échéances
// réglées. Annuler le règlement la rouvre si c'est son dernier versement qui l'avait close.
export async function marquerEcheancePayee(id: number, moyenPaiement: unknown): Promise<void> {
  await reglerVersement(id, { payeeLe: new Date(), moyenPaiement: texte(moyenPaiement, 40) });
}
export async function demarquerEcheancePayee(id: number): Promise<void> {
  await reglerVersement(id, { payeeLe: null, moyenPaiement: '' });
}

async function verrouillerEcheancier(tx: Prisma.TransactionClient, id: number): Promise<void> {
  await tx.$queryRaw`SELECT id FROM echeanciers WHERE id = ${id} FOR UPDATE`;
}

async function reglerVersement(id: number, data: { payeeLe: Date | null; moyenPaiement: string }): Promise<void> {
  await prisma.$transaction(async tx => {
    const lien = await tx.echeance.findUnique({ where: { id }, select: { echeancierId: true } });
    if (!lien) throw new Refus('Échéance introuvable.', 404);
    await verrouillerEcheancier(tx, lien.echeancierId);
    const e = await tx.echeance.findUnique({ where: { id }, include: { echeancier: true } });
    if (!e) throw new Refus('Échéance introuvable.', 404);
    if (e.echeancier.type !== 'paiement' || !e.echeancier.factureId) throw new Refus('Seule une échéance de paiement se règle ainsi.');
    const facture = await tx.facture.findUniqueOrThrow({ where: { id: e.echeancier.factureId }, select: { id: true, total: true, statutPaiement: true } });
    if (facture.statutPaiement === 'ANNULEE') throw new Refus('Cette facture est annulée.', 409);
    if (!e.payeeLe || !data.payeeLe) await tx.echeance.update({ where: { id }, data });
    const totaux = await tx.echeance.aggregate({ where: { echeancierId: e.echeancierId, payeeLe: { not: null } }, _sum: { montant: true } });
    const statutPaiement = (totaux._sum.montant ?? 0) === facture.total ? 'PAYEE' : 'EN_ATTENTE';
    await tx.facture.updateMany({ where: { id: facture.id, statutPaiement: { not: 'ANNULEE' } }, data: { statutPaiement } });
  });
}

// ---- synchronisation avec un contrat client (appelée par contrats.ts et au démarrage) ----
type ContratSync = { id: number; partie: string; partenaire: string; montant: number; periodicite: string; dateDebut: Date; dateFin: Date | null };
type Tx = Prisma.TransactionClient;

// Un contrat fournisseur n'a pas d'échéancier (on le paie, on ne le facture pas). `regenerer` : retire d'abord les
// échéances jamais facturées pour les refaire au montant du contrat (changement du contrat) ; sinon (prolongation
// toutes les 6 h) ne fait qu'ajouter les périodes manquantes, sans toucher à un montant ajusté à la main.
export async function synchroniserEcheancierContrat(contrat: ContratSync, regenerer = true, tx?: Tx): Promise<void> {
  if (contrat.partie !== 'client') return;
  // sans transaction fournie, la suppression et la recréation des échéances ne se séparent pas : une erreur entre les
  // deux laisserait un contrat daté sans échéances
  if (!tx) return prisma.$transaction(t => synchroniserEcheancierContrat(contrat, regenerer, t));
  const periodicite = contrat.periodicite as Periodicite;
  const dateDebut = versJour(contrat.dateDebut), dateFin = contrat.dateFin ? versJour(contrat.dateFin) : null, aujourdhui = jourParis();
  const echeancier = await tx.echeancier.upsert({
    where: { contratId: contrat.id },
    create: { type: 'facturation', contratId: contrat.id, partenaire: contrat.partenaire },
    update: { partenaire: contrat.partenaire },
  });
  if (regenerer) {
    // une échéance déjà facturée dont la facture a été supprimée reste (sinon elle renaîtrait sans sa marque) et suit le
    // nouveau montant ; hors du contrat (après sa fin), elle n'est plus due et part comme les autres
    await tx.echeance.deleteMany({ where: { echeancierId: echeancier.id, factureId: null, OR: [{ dejaFacturee: false }, ...(contrat.dateFin ? [{ periodeDebut: { gt: contrat.dateFin } }] : [])] } });
    await tx.echeance.updateMany({ where: { echeancierId: echeancier.id, factureId: null }, data: { montant: contrat.montant } });
  }
  const horizon = dateFin !== null ? indexPeriode(dateDebut, periodicite, dateFin) : indexPeriode(dateDebut, periodicite, aujourdhui) + AVANCE_RECONDUCTION;
  if (horizon < 0) return;
  const existantes = new Set((await tx.echeance.findMany({ where: { echeancierId: echeancier.id }, select: { periodeDebut: true } })).map(x => versJour(x.periodeDebut)));
  const lignes = [];
  // date de début ancienne et verrouillée par une facture (ou d'avant la borne) : rien avant 10 ans, jamais plus de lignes
  const plancher = versJour(new Date(versDate(aujourdhui).getTime() - JOURS_MAX_CONTRAT * 864e5));
  const premier = Math.max(0, indexPeriode(dateDebut, periodicite, plancher));
  const dernier = Math.min(horizon, premier + JOURS_MAX_CONTRAT + AVANCE_RECONDUCTION);
  for (let n = premier; n <= dernier; n++) {
    const p = periode(dateDebut, periodicite, n);
    if (existantes.has(p.debut)) continue;
    lignes.push({ echeancierId: echeancier.id, datePrevue: versDate(p.debut), periodeDebut: versDate(p.debut), periodeFin: versDate(p.fin), montant: contrat.montant });
  }
  if (lignes.length) await tx.echeance.createMany({ data: lignes, skipDuplicates: true });
}

// tâche des 6 h : prolonge les contrats reconduits tacitement (12 périodes d'avance), sans rien régénérer
export async function prolongerEcheanciers(): Promise<number> {
  const contrats = await prisma.contrat.findMany({ where: { partie: 'client', statut: 'actif', dateFin: null } });
  let faits = 0;
  for (const c of contrats) {
    // un contrat en échec ne bloque pas les suivants ; relancé à la passe suivante
    try { await synchroniserEcheancierContrat(c, false); faits++; }
    catch (err) { console.error(`[echeanciers] prolongation du contrat ${c.id}`, err); }
  }
  return faits;
}

// au démarrage : reprise des contrats existants (idempotente), puis prolongation des reconductions toutes les 6 h.
// Une erreur est journalisée sans empêcher le serveur de démarrer : la fiche des contrats retombe alors sur un échéancier
// incomplet, relancé au démarrage suivant.
// Renvoie la promesse de la reprise (jamais rejetée) : la facturation automatique attend sa fin.
export function planifierEcheanciers(): Promise<void> {
  const reprise = reprendreContratsExistants()
    .then(({ contrats, liees, ignorees }) => { if (liees || ignorees) console.log(`[echeanciers] reprise : ${contrats} contrat(s), ${liees} période(s) reliée(s) à leur facture, ${ignorees} ignorée(s)`); })
    .catch(e => console.error('[echeanciers] reprise des contrats', e));
  setInterval(() => { prolongerEcheanciers().catch(e => console.error('[echeanciers] prolongation', e)); }, 6 * 3600e3).unref();
  return reprise;
}

// ---- reprise des contrats d'avant les échéanciers ----
// Idempotente, lancée au démarrage : pour chaque contrat client, relie chaque période déjà facturée (facture non
// annulée, sans avoir, avec ses bornes sur le calendrier du contrat) à son échéance, puis génère le reste de
// l'horizon. Ne modifie, ne crée ni ne supprime aucune facture et n'envoie rien. Une facture couvrant plusieurs
// périodes donne une échéance par période, toutes reliées à elle, son total réparti sans reste.
export async function reprendreContratsExistants(): Promise<{ contrats: number; liees: number; ignorees: number }> {
  const contrats = await prisma.contrat.findMany({ where: { partie: 'client' }, orderBy: { id: 'asc' } });
  let liees = 0, ignorees = 0;
  // factures de période de tous les contrats en une requête, groupées par contrat
  const toutes = await prisma.facture.findMany({
    where: { contratId: { in: contrats.map(c => c.id) }, periodeDebut: { not: null }, periodeFin: { not: null }, statutPaiement: { not: 'ANNULEE' }, avoirDeId: null },
    orderBy: { id: 'asc' }, select: { id: true, contratId: true, total: true, periodeDebut: true, periodeFin: true },
  });
  const parContrat = new Map<number, typeof toutes>();
  for (const f of toutes) parContrat.set(f.contratId!, [...(parContrat.get(f.contratId!) ?? []), f]);
  // échéances déjà reliées à chaque facture : une facture reliée à toutes ses périodes n'est pas rejouée (une reliée en partie, si)
  const reliees = new Map((await prisma.echeance.groupBy({ by: ['factureId'], where: { factureId: { in: toutes.map(f => f.id) } }, _count: { _all: true } })).map(g => [g.factureId, g._count._all]));
  for (const c of contrats) {
    // un contrat en échec (donnée ancienne inattendue) ne bloque pas la reprise des suivants ; relancée au démarrage suivant
    try {
      const dateDebut = versJour(c.dateDebut), p = c.periodicite as Periodicite;
      const factures = (parContrat.get(c.id) ?? []).filter(f =>
        (reliees.get(f.id) ?? 0) < Math.max(1, indexPeriode(dateDebut, p, versJour(f.periodeFin)) - indexPeriode(dateDebut, p, versJour(f.periodeDebut)) + 1));
      if (!factures.length) {
        await prisma.$transaction(tx => synchroniserEcheancierContrat(c, false, tx), { timeout: DELAI_REPRISE });
        continue;
      }
      const avoirs = await facturesAvecAvoir(factures.map(f => f.id));
      // une seule transaction (aucune période visible, donc facturable, avant d'être reliée), au délai élargi
      await prisma.$transaction(async tx => {
        await synchroniserEcheancierContrat(c, false, tx);   // crée l'échéancier et ses périodes ; relié ci-dessous
        const echeancier = await tx.echeancier.findUniqueOrThrow({ where: { contratId: c.id } });
        for (const f of factures) {
          if (avoirs.has(f.id)) continue;
          const debut = versJour(f.periodeDebut), fin = versJour(f.periodeFin);
          const i = indexPeriode(dateDebut, p, debut), j = indexPeriode(dateDebut, p, fin);
          // bornes qui ne tombent pas sur le calendrier du contrat : rien n'est supposé, la facture reste non reliée
          if (i < 0 || j < i || debutPeriode(dateDebut, p, i) !== debut || periode(dateDebut, p, j).fin !== fin) {
            console.warn(`[echeanciers] reprise : facture ${f.id} (contrat ${c.id}) hors du calendrier du contrat, non reliée`);
            ignorees++; continue;
          }
          const parts = repartir(f.total, j - i + 1);
          for (let n = i; n <= j; n++) {
            const periodeN = periode(dateDebut, p, n);
            const { count } = await tx.echeance.updateMany({
              where: { echeancierId: echeancier.id, periodeDebut: versDate(periodeN.debut), factureId: null },
              data: { factureId: f.id, dejaFacturee: true, montant: parts[n - i] },
            });
            if (count) liees++;
            else if (!await tx.echeance.findFirst({ where: { echeancierId: echeancier.id, periodeDebut: versDate(periodeN.debut), factureId: f.id }, select: { id: true } })) {
              // période déjà reliée à une autre facture (chevauchement de données anciennes) ou hors horizon
              ignorees++;
            }
          }
        }
      }, { timeout: DELAI_REPRISE });
    } catch (err) { console.error(`[echeanciers] reprise du contrat ${c.id}`, err); }
  }
  return { contrats: contrats.length, liees, ignorees };
}

// Une facture saisie à la main pour des périodes de contrat (route /api/compta/factures avec contratId, après
// verifierFacturationContrat) : relie les échéances de ces périodes, dans la même transaction. Son total est réparti
// sur les périodes couvertes. Une échéance dont la facture est annulée ou annulée par un avoir est reprise.
export async function lierEcheancesAFacture(tx: Tx, contratId: number, debut: Date, fin: Date, factureId: number, total: number): Promise<void> {
  const echeances = await tx.echeance.findMany({
    where: { echeancier: { contratId }, periodeDebut: { gte: debut }, periodeFin: { lte: fin } },
    orderBy: { periodeDebut: 'asc' }, include: { facture: { select: { id: true, numeroFacture: true, statutPaiement: true } } },
  });
  const avoirs = new Set((await tx.facture.findMany({ where: { avoirDeId: { in: echeances.map(x => x.factureId).filter((x): x is number => x !== null) } }, select: { avoirDeId: true } })).map(a => a.avoirDeId!));
  const libres = echeances.filter(x => !verrouillee(x, avoirs));
  const parts = repartir(total, libres.length);
  for (const [i, x] of libres.entries()) await tx.echeance.update({ where: { id: x.id }, data: { factureId, dejaFacturee: true, montant: parts[i] } });
}
