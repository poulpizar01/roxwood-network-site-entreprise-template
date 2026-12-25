// ENTREPRISE — déclaration DOT hebdomadaire (routes/compta.ts) : relevé Tablettes, résumé et tableau des salariés
// d'une semaine donnée, verrouillage (manuel, bouton « Valider » ; ou automatique, verrouillage-dot.ts si personne ne
// l'a fait). Une fois verrouillée (compta_dot_declarations), une semaine est figée : son résumé, ses salariés et ses
// mouvements ne sont plus recalculés, même si le barème, le relevé Tablettes ou le solde bancaire changent ensuite.
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../socle/db.js';
import { gradeDe } from '../socle/droits.js';
import { reglage } from '../socle/reglages.js';
import { commissionsSemaine } from './commission.js';
import { facturesComptees } from './facture.js';
import { calculerPaie, montantHoraire, paieGrades } from './paie.js';
import { Refus } from './refus.js';
import { nomComplet } from './rh.js';
import { recrutementsSemaine, type Ligne } from './prime-recrutement.js';
import { heuresServiceSemaine } from './services.js';
import { pointGraphique, reperesGraphique, semainesGraphique, type ResumeSemaine } from './stats/graphique-dot.js';
import { caBrutReleve, estLigneTotal as estTotal, impotDot, indexColonne, minuscules, montantReleve, normaliserNom } from './stats/releve.js';
import { debutSemaineParis, finSemaineParis, jourDeSemaineParis, jourValide, versDate } from './texte.js';
import { runsComptes } from './ventes.js';
import { verrouSemaine } from './verrou-semaine.js';

export const CLE_SOLDE_BANCAIRE = 'dot.solde_bancaire';
export const TYPES_ECRITURE = ['depense', 'retrait', 'recette'];

// ---------- semaine (AAAA-MM-JJ du lundi, calendrier Paris) : clé commune aux mouvements, primes et déclarations ----------
export const semaineCourante = (): string => jourDeSemaineParis(debutSemaineParis());
// semaine demandée (?semaine=AAAA-MM-JJ) : ramenée à son lundi, jamais dans le futur (même règle que classementRuns)
export function semaineDemandee(valeur: unknown): string {
  const courante = semaineCourante();
  if (typeof valeur !== 'string' || !jourValide(valeur)) return courante;
  const iso = jourDeSemaineParis(debutSemaineParis(valeur));
  return iso > courante ? courante : iso;
}
// clé @db.Date (compta_dot_ecritures, primes_employe_semaine, compta_dot_declarations) depuis une semaine AAAA-MM-JJ
export const semaineDate = (iso: string): Date => versDate(iso);
function plageSemaine(iso: string) {
  const debut = debutSemaineParis(iso), fin = finSemaineParis(debut);
  return { debut, fin };
}

export const estVerrouillee = async (iso: string) => !!(await prisma.declarationDot.findUnique({ where: { semaine: semaineDate(iso) }, select: { semaine: true } }));
export function refuserSiVerrouillee(verrouillee: boolean) {
  if (verrouillee) throw new Refus('La déclaration de cette semaine est verrouillée : elle ne peut plus être modifiée.', 409);
}

// ---------- relevé Tablettes (le navigateur découpe le tableau collé ; le serveur revalide, garde chaque import, ne
// renvoie que le plus récent — pas daté par semaine : son CA brut n'est figé que par le verrouillage de la DOT) ----------

// La ligne récap « TOTAL » collée depuis la tablette saute la case « Rang » (un grade ne se totalise pas), ce qui décale
// le reste de la ligne : on y remet un « - », seulement pour cette ligne et si elle est trop courte. Appliqué à
// l'enregistrement et à la lecture, pour tout relevé enregistré.
export function corrigerLigneTotale(colonnes: string[], lignes: string[][]) {
  const iRang = indexColonne(minuscules(colonnes), ['rang', 'grade']);
  if (iRang <= 0 || iRang >= colonnes.length - 1) return lignes;
  return lignes.map(l => (estTotal(l) && l.length < colonnes.length ? [...l.slice(0, iRang), '-', ...l.slice(iRang)] : l));
}

// relevé d'une semaine (le plus récent de celle-ci) : jamais celui d'une autre, une semaine sans relevé n'a pas de chiffre
export async function dernierReleve(iso: string) {
  const r = await prisma.importCompta.findFirst({ where: { type: 'tablettes', semaine: semaineDate(iso) }, orderBy: [{ importeLe: 'desc' }, { id: 'desc' }] });
  const colonnes = (r?.colonnes as string[] | undefined) ?? [];
  // une réinitialisation enregistre un import sans colonnes : comme « aucun relevé »
  if (!r || !colonnes.length) return null;
  const auteur = r.compteId ? await prisma.compte.findUnique({ where: { id: r.compteId }, select: { nom: true, pseudo: true } }) : null;
  // nom en jeu (modifiable par chacun) suivi du pseudo Discord (non modifiable sur le site) : on sait qui a importé
  return { colonnes, lignes: corrigerLigneTotale(colonnes, r.lignes as string[][]), importeLe: r.importeLe, importePar: auteur ? (auteur.nom ? `${auteur.nom} (@${auteur.pseudo})` : `@${auteur.pseudo}`) : null };
}
// Écriture d'une semaine non figée (relevé, mouvement, prime) : verrou de la semaine pris, puis « verrouillée ? » relu dans
// la même transaction que l'écriture — le verrouillage prend le même verrou, aucune saisie ne se glisse après la photo figée.
export async function ecrireSemaine<T>(iso: string, f: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const r = await prisma.$transaction(async tx => { refuserSiVerrouillee(await verrouSemaine(tx, iso)); return f(tx); });
  enCours.clear();   // un calcul commencé avant cette saisie ne se reprend plus
  return r;
}
export const enregistrerReleve = (iso: string, colonnes: string[], lignes: string[][], compteId: number) =>
  ecrireSemaine(iso, tx => tx.importCompta.create({ data: { type: 'tablettes', semaine: semaineDate(iso), colonnes, lignes, compteId } }));

// ---------- mouvements (recette | depense | retrait) d'une semaine, bruts (table) ----------
export async function ecrituresBrutes(iso: string, db: Prisma.TransactionClient = prisma) {
  const e = await db.ecritureDot.findMany({ where: { semaine: semaineDate(iso) }, orderBy: { id: 'desc' } });
  return e.map(x => ({ id: x.id, type: x.type, date_ecriture: x.dateEcriture, justificatif: x.justificatif, montant: x.montant }));
}

export type DetailSalaire = { base: number; heures: number; taux: number; primeRun: number; seuilRun: number; primeFacture: number; seuilFacture: number };

// ---------- tableau des salariés d'une semaine ----------
// Liste : les employés actifs (RH fait foi pour le nom et le grade — jamais le relevé). RUN (unités) et FACTURE ($)
// sont les quotas réels de la semaine demandée (tables runs/factures, mêmes chiffres que les pages Paie et Quota) :
// deux pipelines différentes pour la même activité, le relevé Tablettes n'est pas la source qui fait foi ailleurs sur
// le site. VENTE et CA TOTAL RÉALISÉ restent lus dans le relevé Tablettes (colonnes « Ventes » et « Total
// entreprise », retrouvées par nom) : 0 si l'employé n'y figure pas. Salaire = calculerPaie (fixe du grade + palier
// run/facture le plus haut atteint, jamais cumulé) + paie à l'heure (services.ts, heuresServiceSemaine : rattachée par employeId, jamais par nom,
// jamais lue dans le relevé Tablettes) ; la Prime est saisie pour cette semaine (tableau des
// salariés). La commission des factures émises (commission.ts) s'ajoute à part : ni dans le salaire ni dans la prime, et
// comptée une fois dans les charges.
export const ALIAS_NOM_SALARIES = ['nom', "nom de l'employé", 'nom du salarié', 'employé', 'employe'];
export async function salariesDot(iso: string) {
  const releve = await dernierReleve(iso);
  const colonnesMin = releve ? minuscules(releve.colonnes) : [];
  const lignes = releve ? releve.lignes.filter(l => !estTotal(l)) : [];
  const iNomReleve = indexColonne(colonnesMin, ALIAS_NOM_SALARIES);
  const iVente = indexColonne(colonnesMin, ['vente', 'ventes']);
  const iTotalEntreprise = indexColonne(colonnesMin, ['total entreprise', 'total']);
  const ligneParNom = new Map<string, string[]>(iNomReleve === -1 ? [] : lignes.map((l): [string, string[]] => [normaliserNom(l[iNomReleve]), l]).filter(([n]) => n));

  // dateArrivee et dateDepart sont des DATE (sans heure) : bornées en jours, pas aux instants de Paris de plageSemaine
  // (dimanche 22 h ou 23 h UTC, que la base ramènerait au dimanche)
  const lundi = semaineDate(iso), lundiSuivant = new Date(lundi.getTime() + 7 * 86_400_000);
  const [commissionsParEmploye, recrutementsParEmploye] = await Promise.all([commissionsSemaine(iso), recrutementsSemaine(iso)]);
  const [employes, config, heuresParEmploye, remuGrades, primes] = await Promise.all([
    // les actifs, plus ceux partis pendant ou après la semaine (leur paie de la semaine travaillée ne se perd pas avec leur
    // désactivation) ; pas ceux arrivés après sa fin
    prisma.employe.findMany({
      // et qui a une commission cette semaine, même hors de ces dates (facture antidatée) : elle ne se perd pas
      where: { OR: [{ id: { in: [...commissionsParEmploye.keys(), ...recrutementsParEmploye.keys()] } }, { AND: [{ OR: [{ statut: 'actif' }, { dateDepart: { gte: lundi } }] }, { OR: [{ dateArrivee: null }, { dateArrivee: { lt: lundiSuivant } }] }] }] },
      select: { id: true, prenom: true, nom: true, discordPseudo: true, idUnique: true, gradeCle: true, statut: true, dateArrivee: true, dateDepart: true },
    }),
    paieGrades(),
    heuresServiceSemaine(iso),
    prisma.remunerationGrade.findMany(),
    prisma.primeEmployeSemaine.findMany({ where: { semaine: semaineDate(iso) } }),
  ]);
  const configParGrade = new Map(config.map(c => [c.cle, c]));
  const tauxHoraireParGrade = new Map(remuGrades.map(r => [r.gradeCle, r.tauxHoraire]));
  const primeParEmploye = new Map(primes.map(p => [p.employeId, p.montant]));
  // deux fiches actives avec le même nom normalisé liraient sinon silencieusement la même ligne du relevé (vente) :
  // on compte les occurrences pour les signaler plutôt que de deviner à qui elle appartient.
  const comptesParNom = new Map<string, number>();
  for (const e of employes) { const cle = normaliserNom(nomComplet(e)); comptesParNom.set(cle, (comptesParNom.get(cle) ?? 0) + 1); }

  const idsEmployes = employes.map(e => e.id);
  const { debut, fin } = plageSemaine(iso);
  const comptees = await facturesComptees(debut, fin);
  const [sommeRuns, sommeFactures] = idsEmployes.length ? await Promise.all([
    prisma.run.groupBy({ by: ['employeId'], where: { employeId: { in: idsEmployes }, creeLe: { gte: debut, lt: fin }, ...runsComptes }, _sum: { quantite: true } }),
    prisma.facture.groupBy({ by: ['employeId'], where: { employeId: { in: idsEmployes }, dateFacture: { gte: debut, lt: fin }, ...comptees }, _sum: { total: true } }),
  ]) : [[], []];
  const runsParEmploye = new Map(sommeRuns.map(s => [s.employeId as number, s._sum.quantite ?? 0]));
  const facturesParEmploye = new Map(sommeFactures.map(s => [s.employeId as number, s._sum.total ?? 0]));

  const agents = employes.map(e => {
    const nom = nomComplet(e), cle = normaliserNom(nom);
    const ambigu = (comptesParNom.get(cle) ?? 0) > 1;
    const ligne = ambigu ? undefined : ligneParNom.get(cle);
    const run = runsParEmploye.get(e.id) ?? 0, facture = facturesParEmploye.get(e.id) ?? 0;
    const vente = ligne && iVente !== -1 ? Math.round(montantReleve(ligne[iVente])) : 0;
    const caTotalRealise = ligne && iTotalEntreprise !== -1 ? Math.round(montantReleve(ligne[iTotalEntreprise])) : 0;
    const c = configParGrade.get(e.gradeCle);
    const paie = c ? calculerPaie({ salaireFixe: c.salaireFixe, salaireActif: c.salaireActif, paliersRun: c.paliersRun, runs: run, paliersFacture: c.paliersFacture, factures: facture }) : null;
    const salaire = paie?.total ?? 0;
    const heuresServiceMinutes = heuresParEmploye.get(e.id) ?? 0;
    const paieHoraire = montantHoraire(heuresServiceMinutes, tauxHoraireParGrade.get(e.gradeCle) ?? 0);
    // hors de l'effectif de la semaine (présent pour sa seule commission) : pas de salaire
    const present = (e.statut === 'actif' || (!!e.dateDepart && e.dateDepart >= lundi)) && (!e.dateArrivee || e.dateArrivee < lundiSuivant);
    const commissions = commissionsParEmploye.get(e.id) ?? [];
    const recrutements = recrutementsParEmploye.get(e.id) ?? [];
    // le détail du salaire, figé avec la semaine pour « Mon compte » (le total reste salaireTotal, jamais recompté)
    const atteint = (paliers: { seuil: number }[] | undefined, v: number) => Math.max(0, ...(paliers ?? []).filter(p => v >= p.seuil).map(p => p.seuil));
    const detail: DetailSalaire = present && paie ? { base: paie.salaireBase, heures: paieHoraire, taux: tauxHoraireParGrade.get(e.gradeCle) ?? 0,
      primeRun: paie.primeRun, seuilRun: atteint(c!.paliersRun, run), primeFacture: paie.primeFacture, seuilFacture: atteint(c!.paliersFacture, facture) }
      : { base: 0, heures: present ? paieHoraire : 0, taux: tauxHoraireParGrade.get(e.gradeCle) ?? 0, primeRun: 0, seuilRun: 0, primeFacture: 0, seuilFacture: 0 };
    return {
      employeId: e.id, nom, grade: gradeDe(e.gradeCle)?.libelle ?? e.gradeCle, run, facture, vente, caTotalRealise,
      heuresServiceMinutes, salaireTotal: present ? salaire + paieHoraire : 0, prime: primeParEmploye.get(e.id) ?? 0, ambigu,
      commission: commissions.reduce((s, c) => s + c.montant, 0), commissions,
      recrutement: recrutements.reduce((s, l) => s + l.montant, 0), recrutements, detail,
    };
  });
  return { agents, tabletteTrouvee: !!releve };
}

// Page DOT : le résumé, le tableau et le graphique demandent ensemble la semaine affichée — un calcul EN COURS est repris,
// jamais un résultat fini. Toute saisie (ecrireSemaine) l'oublie : une relecture qui la suit repart de la base.
const enCours = new Map<string, ReturnType<typeof salariesDot>>();
export function salariesDotEnCours(iso: string): ReturnType<typeof salariesDot> {
  const deja = enCours.get(iso);
  if (deja) return deja;
  const calcul = salariesDot(iso);
  enCours.set(iso, calcul);
  const finir = () => { if (enCours.get(iso) === calcul) enCours.delete(iso); };
  calcul.then(finir, finir);
  return calcul;
}

// « Mon compte » : le même calcul de toute l'équipe sert, 15 s durant, à tous ceux qui ouvrent la page (un calcul en cours est
// repris, pas relancé) : après une annonce de paie, un calcul par employé viderait le pool de connexions de la base
const PARTAGE_MS = 15_000;
let partage: { iso: string; le: number; calcul: ReturnType<typeof salariesDot> } | undefined;
export function salariesDotPartage(iso: string): ReturnType<typeof salariesDot> {
  if (partage && partage.iso === iso && Date.now() - partage.le < PARTAGE_MS) return partage.calcul;
  const entree = partage = { iso, le: Date.now(), calcul: salariesDot(iso) };
  entree.calcul.catch(() => { if (partage === entree) partage = undefined; });   // un échec n'est pas gardé
  return entree.calcul;
}

// ---------- résumé d'une semaine ----------
// CA brut (relevé Tablettes + recettes exceptionnelles) − dépenses déductibles = bénéfice imposable →
// impôts (taux du bénéfice + taux de la richesse, un seul impôt combiné) → bénéfice après impôts → primes → bénéfice
// après primes → retraits = bénéfice net.
// salariesPrecalcules : pour que construireEtVerrouiller ne relance pas salariesDot() une seconde fois en
// parallèle du tableau figé dans la même déclaration (les deux pourraient sinon diverger sur une écriture concurrente)
export async function resumeDot(iso: string, salariesPrecalcules?: Awaited<ReturnType<typeof salariesDot>>) {
  const [releve, ecritures, bareme, baremeRichesse, salaries] = await Promise.all([
    dernierReleve(iso), prisma.ecritureDot.findMany({ where: { semaine: semaineDate(iso) } }), prisma.baremeImposition.findMany({ orderBy: { seuilMin: 'asc' } }),
    prisma.baremeRichesse.findMany({ orderBy: { seuilMin: 'asc' } }), salariesPrecalcules ?? salariesDotEnCours(iso),
  ]);
  const nombreEmployes = salaries.agents.length;   // les salariés de la semaine, pas l'effectif du jour du calcul
  const caTablette = releve ? caBrutReleve(releve.colonnes, releve.lignes) : null;
  const recettes = ecritures.filter(e => e.type === 'recette').reduce((s, e) => s + e.montant, 0);
  const ca = caTablette === null && !recettes ? null : (caTablette ?? 0) + recettes;
  // dépense déductible = salaires de la semaine + dépenses manuelles saisies, sans plafond
  const commissionsSemaineTotal = salaries.agents.reduce((s, a) => s + a.commission, 0);
  const recrutementSemaineTotal = salaries.agents.reduce((s, a) => s + a.recrutement, 0);
  const salairesSemaine = salaries.agents.reduce((s, a) => s + a.salaireTotal, 0) + commissionsSemaineTotal + recrutementSemaineTotal;
  const depensesManuelles = ecritures.filter(e => e.type === 'depense').reduce((s, e) => s + e.montant, 0);
  const depenses = salairesSemaine + depensesManuelles;
  const retraits = ecritures.filter(e => e.type === 'retrait').reduce((s, e) => s + e.montant, 0);
  const imposable = ca === null ? null : ca - depenses;
  // solde bancaire saisi à la main : sa tranche donne un taux qui s'ajoute à celui du bénéfice (pas un second impôt)
  const soldeBancaire = Math.round(Number(reglage(CLE_SOLDE_BANCAIRE) ?? 0)) || 0;
  const trancheRichesse = impotDot(soldeBancaire, baremeRichesse).tranche;
  // sous la première tranche ou en perte : 0 $ d'impôt, richesse comprise, jamais le taux de la dernière tranche (stats/releve.ts)
  const tranche = imposable === null ? null : impotDot(imposable, bareme).tranche;
  const tauxImposition = tranche ? tranche.taux : imposable === null ? null : 0;
  const tauxRichesse = imposable !== null && !tranche ? 0 : trancheRichesse?.taux ?? 0;
  const montantImpots = imposable === null || tauxImposition === null ? null : Math.round(Math.max(0, imposable) * (tauxImposition + tauxRichesse));
  const apresImpots = imposable === null || montantImpots === null ? null : imposable - montantImpots;
  const montantPrimes = salaries.agents.reduce((s, a) => s + a.prime, 0);
  const apresPrimes = apresImpots === null ? null : apresImpots - montantPrimes;
  return {
    semaine: iso,
    caBrut: ca, caBrutTrouve: caTablette !== null, caBrutTablette: caTablette, caBrutRecettes: recettes,
    salairesSemaine, commissionsSemaine: commissionsSemaineTotal, recrutementSemaine: recrutementSemaineTotal, depensesManuelles,
    tranche: tranche && { seuilMin: tranche.seuilMin, seuilMax: tranche.seuilMax },
    trancheRichesse: trancheRichesse && { seuilMin: trancheRichesse.seuilMin, seuilMax: trancheRichesse.seuilMax },
    caBrutSource: releve && caTablette !== null ? { importeLe: releve.importeLe, importePar: releve.importePar, nbLignes: releve.lignes.filter(l => !estTotal(l)).length } : null,
    depenseDeductible: depenses, beneficeImposable: imposable, tauxImposition, montantImpots,
    beneficeApresImpots: apresImpots,
    montantPrimes, beneficeApresPrimes: apresPrimes,
    retraits, beneficeNet: apresPrimes === null ? null : apresPrimes - retraits,
    soldeBancaire, tauxRichesse, nombreEmployes,
    plafonds: tranche ? { salaireMaxEmploye: tranche.salaireMaxEmploye, salaireMaxPatron: tranche.salaireMaxPatron, primeMaxEmploye: tranche.primeMaxEmploye, primeMaxPatron: tranche.primeMaxPatron } : null,
  };
}

// ---------- verrouillage (figer une semaine) ----------
// Empreinte de tout ce qui nourrit le résumé et le tableau des salariés d'une semaine : mouvements, dernier relevé, primes,
// ventes, factures comptées (nombre, dernier id, total) et services (nombre, dernière modification : une fin ou une
// correction change `majLe`). Comparée avant et après le calcul d'une déclaration à figer (construireEtVerrouiller).
export async function empreinteSemaine(iso: string, db: Prisma.TransactionClient = prisma): Promise<string> {
  const { debut, fin } = plageSemaine(iso);
  const lectures: (() => Promise<unknown>)[] = [
    () => ecrituresBrutes(iso, db),
    async () => (await db.importCompta.findFirst({ where: { type: 'tablettes', semaine: semaineDate(iso) }, orderBy: [{ importeLe: 'desc' }, { id: 'desc' }], select: { id: true } }))?.id ?? null,
    async () => db.primeEmployeSemaine.findMany({ where: { semaine: semaineDate(iso) }, orderBy: { employeId: 'asc' }, select: { employeId: true, montant: true } }),
    async () => db.run.aggregate({ where: { creeLe: { gte: debut, lt: fin } }, _count: { _all: true }, _max: { id: true, majLe: true } }),
    async () => db.facture.aggregate({ where: { dateFacture: { gte: debut, lt: fin }, ...await facturesComptees(debut, fin, db) }, _count: { _all: true }, _max: { id: true }, _sum: { total: true } }),
    async () => db.service.aggregate({ where: { debut: { gte: debut, lt: fin } }, _count: { _all: true }, _max: { majLe: true } }),
    // un émetteur changé ne bouge ni le nombre ni le total des factures
    async () => [...await commissionsSemaine(iso, db)],
    async () => [...await recrutementsSemaine(iso, db)],
    // fiches (grade, statut, dates) et barèmes de paie (rémunérations, paliers communs, quotas) : une promotion ou un
    // changement de barème pendant le calcul changerait la paie figée
    async () => db.employe.findMany({ orderBy: { id: 'asc' }, select: { id: true, gradeCle: true, statut: true, dateArrivee: true, dateDepart: true } }),
    () => paieGrades(db),
  ];
  // hors transaction elles partent ensemble ; dans une transaction (une seule connexion, verrou tenu), l'une après l'autre
  if (db === prisma) return JSON.stringify(await Promise.all(lectures.map(lire => lire())));
  const lues: unknown[] = [];
  for (const lire of lectures) lues.push(await lire());
  return JSON.stringify(lues);
}

// Calcule le résumé, le tableau des salariés et les mouvements de la semaine, puis les fige dans une déclaration :
// plus aucun recalcul ensuite, même si le barème, le relevé Tablettes ou le solde bancaire changent après coup.
// `compteId` null = verrouillage automatique (verrouillage-dot.ts), sinon manuel (« Valider la déclaration »).
export async function construireEtVerrouiller(iso: string, compteId: number | null, statut: 'validee' | 'auto') {
  if (await estVerrouillee(iso)) throw new Refus('Cette semaine est déjà verrouillée.', 409);
  // lectures successives, sans transaction : si une saisie arrive pendant le calcul, le résumé ne correspondrait plus à ce qui
  // est figé avec lui — on recommence (trois essais), l'empreinte d'avant et d'après devant être identique
  const empreinte = (db?: Prisma.TransactionClient) => empreinteSemaine(iso, db);
  let avant = '', salaries: Awaited<ReturnType<typeof salariesDot>>, resume: Awaited<ReturnType<typeof resumeDot>>, ecritures: Awaited<ReturnType<typeof ecrituresBrutes>>;
  for (let essai = 0; ; essai++) {
    avant = await empreinte();
    salaries = await salariesDot(iso);
    [resume, ecritures] = await Promise.all([resumeDot(iso, salaries), ecrituresBrutes(iso)]);
    if (await empreinte() === avant) break;
    // toujours en mouvement au troisième essai : on ne fige pas un résumé qui ne correspond plus à ses mouvements
    // (le verrouillage automatique réessaie à l'heure suivante)
    if (essai >= 2) throw new Refus('Des saisies ont eu lieu pendant le calcul : réessayez dans un instant.', 409);
  }
  try {
    await prisma.$transaction(async tx => {
      if (await verrouSemaine(tx, iso)) throw new Refus('Cette semaine est déjà verrouillée.', 409);
      // saisie arrivée (et validée) avant que nous prenions le verrou : le résumé calculé serait périmé
      // relue par la transaction elle-même : une seconde connexion, prise en gardant le verrou, pourrait manquer au pool
      if (await empreinte(tx) !== avant) throw new Refus('Des saisies ont eu lieu pendant le calcul : réessayez dans un instant.', 409);
      await tx.declarationDot.create({ data: { semaine: semaineDate(iso), statut, compteId, resume, salaries, ecritures } });
    });
  } catch (e) {
    // semaine (@id) déjà verrouillée par une requête presque simultanée (double clic, nouvelle tentative réseau)
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new Refus('Cette semaine est déjà verrouillée.', 409);
    throw e;
  }
}

// ---------- fiches de paie publiées : « Publier » fige la publication d'une semaine déjà verrouillée ;
// « Payé » se coche ensuite par employé, à part du résumé figé (compta_dot_declarations.salaries ne change plus) ----------
export async function publierFichesPaie(iso: string): Promise<void> {
  const semaine = semaineDate(iso);
  const d = await prisma.declarationDot.findUnique({ where: { semaine }, select: { publieeLe: true } });
  if (!d) throw new Refus('Cette semaine n’est pas encore verrouillée : validez d’abord la déclaration.', 409);
  if (d.publieeLe) return;   // déjà publiée : idempotent (double clic, nouvelle tentative réseau)
  await prisma.declarationDot.update({ where: { semaine }, data: { publieeLe: new Date() } });
}

export async function marquerFichePaiePayee(iso: string, employeId: number, paye: boolean): Promise<void> {
  const semaine = semaineDate(iso);
  const d = await prisma.declarationDot.findUnique({ where: { semaine }, select: { salaries: true } });
  if (!d) throw new Refus('Cette semaine n’est pas encore verrouillée.', 409);
  // un employé absent de la déclaration figée n'a pas de fiche à marquer (pas de ligne parasite pour un id quelconque)
  if (!(d.salaries as { agents?: { employeId: number }[] }).agents?.some(a => a.employeId === employeId)) throw new Refus('Cet employé ne figure pas dans la déclaration de cette semaine.', 404);
  if (paye) await prisma.paiementFicheDot.upsert({ where: { semaine_employeId: { semaine, employeId } }, create: { semaine, employeId }, update: {} });
  else await prisma.paiementFicheDot.deleteMany({ where: { semaine, employeId } });
}

// fiches de paie publiées d'un employé (« Mon compte », routes/compte.ts) : les 20 dernières semaines publiées où il
// figure dans le tableau des salariés figé. Seulement ce qui le concerne : jamais le CA ni les quotas de la ligne.
export async function fichesPaiePubliees(employeId: number) {
  const declarations = await prisma.declarationDot.findMany({
    // filtré par la base avant la limite : un retour après une longue absence retrouve ses anciennes fiches
    where: { publieeLe: { not: null }, salaries: { path: ['agents'], array_contains: [{ employeId }] } }, orderBy: { semaine: 'desc' }, take: 20,
    select: { semaine: true, salaries: true },
  });
  const paiements = declarations.length ? await prisma.paiementFicheDot.findMany({ where: { employeId, semaine: { in: declarations.map(d => d.semaine) } }, select: { semaine: true } }) : [];
  const payees = new Set(paiements.map(p => p.semaine.getTime()));
  return declarations
    .map(d => {
      const salaries = d.salaries as { agents?: { employeId: number; grade: string; heuresServiceMinutes: number; salaireTotal: number; prime: number; commission?: number; commissions?: unknown[]; recrutement?: number; recrutements?: Ligne[]; detail?: DetailSalaire }[] };
      const ligne = salaries.agents?.find(a => a.employeId === employeId);
      return ligne ? { semaine: jourDeSemaineParis(d.semaine), grade: ligne.grade, heuresServiceMinutes: ligne.heuresServiceMinutes, salaireTotal: ligne.salaireTotal, ...(ligne.commission ? { commission: ligne.commission, nbCommissions: ligne.commissions?.length ?? 0 } : {}), ...(ligne.recrutement ? { recrutement: ligne.recrutement, recrutements: ligne.recrutements ?? [] } : {}), ...(ligne.detail ? { detail: ligne.detail } : {}), prime: ligne.prime, paye: payees.has(d.semaine.getTime()) } : null;
    })
    .filter((f): f is NonNullable<typeof f> => f !== null);
}

// ---------- graphique DOT : évolution sur 12 semaines (jusqu'à celle demandée) ----------
// Une semaine verrouillée se lit sur son résumé figé (compta_dot_declarations : mêmes chiffres que la déclaration, même
// si le barème ou le relevé ont changé depuis) ; une semaine pas encore verrouillée est calculée en direct et marquée
// provisoire. Une semaine sans relevé Tablettes ni recette est un trou (vide), jamais un zéro (stats/graphique-dot.ts).
export async function graphiqueDot(iso: string) {
  const semaines = semainesGraphique(semaineDemandee(iso));
  const figees = await prisma.declarationDot.findMany({ where: { semaine: { in: semaines.map(semaineDate) } }, select: { semaine: true, resume: true } });
  const resumeFige = new Map(figees.map(f => [jourDeSemaineParis(f.semaine), f.resume as unknown as ResumeSemaine]));
  // par lots de 3 : chaque semaine non verrouillée relance un calcul complet (employés, ventes, factures, services), douze
  // d'un coup monopoliseraient les connexions de la base le temps d'afficher le graphique
  const points: Awaited<ReturnType<typeof pointGraphique>>[] = [];
  // en partant de la semaine demandée : son calcul démarre avec ceux du résumé et du tableau, qui le partagent
  for (let apres = semaines.length; apres > 0; apres -= 3) {
    points.unshift(...await Promise.all(semaines.slice(Math.max(0, apres - 3), apres).map(async s => {
      const fige = resumeFige.get(s);
      if (fige) return pointGraphique(s, fige, false);
      // sans relevé exploitable ni recette, le point est un trou quel que soit le reste : pas de calcul complet pour rien
      const [releve, recettes] = await Promise.all([dernierReleve(s), prisma.ecritureDot.aggregate({ where: { semaine: semaineDate(s), type: 'recette' }, _sum: { montant: true } })]);
      const sansCa = !recettes._sum.montant && !(releve && caBrutReleve(releve.colonnes, releve.lignes) !== null);
      return pointGraphique(s, sansCa ? { caBrut: null } as ResumeSemaine : await resumeDot(s), true);
    })));
  }
  return { semaines: points, reperes: reperesGraphique(points) };
}
