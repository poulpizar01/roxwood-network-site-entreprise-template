// ENTREPRISE — module « stock » : quantités, accès aux coffres, objets et inventaires. Réception des logs : stock-reception.ts.
// Une quantité n'est jamais enregistrée : elle se recalcule depuis l'historique (stock_mouvements), dernier inventaire + dépôts
// − retraits faits APRÈS lui d'après leur heure. L'ordre d'arrivée ne compte donc pas. Jamais inventorié : quantité inconnue (null).
// Accès : un coffre sans nom, ou réservé à d'autres grades, n'existe pas pour le compte (liste, totaux, historique, alertes).
import { Prisma } from '../generated/prisma/client.js';
import type { Compte } from '../generated/prisma/client.js';
import { prisma } from '../socle/db.js';
import { effectivesSelon, estAdmin, gradeDe, peut, tousLesGrades, CLES_PERMISSIONS } from '../socle/droits.js';
import { entier, text } from '../socle/http.js';
import { salonsDiscord } from '../socle/salons-discord.js';
import { Refus } from './refus.js';
import { normaliserObjet, stockModifie, verrouStock, versionStock } from './stock-reception.js';
import { normaliserTexte } from './texte.js';

type Tx = Prisma.TransactionClient;
export const DELAI_MANQUANT_MS = 3600_000;   // le bot renvoie un log en échec : on n'alerte qu'après une heure
const QUANTITE_MAX = 1e12, LIGNES_MAX = 1000;

// ---- accès ----
type Acces = { reserve: boolean; grades: string[] };
export const voitCoffre = (c: Compte, k: Acces): boolean => estAdmin(c) || (peut(c, 'stock-voir') && (!k.reserve || (!!c.gradeCle && k.grades.includes(c.gradeCle))));
async function coffresVisibles(c: Compte, tx: Tx = prisma) {
  const tous = await tx.coffreStock.findMany({ orderBy: { id: 'asc' } });
  const visibles = tous.filter(k => k.nom && voitCoffre(c, k));
  return { visibles, partiel: visibles.length < tous.length };
}
async function coffreVisible(c: Compte, id: number, tx: Tx = prisma) {
  const k = await tx.coffreStock.findUnique({ where: { id } });
  if (!k?.nom || !voitCoffre(c, k)) throw new Refus('Coffre introuvable.', 404);
  return k;
}

// ---- calcul ----
type Ligne = { coffre: number; objet: number; inv: number | null; invLe: Date | null; dep: number; ret: number; dernier: Date | null; premierSens: string | null };
const calculer = (tx: Tx, coffres: number[] | null): Promise<Ligne[]> => tx.$queryRaw<Ligne[]>`
  WITH inv AS (
    SELECT DISTINCT ON (coffre_id, objet_id) coffre_id, objet_id, date, quantite FROM stock_mouvements
    WHERE sens = 'inventaire' AND (${coffres}::int[] IS NULL OR coffre_id = ANY(${coffres}::int[])) ORDER BY coffre_id, objet_id, date DESC, id DESC)
  SELECT m.coffre_id AS coffre, m.objet_id AS objet, i.quantite::float8 AS inv, i.date AS "invLe",
    COALESCE(SUM(m.quantite) FILTER (WHERE m.sens = 'entree' AND (i.date IS NULL OR m.date > i.date)), 0)::float8 AS dep,
    COALESCE(SUM(m.quantite) FILTER (WHERE m.sens = 'sortie' AND (i.date IS NULL OR m.date > i.date)), 0)::float8 AS ret,
    MAX(m.date) FILTER (WHERE m.sens <> 'inventaire') AS dernier,
    (ARRAY_AGG(m.sens ORDER BY m.date, m.id) FILTER (WHERE m.sens <> 'inventaire'))[1] AS "premierSens"
  FROM stock_mouvements m LEFT JOIN inv i ON i.coffre_id = m.coffre_id AND i.objet_id = m.objet_id
  WHERE (${coffres}::int[] IS NULL OR m.coffre_id = ANY(${coffres}::int[])) AND m.objet_id IS NOT NULL
  GROUP BY 1, 2, 3, 4 HAVING NOT BOOL_AND(m.interne)`;

// Le calcul agrège tout l'historique : hors transaction, celui de TOUS les coffres est gardé en mémoire jusqu'à la prochaine
// écriture ; le filtre par coffre visible se fait après, à chaque appel. Dans une transaction : toujours la base.
// La durée limite rattrape une écriture faite hors du site (restauration, correction à la main).
const CACHE_MS = 5 * 60_000;
let cache: { version: number; le: number; l: Promise<Ligne[]> } | null = null;
async function lignes(tx: Tx, coffres: number[]): Promise<Ligne[]> {
  if (tx !== prisma) return calculer(tx, coffres);
  if (cache?.version !== versionStock || Date.now() - cache.le > CACHE_MS) {
    const c = cache = { version: versionStock, le: Date.now(), l: calculer(prisma, null) };
    c.l.catch(() => { if (cache === c) cache = null; });
  }
  const voulus = new Set(coffres);
  return (await cache.l).filter(x => voulus.has(x.coffre));
}

export type Case = { inv: number | null; dep: number; ret: number; invLe: Date | null; dernier: Date | null };
const plusVieux = (a: Date | null, b: Date | null) => (a && b ? (a < b ? a : b) : null);
const plusRecent = (a: Date | null, b: Date | null) => (a && b ? (a > b ? a : b) : a ?? b);
// objets regroupés : leurs quantités s'additionnent ; une seule inconnue, et le total l'est aussi
const ajouter = (a: Case | undefined, b: Case): Case => (!a ? b : {
  inv: a.inv === null || b.inv === null ? null : a.inv + b.inv, dep: a.dep + b.dep, ret: a.ret + b.ret,
  invLe: plusVieux(a.invLe, b.invLe), dernier: plusRecent(a.dernier, b.dernier),
});
type Objet = { id: number; nom: string; aVerifier: boolean; groupeId: number | null };
const principal = (o: Objet) => o.groupeId ?? o.id;

// contenu des coffres donnés : objet principal → coffre → case. Un objet absent de ces coffres n'y figure pas.
async function contenu(tx: Tx, coffres: number[]) {
  const [l, objets] = await Promise.all([lignes(tx, coffres), tx.objetStock.findMany({ select: { id: true, nom: true, aVerifier: true, groupeId: true } })]);
  const parId = new Map(objets.map(o => [o.id, o])), cases = new Map<number, Map<number, Case>>(), premier = new Map<number, Ligne>(), vus = new Set<number>();
  for (const { coffre, objet, premierSens: _, ...c } of l) {
    const id = principal(parId.get(objet)!), m = cases.get(id) ?? new Map<number, Case>();
    m.set(coffre, ajouter(m.get(coffre), c)); cases.set(id, m); vus.add(objet);
  }
  for (const x of l) { const p = premier.get(x.objet); if (x.dernier && (!p || x.dernier < p.dernier!)) premier.set(x.objet, x); }
  return { cases, parId, objets, premier, vus };
}

// trous à signaler, un par coffre : [de, a] encadre ce qui manque
type Alerte = { cause: string; de: Date; a: Date };
async function alertes(tx: Tx, coffres: number[], maintenant = Date.now()): Promise<Map<number, Alerte>> {
  const trous = await tx.trouStock.findMany({ where: { coffreId: { in: coffres }, regleLe: null, OR: [{ cause: 'incompris' }, { detecteLe: { lte: new Date(maintenant - DELAI_MANQUANT_MS) } }] } });
  const r = new Map<number, Alerte>();
  for (const t of trous) {
    const x = r.get(t.coffreId);
    r.set(t.coffreId, x ? { cause: x.cause === 'manquant' ? x.cause : t.cause, de: x.de < t.apresLe ? x.de : t.apresLe, a: x.a > t.avantLe ? x.a : t.avantLe } : { cause: t.cause, de: t.apresLe, a: t.avantLe });
  }
  return r;
}
const aRecompter = (c: Case, a: Alerte | undefined) => !!a && !(c.invLe && c.invLe > a.a);

// ---- page Stock ----
const libelles = (grades: string[]) => grades.map(g => gradeDe(g)?.libelle).filter(Boolean) as string[];
export async function etatStock(c: Compte) {
  const { visibles, partiel } = await coffresVisibles(c), ids = visibles.map(k => k.id);
  const [{ cases, parId, objets, premier, vus }, al, inventaires] = await Promise.all([contenu(prisma, ids), alertes(prisma, ids),
    prisma.mouvementStock.groupBy({ by: ['coffreId'], where: { sens: 'inventaire', coffreId: { in: ids } }, _max: { date: true } })]);
  const invLe = new Map(inventaires.map(i => [i.coffreId, i._max.date]));
  return {
    partiel,
    coffres: visibles.map(k => {
      const a = al.get(k.id), un = [...cases.values()].some(m => m.has(k.id) && aRecompter(m.get(k.id)!, a));   // plus rien à recompter : plus d'alerte
      return { id: k.id, nom: k.nom, grades: k.reserve ? libelles(k.grades) : null, inventaireLe: invLe.get(k.id) ?? null, alerte: un ? a : null };
    }),
    objets: [...cases].map(([id, m]) => {
      const o = parId.get(id)!, p = premier.get(id);
      return {
        id, nom: o.nom, neuf: o.aVerifier && p ? { coffre: p.coffre, sens: p.premierSens } : null,
        // les autres écritures regroupées ici, limitées à celles que ce compte voit
        groupes: objets.filter(x => x.groupeId === id && vus.has(x.id)).map(x => ({ id: x.id, nom: x.nom })),
        coffres: [...m].map(([k, x]) => ({ id: k, ...x, recompter: aRecompter(x, al.get(k)) })),
      };
    }),
  };
}

const TRIS: Record<string, string> = { date: 'm.date', action: 'm.sens', objet: 'lower(g.nom)', quantite: 'm.quantite', coffre: 'lower(k.nom)', employe: 'lower(m.personne)' };
const PAGE = 40;
export async function historiqueStock(c: Compte, q: Record<string, unknown>) {
  const { visibles } = await coffresVisibles(c), choisi = entier(q.coffre), ids = visibles.map(k => k.id).filter(id => !choisi || id === choisi);
  const objetId = entier(q.objet), sens = ['entree', 'sortie', 'inventaire'].find(s => s === q.action), r = normaliserTexte(text(q.q, 60));
  const filtres = [Prisma.sql`m.coffre_id = ANY(${ids})`, Prisma.sql`NOT m.interne`, Prisma.sql`m.objet_id IS NOT NULL`];
  if (sens) filtres.push(Prisma.sql`m.sens = ${sens}`);
  if (objetId) filtres.push(Prisma.sql`g.id = ${objetId}`);
  if (r) {   // sans casse ni accents, comme partout : comparé ici, la base n'a pas d'extension pour le faire
    const [objets, personnes] = await Promise.all([prisma.objetStock.findMany({ select: { id: true, nom: true } }), prisma.mouvementStock.findMany({ where: { coffreId: { in: ids } }, distinct: ['personne'], select: { personne: true } })]);
    filtres.push(Prisma.sql`(g.id = ANY(${objets.filter(o => normaliserTexte(o.nom).includes(r)).map(o => o.id)}) OR m.personne = ANY(${personnes.map(p => p.personne).filter(p => normaliserTexte(p).includes(r))}))`);
  }
  const depuis = Prisma.sql`FROM stock_mouvements m JOIN stock_objets o ON o.id = m.objet_id JOIN stock_objets g ON g.id = COALESCE(o.groupe_id, o.id)
    JOIN stock_coffres k ON k.id = m.coffre_id WHERE ${Prisma.join(filtres, ' AND ')}`;
  const tri = Prisma.raw(`${TRIS[String(q.tri)] ?? 'm.date'} ${q.ordre === '1' ? 'ASC' : 'DESC'}`), saut = Math.min(Number(q.saut) >= 0 ? Math.trunc(Number(q.saut)) : 0, 1e6);
  const [lignes, [{ total }]] = await Promise.all([
    prisma.$queryRaw<unknown[]>`SELECT m.id, m.date, m.sens, m.quantite::float8 AS quantite, g.id AS "objetId", g.nom AS objet, k.nom AS coffre, m.personne, m.serie ${depuis} ORDER BY ${tri}, m.date DESC, m.id DESC LIMIT ${PAGE} OFFSET ${saut}`,
    prisma.$queryRaw<[{ total: number }]>`SELECT COUNT(*)::int AS total ${depuis}`,
  ]);
  return { lignes, total };
}

// ---- objets ----
// objet principal présent dans un coffre que ce compte voit ; les autres n'existent pas pour lui
async function objetsVisibles(c: Compte, tx: Tx) {
  const { visibles } = await coffresVisibles(c, tx);
  return contenu(tx, visibles.map(k => k.id));
}
export async function renommerObjet(c: Compte, id: number, brut: unknown): Promise<void> {
  const nom = text(brut, 60);
  if (!normaliserObjet(nom)) throw new Refus('Indiquez le nom de l’objet.');
  await prisma.$transaction(async tx => {
    await verrouStock(tx);
    const v = await objetsVisibles(c, tx);
    if (!v.cases.has(id)) throw new Refus('Objet introuvable.', 404);
    if ([...v.cases.keys()].some(x => x !== id && normaliserObjet(v.parId.get(x)!.nom) === normaliserObjet(nom))) throw new Refus(`Un autre objet s’appelle déjà « ${nom} ». S’il s’agit du même, regroupez-les.`, 409);
    await tx.objetStock.update({ where: { id }, data: { nom } });   // reste « Nouveau » : seul un inventaire le lève
  });
}
// « avec » rejoint « id » : leurs quantités s'additionnent, chacun garde ses mouvements, donc separerObjet défait tout
export async function regrouperObjet(c: Compte, id: number, avec: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await verrouStock(tx);
    const { cases } = await objetsVisibles(c, tx);
    if (id === avec || !cases.has(id) || !cases.has(avec)) throw new Refus('Objet introuvable.', 404);
    await tx.objetStock.updateMany({ where: { OR: [{ id: avec }, { groupeId: avec }] }, data: { groupeId: id } });
  });
}
export async function separerObjet(c: Compte, id: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await verrouStock(tx);
    const v = await objetsVisibles(c, tx), o = v.parId.get(id);
    if (!o?.groupeId || !v.vus.has(id)) throw new Refus('Objet introuvable.', 404);
    await tx.objetStock.update({ where: { id }, data: { groupeId: null } });
  });
}

// ---- inventaire ----
// qui compte quel coffre en ce moment (page ouverte, rappelée chaque minute) : un simple avertissement, en mémoire
const comptages = new Map<number, Map<number, { nom: string; vu: number }>>();
export async function signalerComptage(c: Compte, coffreId: number): Promise<string[]> {
  await coffreVisible(c, coffreId);
  const m = comptages.get(coffreId) ?? new Map(), limite = Date.now() - 100_000;
  m.set(c.id, { nom: c.nom || c.pseudo, vu: Date.now() }); comptages.set(coffreId, m);
  for (const [id, x] of m) if (x.vu < limite) m.delete(id);
  return [...m].filter(([id]) => id !== c.id).map(([, x]) => x.nom);
}

type Concurrent = { objet: string; personne: string; quantite: number; date: Date };
const age = (v: unknown, max: number) => (typeof v === 'number' && v >= 0 ? Math.min(v, max) : 0);
// lignes : [{ objetId, quantite, ilYa }], ilYa = millisecondes depuis la saisie de cette quantité (l'heure du comptage, sans se fier à
// l'horloge du poste) ; ouvertIlYa : depuis l'ouverture de l'écran. Renvoie les comptages d'autres personnes faits entre-temps : rien n'est alors enregistré, sauf « confirme ».
export async function enregistrerInventaire(c: Compte, b: Record<string, unknown>): Promise<{ concurrents: Concurrent[] }> {
  const cle = text(b.cle, 36), coffreId = entier(b.coffre) ?? -1, brutes = Array.isArray(b.lignes) ? b.lignes as Record<string, unknown>[] : [];
  if (!/^[\w-]{8,36}$/.test(cle)) throw new Refus('Inventaire illisible : rechargez la page.');
  if (!brutes.length || brutes.length > LIGNES_MAX) throw new Refus('Ajoutez au moins un objet à l’inventaire.');
  const maintenant = Date.now(), saisies = new Map<number, { quantite: number; date: Date }>();
  for (const l of brutes) {
    const id = entier(l?.objet), n = l?.quantite;
    if (!id || typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > QUANTITE_MAX || saisies.has(id)) throw new Refus('Chaque quantité doit être un nombre entier, 0 au moins.');
    saisies.set(id, { quantite: n, date: new Date(maintenant - age(l.ilYa, 86_400_000)) });
  }
  return prisma.$transaction(async tx => {
    await verrouStock(tx);
    const coffre = await coffreVisible(c, coffreId, tx);
    if (await tx.mouvementStock.findFirst({ where: { inventaireCle: cle }, select: { id: true } })) return { concurrents: [] };   // double clic, ou réponse perdue puis renvoi
    const { cases, objets, parId } = await objetsVisibles(c, tx);
    if ([...saisies.keys()].some(id => !cases.has(id))) throw new Refus('Un objet de la liste n’existe plus ou vient d’être regroupé. Rechargez la page.', 409);
    if (b.confirme !== true) {
      const autres = await tx.mouvementStock.findMany({ where: { coffreId, sens: 'inventaire', interne: false, objetId: { in: [...saisies.keys()] }, recuLe: { gt: new Date(maintenant - age(b.ouvertIlYa, 7 * 86_400_000)) } }, orderBy: { id: 'desc' }, distinct: ['objetId'] });
      if (autres.length) return { concurrents: autres.map(m => ({ objet: parId.get(m.objetId!)!.nom, personne: m.personne, quantite: Number(m.quantite), date: m.date })) };
    }
    // un objet regroupé est compté avec son principal : ses autres écritures passent à 0 au même instant
    const data = [...saisies].flatMap(([id, s]) => objets.filter(o => principal(o) === id).map(o => ({
      coffreId, objetId: o.id, sens: 'inventaire', date: s.date, inventaireCle: cle, personne: (c.nom || c.pseudo).slice(0, 80), discordId: c.discordId,
      quantite: o.id === id ? s.quantite : 0, interne: o.id !== id,
    })));
    await tx.mouvementStock.createMany({ data });
    await tx.objetStock.updateMany({ where: { id: { in: data.map(d => d.objetId) } }, data: { aVerifier: false } });
    // alertes réglées : tous les objets du coffre ont été comptés depuis ce qui manquait
    const ici = [...(await contenu(tx, [coffre.id])).cases.values()].map(m => m.get(coffre.id)!);
    const plusAncien = ici.reduce<Date | null>((d, x) => plusVieux(d, x.invLe), new Date());
    if (plusAncien) await tx.trouStock.updateMany({ where: { coffreId: coffre.id, regleLe: null, avantLe: { lt: plusAncien } }, data: { regleLe: new Date() } });
    comptages.get(coffreId)?.delete(c.id);
    return { concurrents: [] };
  }, { timeout: 15_000 }).finally(stockModifie);
}

// ---- réglage des coffres (page Bot Discord, permission « webhooks ») ----
const gradesPossibles = () => tousLesGrades().filter(g => { const p = effectivesSelon(g.permissions, CLES_PERMISSIONS); return p.has('stock-voir') && !p.has('admin'); });
const salons = async () => new Map((await salonsDiscord().catch(() => ({ salons: [] }))).salons.map(s => [s.id, s.nom]));   // bot du site absent ou muet : l'identifiant suffit
export async function coffresARegler(c: Compte) {
  const [coffres, noms] = await Promise.all([prisma.coffreStock.findMany({ orderBy: { id: 'asc' } }), salons()]);
  return {
    grades: gradesPossibles().map(g => ({ cle: g.cle, libelle: g.libelle })),
    // un coffre réservé que ce compte ne voit pas garde son nom pour lui, et ne se modifie pas
    coffres: coffres.map(k => {
      const ferme = !!k.nom && k.reserve && !voitCoffre(c, k);
      return { id: k.id, nom: ferme ? null : k.nom, numero: k.numero, position: k.position, salon: k.salonId, nomSalon: (!ferme && noms.get(k.salonId ?? '')) || null, dernierLe: k.dernierLe, ferme, grades: k.reserve && !ferme ? k.grades.filter(g => gradeDe(g)) : null, libelles: k.reserve && !ferme ? libelles(k.grades) : null };
    }),
  };
}
export async function reglerCoffre(c: Compte, id: number, b: Record<string, unknown>): Promise<void> {
  const nom = text(b.nom, 40), reserve = b.grades !== null, grades = Array.isArray(b.grades) ? [...new Set(b.grades.map(String))] : [];
  if (!nom) throw new Refus('Donnez un nom au coffre.');
  if (reserve && (!Array.isArray(b.grades) || grades.some(g => !gradeDe(g)))) throw new Refus('Un grade choisi n’existe plus. Rechargez la page.');
  await prisma.$transaction(async tx => {
    await verrouStock(tx);
    const k = await tx.coffreStock.findUnique({ where: { id } });
    if (!k) throw new Refus('Coffre introuvable.', 404);
    if (k.nom && k.reserve && !voitCoffre(c, k)) throw new Refus('Ce coffre est réservé : seul un grade qui le voit, ou un administrateur, peut le modifier.', 403);
    // comparé aux seuls coffres dont ce compte lit déjà le nom : le refus ne révèle pas celui d'un coffre réservé
    const meme = (await tx.coffreStock.findMany({ where: { id: { not: id }, nom: { not: '' } } })).find(x => (!x.reserve || voitCoffre(c, x)) && normaliserTexte(x.nom) === normaliserTexte(nom));
    if (meme) throw new Refus(`Un autre coffre s’appelle déjà « ${meme.nom} ».`, 409);
    await tx.coffreStock.update({ where: { id }, data: { nom, reserve, grades } });
  });
}
// logs de coffre que le bot n'a pas su lire (page Bot Discord, « Événements reçus ») ; ceux d'un coffre réservé suivent son accès
export async function logsIncompris(c: Compte) {
  const l = await prisma.mouvementStock.findMany({ where: { sens: 'inconnu' }, orderBy: { date: 'desc' }, take: 100, select: { id: true, date: true, texte: true, coffre: true } });
  return l.filter(m => !m.coffre?.reserve || voitCoffre(c, m.coffre)).slice(0, 50)
    .map(({ coffre: k, ...m }) => ({ ...m, origine: k && { nom: k.nom, numero: k.numero, position: k.position, salon: k.salonId } }));
}

// ---- Accueil (« À traiter ») ----
export async function aTraiterStock(c: Compte): Promise<{ objets: number; manquants: number; aNommer: number }> {
  const aNommer = peut(c, 'webhooks') ? await prisma.coffreStock.count({ where: { nom: '' } }) : 0;
  if (!peut(c, 'stock')) return { objets: 0, manquants: 0, aNommer };
  const e = await etatStock(c);
  return { objets: e.objets.filter(o => o.neuf).length, manquants: e.coffres.filter(k => k.alerte).length, aNommer };
}

// ---- données personnelles (purge.ts, rh.ts, index.ts) : aucune de ces fonctions ne change une quantité ----
const JOUR = 86_400_000, HISTORIQUE_JOURS = 365, INCOMPRIS_JOURS = 30;
export async function purgerStock(maintenant = Date.now()): Promise<number> {
  const limite = new Date(maintenant - HISTORIQUE_JOURS * JOUR), incompris = new Date(maintenant - INCOMPRIS_JOURS * JOUR);
  return prisma.$transaction(async tx => {
    await verrouStock(tx);
    // effacé : ce qu'un inventaire plus récent du même objet, dans le même coffre, a remplacé. Le reste compte encore : gardé, sans nom.
    const n = await tx.$executeRaw`DELETE FROM stock_mouvements m WHERE m.date < ${limite} AND (m.sens = 'inconnu' OR EXISTS (
      SELECT 1 FROM stock_mouvements i WHERE i.sens = 'inventaire' AND i.coffre_id = m.coffre_id AND i.objet_id = m.objet_id AND i.id <> m.id
        AND (i.date > m.date OR (i.date = m.date AND (m.sens <> 'inventaire' OR i.id > m.id)))))`;
    await tx.mouvementStock.updateMany({ where: { date: { lt: limite }, OR: [{ personne: { not: '' } }, { discordId: { not: null } }] }, data: { personne: '', discordId: null } });
    await tx.mouvementStock.updateMany({ where: { sens: 'inconnu', date: { lt: incompris }, texte: { not: '' } }, data: { texte: '', personne: '', discordId: null } });
    await tx.trouStock.deleteMany({ where: { regleLe: { lt: limite } } });
    return n;
  }, { timeout: 60_000 }).finally(stockModifie);
}
// fiche employé supprimée : ses mouvements restent, sans son nom (un coffre supplémentaire n'écrit que le nom du personnage)
export async function oublierPersonneStock(tx: Tx, discordId: string | null, nomComplet: string): Promise<void> {
  const nom = normaliserTexte(nomComplet), noms = (await tx.mouvementStock.findMany({ where: { personne: { not: '' } }, distinct: ['personne'], select: { personne: true } })).map(m => m.personne).filter(p => normaliserTexte(p) === nom);
  const qui = { OR: [...(discordId ? [{ discordId }] : []), ...(noms.length ? [{ personne: { in: noms } }] : [])] };
  if (qui.OR.length) await tx.mouvementStock.updateMany({ where: qui, data: { personne: '', discordId: null, texte: '' } });
}
export const oublierCompteStock = (tx: Tx, discordId: string) => tx.mouvementStock.updateMany({ where: { discordId, sens: 'inventaire' }, data: { personne: '', discordId: null } });
export const retirerGradeStock = (tx: Tx, gradeCle: string) => tx.$executeRaw`UPDATE stock_coffres SET grades = array_remove(grades, ${gradeCle}) WHERE ${gradeCle} = ANY(grades)`;
