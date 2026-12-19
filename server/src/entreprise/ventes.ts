// ENTREPRISE — ventes en run : produits, objectifs, ventes ajoutées à la main (page Quota) et les droits dessus. La
// réception du bot et le classement restent dans run.ts. Toute écriture prend le verrou de sa semaine (verrou-semaine.ts).
import { Prisma } from '../generated/prisma/client.js';
import type { Compte } from '../generated/prisma/client.js';
import { prisma } from '../socle/db.js';
import { auDessusDe, estAdmin } from '../socle/droits.js';
import { definirReglage, reglage } from '../socle/reglages.js';
import { moduleActif } from './modules.js';
import { Refus } from './refus.js';
import { nommerFiches, refFiche } from './prime-recrutement.js';
import { nomComplet } from './rh.js';
import { normaliser } from './services-duty.js';
import { debutSemaineParis, finSemaineParis, instantParis, jourParis, jourValide, versDate } from './texte.js';
import { exigerSemainesOuvertes, verrouSemaine } from './verrou-semaine.js';

// ce qui compte dans un quota, une prime, un classement et la DOT : ni supprimé, ni « hors quota »
export const runsComptes = { supprimeeLe: null, horsQuota: false };

export const produitsRun = (db: Prisma.TransactionClient = prisma) => db.produitRun.findMany({ orderBy: { id: 'asc' } });
type Produit = Awaited<ReturnType<typeof produitsRun>>[number];
// un item en jeu = un produit du site, reconnu par son nom (majuscules et accents ignorés)
export const produitDeLItem = (produits: Produit[], item: string): Produit | undefined =>
  produits.find(p => !p.retire && normaliser(p.nom) === normaliser(item));
export const libelleVente = (produits: Produit[], v: { produitId: number | null; itemLabel: string }): string =>
  produits.find(p => p.id === v.produitId)?.nom ?? (v.itemLabel ? `« ${v.itemLabel} »` : 'Article non précisé');

// total et détail par produit d'un lot de ventes (déjà sans les supprimées) ; sans produit créé, pas de détail
export function resumeVentes(produits: Produit[], lot: { produitId: number | null; itemLabel: string; horsQuota: boolean; quantite: number }[]) {
  let unites = 0;
  const parNom = new Map<string, { nom: string; quantite: number; compte: boolean }>();
  for (const v of lot) {
    if (!v.horsQuota) unites += v.quantite;
    if (!produits.length) continue;
    const nom = libelleVente(produits, v), cle = `${v.horsQuota}|${nom}`;
    const x = parNom.get(cle) ?? { nom, quantite: 0, compte: !v.horsQuota };
    x.quantite += v.quantite; parNom.set(cle, x);
  }
  return { unites, produits: [...parNom.values()].sort((a, b) => Number(b.compte) - Number(a.compte) || b.quantite - a.quantite) };
}

// ---------- objectifs de toute l'équipe ----------
export type Objectif = 'run_objectif_hebdo' | 'facture_objectif_hebdo';
export const objectifEquipe = (cle: Objectif): number => {
  const n = Number(reglage(`site.${cle}`) ?? 0);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

// ---------- réglages ----------
export async function lireReglagesRun() {
  const [produits, sansProduit] = await Promise.all([
    produitsRun(),
    prisma.run.groupBy({ by: ['itemLabel'], where: { produitId: null, supprimeeLe: null, itemLabel: { not: '' } }, _count: { _all: true } }),
  ]);
  const nouveaux = new Map<string, { nom: string; ventes: number }>();
  for (const l of sansProduit) {
    if (produitDeLItem(produits, l.itemLabel)) continue;
    const x = nouveaux.get(normaliser(l.itemLabel)) ?? { nom: l.itemLabel, ventes: 0 };
    x.ventes += l._count._all; nouveaux.set(normaliser(l.itemLabel), x);
  }
  return {
    produits: produits.filter(p => !p.retire).map(({ retire, ...p }) => p),
    nouveaux: [...nouveaux.values()].sort((a, b) => b.ventes - a.ventes),
    objectifRun: objectifEquipe('run_objectif_hebdo'), objectifFacture: objectifEquipe('facture_objectif_hebdo'),
    facturation: moduleActif('facturation'),
  };
}

const objectifSaisi = (v: unknown, nom: string): number => {
  const n = v === '' || v === null || v === undefined ? 0 : Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw new Refus(`L’objectif de ${nom} est un nombre entier, ou vide.`);
  return n;
};

// Les réglages des produits prennent ce verrou seuls ; toute écriture d'une vente qui lit les produits le partage (avant
// son verrou de semaine) : aucune vente n'est classée d'après l'ancien réglage pendant qu'il change.
export const verrouProduits = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext('produits-run'))`;

// Aligne « hors quota » sur le réglage de chaque produit, sur les semaines ouvertes seulement (une semaine verrouillée
// par la DOT reste telle quelle). Seules les semaines à corriger sont verrouillées, toutes ensemble et dans l'ordre.
async function alignerHorsQuota(tx: Prisma.TransactionClient) {
  const aCorriger = await tx.$queryRaw<{ semaine: string }[]>`
    SELECT DISTINCT to_char(date_trunc('week', r.cree_le AT TIME ZONE 'Europe/Paris'), 'YYYY-MM-DD') AS semaine
    FROM runs r JOIN produits_run p ON p.id = r.produit_id
    WHERE NOT p.retire AND r.hors_quota = p.compte AND NOT EXISTS (
      SELECT 1 FROM compta_dot_declarations d WHERE d.semaine = date_trunc('week', r.cree_le AT TIME ZONE 'Europe/Paris')::date)`;
  const plages: Prisma.RunWhereInput[] = [];
  for (const s of aCorriger.map(l => l.semaine).sort()) {
    if (await verrouSemaine(tx, s)) continue;
    const debut = debutSemaineParis(s);
    plages.push({ creeLe: { gte: debut, lt: finSemaineParis(debut) } });
  }
  if (!plages.length) return;
  for (const p of (await produitsRun(tx)).filter(x => !x.retire)) {
    await tx.run.updateMany({ where: { produitId: p.id, horsQuota: p.compte, OR: plages }, data: { horsQuota: !p.compte } });
  }
}

export async function enregistrerReglagesRun(corps: Record<string, unknown>): Promise<void> {
  const liste = Array.isArray(corps.produits) && corps.produits.length <= 100 ? corps.produits as Record<string, unknown>[] : null;
  if (!liste) throw new Refus('Liste de produits invalide.');
  const saisis = liste.map(p => ({ id: Number(p?.id) || null, nom: String(p?.nom ?? '').trim(), compte: p?.compte !== false }));
  const cles = saisis.map(p => normaliser(p.nom));
  if (cles.some(c => !c)) throw new Refus('Écrivez le nom de l’item dans le jeu, ou supprimez le produit.');
  if (saisis.some(p => p.nom.length > 40)) throw new Refus('Un nom de produit fait 40 caractères au plus.');
  if (new Set(cles).size !== cles.length) throw new Refus('Deux produits portent le même nom.');
  const run = objectifSaisi(corps.objectifRun, 'run');
  const facture = moduleActif('facturation') ? objectifSaisi(corps.objectifFacture, 'facturation') : null;

  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('produits-run'))`;
    const avant = (await produitsRun(tx)).filter(p => !p.retire);
    for (const p of avant) if (!saisis.some(s => s.id === p.id)) await tx.produitRun.update({ where: { id: p.id }, data: { retire: true } });
    const retires = (await produitsRun(tx)).filter(p => p.retire);
    for (const s of saisis) {
      const data = { nom: s.nom, compte: s.compte };
      const ancien = avant.find(p => p.id === s.id);
      if (ancien) { await tx.produitRun.update({ where: { id: ancien.id }, data }); continue; }
      // un nom déjà retiré reprend son produit : ses ventes passées et les suivantes comptent pareil
      const memes = retires.filter(p => normaliser(p.nom) === normaliser(s.nom));
      const repris = memes.pop();
      if (!repris) { await tx.produitRun.create({ data }); continue; }
      await tx.produitRun.update({ where: { id: repris.id }, data: { ...data, retire: false } });
      if (memes.length) await tx.run.updateMany({ where: { produitId: { in: memes.map(p => p.id) } }, data: { produitId: repris.id } });
    }
    // les ventes déjà reçues sous ce nom rejoignent leur produit, libellé par libellé (jamais l'historique chargé)
    const produits = await produitsRun(tx);
    const libelles = new Map<number, string[]>();
    for (const { itemLabel } of await tx.run.groupBy({ by: ['itemLabel'], where: { produitId: null, itemLabel: { not: '' } } })) {
      const p = produitDeLItem(produits, itemLabel);
      if (p) libelles.set(p.id, [...(libelles.get(p.id) ?? []), itemLabel]);
    }
    for (const [id, noms] of libelles) await tx.run.updateMany({ where: { produitId: null, itemLabel: { in: noms } }, data: { produitId: id } });
    await alignerHorsQuota(tx);
  }, { timeout: 30_000 });
  await definirReglage('site.run_objectif_hebdo', String(run));
  if (facture !== null) await definirReglage('site.facture_objectif_hebdo', String(facture));
}

// ---------- droits sur les ventes : ceux de la fiche employé ----------
export type Droit = 'oui' | 'soi' | 'grade' | 'relier';
// pas pour soi, sauf les Administrateurs ; jamais un grade égal ou supérieur, sauf le propriétaire du site
export function droitSurVentes(acteur: Compte, fiche: { discordId: string | null; gradeCle: string }): Droit {
  if (acteur.proprietaire) return 'oui';
  if (fiche.discordId && fiche.discordId === acteur.discordId) return estAdmin(acteur) ? 'oui' : 'soi';
  // sans ID Discord, rien ne dit si la fiche est celle de l'acteur
  if (!fiche.discordId && !estAdmin(acteur)) return 'relier';
  return auDessusDe(acteur, fiche.gradeCle) ? 'oui' : 'grade';
}
const REFUS_DROIT: Record<Exclude<Droit, 'oui'>, [string, number]> = {
  soi: ['Vos propres ventes : une personne d’un grade supérieur doit les corriger.', 403],
  grade: ['Cet employé a un grade égal ou supérieur au vôtre.', 403],
  relier: ['Reliez d’abord la fiche à son compte Discord.', 409],
};
function exigerDroit(acteur: Compte, fiche: { discordId: string | null; gradeCle: string }) {
  const d = droitSurVentes(acteur, fiche);
  if (d !== 'oui') throw new Refus(...REFUS_DROIT[d]);
}

// ---------- journal ----------
type Entree = { le: string; action: string; par: string; compteId: number | null; detail: string };
export const journalDe = (v: { journal: Prisma.JsonValue }): Entree[] => (Array.isArray(v.journal) ? v.journal as unknown as Entree[] : []);
const trace = (acteur: Compte, action: string, detail = ''): Entree => ({ le: new Date().toISOString(), action, par: acteur.nom || acteur.pseudo, compteId: acteur.id, detail });
const ajoutJournal = (v: { journal: Prisma.JsonValue }, e: Entree) => [...journalDe(v), e] as unknown as Prisma.InputJsonValue;

// dans le détail du journal, une fiche est un numéro (nommé à la lecture)
const vendeur = (employeId: number | null) => (employeId ? refFiche(employeId) : 'Vendeur non reconnu');

// vendeur non reconnu par le bot (ou attribué à la main) : seule chose qui se choisit sur une vente du jeu
export const attribuable = (v: { manuelle: boolean; employeId: number | null; journal: Prisma.JsonValue }): boolean =>
  !v.manuelle && (v.employeId === null || journalDe(v).some(e => e.action === 'attribuée'));

// ---------- saisie ----------
const MESSAGE_FIGEE = 'La déclaration de cette semaine est validée : ses ventes ne changent plus.';

function lireJour(v: unknown): string {
  if (!jourValide(v) || v > jourParis() || v < '2020-01-01') throw new Refus('Choisissez une date passée, ou celle d’aujourd’hui.');
  return v;
}
// une vente d'aujourd'hui prend l'heure qu'il est ; une autre, midi (le jour de Paris ne bouge pas)
const instantVente = (jour: string): Date => (jour === jourParis() ? new Date() : instantParis(jour, '12:00'));

function lireQuantite(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 1_000_000) throw new Refus('Indiquez une quantité : un nombre entier, au moins 1.');
  return n;
}
function lireMotif(v: unknown): string {
  const m = String(v ?? '').trim();
  if (!m) throw new Refus('Dites en quelques mots pourquoi cette vente est ajoutée à la main.');
  if (m.length > 200) throw new Refus('Le motif fait 200 caractères au plus.');
  return m;
}
async function ficheActive(db: Prisma.TransactionClient, id: unknown) {
  const fiche = Number.isInteger(Number(id)) && Number(id) > 0 ? await db.employe.findFirst({ where: { id: Number(id), statut: 'actif' } }) : null;
  if (!fiche) throw new Refus('Choisissez un employé.');
  return fiche;
}
// le produit est exigé dès qu'il en existe ; celui qu'une vente a déjà peut être gardé, même retiré depuis
function produitChoisi(produits: Produit[], id: unknown, actuel?: number | null): Produit | null {
  const n = id === null || id === undefined || id === '' ? null : Number(id);
  if (n === actuel) return produits.find(p => p.id === n) ?? null;
  const p = produits.find(x => x.id === n && !x.retire);
  if (p) return p;
  if (produits.some(x => !x.retire)) throw new Refus('Choisissez un produit.');
  return null;
}

export async function ajouterVente(acteur: Compte, c: Record<string, unknown>): Promise<void> {
  const cle = String(c.cle ?? '');
  if (!/^[\w-]{8,60}$/.test(cle)) throw new Refus('Envoi invalide : rechargez la page.');
  const quantite = lireQuantite(c.quantite), jour = lireJour(c.jour), motif = lireMotif(c.motif), creeLe = instantVente(jour);
  await prisma.$transaction(async tx => {
    await verrouProduits(tx);
    await exigerSemainesOuvertes(tx, [creeLe], MESSAGE_FIGEE);
    const deja = await tx.run.findUnique({ where: { cleSaisie: cle } });
    if (deja) {
      // même clé, même contenu : double envoi. Contenu corrigé après une réponse perdue : le dire, pas « ajoutée »
      if (deja.employeId === Number(c.employeId) && deja.quantite === quantite && jourParis(deja.creeLe) === jour
        && deja.motif === motif && deja.produitId === (Number(c.produitId) || null)) return;
      throw new Refus(`Cette vente est déjà enregistrée, avec ${deja.quantite} unité${deja.quantite > 1 ? 's' : ''} le ${jourParis(deja.creeLe).split('-').reverse().join('/')} : ouvrez-la pour la corriger.`, 409);
    }
    const fiche = await ficheActive(tx, c.employeId);
    exigerDroit(acteur, fiche);
    const p = produitChoisi(await produitsRun(tx), c.produitId);
    await tx.run.create({ data: {
      cleSaisie: cle, manuelle: true, motif, creeLe, quantite, employeId: fiche.id,
      vendeurNom: nomComplet(fiche).slice(0, 120), vendeurDiscordId: fiche.discordId,
      produitId: p?.id ?? null, itemLabel: p?.nom ?? '', horsQuota: p ? !p.compte : false,
      journal: [trace(acteur, 'ajoutée')] as unknown as Prisma.InputJsonValue,
    } });
  }, { timeout: 30_000 });   // peut attendre un enregistrement des produits
}

// une vente sous le verrou : deux corrections simultanées se suivent, et chacune relit la ligne
async function surVente(id: number, f: (tx: Prisma.TransactionClient, v: NonNullable<Awaited<ReturnType<typeof prisma.run.findUnique>>>) => Promise<void>) {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'vente:' + id}))`;
    const v = await tx.run.findUnique({ where: { id } });
    if (!v) throw new Refus('Vente introuvable.', 404);
    await f(tx, v);
  }, { timeout: 30_000 });
}
async function exigerDroitSurVente(tx: Prisma.TransactionClient, acteur: Compte, employeId: number | null) {
  if (employeId === null) return;
  const fiche = await tx.employe.findUnique({ where: { id: employeId } });
  if (fiche) exigerDroit(acteur, fiche);
}

export async function modifierVente(acteur: Compte, id: number, c: Record<string, unknown>): Promise<void> {
  await surVente(id, async (tx, v) => {
    if (v.supprimeeLe) throw new Refus('Cette vente est supprimée : rétablissez-la d’abord.', 409);
    await verrouProduits(tx);
    const produits = await produitsRun(tx);
    await exigerDroitSurVente(tx, acteur, v.employeId);

    if (!v.manuelle) {
      if (!attribuable(v)) throw new Refus('Cette vente vient du jeu : elle ne se modifie pas.', 409);
      await exigerSemainesOuvertes(tx, [v.creeLe], MESSAGE_FIGEE);
      const fiche = await ficheActive(tx, c.employeId);
      if (fiche.id === v.employeId) return;
      exigerDroit(acteur, fiche);
      await tx.run.update({ where: { id }, data: { employeId: fiche.id, journal: ajoutJournal(v, trace(acteur, 'attribuée', `${vendeur(v.employeId)} → ${refFiche(fiche.id)}`)) } });
      return;
    }

    const quantite = lireQuantite(c.quantite), jour = lireJour(c.jour), motif = lireMotif(c.motif);
    const creeLe = jour === jourParis(v.creeLe) ? v.creeLe : instantVente(jour);
    await exigerSemainesOuvertes(tx, [v.creeLe, creeLe], MESSAGE_FIGEE);
    const fiche = await ficheActive(tx, c.employeId);
    exigerDroit(acteur, fiche);
    const p = produitChoisi(produits, c.produitId, v.produitId);
    const produitId = p?.id ?? null;
    const jours = (d: Date) => jourParis(d).split('-').reverse().slice(0, 2).join('/');
    const changes = [
      v.employeId !== fiche.id && `${vendeur(v.employeId)} → ${refFiche(fiche.id)}`,
      v.produitId !== produitId && `${libelleVente(produits, v)} → ${libelleVente(produits, { produitId, itemLabel: p?.nom ?? '' })}`,
      v.quantite !== quantite && `${v.quantite} → ${quantite}`,
      jours(v.creeLe) !== jours(creeLe) && `${jours(v.creeLe)} → ${jours(creeLe)}`,
      v.motif !== motif && 'motif changé',
    ].filter(Boolean).join(', ');
    if (!changes) return;
    await tx.run.update({ where: { id }, data: {
      employeId: fiche.id, vendeurNom: nomComplet(fiche).slice(0, 120), vendeurDiscordId: fiche.discordId, quantite, creeLe, motif,
      ...(v.produitId !== produitId ? { produitId, itemLabel: p?.nom ?? '', horsQuota: p ? !p.compte : false } : {}),
      journal: ajoutJournal(v, trace(acteur, 'modifiée', changes)),
    } });
  });
}

export async function supprimerVente(acteur: Compte, id: number, supprimer: boolean): Promise<void> {
  await surVente(id, async (tx, v) => {
    if (!v.manuelle) throw new Refus('Cette vente vient du jeu : elle ne se supprime pas.', 409);
    if (!!v.supprimeeLe === supprimer) return;
    await exigerSemainesOuvertes(tx, [v.creeLe], MESSAGE_FIGEE);
    await exigerDroitSurVente(tx, acteur, v.employeId);
    await tx.run.update({ where: { id }, data: { supprimeeLe: supprimer ? new Date() : null, journal: ajoutJournal(v, trace(acteur, supprimer ? 'supprimée' : 'rétablie')) } });
  });
}

// ---------- les ventes d'une personne (ou du vendeur non reconnu) sur une semaine ----------
export async function detailVentes(acteur: Compte, peutGerer: boolean, lundi: string, employeId: number | null) {
  const debut = debutSemaineParis(lundi);
  const [produits, ventes, fiche, declaration] = await Promise.all([
    produitsRun(),
    prisma.run.findMany({ where: { employeId, creeLe: { gte: debut, lt: finSemaineParis(debut) } }, orderBy: [{ creeLe: 'desc' }, { id: 'desc' }], take: 1000 }),
    employeId ? prisma.employe.findUnique({ where: { id: employeId } }) : null,
    prisma.declarationDot.findUnique({ where: { semaine: versDate(lundi) }, select: { semaine: true } }),
  ]);
  const figee = !!declaration;
  const nommer = await nommerFiches(ventes.flatMap(v => journalDe(v).map(e => e.detail)));
  const droit: Droit | 'lecture' = !peutGerer ? 'lecture' : fiche ? droitSurVentes(acteur, fiche) : 'oui';
  return {
    figee, droit,
    ventes: ventes.map(v => ({
      id: v.id, quantite: v.quantite, produitId: v.produitId, produit: libelleVente(produits, v), employeId: v.employeId,
      instant: v.creeLe.toISOString(), jour: jourParis(v.creeLe), manuelle: v.manuelle, supprimee: !!v.supprimeeLe, motif: v.motif,
      attribuable: attribuable(v), recu: v.manuelle ? null : { item: v.itemLabel, vendeur: v.vendeurNom },
      journal: journalDe(v).map(({ le, action, par, detail }) => ({ le, action, par, detail: nommer(detail) })),
    })),
  };
}

// compte supprimé : ses corrections restent, sans son nom
export async function anonymiserJournalVentes(tx: Prisma.TransactionClient, compteId: number): Promise<void> {
  await tx.$executeRaw`UPDATE runs SET journal = (SELECT jsonb_agg(CASE WHEN e->>'compteId' = ${String(compteId)} THEN e || '{"par":"","compteId":null}'::jsonb ELSE e END ORDER BY n)
    FROM jsonb_array_elements(journal) WITH ORDINALITY AS t(e, n)) WHERE journal @> ${JSON.stringify([{ compteId }])}::jsonb`;
}
