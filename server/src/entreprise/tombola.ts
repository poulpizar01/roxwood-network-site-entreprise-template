// ENTREPRISE — tombolas (module « tombola ») : publiques (tickets vendus en jeu, saisis par un employé) ou des employés
// (un ticket par palier de quota atteint sur une semaine). Tirage sur le serveur, gardé comme preuve. Le HTML est écrit ici :
// billets de l'accueil (dessinés par les feuilles des styles) et tickets imprimés (page Quota, accueil d'avant), style : /tombola.css.
// run.ts, facture.ts et paie.ts sont chargés au moment de l'appel : ils remontent jusqu'à index.ts (dépendance circulaire).
import crypto from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../socle/db.js';
import { site } from '../socle/site.js';
import { viderCacheAccueil } from './cache-accueil.js';
import { moduleActif } from './modules.js';
import { Refus } from './refus.js';
import { debutSemaineParis, finSemaineParis, jourDeSemaineParis, jourParis, jourValide, normaliserTexte, versDate, versJour } from './texte.js';

const JOUR = 24 * 3600e3;
const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const AFFICHAGE_JOURS = 7;   // une tombola tirée reste montrée avec ses gagnants (accueil, Quota)
const CONSERVATION_JOURS = 365;
export const LOTS_MAX = 10, LOT_MAX = 60, NOM_MAX = 60, PARTICIPANT_MAX = 80;

export type Participant = { nom: string; tickets: number; employeId?: number };
export type Resultat = { participants: Participant[]; gagnants: ({ nom: string; employeId?: number } | null)[] };
export type TirageAnnule = { tireeLe: string; resultat: Resultat; annuleLe: string; par: string; motif: string; compteId?: number };
export const MOTIF_MAX = 300;

// ---------- calculs purs ----------
export const clePersonne = (nom: string): string => normaliserTexte(nom).replace(/\s+/g, ' ');

// un ticket par palier atteint, run et factures additionnés ; un total négatif (avoir) ne retire rien à l'autre
export const ticketsGagnes = (unites: number, montant: number, palierRun: number | null, palierFacture: number | null): number =>
  (palierRun ? Math.max(0, Math.floor(unites / palierRun)) : 0) + (palierFacture ? Math.max(0, Math.floor(montant / palierFacture)) : 0);

// lots tirés dans l'ordre, chaque ticket pesant une chance ; une personne gagne un lot au plus
export function tirer(participants: Participant[], nbLots: number, alea: (n: number) => number = n => crypto.randomInt(n)): Resultat['gagnants'] {
  const urne = participants.filter(p => p.tickets > 0);
  return Array.from({ length: nbLots }, () => {
    const total = urne.reduce((s, p) => s + p.tickets, 0);
    if (!total) return null;
    let rang = alea(total), i = 0;
    while (rang >= urne[i]!.tickets) rang -= urne[i++]!.tickets;
    const [p] = urne.splice(i, 1);
    return { nom: p!.nom, employeId: p!.employeId };
  });
}

// le nom saisi ressemble-t-il à celui d'un employé ? (« Prénom Nom » ou « Nom Prénom », accents et casse ignorés)
export function ressemblance(nom: string, fiches: { prenom: string; nom: string }[]): string | null {
  const cible = clePersonne(nom);
  const f = fiches.find(x => clePersonne(`${x.prenom} ${x.nom}`) === cible || clePersonne(`${x.nom} ${x.prenom}`) === cible);
  return f ? `${f.prenom} ${f.nom}` : null;
}

// le participant est-il un employé actif ? Une fiche qui a son vrai ID Unique se compare SEULEMENT par lui (un homonyme
// au même nom mais à l'ID différent est une autre personne) ; une fiche à ID provisoire (PROV-…), par le nom
const idCompare = (v: string) => v.trim().toLowerCase().replace(/^0+(?=\d)/, '');
export type Proche = { nom: string; par: 'id' | 'nom' };
export function employeProche(nom: string, idUnique: string, fiches: { prenom: string; nom: string; idUnique: string; idProvisoire: boolean }[]): Proche | null {
  const parId = fiches.find(f => !f.idProvisoire && idCompare(f.idUnique) === idCompare(idUnique));
  if (parId) return { nom: `${parId.prenom} ${parId.nom}`, par: 'id' };
  const parNom = ressemblance(nom, fiches.filter(f => f.idProvisoire));
  return parNom ? { nom: parNom, par: 'nom' } : null;
}
const procheActif = async (nom: string, idUnique: string) =>
  employeProche(nom, idUnique, await prisma.employe.findMany({ where: { statut: 'actif' }, select: { prenom: true, nom: true, idUnique: true, idProvisoire: true } }));

// ---------- saisie ----------
const entierEntre = (v: unknown, min: number, max: number, quoi: string): number => {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isInteger(n) || n < min || n > max) throw new Refus(`${quoi} : un nombre entier de ${min} à ${max}.`);
  return n;
};

export async function optionsTombola() {
  const { paliersCommuns } = await import('./paie.js');
  const paliers = await paliersCommuns();
  return {
    employesPossible: moduleActif('quota'),
    facturation: moduleActif('facturation'),
    paliers: { run: paliers.run.filter(p => p.seuil > 0).map(p => p.seuil), facture: paliers.facture.filter(p => p.seuil > 0).map(p => p.seuil) },
  };
}

// les champs d'une tombola, à la création comme à la modification (`avant` : ce qu'elle garde même si ce n'est plus
// proposable aujourd'hui, une date passée ou un palier retiré de la page Paie)
async function lireTombola(b: Record<string, unknown>, avant?: Ligne) {
  const nom = String(b.nom ?? '').trim();
  if (!nom || nom.length > NOM_MAX) throw new Refus(`Donnez un nom à la tombola (${NOM_MAX} caractères au plus).`);
  if (typeof b.publique !== 'boolean') throw new Refus('Choisissez pour qui est la tombola.');
  const lots = (Array.isArray(b.lots) ? b.lots : []).map(l => String(l ?? '').trim()).filter(Boolean);
  if (!lots.length || lots.length > LOTS_MAX || lots.some(l => l.length > LOT_MAX)) throw new Refus(`Indiquez de 1 à ${LOTS_MAX} lots, de ${LOT_MAX} caractères au plus.`);
  if (!jourValide(b.dateTirage)) throw new Refus('Indiquez la date de tirage (jj/mm/aaaa).');
  if (b.dateTirage < jourParis() && b.dateTirage !== (avant && versJour(avant.dateTirage))) throw new Refus('La date de tirage est passée.');
  const commun = { nom, publique: b.publique, lots, dateTirage: versDate(b.dateTirage) };

  if (b.publique) {
    const prix = entierEntre(b.prix, 0, 1_000_000, 'Prix du ticket');
    const nbTickets = b.nbTickets === '' || b.nbTickets === null || b.nbTickets === undefined ? null : entierEntre(b.nbTickets, 1, 100_000, 'Nombre de tickets');
    const max = b.maxParPersonne;
    const maxParPersonne = max === '' || max === null || max === undefined ? null : entierEntre(max, 1, nbTickets ?? 100_000, 'Tickets max par personne');
    return { ...commun, prix, nbTickets, maxParPersonne };
  }

  const options = await optionsTombola();
  if (!options.employesPossible) throw new Refus('Les tombolas d’employés demandent la page Quota.');
  if (!jourValide(b.semaine)) throw new Refus('Choisissez la semaine.');
  const lundi = jourDeSemaineParis(debutSemaineParis(b.semaine));
  if (b.dateTirage < versJour(new Date(versDate(lundi).getTime() + 7 * JOUR))) throw new Refus('Le tirage se fait après la semaine choisie, à partir du lundi suivant.');
  const quota = b.quota === 'facture' || b.quota === 'deux' ? b.quota : 'run';
  if (quota !== 'run' && !options.facturation) throw new Refus('Ce site ne suit pas les factures.');
  const palier = (domaine: 'run' | 'facture', v: unknown) => {
    const n = Number(v);
    const garde = domaine === 'run' ? avant?.palierRun : avant?.palierFacture;
    if (!options.paliers[domaine].includes(n) && n !== garde) throw new Refus('Choisissez un palier de référence parmi ceux de la page Paie.');
    return n;
  };
  return {
    ...commun, semaine: versDate(lundi),
    palierRun: quota === 'facture' ? null : palier('run', b.palierRun),
    palierFacture: quota === 'run' ? null : palier('facture', b.palierFacture),
  };
}

export async function creerTombola(b: Record<string, unknown>): Promise<number> {
  const t = await prisma.tombola.create({ data: await lireTombola(b) });
  viderCacheAccueil();
  return t.id;
}

// participants et tirage d'une même tombola se suivent, jamais en même temps
const verrou = (tx: Prisma.TransactionClient, id: number) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'tombola:' + id}))`;
async function ouverte(tx: Prisma.TransactionClient, id: number) {
  await verrou(tx, id);
  const t = await tx.tombola.findUnique({ where: { id }, include: { participants: true } });
  if (!t) throw new Refus('Tombola introuvable.', 404);
  if (t.tireeLe) throw new Refus('Cette tombola est déjà tirée.', 409);
  return t;
}

// tirée : seuls le nom et le libellé des lots changent (autant de lots, chacun garde son gagnant) ; le reste demande
// d'annuler le tirage
function lireLibelles(b: Record<string, unknown>, nbLots: number) {
  const nom = String(b.nom ?? '').trim();
  if (!nom || nom.length > NOM_MAX) throw new Refus(`Donnez un nom à la tombola (${NOM_MAX} caractères au plus).`);
  const lots = (Array.isArray(b.lots) ? b.lots : []).map(l => String(l ?? '').trim());
  if (lots.length !== nbLots || lots.some(l => !l || l.length > LOT_MAX)) throw new Refus(`Une tombola tirée garde ses ${nbLots} lot${nbLots > 1 ? 's' : ''} : renommez-les sans en ajouter ni en retirer (${LOT_MAX} caractères au plus).`);
  return { nom, lots };
}

// « pour qui » ne change jamais ; les tickets déjà vendus restent dans les limites. Le prix change même après des ventes
// (la page le confirme d'abord) : le montant de chaque participant suit.
export async function modifierTombola(id: number, b: Record<string, unknown>): Promise<void> {
  const avant = await prisma.tombola.findUnique({ where: { id }, include: { participants: true } });
  if (!avant) throw new Refus('Tombola introuvable.', 404);
  const data = avant.tireeLe ? lireLibelles(b, (avant.lots as string[]).length) : await lireTombola({ ...b, publique: avant.publique }, avant);
  await prisma.$transaction(async tx => {
    await verrou(tx, id);
    const t = await tx.tombola.findUnique({ where: { id }, include: { participants: true } });
    if (!t) throw new Refus('Tombola introuvable.', 404);
    if (t.tireeLe?.getTime() !== avant.tireeLe?.getTime()) throw new Refus('Cette tombola vient d’être tirée, ou son tirage annulé : rechargez la page, puis modifiez-la de nouveau.', 409);
    const limites = data as { nbTickets?: number | null; maxParPersonne?: number | null };
    if (!avant.tireeLe && t.publique && limites.nbTickets !== undefined) {
      const vendus = t.participants.reduce((s, p) => s + p.tickets, 0), plusGros = Math.max(0, ...t.participants.map(p => p.tickets));
      if (limites.nbTickets !== null && limites.nbTickets < vendus) throw new Refus(`${vendus} tickets sont déjà vendus : indiquez au moins ce nombre.`, 409);
      if (limites.maxParPersonne != null && limites.maxParPersonne < plusGros) throw new Refus(`Une personne a déjà ${plusGros} tickets : indiquez au moins ce nombre.`, 409);
    }
    await tx.tombola.update({ where: { id }, data });
  });
  viderCacheAccueil();
}

export async function retirerParticipant(id: number, participantId: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await ouverte(tx, id);
    const { count } = await tx.participantTombola.deleteMany({ where: { id: participantId, tombolaId: id } });
    if (!count) throw new Refus('Participant introuvable.', 404);
  });
  viderCacheAccueil();
}

// tirée ou non : la preuve du tirage part avec elle
export async function supprimerTombola(id: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await verrou(tx, id);
    const { count } = await tx.tombola.deleteMany({ where: { id } });
    if (!count) throw new Refus('Tombola introuvable.', 404);
  });
  viderCacheAccueil();
}

// nom, ID Unique et téléphone d'un participant, à l'ajout comme à la modification
function lireParticipant(b: Record<string, unknown>) {
  const nom = String(b.nom ?? '').trim().replace(/\s+/g, ' ');
  if (!nom || nom.length > PARTICIPANT_MAX) throw new Refus(`Indiquez le nom du participant (${PARTICIPANT_MAX} caractères au plus).`);
  const tickets = entierEntre(b.tickets, 1, 100_000, 'Nombre de tickets');
  const idUnique = String(b.idUnique ?? '').trim();
  if (!/^\d{1,12}$/.test(idUnique)) throw new Refus('Indiquez l’ID Unique du participant : des chiffres, par exemple 42.');
  const telephone = String(b.telephone ?? '').trim();
  if (!/^[\d ().+-]{3,20}$/.test(telephone)) throw new Refus('Indiquez le numéro de téléphone du participant (20 caractères au plus).');
  return { nom, tickets, idUnique, telephone };
}

export async function ajouterParticipant(id: number, b: Record<string, unknown>, auteur: { compteId: number; nom: string }): Promise<{ ressemblance?: Proche }> {
  const { nom, tickets, idUnique, telephone } = lireParticipant(b);
  if (b.confirmer !== true) {
    const proche = await procheActif(nom, idUnique);
    if (proche) return { ressemblance: proche };
  }
  await prisma.$transaction(async tx => {
    const t = await ouverte(tx, id);
    if (!t.publique) throw new Refus('Les tickets d’une tombola d’employés viennent du quota.', 409);
    const cle = `#${idUnique}`;
    // par l'ID Unique ; une saisie d'avant l'ID Unique se retrouve par le nom, et le prend
    const connu = t.participants.find(p => p.cle === cle) ?? t.participants.find(p => !p.idUnique && clePersonne(p.nom) === clePersonne(nom));
    if (connu && clePersonne(connu.nom) !== clePersonne(nom)) throw new Refus(`L’ID Unique ${idUnique} est déjà enregistré au nom de ${connu.nom}.`, 409);
    const deja = connu?.tickets ?? 0;
    // `deja` : ce que la page affichait ; un second envoi (double clic, nouvel essai après une coupure) ne s'ajoute pas
    if (b.deja !== undefined && Number(b.deja) !== deja) throw new Refus(`${nom} a maintenant ${deja} ticket${deja > 1 ? 's' : ''} dans cette tombola : votre saisie précédente est peut-être déjà passée. Vérifiez la liste avant d’en ajouter.`, 409);
    const restants = t.nbTickets === null ? Infinity : t.nbTickets - t.participants.reduce((s, p) => s + p.tickets, 0);
    if (tickets > restants) throw new Refus(restants ? `Il ne reste que ${restants} ticket${restants > 1 ? 's' : ''}.` : 'Tous les tickets sont vendus.', 409);
    if (t.maxParPersonne && deja + tickets > t.maxParPersonne) throw new Refus(`Pas plus de ${t.maxParPersonne} tickets par personne (cette personne en a ${deja}).`, 409);
    await tx.participantTombola.upsert({
      where: { tombolaId_cle: { tombolaId: id, cle: connu?.cle ?? cle } },
      create: { tombolaId: id, cle, nom, idUnique, telephone, tickets, compteId: auteur.compteId, saisiPar: auteur.nom },
      update: { cle, idUnique, telephone, tickets: deja + tickets, compteId: auteur.compteId, saisiPar: auteur.nom },
    });
  });
  viderCacheAccueil();
  return {};
}

// tout se corrige sur une ligne : nom, ID Unique, téléphone, et le TOTAL de ses tickets (1 au moins : pour 0, on le retire).
// `avant` : la ligne telle que la page l'affichait ; si elle a changé entre-temps (autre saisie, double envoi), on refuse.
export async function modifierParticipant(id: number, participantId: number, b: Record<string, unknown>): Promise<{ ressemblance?: Proche }> {
  const { nom, tickets, idUnique, telephone } = lireParticipant(b);
  const avant = (b.avant && typeof b.avant === 'object' ? b.avant : {}) as Record<string, unknown>;
  const actuelle = await prisma.participantTombola.findFirst({ where: { id: participantId, tombolaId: id }, select: { idUnique: true, nom: true } });
  // le contrôle « employé » ne se refait que si l'identité change : une ligne déjà confirmée ne redemande rien pour ses tickets
  if (b.confirmer !== true && actuelle && (idCompare(actuelle.idUnique) !== idCompare(idUnique) || clePersonne(actuelle.nom) !== clePersonne(nom))) {
    const proche = await procheActif(nom, idUnique);
    if (proche) return { ressemblance: proche };
  }
  await prisma.$transaction(async tx => {
    const t = await ouverte(tx, id);
    if (!t.publique) throw new Refus('Les tickets d’une tombola d’employés viennent du quota.', 409);
    const p = t.participants.find(x => x.id === participantId);
    if (!p) throw new Refus('Ce participant n’est plus dans la tombola : rechargez la page.', 404);
    if (avant.nom !== p.nom || avant.idUnique !== p.idUnique || avant.telephone !== p.telephone || Number(avant.tickets) !== p.tickets)
      throw new Refus(`La ligne de ${p.nom} vient d’être modifiée (${p.tickets} ticket${p.tickets > 1 ? 's' : ''}) : vérifiez la liste, puis recommencez.`, 409);
    const cle = `#${idUnique}`, autres = t.participants.filter(x => x.id !== p.id);
    const double = autres.find(x => x.cle === cle) ?? autres.find(x => !x.idUnique && clePersonne(x.nom) === clePersonne(nom));
    if (double) throw new Refus(double.idUnique ? `L’ID Unique ${idUnique} est déjà celui de ${double.nom} dans cette tombola.` : `${double.nom} est déjà dans la liste, sans ID Unique : complétez plutôt sa ligne.`, 409);
    if (t.maxParPersonne && tickets > t.maxParPersonne) throw new Refus(`Pas plus de ${t.maxParPersonne} tickets par personne.`, 409);
    const restants = t.nbTickets === null ? Infinity : t.nbTickets - autres.reduce((s, x) => s + x.tickets, 0);
    if (tickets > restants) throw new Refus(`Il ne reste que ${restants} ticket${restants > 1 ? 's' : ''} : ${restants} au plus pour ${nom}.`, 409);
    await tx.participantTombola.update({ where: { id: p.id }, data: { cle, nom, idUnique, telephone, tickets } });
  });
  viderCacheAccueil();
  return {};
}

// ---------- lecture ----------
type Ligne = Prisma.TombolaGetPayload<{ include: { participants: true } }>;
type Employe = { employeId: number; nom: string; unites: number; montant: number; tickets: number };

// tickets des employés actifs, d'après les ventes (et factures) de la semaine ; semaine à venir : personne n'a encore rien
// `calculs` : un classement par semaine, partagé entre les tombolas d'une même lecture
type Calculs = Map<string, Promise<unknown>>;
const unefois = <T>(calculs: Calculs, cle: string, calcul: () => Promise<T>): Promise<T> =>
  (calculs.get(cle) ?? calculs.set(cle, calcul()).get(cle)) as Promise<T>;
async function ticketsEmployes(t: Ligne, calculs: Calculs = new Map()): Promise<Employe[]> {
  const semaine = versJour(t.semaine);
  const commencee = debutSemaineParis(semaine) <= new Date();
  const demandee = commencee ? semaine : undefined;
  const run = await unefois(calculs, `run:${demandee}`, async () => (await import('./run.js')).classementRuns(demandee));
  const facture = t.palierFacture ? await unefois(calculs, `facture:${demandee}`, async () => (await import('./facture.js')).classementFactures(demandee)) : null;
  const montants = new Map(facture?.employes.map(e => [e.id, e.montant]));
  return run.employes.map(e => {
    const unites = commencee ? e.unites : 0, montant = commencee ? montants.get(e.id) ?? 0 : 0;
    return { employeId: e.id, nom: e.nomComplet, unites, montant, tickets: ticketsGagnes(unites, montant, t.palierRun, t.palierFacture) };
  }).sort((a, b) => b.tickets - a.tickets || b.unites - a.unites || a.nom.localeCompare(b.nom, 'fr'));
}

// une tombola avec ses comptes : ceux de la preuve une fois tirée, sinon ceux d'aujourd'hui
async function vue(t: Ligne, calculs?: Calculs) {
  const resultat = t.resultat as Resultat | null;
  const employes = !t.publique && !resultat ? await ticketsEmployes(t, calculs) : [];
  const participants: Participant[] = resultat ? resultat.participants : t.publique ? t.participants : employes;
  const joueurs = participants.filter(p => p.tickets > 0);
  return {
    id: t.id, nom: t.nom, publique: t.publique, dateTirage: versJour(t.dateTirage), lots: t.lots as string[],
    prix: t.prix, nbTickets: t.nbTickets, maxParPersonne: t.maxParPersonne, semaine: t.semaine ? versJour(t.semaine) : null,
    palierRun: t.palierRun, palierFacture: t.palierFacture, tireeLe: t.tireeLe ? jourParis(t.tireeLe) : null,
    gagnants: resultat?.gagnants.map(g => g?.nom ?? null) ?? null,
    participants: joueurs.length, tickets: joueurs.reduce((s, p) => s + p.tickets, 0), employes,
  };
}
export type VueTombola = Awaited<ReturnType<typeof vue>>;

// en cours d'abord (tirage le plus proche en tête), puis les tirées, la plus récente en tête
const ordre = (a: Ligne, b: Ligne) => Number(!!a.tireeLe) - Number(!!b.tireeLe)
  || (a.tireeLe ? b.tireeLe!.getTime() - a.tireeLe.getTime() : a.dateTirage.getTime() - b.dateTirage.getTime()) || a.id - b.id;
async function lire(where: Prisma.TombolaWhereInput): Promise<VueTombola[]> {
  const lignes = (await prisma.tombola.findMany({ where, include: { participants: true } })).sort(ordre);
  const calculs: Calculs = new Map();
  return Promise.all(lignes.map(t => vue(t, calculs)));
}
// jamais tirée : retirée elle aussi, quelques jours après la date de tirage annoncée
const affichees = (publique: boolean): Prisma.TombolaWhereInput => ({ publique, OR: [
  { tireeLe: null, dateTirage: { gte: new Date(versDate(jourParis()).getTime() - AFFICHAGE_JOURS * JOUR) } },
  { tireeLe: { gt: new Date(Date.now() - AFFICHAGE_JOURS * JOUR) } },
] });

// la liste n'affiche que des totaux : les lignes par employé restent au détail
export const listerTombolas = async () => (await lire({})).map(({ employes: _, ...t }) => t);

// `chiffres` (rh-voir) : unités vendues et montant facturé de chaque employé, réservés comme sur la page Quota
export async function detailTombola(id: number, chiffres = false) {
  const t = await prisma.tombola.findUnique({ where: { id }, include: { participants: { orderBy: [{ tickets: 'desc' }, { nom: 'asc' }] } } });
  if (!t) throw new Refus('Tombola introuvable.', 404);
  const resultat = t.resultat as Resultat | null;
  const v = await vue(t);
  // tirée : les lignes des employés viennent de la preuve (leurs ventes de la semaine ne sont plus recalculées)
  return {
    ...v,
    employes: t.publique ? [] : resultat ? resultat.participants : chiffres ? v.employes
      : v.employes.map(({ employeId, nom, tickets }) => ({ employeId, nom, tickets })).sort((a, b) => b.tickets - a.tickets || a.nom.localeCompare(b.nom, 'fr')),
    saisis: t.publique ? t.participants.map(p => ({ id: p.id, nom: p.nom, idUnique: p.idUnique, telephone: p.telephone, saisiPar: p.saisiPar, tickets: p.tickets })) : [],
    instantTirage: t.tireeLe?.toISOString() ?? null,   // renvoyé par la page pour annuler CE tirage-là
    // gestion seulement (jamais dans `vue`, que lisent l'accueil et Quota) ; les gagnants par lot, dans l'ordre
    tiragesAnnules: (t.tiragesAnnules as TirageAnnule[]).map(a => ({
      tireeLe: jourParis(new Date(a.tireeLe)), annuleLe: jourParis(new Date(a.annuleLe)), par: a.par, motif: a.motif,
      participants: a.resultat.participants.length, tickets: a.resultat.participants.reduce((s, p) => s + p.tickets, 0),
      gagnants: a.resultat.gagnants.map(g => g?.nom ?? null),
    })).reverse(),
  };
}

export async function tirerTombola(id: number): Promise<void> {
  const t = await prisma.tombola.findUnique({ where: { id }, include: { participants: true } });
  if (!t) throw new Refus('Tombola introuvable.', 404);
  if (!t.publique && finSemaineParis(debutSemaineParis(versJour(t.semaine))) > new Date()) throw new Refus('La semaine n’est pas finie : le tirage se fera à partir de lundi.', 409);
  const employes = t.publique ? [] : await ticketsEmployes(t);
  await prisma.$transaction(async tx => {
    const a = await ouverte(tx, id);
    // les tickets sont comptés avant le verrou : des réglages changés entre-temps ne se tirent pas
    if (a.semaine?.getTime() !== t.semaine?.getTime() || a.palierRun !== t.palierRun || a.palierFacture !== t.palierFacture) throw new Refus('La tombola vient d’être modifiée : vérifiez-la, puis relancez le tirage.', 409);
    const participants: Participant[] = a.publique
      ? a.participants.map(p => ({ nom: p.nom, tickets: p.tickets }))
      : employes.filter(e => e.tickets > 0).map(e => ({ nom: e.nom, tickets: e.tickets, employeId: e.employeId }));
    if (!participants.length) throw new Refus('Aucun ticket à tirer.', 409);
    const resultat: Resultat = { participants, gagnants: tirer(participants, (a.lots as string[]).length) };
    await tx.tombola.update({ where: { id }, data: { tireeLe: new Date(), resultat } });
  });
  viderCacheAccueil();
}

// la tombola redevient « en cours » (participants saisis gardés, tickets d'employés recomptés au prochain tirage) ;
// l'ancien tirage rejoint `tiragesAnnules`, lu seulement dans la gestion : le public ne voit aucune annulation
export async function annulerTirage(id: number, b: Record<string, unknown>, auteur: string, compteId?: number): Promise<void> {
  const motif = String(b.motif ?? '').trim().replace(/\s+/g, ' ');
  if (motif.length < 3 || motif.length > MOTIF_MAX) throw new Refus(`Indiquez pourquoi le tirage est annulé (${MOTIF_MAX} caractères au plus).`);
  await prisma.$transaction(async tx => {
    await verrou(tx, id);
    const t = await tx.tombola.findUnique({ where: { id } });
    if (!t) throw new Refus('Tombola introuvable.', 404);
    if (!t.tireeLe || !t.resultat) throw new Refus('Cette tombola n’est pas tirée : il n’y a pas de tirage à annuler.', 409);
    // `instantTirage` envoyé par la page : un second clic, ou un tirage refait entre-temps, n'annule pas le nouveau
    if (b.instantTirage !== undefined && b.instantTirage !== t.tireeLe.toISOString()) throw new Refus('Le tirage a changé depuis l’ouverture de la page : rechargez-la.', 409);
    const annule: TirageAnnule = { tireeLe: t.tireeLe.toISOString(), resultat: t.resultat as Resultat, annuleLe: new Date().toISOString(), par: auteur, motif, ...(compteId ? { compteId } : {}) };
    await tx.tombola.update({ where: { id }, data: { tireeLe: null, resultat: Prisma.DbNull, tiragesAnnules: [...(t.tiragesAnnules as TirageAnnule[]), annule] as unknown as Prisma.InputJsonValue } });
  });
  viderCacheAccueil();
}

// fiche employé supprimée (rh.ts) : son nom quitte les preuves des tirages, annulés compris ; les comptes restent
export async function oublierEmploye(tx: Prisma.TransactionClient, employeId: number): Promise<void> {
  const anonyme = <T extends { employeId?: number; nom: string }>(x: T): T => (x.employeId === employeId ? { ...x, nom: 'Ancien employé', employeId: undefined } : x);
  const vise = (r: Resultat | null) => !!r?.participants.some(p => p.employeId === employeId);
  const oublier = (r: Resultat): Resultat => ({ participants: r.participants.map(anonyme), gagnants: r.gagnants.map(g => g && anonyme(g)) });
  for (const t of await tx.tombola.findMany({ where: { publique: false }, select: { id: true, resultat: true, tiragesAnnules: true } })) {
    const r = t.resultat as Resultat | null, annules = t.tiragesAnnules as TirageAnnule[];
    if (!vise(r) && !annules.some(a => vise(a.resultat))) continue;
    await tx.tombola.update({ where: { id: t.id }, data: {
      ...(vise(r) ? { resultat: oublier(r!) } : {}),
      tiragesAnnules: annules.map(a => (vise(a.resultat) ? { ...a, resultat: oublier(a.resultat) } : a)) as unknown as Prisma.InputJsonValue,
    } });
  }
}

// compte supprimé : son nom quitte les tirages qu'il a annulés
export async function oublierAuteurTirages(tx: Prisma.TransactionClient, compteId: number): Promise<void> {
  for (const t of await tx.tombola.findMany({ where: { tiragesAnnules: { array_contains: [{ compteId }] } }, select: { id: true, tiragesAnnules: true } })) {
    const tiragesAnnules = (t.tiragesAnnules as TirageAnnule[]).map(a => (a.compteId === compteId ? { ...a, par: 'un compte supprimé', compteId: undefined } : a));
    await tx.tombola.update({ where: { id: t.id }, data: { tiragesAnnules: tiragesAnnules as unknown as Prisma.InputJsonValue } });
  }
}

// un an après le tirage ; jamais tirée, un an après la date prévue (ses participants partent avec elle)
export async function purgerTombolas(): Promise<number> {
  const limite = new Date(Date.now() - CONSERVATION_JOURS * JOUR);
  return (await prisma.tombola.deleteMany({ where: { OR: [{ tireeLe: { lt: limite } }, { tireeLe: null, dateTirage: { lt: limite } }] } })).count;
}

// ---------- tickets imprimés ----------
// espaces insécables : un montant ne se coupe pas, ni avant son « $ »
const nombre = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
// un long prix rapetisse pour tenir sur la souche (tombola.css)
const taillePrix = (prix: number) => (prix >= 100_000 ? ' tk-prix--xl' : prix >= 1000 ? ' tk-prix--l' : prix >= 100 ? ' tk-prix--m' : '');
// Intl écrit « 1 février » : le premier du mois se dit « 1er »
const premier = (date: string) => date.replace(/\b1(?= \D)/, '1er');
const jourLong = (iso: string) => premier(new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(versDate(iso)));
const jourMois = (d: Date) => premier(new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d));
const s = (n: number) => (n > 1 ? 's' : '');
const rang = (i: number) => (i ? `${i + 1}e lot` : '1er lot');

// « Un ticket par palier de 1 500 unités vendues en run, du 14 au 20 décembre. »
function regle(t: VueTombola): string {
  const parts = [t.palierRun ? `par palier de ${nombre(t.palierRun)} unités vendues en run` : '', t.palierFacture ? `par palier de ${nombre(t.palierFacture)}\u00a0$ facturés` : ''].filter(Boolean);
  const debut = versDate(t.semaine!), fin = new Date(debut.getTime() + 6 * JOUR);
  const du = debut.getUTCMonth() === fin.getUTCMonth() ? (debut.getUTCDate() === 1 ? '1er' : String(debut.getUTCDate())) : jourMois(debut);
  return `Un ticket ${parts.join(' et ')}, du ${du} au ${jourMois(fin)}.`;
}

// plus un ticket à vendre : ni prix ni phrase de vente
const complet = (t: VueTombola) => !!t.nbTickets && t.tickets >= t.nbTickets;

function lotsHtml(t: VueTombola): string {
  const gagne = (i: number) => (t.gagnants?.[i] ? `Gagné par ${esc(t.gagnants[i]!)}` : '');
  const [premier, ...suite] = t.lots;
  return `<div class="gl"><span class="gl-k">${rang(0)}</span><span class="gl-v">${esc(premier!)}</span>${gagne(0) ? `<span class="gl-g">${gagne(0)}</span>` : ''}</div>`
    + (suite.length ? `<ul class="lt">${suite.map((l, i) => `<li><span class="lt-k">${rang(i + 1)}</span><span class="lt-p"></span><span class="lt-v">${esc(l)}</span>${gagne(i + 1) ? `<span class="lt-g">${gagne(i + 1)}</span>` : ''}</li>`).join('')}</ul>` : '');
}

// la jauge : 20 trous de poinçon, un percé par vingtième des tickets vendu
function compteurHtml(t: VueTombola, grand: boolean): string {
  const total = t.nbTickets!, restants = Math.max(0, total - t.tickets), perces = Math.floor((t.tickets * 20) / total);
  return `<div class="cp" role="img" aria-label="${restants} ticket${s(restants)} restant${s(restants)} sur ${total}"><span class="cp-k">Il reste</span><span class="cp-n">${nombre(restants)}</span><span class="cp-t">${grand ? `ticket${s(restants)} sur ` : 'sur '}${nombre(total)}</span><div class="trous" aria-hidden="true">${Array.from({ length: 20 }, (_, i) => (i < perces ? '<i class="p"></i>' : '<i></i>')).join('')}</div></div>`;
}

export function ticketHtml(t: VueTombola, { grand = false, vente = '' } = {}): string {
  const tiree = !!t.tireeLe;
  const date = tiree ? `Tirée le ${jourLong(t.tireeLe!)}` : `Tirage le ${jourLong(t.dateTirage)}`;
  const pied = tiree ? ''
    : !t.publique ? `<div class="tk-pied"><p>${esc(regle(t))}</p></div>`
    : grand ? `<div class="tk-pied">${vente && !complet(t) ? `<p>${esc(vente)}</p>` : ''}<a class="vt-btn" href="#entreprise">Nous trouver <svg aria-hidden="true" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M5 12h14m-6-6 6 6-6 6"/></svg></a></div>` : '';
  const souche = tiree ? `<div class="tk-prix">${nombre(t.participants)}<span>participant${s(t.participants)}</span></div><div class="cp-t">Merci à tous</div>`
    : t.publique ? `${complet(t) ? '<div class="tk-prix tk-prix--l">Complet</div>' : `<div class="tk-prix${taillePrix(t.prix!)}">${nombre(t.prix!)}\u00a0$<span>le ticket</span></div>`}${t.nbTickets ? compteurHtml(t, grand) : ''}`
    : `<div class="tk-prix">${nombre(t.tickets)}<span>ticket${s(t.tickets)}</span></div><div class="cp-t">${nombre(t.participants)} participant${s(t.participants)}</div>`;
  return `<article class="tk${grand ? '' : ' tk--petit'}${tiree ? ' tk--tiree' : ''}"><div class="tk-corps">${tiree ? '<span class="tk-tampon">Tirée</span>' : ''}<h3 class="tk-nom">${esc(t.nom)}</h3><p class="tk-date">${date}</p>${lotsHtml(t)}${pied}</div><div class="tk-souche">${souche}</div></article>`;
}

// page Quota : les tombolas d'employés en cours, et tirées depuis moins d'une semaine
export async function ticketsQuota(): Promise<string> {
  const liste = await lire(affichees(false));
  if (!liste.length) return '';
  return `<div class="tk-autres">${liste.map(t => ticketHtml(t)).join('')}</div>`;
}

export const tombolasVitrine = () => lire(affichees(true));

// accueil : la plus proche du tirage en grand, les autres dessous ; section cachée tant qu'il n'y a rien. La phrase de
// vente des tickets est celle de la page (data-vente de la section, index.html).
// Page du modèle (« tombolas ») : la prochaine en billet, les autres en liste. Une page d'avant garde ses tickets imprimés.
const PLACE = '<div class="tombolas" id="tombolas-liste"></div>';
export function injecterTombolas(html: string, liste: VueTombola[]): string {
  if (!liste.length) return html;
  if (html.includes(PLACE)) return injecterBillets(html, liste);
  const vente = /id="tombolas"[^>]*data-vente="([^"]*)"/.exec(html)?.[1] ?? '';
  const grande = liste[0]!.tireeLe ? null : liste[0]!;
  const autres = liste.filter(t => t !== grande);
  const tickets = (grande ? ticketHtml(grande, { grand: true, vente: decoder(vente) }) : '')
    + (autres.length ? `<div class="tk-autres">${autres.map(t => ticketHtml(t)).join('')}</div>` : '');
  return html.replace('<div id="tombolas-liste"></div>', () => `<div id="tombolas-liste">${tickets}</div>`).replace(/ data-si-tombolas hidden/g, '');
}
function injecterBillets(html: string, liste: VueTombola[]): string {
  const vente = /id="tombolas"[^>]*data-vente="([^"]*)"/.exec(html)?.[1] ?? '';   // déjà échappée dans la page
  const t = liste[0]!.tireeLe ? null : liste[0]!;
  const lot = (v: VueTombola, i: number) => `${esc(v.lots[i]!)}${v.gagnants?.[i] ? `, gagné par ${esc(v.gagnants[i]!)}` : ''}`;
  let contenu = '';
  if (t) {
    const restants = t.nbTickets ? Math.max(0, t.nbTickets - t.tickets) : 0, perces = t.nbTickets ? Math.floor((t.tickets * 20) / t.nbTickets) : 0;
    contenu = `<div class="tombola__vente">${t.nbTickets ? `<p class="tombola__reste"><b>${nombre(restants)}</b> ticket${s(restants)} restant${s(restants)} sur ${nombre(t.nbTickets)}</p><div class="trous" aria-hidden="true">${Array.from({ length: 20 }, (_, i) => (i < perces ? '<i class="p"></i>' : '<i></i>')).join('')}</div>` : ''}${vente && !complet(t) ? `<p>${vente}</p>` : ''}<a class="btn btn--ligne" href="#entreprise">Nous trouver</a></div>`
      + `<article class="billet"><div class="billet__corps"><p class="billet__marque"><img src="/assets/logo-mini.png" alt="" width="40" height="40">${esc(site.nom!)}</p><h3>${esc(t.nom)}</h3><p>Tirage le ${jourLong(t.dateTirage)}</p><ol class="billet__lots">${t.lots.map((_, i) => `<li><span>${rang(i)}</span><b>${lot(t, i)}</b></li>`).join('')}</ol></div>`
      + `<div class="billet__souche">${complet(t) ? '<b class="billet__prix billet__prix--long">Complet</b>' : `<b class="billet__prix${t.prix! >= 10_000 ? ' billet__prix--long' : ''}">${nombre(t.prix!)}\u00a0$</b><span>le ticket</span>`}</div></article>`;
  }
  const autres = liste.filter(v => v !== t);
  // hors du grand billet : ce qui reste (rien sans plafond), et « Complet » à la place du prix quand tout est vendu
  const reste = (v: VueTombola) => (v.tireeLe || !v.nbTickets ? null : Math.max(0, v.nbTickets - v.tickets));
  if (autres.length) contenu += `<ul class="tombolas__autres">${autres.map(v => `<li><h3>${esc(v.nom)}</h3><div>${v.lots.map((_, i) => `<span>${lot(v, i)}</span>`).join('')}</div><p>${v.tireeLe ? `Tirée le ${jourLong(v.tireeLe)}` : `Tirage le ${jourLong(v.dateTirage)}`}${reste(v) ? ` · ${nombre(reste(v)!)} ticket${s(reste(v)!)} restant${s(reste(v)!)} sur ${nombre(v.nbTickets!)}` : ''}</p><b>${v.tireeLe ? `${nombre(v.participants)} participant${s(v.participants)}` : reste(v) === 0 ? 'Complet' : `${nombre(v.prix!)}\u00a0$ le ticket`}</b></li>`).join('')}</ul>`;
  return html.replace(PLACE, () => `<div class="tombolas" id="tombolas-liste">${contenu}</div>`).replace(/ data-si-tombolas hidden/g, '');
}
// l'attribut est déjà échappé dans la page : ticketHtml échappe à son tour
const decoder = (v: string) => v.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
