// SOCLE — réception et traitement des images envoyées (photos d'articles, bannières, pièces jointes…).
// Une route d'envoi de l'entreprise s'écrit :
//   router.post('/api/articles/:id/photo', ...permission('catalogue'), ...recevoirImage, async (req, res) => {
//     const image = await enregistrerImage('articles', req.file);   // { cle, url, cleMini, urlMini, largeur, hauteur }
//     … enregistrer les quatre premiers champs en base et, dans la même transaction, confirmerEnvoi(tx, image) ;
//     à la suppression : retirerImage(image)
//   });
// Seul un fichier envoyé au site entre sur le stockage. Dans l'ordinateur en jeu, une image donnée par son adresse est
// d'abord rendue au navigateur (routes/image-lien.ts), puis envoyée comme un fichier : ces routes ne changent pas.
// Contrôles : 10 Mo par défaut, 25 mégapixels, contenu réellement jpg / png / webp (pas seulement l'extension), une image par
// envoi ; réencodage WebP (1 800 px + miniature 600 px), orientation appliquée, métadonnées (GPS…) retirées.
import crypto from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import multer from 'multer';
import sharp, { type Metadata } from 'sharp';
import { limits } from './limites.js';
import { storage } from './storage.js';
import { prisma } from './db.js';
import type { Prisma } from '../generated/prisma/client.js';

// à garder sous le plafond mémoire du conteneur (APP_MEMORY)
const MAX_PIXELS = 25_000_000;
// Mémoire de sharp : ni cache d'opérations (chaque image n'est traitée qu'une fois) ni plusieurs fils par image.
// Mesuré sur 25 Mpx, pic du processus : JPEG 125 Mo, PNG 16 bits avec transparence 156 à 191 Mo — contre 175 et 348 Mo
// avec les réglages par défaut de sharp, trop près du plafond du conteneur (512 Mo).
sharp.cache(false);
sharp.concurrency(1);
const FORMATS_ACCEPTES = ['jpeg', 'png', 'webp'];

// stockage prêt (sinon 503 explicite), limite d'envois, puis lecture du champ « image » du formulaire
const stockagePret: RequestHandler = (_req, res, next) => {
  if (storage.accepte) next();
  else res.status(503).json({ error: 'L’envoi d’images n’est pas encore configuré sur ce site.' });
};
// Chaque envoi reçu garde son fichier en mémoire (10 Mo au plus) jusqu'à la fin de son traitement : au-delà de quelques
// envois en même temps, tous comptes confondus, le plafond mémoire du conteneur serait dépassé. Les suivants repassent.
// La place n'est rendue qu'à la fin du traitement, pas quand le navigateur abandonne : sinon un envoi abandonné
// libérerait sa place tout en gardant son fichier en mémoire, et le plafond ne protégerait plus rien.
const ENVOIS_MAX = 3;
let envois = 0;
type Creneau = { traitement: boolean; liberer: () => void; abandonne: () => boolean };
const CRENEAU = Symbol('creneau');
type FichierRecu = Express.Multer.File & { [CRENEAU]?: Creneau };
const envoisBornes: RequestHandler = (req, res, next) => {
  if (envois >= ENVOIS_MAX) { res.status(503).set('Retry-After', '10').json({ error: 'Trop d’images en cours d’envoi, réessayez dans quelques secondes.' }); return; }
  envois++;
  let libre = false;
  // connexion coupée (pas req.destroyed : vrai dès que le corps de la requête est lu, donc pour tout envoi)
  const creneau: Creneau = { traitement: false, liberer: () => { if (!libre) { libre = true; envois--; } }, abandonne: () => req.socket.destroyed };
  res.locals.creneauImage = creneau;
  // refusé ou abandonné avant le traitement : la place est rendue avec la réponse ; sinon enregistrerImage la rend
  res.once('close', () => { if (!creneau.traitement) creneau.liberer(); });
  next();
};
export function recevoirImageLimitee(maxMo: number): RequestHandler[] {
  const maxOctets = maxMo * 1024 * 1024;
  const multerUn = multer({
    // Garde un octet pour vérifier la borne exacte, même si le parseur lève une erreur en l’atteignant.
    storage: multer.memoryStorage(), limits: { fileSize: maxOctets + 1, files: 1 },
    fileFilter: (_req, f, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(f.mimetype)),
  }).single('image');
  const lire: RequestHandler = (req, res, next) => multerUn(req, res, err => {
    const tailleDepassee = (req.file?.size ?? 0) > maxOctets;
    if (!err && !tailleDepassee) {
      if (req.file) (req.file as FichierRecu)[CRENEAU] = res.locals.creneauImage;
      return next();
    }
    const tropLourde = tailleDepassee || (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE');
    res.status(400).json({ error: tropLourde ? `Image trop lourde (${maxMo} Mo max).` : 'Envoi illisible.' });
  });
  return [stockagePret, limits.upload, envoisBornes, lire];
}
export const recevoirImage = recevoirImageLimitee(10);

// La route appelle avecImagesRecues pour garder le créneau jusqu'à sa fin, même si la connexion est interrompue.
export function recevoirImagesLimitees(maxMo: number, maxFichiers: number, champs?: string[]): RequestHandler[] {
  const maxOctets = maxMo * 1024 * 1024;
  const multipart = multer({
    storage: multer.memoryStorage(), limits: { fileSize: maxOctets + 1, files: maxFichiers },
    fileFilter: (_req, f, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(f.mimetype)),
  });
  const multerN = champs ? multipart.fields(champs.map(name => ({ name, maxCount: 1 }))) : multipart.any();
  const lire: RequestHandler = (req, res, next) => multerN(req, res, err => {
    const fichiers = Array.isArray(req.files) ? req.files : Object.values(req.files ?? {}).flat();
    if (!err && !fichiers.some(f => f.size > maxOctets)) {
      const base = res.locals.creneauImage as Creneau;
      for (const f of fichiers) (f as FichierRecu)[CRENEAU] = { traitement: false, abandonne: base.abandonne, liberer: () => {} };
      return next();
    }
    const trop = !!err && err instanceof multer.MulterError && (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE');
    const lourde = fichiers.some(f => f.size > maxOctets) || (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE');
    res.status(400).json({ error: trop ? `${maxFichiers} images au plus.` : lourde ? `Image trop lourde (${maxMo} Mo max chacune).` : 'Envoi illisible.' });
  });
  return [stockagePret, limits.upload, envoisBornes, lire];
}

export function avecImagesRecues(action: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    const creneau = res.locals.creneauImage as Creneau;
    creneau.traitement = true;
    try { await action(req, res); } finally { creneau.liberer(); }
  };
}

// un seul traitement à la fois : deux images de 25 Mpx en parallèle dépasseraient la mémoire du conteneur
let file: Promise<unknown> = Promise.resolve();
const aTonTour = <T>(travail: () => Promise<T>): Promise<T> => {
  const tour = file.then(travail, travail);
  file = tour.catch(() => {});
  return tour;
};

export class ImageRefusee extends Error {}

export type ImageEnregistree = { cle: string; url: string; cleMini: string; urlMini: string; largeur: number; hauteur: number };

// contrôle, réencode et enregistre ; lève ImageRefusee (message à montrer tel quel, 400) ou une erreur de stockage (502)
export async function enregistrerImage(dossier: string, fichier: Express.Multer.File | undefined): Promise<ImageEnregistree> {
  if (!/^[a-z0-9-]+$/.test(dossier)) throw new Error(`enregistrerImage : dossier invalide « ${dossier} »`);
  if (!fichier) throw new ImageRefusee('Aucune image (jpg, png ou webp).');
  const creneau = (fichier as FichierRecu)[CRENEAU];
  if (creneau) creneau.traitement = true;
  try { return await traiter(dossier, fichier, creneau); } finally { creneau?.liberer(); }
}

async function traiter(dossier: string, fichier: Express.Multer.File, creneau: Creneau | undefined): Promise<ImageEnregistree> {
  const { grande, mini } = await aTonTour(async () => {
    // envoi abandonné pendant l'attente : on ne traite pas une image que personne ne recevra
    if (creneau?.abandonne()) throw new ImageRefusee('Envoi abandonné.');
    let meta: Metadata;
    try { meta = await sharp(fichier.buffer, { limitInputPixels: MAX_PIXELS }).metadata(); } catch { throw new ImageRefusee('Image illisible.'); }
    if (!meta.format || !FORMATS_ACCEPTES.includes(meta.format)) throw new ImageRefusee('Format refusé : jpg, png ou webp uniquement (pas de gif ni de heic).');
    if ((meta.pages ?? 1) > 1) throw new ImageRefusee('Les images animées ne sont pas acceptées.');
    const img = sharp(fichier.buffer, { animated: false, limitInputPixels: MAX_PIXELS }).rotate();
    return {
      grande: await img.clone().resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true }).webp({ quality: 84 }).toBuffer({ resolveWithObject: true }),
      mini: await img.clone().resize({ width: 600, height: 600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer(),
    };
  });
  // clé non dérivée du nom du fichier envoyé ; 128 bits aléatoires : l'adresse est publique côté stockage distant (pièces d'identité
  // comprises), elle ne doit pas se deviner par énumération
  const base = `${dossier}/${Date.now().toString(36)}-${crypto.randomBytes(16).toString('hex')}`;
  const cle = `${base}.webp`, cleMini = `${base}-m.webp`;
  // Écrire les clés avant le premier PUT : une réponse perdue ne dit pas si le fichier existe.
  const aNettoyer = { cle, cleMini, local: storage.kind === 'local' };
  await prisma.imageEnvoiInacheve.create({ data: { ...aNettoyer, reessayerLe: dansUneHeure() } });
  try {
    const url = await storage.put(cle, grande.data);
    const urlMini = await storage.put(cleMini, mini);
    // la ligne reste : l'appelant n'a pas encore enregistré la clé, et un arrêt du processus entre les deux laisserait un
    // fichier orphelin sans trace. L'appelant l'efface avec son écriture (confirmerEnvoi) ; restée là une heure, la purge
    // l'efface si une table référence la clé, sinon supprime le fichier.
    return { cle, url, cleMini, urlMini, largeur: grande.info.width, hauteur: grande.info.height };
  } catch (e) {
    await nettoyerEnvoi(aNettoyer).catch(() => {}); // la tâche réessaie si le stockage ne répond pas
    throw e;
  }
}

const dansUneHeure = () => new Date(Date.now() + 3600e3);
async function nettoyerEnvoi(image: { cle: string; cleMini: string; local: boolean }) {
  const adresse = image.local ? '/uploads/' : '';
  await Promise.all([storage.remove(image.cle, adresse), storage.remove(image.cleMini, adresse)]);
  await prisma.imageEnvoiInacheve.deleteMany({ where: { cle: image.cle } });
}
// À appeler dans la transaction qui enregistre la clé : le suivi devient inutile, et la purge n'a pas à la chercher.
export const confirmerEnvoi = (db: Pick<Prisma.TransactionClient, 'imageEnvoiInacheve'>, image: { cle: string }) =>
  db.imageEnvoiInacheve.deleteMany({ where: { cle: image.cle } });
// Une table (hors suivi des envois et des retraits) contient-elle la clé, seule ou dans une adresse ou un JSON ?
// limite connue : parcourt toutes les colonnes texte/json, pour les seuls envois non confirmés (≤ 20 par passe) ; à indexer si les tables deviennent énormes.
export async function cleReferencee(cle: string): Promise<boolean> {
  const base = cle.replace(/\.webp$/, '');   // la grande image ou sa miniature : une seule suffit à garder les deux fichiers
  const colonnes = await prisma.$queryRaw<{ t: string; c: string }[]>`
    SELECT table_name AS t, column_name AS c FROM information_schema.columns
    WHERE table_schema = current_schema() AND data_type IN ('text', 'character varying', 'json', 'jsonb')
      AND table_name NOT IN ('images_envois_inacheves', 'images_retirees', 'session', '_prisma_migrations')`;
  for (const { t, c } of colonnes) {
    if (!/^\w+$/.test(t) || !/^\w+$/.test(c)) continue;
    const r = await prisma.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM "${t}" WHERE strpos("${c}"::text, $1) > 0 LIMIT 1`, base);
    if (r.length) return true;
  }
  return false;
}
let nettoyageEnCours = false;
export async function purgerEnvoisInacheves(): Promise<void> {
  if (nettoyageEnCours) return;
  nettoyageEnCours = true;
  try {
    const images = await prisma.imageEnvoiInacheve.findMany({
      where: { reessayerLe: { lte: new Date() } }, orderBy: { reessayerLe: 'asc' }, take: 20,
    });
    for (const image of images) {
      await prisma.imageEnvoiInacheve.updateMany({ where: { cle: image.cle }, data: { reessayerLe: dansUneHeure() } });
      // envoi abouti : la clé est enregistrée quelque part, le fichier est à garder, il ne reste que la ligne de suivi
      // lecture en échec : ligne gardée (déjà repoussée d'une heure), sinon un fichier orphelin resterait sans trace
      const referencee = await cleReferencee(image.cle).catch(e => { console.error('[images] suivi d’un envoi à revoir :', e instanceof Error ? e.name : 'erreur'); return null; });
      if (referencee === null) continue;
      if (referencee) { await prisma.imageEnvoiInacheve.deleteMany({ where: { cle: image.cle } }); continue; }
      await nettoyerEnvoi(image).catch(() => {});
    }
  } finally { nettoyageEnCours = false; }
}

// retire les deux fichiers ; lève une erreur si le stockage ne répond pas (garder alors la ligne en base et réessayer)
export async function retirerImage(i: Pick<ImageEnregistree, 'cle' | 'url' | 'cleMini' | 'urlMini'>): Promise<void> {
  await storage.remove(i.cle, i.url);
  await storage.remove(i.cleMini, i.urlMini);
}
