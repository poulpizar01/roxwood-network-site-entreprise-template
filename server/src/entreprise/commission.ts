// ENTREPRISE — commission de l'émetteur d'une facture saisie à la main ou d'une commande. Le taux (réglage de la Facturation, 0 % par
// défaut) est figé sur chaque facture à son émission ; l'émetteur, facultatif, est une fiche RH choisie explicitement (ni
// l'auteur de la saisie, ni l'employé d'un paiement en jeu). Le montant ne se stocke pas : il se déduit des articles après
// réduction, HORS livraison. Il est payé avec la semaine de la date de facture (DOT, dot.ts), à part du salaire et des
// primes. Ne pas importer dot.ts ni facture.ts : les deux importent ce fichier.
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../socle/db.js';
import { reglage } from '../socle/reglages.js';
import { Refus } from './refus.js';
import { debutSemaineParis, finSemaineParis, versDate } from './texte.js';
import { semaineDe } from './verrou-semaine.js';

export const CLE_COMMISSION = 'facturation.commission';
// taux en dixièmes de pour cent (55 = 5,5 %) : des entiers, jamais d'arrondi surprise sur de l'argent
export const tauxCommission = (): number => Number(reglage(CLE_COMMISSION) ?? 0) || 0;

/** Pourcentage saisi (0 à 100, au dixième) → dixièmes. */
export function lireTaux(v: unknown): number {
  const n = v === '' || v === null ? NaN : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100 || Math.abs(n * 10 - Math.round(n * 10)) > 1e-9) throw new Refus('La commission doit être un pourcentage entre 0 et 100, au dixième près.');
  return Math.round(n * 10);
}

export const montantCommission = (f: { sousTotal: number; reduction: number; commissionTaux: number | null }): number =>
  Math.round(Math.max(0, f.sousTotal - f.reduction) * (f.commissionTaux ?? 0) / 1000);

/** Fiche que l'on peut choisir comme émetteur : active et reliée à Discord (comme toute écriture qui verse). */
export async function verifierEmetteur(id: unknown): Promise<number> {
  const e = Number.isInteger(id) ? await prisma.employe.findUnique({ where: { id: id as number }, select: { statut: true, discordId: true } }) : null;
  if (e?.statut !== 'actif') throw new Refus('Cet émetteur n’est pas un employé actif : rechargez la page et choisissez-en un autre.', 409);
  if (!e.discordId) throw new Refus('Reliez d’abord la fiche à son compte Discord.', 409);
  return id as number;
}

export type Commission = { factureId: number; montant: number };

/** Commissions dues pour la semaine AAAA-MM-JJ, par fiche : factures saisies à la main ou d'une commande, ni devis, ni avoir, ni annulées (une
 *  facture annulée par un avoir passe « annulée »). Une facture non réglée compte, comme dans le chiffre d'affaires. */
export async function commissionsSemaine(iso: string, db: Prisma.TransactionClient = prisma): Promise<Map<number, Commission[]>> {
  const debut = debutSemaineParis(iso);
  const factures = await db.facture.findMany({
    where: { source: { in: ['manuel', 'boutique'] }, nature: 'facture', avoirDeId: null, statutPaiement: { not: 'ANNULEE' }, emetteurId: { not: null }, commissionTaux: { gt: 0 }, dateFacture: { gte: debut, lt: finSemaineParis(debut) } },
    orderBy: { id: 'asc' },
    select: { id: true, emetteurId: true, sousTotal: true, reduction: true, commissionTaux: true },
  });
  const parFiche = new Map<number, Commission[]>();
  for (const f of factures) {
    const montant = montantCommission(f);
    if (montant) parFiche.set(f.emetteurId!, [...parFiche.get(f.emetteurId!) ?? [], { factureId: f.id, montant }]);
  }
  return parFiche;
}

type AgentFige = { employeId: number; nom: string; commissions?: Commission[] };
/** Ce qu'une semaine figée a réellement compté pour une facture (null : semaine ouverte). */
async function semaineFigee(iso: string): Promise<AgentFige[] | null> {
  const d = await prisma.declarationDot.findUnique({ where: { semaine: versDate(iso) }, select: { salaries: true } });
  return d ? ((d.salaries as { agents?: AgentFige[] }).agents ?? []) : null;
}
function payee(agents: AgentFige[] | null, factureId: number): { nom: string; montant: number } | null {
  for (const a of agents ?? []) {
    const c = a.commissions?.find(x => x.factureId === factureId);
    if (c) return { nom: a.nom, montant: c.montant };
  }
  return null;
}

export type Regularisation = { avoirId: number; avoirNumero: string; factureId: number; factureNumero: string; semaine: string; nom: string; montant: number };
const numero = (f: { id: number; numeroFacture: string }) => f.numeroFacture || `n° ${f.id}`;

// un avoir sur une facture dont la commission est déjà dans une déclaration figée : la fiche de paie ne bouge pas, rien n'est
// retenu tout seul, la personne qui paie doit en décider
async function regularisations(avoirs: { id: number; numeroFacture: string; avoirDeId: number | null }[]): Promise<Regularisation[]> {
  if (!avoirs.length) return [];
  const origines = await prisma.facture.findMany({ where: { id: { in: avoirs.map(a => a.avoirDeId!) }, commissionTaux: { gt: 0 } }, select: { id: true, numeroFacture: true, dateFacture: true } });
  const semaines = new Map<string, AgentFige[] | null>();
  const sorties: Regularisation[] = [];
  for (const a of avoirs) {
    const o = origines.find(x => x.id === a.avoirDeId);
    if (!o) continue;
    const semaine = semaineDe(o.dateFacture);
    if (!semaines.has(semaine)) semaines.set(semaine, await semaineFigee(semaine));
    const p = payee(semaines.get(semaine)!, o.id);
    if (p) sorties.push({ avoirId: a.id, avoirNumero: numero(a), factureId: o.id, factureNumero: numero(o), semaine, ...p });
  }
  return sorties;
}

/** Régularisations à décider pour les avoirs datés de cette semaine (page DOT). */
export async function regularisationsSemaine(iso: string): Promise<Regularisation[]> {
  const debut = debutSemaineParis(iso);
  return regularisations(await prisma.facture.findMany({ where: { avoirDeId: { not: null }, dateFacture: { gte: debut, lt: finSemaineParis(debut) } }, orderBy: { id: 'asc' }, select: { id: true, numeroFacture: true, avoirDeId: true } }));
}

type Trace = { le: string; compteId: number; emetteurId: number | null };
/** Trace du changement d'émetteur, ajoutée à celles de la facture (20 gardées) : des identifiants, jamais de noms. */
export const tracerEmetteur = (journal: Prisma.JsonValue | null, compteId: number, emetteurId: number | null): Prisma.InputJsonValue =>
  [...(Array.isArray(journal) ? journal as Trace[] : []), { le: new Date().toISOString(), compteId, emetteurId }].slice(-20);

/** Le détail interne d'une facture (jamais sur le document du client) : null pour une facture sans commission. */
export async function detailCommission(f: { id: number; numeroFacture: string; avoirDeId: number | null; emetteurId: number | null; commissionTaux: number | null; emetteurJournal: Prisma.JsonValue | null; sousTotal: number; reduction: number; dateFacture: Date; statutPaiement: string }) {
  if (f.avoirDeId) {
    const [regularisation] = await regularisations([f]);
    return regularisation ? { regularisation } : null;
  }
  if (!f.commissionTaux) return null;
  const semaine = semaineDe(f.dateFacture);
  const fige = await semaineFigee(semaine);
  const trace = Array.isArray(f.emetteurJournal) ? (f.emetteurJournal as Trace[]).at(-1) : undefined;
  const [fiche, compte, avoir] = await Promise.all([
    f.emetteurId === null ? null : prisma.employe.findUnique({ where: { id: f.emetteurId }, select: { prenom: true, nom: true, statut: true } }),
    trace ? prisma.compte.findUnique({ where: { id: trace.compteId }, select: { nom: true, pseudo: true } }) : null,
    prisma.facture.findFirst({ where: { avoirDeId: f.id }, select: { id: true, numeroFacture: true, avoirDeId: true } }),
  ]);
  const paye = payee(fige, f.id);
  return {
    taux: f.commissionTaux / 10,
    emetteurId: f.emetteurId,
    emetteurNom: f.emetteurId === null ? null : fiche ? `${fiche.prenom} ${fiche.nom}` : paye?.nom ?? 'Fiche supprimée',
    // encore employé : la page dit pourquoi un émetteur ne figure plus parmi ceux qu'on peut choisir
    emetteurActif: fiche?.statut === 'actif',
    // semaine figée : ce qu'elle a réellement compté ; ouverte : le calcul du moment
    montant: fige ? paye?.montant ?? 0 : montantCommission(f),
    semaine, verrouillee: !!fige,
    annulee: !fige && f.statutPaiement === 'ANNULEE',
    trace: trace ? { le: trace.le, par: compte ? compte.nom || `@${compte.pseudo}` : 'un compte supprimé' } : null,
    regularisation: avoir ? (await regularisations([avoir]))[0] ?? null : null,
  };
}
