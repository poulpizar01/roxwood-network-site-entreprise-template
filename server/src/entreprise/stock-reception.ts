// ENTREPRISE — mouvements de coffre envoyés par le bot (monitoring.storage, clé payload.mouvement : docs/webhooks.md).
// Un log = une ligne, reconnue par son message Discord et son rang, sans limite de durée. Rien n'est écarté en silence : un
// log que le bot ou le site ne comprend pas est gardé (« inconnu ») et signalé. Un contenu inattendu ne lève jamais d'erreur
// (le bot abandonnerait le log) ; seule une panne de la base en lève une, pour que le bot réessaie.
import type { Prisma } from '../generated/prisma/client.js';
import type { EvenementBot } from '../socle/contrat.js';
import { prisma } from '../socle/db.js';
import { normaliserTexte } from './texte.js';

type Tx = Prisma.TransactionClient;
type CoffreLu = { type: 'entreprise'; numero: string | null; position: string | null } | { type: 'supplementaire'; salonId: string };
export type Lu = {
  coffre: CoffreLu | null; mouvement: { objet: string; serie: string | null; sens: 'entree' | 'sortie'; quantite: number } | null;
  messageId: string | null; embedIndex: number; suite: number | null; date: Date; personne: string; discordId: string | null; texte: string;
};

export const normaliserObjet = (nom: string): string => normaliserTexte(nom).replace(/[’‘`]/g, '\'').replace(/\s+/g, ' ').slice(0, 120);

const objet = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const chaine = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\0/g, '').trim().slice(0, max) : '');
const idDiscord = (v: unknown): string | null => (typeof v === 'string' && /^\d{15,22}$/.test(v) ? v : null);

// Heure du mouvement, comparée à celle des inventaires : elle doit être juste. Un ID Discord contient l'heure exacte du message ;
// une date de log qui s'en écarte de plus de dix minutes (fuseau, horloge du jeu) est remplacée par elle. Jamais dans le futur :
// un mouvement en avance compterait encore après l'inventaire suivant.
const ECART_MS = 10 * 60_000, MIN_MS = Date.UTC(2020, 0, 1);
export function dateMouvement(date: unknown, messageId: string | null, maintenant = Date.now()): Date {
  const plausible = (t: number) => t >= MIN_MS && t <= maintenant + ECART_MS;
  const log = typeof date === 'string' ? Date.parse(date) : NaN, message = messageId ? Number((BigInt(messageId) >> 22n) + 1420070400000n) : NaN;
  const t = plausible(message) && !(Math.abs(log - message) <= ECART_MS) ? message : plausible(log) ? log : maintenant;
  return new Date(Math.min(t, maintenant));
}

// contenu d'un événement ; null : log de l'armurerie, qui n'est pas un coffre
export function lireMouvement(payload: unknown, maintenant = Date.now()): Lu | null {
  const p = objet(payload), m = objet(p.mouvement);
  if (m.etat === 'armurerie') return null;
  const c = objet(m.coffre), o = objet(m.objet), a = objet(m.auteur), salonId = idDiscord(m.salonId);
  const messageId = idDiscord(m.messageId) ?? idDiscord(p.messageId);
  const rang = [m.embedIndex, p.embedIndex].find(x => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 1000) as number | undefined;
  const numero = chaine(c.numero, 40) || null, position = chaine(c.position, 80) || null, nom = chaine(o.nom, 200);
  const compris = m.version === 1 && m.etat === 'reconnu' && normaliserObjet(nom) && (m.sens === 'entree' || m.sens === 'sortie') && Number.isSafeInteger(m.quantite) && (m.quantite as number) > 0;
  const coffre: CoffreLu | null = c.type === 'entreprise' && (numero || position) ? { type: 'entreprise', numero, position }
    : c.type === 'supplementaire' && salonId ? { type: 'supplementaire', salonId } : null;
  return {
    coffre,
    mouvement: compris && coffre ? { objet: nom, serie: chaine(o.serie, 40) || null, sens: m.sens as 'entree' | 'sortie', quantite: m.quantite as number } : null,
    messageId, embedIndex: rang ?? 0,
    suite: Number.isInteger(m.suite) && (m.suite as number) > 0 && (m.suite as number) <= 2147483647 ? m.suite as number : null,
    date: dateMouvement(m.date, messageId, maintenant),
    personne: chaine(a.personnage, 80), discordId: idDiscord(a.discordId), texte: chaine(p.description, 500),
  };
}

// toutes les écritures du stock passent une par une : créer un coffre ou un objet, suivre les numéros et compter ne se croisent pas
export const verrouStock = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('stock'))`;
// version des mouvements : stock.ts garde leur calcul en mémoire tant qu'elle ne bouge pas. Toute écriture qui ajoute, retire ou
// déplace un mouvement appelle stockModifie() APRÈS sa transaction (validée ou non), jamais dedans.
export let versionStock = 0;
export const stockModifie = () => { versionStock++; };

// Même règle que le bot : le numéro fait foi ; un coffre connu par sa seule position reçoit son numéro et garde ses mouvements
async function trouverCoffre(tx: Tx, lu: CoffreLu) {
  const t = tx.coffreStock;
  if (lu.type === 'supplementaire') return t.upsert({ where: { salonId: lu.salonId }, create: { salonId: lu.salonId }, update: {} });
  const { numero, position } = lu;
  const parPosition = position ? await t.findUnique({ where: { position } }) : null;
  if (!numero) return parPosition ?? t.create({ data: { position } });
  const parNumero = await t.findUnique({ where: { numero } });
  if (!parNumero && parPosition && !parPosition.numero) return t.update({ where: { id: parPosition.id }, data: { numero } });
  if (parNumero && (!position || parNumero.position === position)) return parNumero;
  // la position passe à ce numéro : un autre numéro la libère, un ancien coffre sans numéro est repris avec ce qu'il contient
  if (parPosition?.numero) await t.update({ where: { id: parPosition.id }, data: { position: null } });
  else if (parPosition && parNumero) {
    await tx.mouvementStock.updateMany({ where: { coffreId: parPosition.id }, data: { coffreId: parNumero.id } });
    await tx.trouStock.updateMany({ where: { coffreId: parPosition.id }, data: { coffreId: parNumero.id } });
    await t.delete({ where: { id: parPosition.id } });
    // son nom ne se perd pas, et un coffre réservé ne s'ouvre jamais à tous par ce rapprochement
    await t.update({ where: { id: parNumero.id }, data: { ...(!parNumero.nom && { nom: parPosition.nom }), ...(parPosition.reserve && !parNumero.reserve && { reserve: true, grades: parPosition.grades }) } });
  }
  return parNumero ? t.update({ where: { id: parNumero.id }, data: { position } }) : t.create({ data: { numero, position } });
}

// Numéro de suite : un numéro sauté ouvre un trou, un numéro en retard le referme. deja : renvoi d'un log connu.
async function suivreSuite(tx: Tx, coffre: { id: number; derniereSuite: number | null; dernierLe: Date | null }, suite: number, date: Date, deja: boolean): Promise<number> {
  const dernier = coffre.derniereSuite;
  if (dernier === null || suite === dernier + 1) return suite;
  if (suite > dernier) {
    if (deja) return dernier;
    const [de, a] = [coffre.dernierLe ?? date, date].sort((x, y) => x.getTime() - y.getTime());
    await tx.trouStock.create({ data: { coffreId: coffre.id, cause: 'manquant', suiteDe: dernier + 1, suiteA: suite - 1, apresLe: de, avantLe: a } });
    return suite;
  }
  const trou = await tx.trouStock.findFirst({ where: { coffreId: coffre.id, cause: 'manquant', suiteDe: { lte: suite }, suiteA: { gte: suite } } });
  if (trou) {
    const { id, suiteDe, suiteA, ...reste } = trou;
    await tx.trouStock.delete({ where: { id } });
    for (const [de, a] of [[suiteDe, suite - 1], [suite + 1, suiteA]]) if (de <= a) await tx.trouStock.create({ data: { ...reste, suiteDe: de, suiteA: a } });
    return dernier;
  }
  if (deja) return dernier;
  // un log neuf avec un numéro déjà passé : la base du bot a été remise en arrière, il recompte. Les anciens numéros ne reviendront pas.
  await tx.trouStock.updateMany({ where: { coffreId: coffre.id }, data: { suiteDe: 0, suiteA: 0 } });
  return suite;
}

export async function recevoirMouvement(e: EvenementBot): Promise<void> {
  const lu = lireMouvement(e.payload);
  if (!lu) return;
  const { messageId, embedIndex, mouvement: m, suite, date } = lu;
  await prisma.$transaction(async tx => {
    await verrouStock(tx);
    const deja = !!messageId && !!(await tx.mouvementStock.findUnique({ where: { messageId_embedIndex: { messageId, embedIndex } }, select: { id: true } }));
    const coffre = lu.coffre && await trouverCoffre(tx, lu.coffre);
    if (coffre) {
      const derniereSuite = suite === null ? coffre.derniereSuite : await suivreSuite(tx, coffre, suite, date, deja);
      await tx.coffreStock.update({ where: { id: coffre.id }, data: { derniereSuite, ...(!(coffre.dernierLe && coffre.dernierLe > date) && { dernierLe: date }) } });
    }
    if (deja) return;
    let objetId: number | null = null;
    if (m) {
      const cleNom = normaliserObjet(m.objet);
      objetId = (await tx.objetStock.upsert({ where: { cleNom }, create: { cleNom, nom: m.objet.slice(0, 60) }, update: {}, select: { id: true } })).id;
    }
    await tx.mouvementStock.create({ data: {
      coffreId: coffre?.id ?? null, objetId, sens: m?.sens ?? 'inconnu', quantite: m?.quantite ?? 0, date, messageId, embedIndex: messageId ? embedIndex : null,
      serie: m?.serie ?? null, personne: lu.personne, discordId: lu.discordId, texte: m ? '' : lu.texte,
    } });
    if (!m) {
      console.warn('[stock] log de coffre non compris, gardé dans « Événements reçus »');
      if (coffre) await tx.trouStock.create({ data: { coffreId: coffre.id, cause: 'incompris', suiteDe: 0, suiteA: 0, apresLe: date, avantLe: date } });
    }
  }, { timeout: 15_000 }).finally(stockModifie);
}
