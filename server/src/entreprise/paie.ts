// ENTREPRISE — paie : salaire de base par grade (table remunerations_grades, salaireFixe/salaireActif) et taux horaire
// (même table, tauxHoraire : la paie à l'heure de service se calcule dans dot.ts, salariesDot), réglés page Paie
// (permission « paie »). Paliers de prime COMMUNS à tous les grades (table paliers_prime, onglet Primes) ; le quota d'un
// grade est le seuil d'un de ces paliers (runs_quota_grades / factures_quota_grades). Simulateur : chiffres saisis à la main, ou repris des vraies tables run/facture
// d'un employé sur une semaine (routes/paie.ts).
import { runsComptes } from './ventes.js';
import { prisma } from '../socle/db.js';
import { estAdmin, tousLesGrades } from '../socle/droits.js';
import type { Compte, Prisma } from '../generated/prisma/client.js';
import { definirReglage, reglage } from '../socle/reglages.js';
import { facturesComptees } from './facture.js';
import { CLE_GRADE_ARRIVEE } from './recrutement-mode.js';
import { Refus } from './refus.js';
import { nomComplet } from './rh.js';
import { debutSemaineParis, finSemaineParis, jourDeSemaineParis } from './texte.js';

export type Palier = { seuil: number; prime: number };
export const DOMAINES_PALIER = ['run', 'facture'] as const;
export type DomainePalier = typeof DOMAINES_PALIER[number];

// Un seul palier compte : le plus haut atteint (comme le barème d'imposition de la DOT), qui verse SA prime — jamais la
// somme des paliers franchis, ni la plus grosse prime d'un palier plus bas. Même règle dans gestion/quota.js (lignePrime).
export function primeDePalier(paliers: readonly Palier[], valeur: number): number {
  let haut: Palier | null = null;
  for (const p of paliers) if (valeur >= p.seuil && (!haut || p.seuil > haut.seuil)) haut = p;
  return haut?.prime ?? 0;
}

export function calculerPaie(args: {
  salaireFixe: number | null; salaireActif: boolean;
  paliersRun: readonly Palier[]; runs: number;
  paliersFacture: readonly Palier[]; factures: number;
}) {
  const salaireBase = args.salaireActif ? args.salaireFixe ?? 0 : 0;
  const primeRun = primeDePalier(args.paliersRun, args.runs);
  const primeFacture = primeDePalier(args.paliersFacture, args.factures);
  return { salaireBase, primeRun, primeFacture, total: salaireBase + primeRun + primeFacture };
}

// Paie à l'heure : minutes de service comptées en paie × taux horaire du grade ; seule définition, partagée par la DOT et le simulateur.
export const montantHoraire = (minutes: number, tauxHoraire: number): number => Math.round((minutes * tauxHoraire) / 60);

export const PALIERS_MAX = 20;

// Les paliers sont communs à tous les grades : qui a « paie » pourrait sinon relever sa propre prime et celle de ses supérieurs.
export function verifierAdminPaliers(acteur: Pick<Compte, 'gradeCle' | 'proprietaire'>): void {
  if (!estAdmin(acteur)) throw new Refus('Seul un administrateur peut modifier les paliers de prime, communs à tous les grades.', 403);
}
const CLE_PRIMES_VITRINE = 'paie.primes_vitrine';

// Paliers communs d'un domaine, du plus bas au plus haut.
export async function paliersCommuns(db: Prisma.TransactionClient = prisma): Promise<Record<DomainePalier, Palier[]>> {
  const lignes = await db.palierPrime.findMany({ orderBy: { seuil: 'asc' } });
  const de = (d: DomainePalier) => lignes.filter(l => l.domaine === d).map(l => ({ seuil: l.seuil, prime: l.prime }));
  return { run: de('run'), facture: de('facture') };
}

// Validation d'une liste saisie (jamais de confiance au navigateur) : 20 paliers au plus, entiers positifs, seuils
// uniques. Pure : testée (test/paie.test.ts).
export function normaliserPaliers(liste: unknown): Palier[] {
  const brut = Array.isArray(liste) ? liste as unknown[] : [];
  if (brut.length > PALIERS_MAX) throw new Refus(`${PALIERS_MAX} paliers au maximum.`);
  const vus = new Set<number>();
  return brut.map(p => {
    const o = (p ?? {}) as Record<string, unknown>;
    const seuil = Math.round(Number(o.seuil)), prime = Math.round(Number(o.prime));
    if (!Number.isFinite(seuil) || seuil < 0 || seuil > 1_000_000) throw new Refus('Chaque seuil doit être un nombre entier positif.');
    if (!Number.isFinite(prime) || prime < 0 || prime > 1_000_000) throw new Refus('Chaque prime doit être un nombre entier positif.');
    // un palier à 0 avec une prime serait atteint par tous dès la première minute : une prime sans effort, presque toujours une faute de saisie
    if (seuil === 0 && prime > 0) throw new Refus('Un palier de seuil 0 ne peut pas verser de prime : tout le monde l’atteindrait sans rien faire.');
    if (vus.has(seuil)) throw new Refus('Deux paliers ne peuvent pas avoir le même seuil.');
    vus.add(seuil);
    return { seuil, prime };
  }).sort((a, b) => a.seuil - b.seuil);
}

// Quota de chaque grade (0 = aucun) par domaine : le seuil d'un palier commun.
async function quotasParDomaine(db: Prisma.TransactionClient = prisma): Promise<Record<DomainePalier, Map<string, number>>> {
  const [run, facture] = await Promise.all([db.runsQuotaGrade.findMany(), db.facturesQuotaGrade.findMany()]);
  return { run: new Map(run.map(l => [l.gradeCle, l.quota])), facture: new Map(facture.map(l => [l.gradeCle, l.quota])) };
}

// Les produits (page Quota) disent ce qui se vend : les totaux se comptent en « unités ».
export const uniteRun = (): string => 'unités';

// Prix moyen d'une unité vendue : total des ventes reçues du bot ÷ quantité, sur les 4 dernières semaines ; null sans vente.
export function prixMoyenUnite(totalPrice: number, quantite: number): number | null {
  return quantite > 0 ? Math.round((totalPrice / quantite) * 100) / 100 : null;
}
export async function prixMoyenRecent(): Promise<number | null> {
  const depuis = new Date(Date.now() - 28 * 86_400_000);
  const s = await prisma.run.aggregate({ where: { creeLe: { gte: depuis }, ...runsComptes, manuelle: false }, _sum: { totalPrice: true, quantite: true } });   // sans montant : une vente à la main fausserait la moyenne
  return prixMoyenUnite(s._sum.totalPrice ?? 0, s._sum.quantite ?? 0);
}

export const primesSurVitrine = (): boolean => reglage(CLE_PRIMES_VITRINE) !== '0';

// Configuration de paie de chaque grade du site (page Paie) : salaire, taux horaire, quotas ; les paliers sont ceux de
// tous. Un grade sans ligne de rémunération a les valeurs par défaut (pas de salaire, pas de prime).
export async function paieGrades(db: Prisma.TransactionClient = prisma) {
  const [remu, paliers, quotas] = await Promise.all([db.remunerationGrade.findMany(), paliersCommuns(db), quotasParDomaine(db)]);
  const remuParGrade = new Map(remu.map(r => [r.gradeCle, r]));
  return tousLesGrades().map(g => {
    const r = remuParGrade.get(g.cle);
    return {
      cle: g.cle, libelle: g.libelle,
      salaireFixe: r?.salaireFixe ?? null, salaireActif: r?.salaireActif ?? false, tauxHoraire: r?.tauxHoraire ?? 0,
      quotaRun: quotas.run.get(g.cle) ?? 0, quotaFacture: quotas.facture.get(g.cle) ?? 0,
      paliersRun: paliers.run, paliersFacture: paliers.facture,
    };
  });
}

// Grades (libellés) qui utilisent un seuil comme quota, par domaine : ces seuils ne se retirent ni ne se modifient.
export async function seuilsUtilises(db: Prisma.TransactionClient = prisma): Promise<Record<DomainePalier, Map<number, string[]>>> {
  const quotas = await quotasParDomaine(db);
  const out = { run: new Map<number, string[]>(), facture: new Map<number, string[]>() };
  for (const d of DOMAINES_PALIER) {
    for (const g of tousLesGrades()) {
      const q = quotas[d].get(g.cle) ?? 0;
      if (q > 0) out[d].set(q, [...(out[d].get(q) ?? []), g.libelle]);
    }
  }
  return out;
}

// Un seuil qui sert de quota à un grade ne disparaît pas (ni ne change de valeur) : le quota désignerait un palier
// inexistant. Pure (testée).
export function verifierSeuilsUtilises(listes: Record<DomainePalier, readonly Palier[]>, utilises: Record<DomainePalier, ReadonlyMap<number, string[]>>): void {
  for (const d of DOMAINES_PALIER) {
    const gardes = new Set(listes[d].map(p => p.seuil));
    for (const [seuil, grades] of utilises[d]) {
      if (!gardes.has(seuil)) throw new Refus(`Le palier ${seuil.toLocaleString('fr-FR')} sert de quota à ${grades.join(', ')} : choisissez-${grades.length > 1 ? 'leur' : 'lui'} un autre palier (onglet Grades) avant de le retirer ou de le modifier.`, 409);
    }
  }
}

// Enregistre les deux listes et l'affichage vitrine d'un coup. Refus si un seuil utilisé comme quota disparaît.
// Paliers et quotas se règlent sous un même verrou, contrôle relu dans la transaction : un palier retiré pendant qu'on le
// choisit comme quota ne laisse jamais un grade dont le quota désigne un palier disparu.
const verrouPaliers = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('paie:paliers'))`;
export async function definirPaliersCommuns(listes: Record<DomainePalier, Palier[]>, primesVitrine: boolean): Promise<void> {
  await prisma.$transaction(async tx => {
    await verrouPaliers(tx);
    verifierSeuilsUtilises(listes, await seuilsUtilises(tx));
    for (const d of DOMAINES_PALIER) {
      await tx.palierPrime.deleteMany({ where: { domaine: d } });
      await tx.palierPrime.createMany({ data: listes[d].map(p => ({ domaine: d, seuil: p.seuil, prime: p.prime })) });
    }
  });
  await definirReglage(CLE_PRIMES_VITRINE, primesVitrine ? '1' : '0');
}

// Quota d'un grade : 0 (aucun) ou le seuil d'un palier commun du domaine.
export async function definirQuotaGrade(gradeCle: string, domaine: DomainePalier, quota: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await verrouPaliers(tx);
    if (quota > 0 && !await tx.palierPrime.findUnique({ where: { domaine_seuil: { domaine, seuil: quota } } })) {
      throw new Refus('Ce quota doit être un des paliers réglés dans l’onglet Primes.');
    }
    const donnees = { where: { gradeCle }, create: { gradeCle, quota }, update: { quota } };
    await (domaine === 'run' ? tx.runsQuotaGrade.upsert(donnees) : tx.facturesQuotaGrade.upsert(donnees));
  });
}

// Ce que la vitrine montre (route publique, jamais de salaire) : paliers de run, quota du grade d'arrivée, prix moyen.
export async function primesPourVitrine() {
  if (!primesSurVitrine()) return null;
  const { run } = await paliersCommuns();
  const paliers = run.filter(p => p.prime > 0);
  if (!paliers.length) return null;
  const arrivee = reglage(CLE_GRADE_ARRIVEE);
  const quotaArrivee = arrivee ? (await prisma.runsQuotaGrade.findUnique({ where: { gradeCle: arrivee } }))?.quota ?? 0 : 0;
  return { unite: uniteRun(), paliers, quotaArrivee, prixMoyen: await prixMoyenRecent() };
}

export async function definirSalaireBase(gradeCle: string, salaireFixe: number | null, salaireActif: boolean): Promise<void> {
  await prisma.remunerationGrade.upsert({
    where: { gradeCle }, create: { gradeCle, salaireFixe, salaireActif }, update: { salaireFixe, salaireActif },
  });
}

export async function definirTauxHoraire(gradeCle: string, tauxHoraire: number): Promise<void> {
  await prisma.remunerationGrade.upsert({ where: { gradeCle }, create: { gradeCle, tauxHoraire }, update: { tauxHoraire } });
}

// Employés actifs, pour le choix du simulateur (mode « données réelles »).
export async function employesPourSimulateur() {
  const employes = await prisma.employe.findMany({ where: { statut: 'actif' }, select: { id: true, prenom: true, nom: true, discordPseudo: true, idUnique: true, gradeCle: true } });
  return employes.map(e => ({ id: e.id, nomComplet: nomComplet(e), grade: e.gradeCle }));
}

// Cumul des runs (unités) et factures ($) d'un employé sur une semaine (lundi de calendrier Paris ; une semaine
// future demandée est ramenée à la semaine en cours, même règle que classementRuns/classementFactures).
export async function statsEmployeSemaine(employeId: number, semaineDemandee?: string) {
  const semaineCourante = debutSemaineParis();
  const debut = semaineDemandee ? debutSemaineParis(semaineDemandee) : semaineCourante;
  if (debut > semaineCourante) debut.setTime(semaineCourante.getTime());
  const fin = finSemaineParis(debut);
  const comptees = await facturesComptees();
  const [runs, factures] = await Promise.all([
    prisma.run.aggregate({ where: { employeId, creeLe: { gte: debut, lt: fin }, ...runsComptes }, _sum: { quantite: true } }),
    prisma.facture.aggregate({ where: { employeId, dateFacture: { gte: debut, lt: fin }, ...comptees }, _sum: { total: true } }),
  ]);
  return { debutSemaine: jourDeSemaineParis(debut), runs: runs._sum.quantite ?? 0, factures: factures._sum.total ?? 0 };
}
