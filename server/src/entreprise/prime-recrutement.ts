// ENTREPRISE — prime de recrutement : un montant fixe au recruteur pour chaque fiche créée par une candidature acceptée
// (site ou bot). Montant réglé dans Paie (0 par défaut : rien n'est enregistré) et figé sur l'embauche. Payée avec la semaine
// de la DOT, à part du salaire et de la prime, comme la commission. Une semaine validée ne change jamais : une correction paie
// le bon recruteur dans la première semaine ouverte, et le trop-versé est signalé, jamais retenu.
// Ne pas importer dot.ts ni rh.ts : les deux importent ce fichier.
import { Prisma, type Compte } from '../generated/prisma/client.js';
import { prisma } from '../socle/db.js';
import { auDessusDe, gradeDe } from '../socle/droits.js';
import { reglage } from '../socle/reglages.js';
import { moduleActif } from '../socle/site.js';
import { Refus } from './refus.js';
import { debutSemaineParis, finSemaineParis, versDate, versJour } from './texte.js';
import { semaineDe, verrouSemaine } from './verrou-semaine.js';

export const CLE_PRIME_RECRUTEMENT = 'recrutement.prime';
export const PRIME_MAX = 1_000_000;
// sans la DOT, aucune paie n'est calculée : rien à enregistrer
export const primeRecrutement = (): number => moduleActif('dot') ? Number(reglage(CLE_PRIME_RECRUTEMENT) ?? 0) || 0 : 0;

export function lireMontant(v: unknown): number {
  const n = v === '' || v === null ? NaN : Number(v);
  if (!Number.isInteger(n) || n < 0 || n > PRIME_MAX) throw new Refus(`La prime de recrutement doit être un nombre entier entre 0 et ${PRIME_MAX.toLocaleString('fr-FR')} $.`);
  return n;
}

const nomFiche = (e: { prenom: string; nom: string; idUnique: string }) => `${e.prenom} ${e.nom}`.trim() || e.idUnique;
const dollars = (n: number) => `${n.toLocaleString('fr-FR')} $`;
export type Ligne = { employeId: number; montant: number };

// Les traces qui survivent à une fiche (historique d'une autre, journal d'une vente) la désignent par son numéro, le nom
// n'est mis qu'à la lecture : une fiche supprimée ne laisse rien d'identifiant (rh.ts, supprimerFiche).
export const refFiche = (id: number) => `⟦fiche:${id}⟧`;
const REF_FICHE = /⟦fiche:(\d+)⟧/g;
export async function nommerFiches(textes: string[]): Promise<(texte: string) => string> {
  const noms = await nomsDesFiches([...new Set(textes.flatMap(t => [...t.matchAll(REF_FICHE)].map(m => Number(m[1]))))]);
  return texte => texte.replace(REF_FICHE, (_, id) => noms.get(Number(id)) ?? 'Fiche supprimée');
}

// ---------- qui peut être désigné ----------

// Fiches actives d'un grade sous celui de l'acteur (toutes pour le propriétaire). `avecSoi` : à l'acceptation seulement, la
// personne qui accepte est proposée ; corriger ensuite en sa faveur passe par un supérieur.
export async function recruteursPossibles(acteur: Compte, avecSoi: boolean) {
  const fiches = await prisma.employe.findMany({ where: { statut: 'actif' }, select: { id: true, prenom: true, nom: true, idUnique: true, gradeCle: true, discordId: true }, orderBy: [{ prenom: 'asc' }, { nom: 'asc' }] });
  const soi = (f: { discordId: string | null }) => !!f.discordId && f.discordId === acteur.discordId;
  return fiches
    // sans ID Discord, rien ne dit que la fiche n'est pas la sienne
    .filter(f => acteur.proprietaire || (soi(f) ? avecSoi : !!f.discordId && auDessusDe(acteur, f.gradeCle)))
    .map(f => ({ id: f.id, nom: nomFiche(f), grade: gradeDe(f.gradeCle)?.libelle ?? f.gradeCle, moi: soi(f) }));
}

export async function verifierRecruteur(acteur: Compte, id: unknown, avecSoi: boolean): Promise<number> {
  const choisi = (await recruteursPossibles(acteur, avecSoi)).find(f => f.id === id);
  if (!choisi) throw new Refus('Ce recruteur ne peut pas être choisi : une fiche active d’un grade sous le vôtre, reliée à un compte Discord. Rechargez la page.', 409);
  return choisi.id;
}

// ---------- à l'embauche ----------

async function premiereOuverte(tx: Prisma.TransactionClient, iso: string): Promise<string> {
  while (await verrouSemaine(tx, iso)) iso = semaineDe(finSemaineParis(debutSemaineParis(iso)));
  return iso;
}

/** Dans la transaction qui crée la fiche. Sans montant réglé, rien n'est gardé : activer la prime ne paie jamais le passé. */
export async function enregistrerEmbauche(tx: Prisma.TransactionClient, employeId: number, recruteurId: number | null, auteur: string, compteId?: number): Promise<void> {
  const montant = primeRecrutement();
  if (!montant) return;
  const maintenant = new Date();
  await tx.primeRecrutement.create({ data: { employeId, recruteurId, montant, embaucheLe: maintenant, semaine: versDate(await premiereOuverte(tx, semaineDe(maintenant))) } });
  await tracer(tx, employeId, auteur, recruteurId !== null ? `Recruteur : ${refFiche(recruteurId)}, prime de ${dollars(montant)}` : `Embauche sans recruteur : prime de ${dollars(montant)} à attribuer`, compteId);
}

const tracer = (tx: Prisma.TransactionClient, employeId: number, auteur: string, texte: string, compteId?: number) =>
  tx.historiqueEmploye.create({ data: { employeId, auteur: auteur.slice(0, 100), compteId: compteId ?? null, type: 'recrutement', texte: texte.slice(0, 300) } });

// attribution et bot se suivent sur une même embauche : chacun lit après l'écriture de l'autre
const verrouRecrutement = (tx: Prisma.TransactionClient, employeId: number) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'recrutement:' + employeId}))`;

/** Recruteur annoncé par le bot après coup : complète une embauche sans recruteur, ne remplace jamais, et ne revient pas sur une décision des RH. */
export async function completerDepuisBot(employeId: number, discordId: string): Promise<void> {
  if (!discordId) return;
  const r = await prisma.employe.findFirst({ where: { discordId, statut: 'actif', id: { not: employeId } }, select: { id: true } });
  if (!r) return;
  await prisma.$transaction(async tx => {
    await verrouRecrutement(tx, employeId);
    const p = await tx.primeRecrutement.findUnique({ where: { employeId } });
    if (!p || p.recruteurId !== null || p.sansPrime || p.corrigeLe) return;
    await appliquer(tx, p, r.id, false, '', 'Bot Discord');
  });
}
export const ficheActiveDe = async (discordId: string): Promise<number | null> =>
  discordId ? (await prisma.employe.findFirst({ where: { discordId, statut: 'actif' }, select: { id: true } }))?.id ?? null : null;

// ---------- attribution et correction ----------

type Prime = Prisma.PrimeRecrutementGetPayload<object>;
type AgentFige = { employeId: number; nom: string; recrutements?: Ligne[] };
const declarationsDepuis = (db: Prisma.TransactionClient, embaucheLe: Date) =>
  db.declarationDot.findMany({ where: { semaine: { gte: versDate(semaineDe(embaucheLe)) } }, orderBy: { semaine: 'asc' }, select: { semaine: true, salaries: true } });
/** Ce que les déclarations figées ont réellement versé pour cette embauche (rien avant sa semaine). */
function versements(figees: Awaited<ReturnType<typeof declarationsDepuis>>, p: Pick<Prime, 'employeId' | 'embaucheLe'>) {
  const depuis = semaineDe(p.embaucheLe);
  return figees.filter(d => versJour(d.semaine) >= depuis).flatMap(d => ((d.salaries as { agents?: AgentFige[] }).agents ?? []).flatMap(a => (a.recrutements ?? [])
    .filter(l => l.employeId === p.employeId).map(l => ({ recruteurId: a.employeId, nom: a.nom, montant: l.montant, semaine: versJour(d.semaine) }))));
}

// semaine où compte l'attribution : celle qui a déjà payé ce recruteur (jamais deux fois), sinon celle de l'embauche tant
// qu'elle est ouverte, sinon la première ouverte. Pure (testée).
export const semaineRetenue = (actuelle: string, actuelleFigee: boolean, dejaVersee: string | null, ouverte: string): string =>
  dejaVersee ?? (actuelleFigee ? ouverte : actuelle);

// Trop-versé : un paiement figé (recruteur, semaine payée) et la semaine de la correction qui l'a fait naître. Sans nom ni
// montant : la déclaration figée les porte.
export type TropVerse = { recruteurId: number; payee: string; signalee: string; dejaSignalee?: string };
const memeVersement = (t: TropVerse, v: { recruteurId: number; semaine: string }) => t.recruteurId === v.recruteurId && t.payee === v.semaine;
/** Traces après une correction. Un versement garde sa date, sauf si la personne payée était redevenue le recruteur (`ancien`) :
 * la ligne était masquée, elle est signalée de nouveau cette semaine avec la date du premier signalement. Pure (testée). */
export const noterTropVerses = (traces: TropVerse[], verses: { recruteurId: number; semaine: string }[], recruteurId: number | null, signalee: string, ancien: number | null = null): TropVerse[] =>
  verses.reduce((liste, v) => {
    if (v.recruteurId === recruteurId) return liste;
    const t = liste.find(x => memeVersement(x, v));
    if (!t) return [...liste, { recruteurId: v.recruteurId, payee: v.semaine, signalee }];
    if (v.recruteurId !== ancien || t.signalee === signalee) return liste;
    return liste.map(x => x === t ? { ...t, signalee, dejaSignalee: t.dejaSignalee ?? t.signalee } : x);
  }, traces);

async function appliquer(tx: Prisma.TransactionClient, p: Prime, recruteurId: number | null, sansPrime: boolean, motif: string, auteur: string, compteId?: number) {
  const actuelle = versJour(p.semaine);
  const figee = await verrouSemaine(tx, actuelle);
  const verses = versements(await declarationsDepuis(tx, p.embaucheLe), p);
  const deja = verses.find(v => v.recruteurId === recruteurId)?.semaine ?? null;
  // sans recruteur, rien à payer : la semaine reste celle connue
  const semaine = recruteurId === null ? actuelle : semaineRetenue(actuelle, figee, deja, figee && !deja ? await premiereOuverte(tx, semaineDe(new Date())) : actuelle);
  await tx.primeRecrutement.update({ where: { id: p.id }, data: { recruteurId, sansPrime, motif, semaine: versDate(semaine), corrigeLe: new Date(), tropVerses: noterTropVerses(p.tropVerses as TropVerse[], verses, recruteurId, semaineDe(new Date()), p.recruteurId) } });
  await tracer(tx, p.employeId, auteur, `${recruteurId !== null ? `Recruteur : ${refFiche(recruteurId)}, prime de ${dollars(p.montant)}` : sansPrime ? 'Sans prime de recrutement' : 'Recruteur retiré, à attribuer'}${motif ? `. Motif : ${motif}` : ''}`, compteId);
}

export async function attribuer(acteur: Compte, employeId: number, choix: { recruteurId: number | null; sansPrime: boolean; motif: string }): Promise<void> {
  const recruteurId = choix.sansPrime || choix.recruteurId === null ? null : await verifierRecruteur(acteur, choix.recruteurId, false);
  if (recruteurId === employeId) throw new Refus('La recrue ne peut pas être son propre recruteur.', 409);
  await prisma.$transaction(async tx => {
    await verrouRecrutement(tx, employeId);
    const p = await tx.primeRecrutement.findUnique({ where: { employeId } });
    if (!p) throw new Refus('Cette fiche ne vient pas d’une embauche à prime.', 404);
    if (p.recruteurId === recruteurId && p.sansPrime === choix.sansPrime) return;
    // retirer sa prime à quelqu'un : mêmes droits que pour la donner (y renoncer soi-même reste permis)
    if (p.recruteurId !== null && !acteur.proprietaire) {
      const ancien = await tx.employe.findUnique({ where: { id: p.recruteurId }, select: { gradeCle: true, discordId: true } });
      if (ancien && ancien.discordId !== acteur.discordId && !auDessusDe(acteur, ancien.gradeCle)) throw new Refus('Le recruteur actuel est d’un grade égal ou supérieur au vôtre.', 403);
    }
    if (!choix.motif && (choix.sansPrime || p.recruteurId !== null)) throw new Refus('Indiquez un motif.');
    await appliquer(tx, p, recruteurId, choix.sansPrime, choix.motif, acteur.nom || acteur.pseudo, acteur.id);
  });
}

export async function primeDe(employeId: number) {
  const p = await prisma.primeRecrutement.findUnique({ where: { employeId } });
  if (!p) return null;
  const semaine = versJour(p.semaine);
  const r = p.recruteurId === null ? null : await prisma.employe.findUnique({ where: { id: p.recruteurId }, select: { prenom: true, nom: true, idUnique: true } });
  return {
    montant: p.montant, semaine, sansPrime: p.sansPrime, motif: p.motif, recruteurId: p.recruteurId, recruteurNom: r ? nomFiche(r) : null,
    verrouillee: !!await prisma.declarationDot.findUnique({ where: { semaine: p.semaine }, select: { semaine: true } }),
  };
}

// ---------- paie ----------

export const sansRecruteur = async (): Promise<number[]> =>
  (await prisma.primeRecrutement.findMany({ where: { recruteurId: null, sansPrime: false }, select: { employeId: true } })).map(p => p.employeId);
export const sansRecruteurSemaine = (iso: string) => prisma.primeRecrutement.count({ where: { semaine: versDate(iso), recruteurId: null, sansPrime: false } });

/** Primes dues pour la semaine AAAA-MM-JJ, par fiche du recruteur. */
export async function recrutementsSemaine(iso: string, db: Prisma.TransactionClient = prisma): Promise<Map<number, Ligne[]>> {
  const primes = await db.primeRecrutement.findMany({ where: { semaine: versDate(iso), recruteurId: { not: null }, sansPrime: false }, orderBy: { id: 'asc' } });
  const parFiche = new Map<number, Ligne[]>();
  for (const p of primes) parFiche.set(p.recruteurId!, [...parFiche.get(p.recruteurId!) ?? [], { employeId: p.employeId, montant: p.montant }]);
  return parFiche;
}

export type RegularisationRecrutement = { recrueId: number; recrue: string; nom: string; montant: number; semaine: string; dejaSignalee?: string };
/** Trop-versés nés d'une correction faite pendant cette semaine : à récupérer hors paie. Masqué tant que la personne payée est de nouveau le recruteur. */
export async function regularisationsRecrutement(iso: string): Promise<RegularisationRecrutement[]> {
  const debut = debutSemaineParis(iso);
  const corrigees = await prisma.primeRecrutement.findMany({ where: { corrigeLe: { gte: debut } }, orderBy: { id: 'asc' } });
  if (!corrigees.length) return [];
  // les déclarations et les fiches sont lues une fois pour toutes les corrections, pas une fois par prime
  const figees = await declarationsDepuis(prisma, new Date(Math.min(...corrigees.map(p => p.embaucheLe.getTime()))));
  // corrigeLe (dernière correction) ne sert qu'à écarter les lignes sans trace possible cette semaine
  const trop = corrigees.flatMap(p => versements(figees, p)
    .flatMap(v => {
      const t = v.recruteurId === p.recruteurId ? undefined : (p.tropVerses as TropVerse[]).find(t => t.signalee === iso && memeVersement(t, v));
      return t ? [{ ...v, recrueId: p.employeId, dejaSignalee: t.dejaSignalee }] : [];
    }));
  const noms = await nomsDesFiches([...new Set(trop.map(v => v.recrueId))]);
  return trop.map(({ recrueId, nom, montant, semaine, dejaSignalee }) => ({ recrueId, recrue: noms.get(recrueId) ?? 'Fiche supprimée', nom, montant, semaine, dejaSignalee }));
}

export async function nomsDesFiches(ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  return new Map((await prisma.employe.findMany({ where: { id: { in: ids } }, select: { id: true, prenom: true, nom: true, idUnique: true } })).map(e => [e.id, nomFiche(e)]));
}
