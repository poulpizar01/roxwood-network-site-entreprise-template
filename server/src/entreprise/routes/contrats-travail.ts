// ENTREPRISE — routes des contrats de travail : onglet Contrat de la fiche employé et page de signature. Consulter
// exige aussi de voir le téléphone, le RIB et la pièce d'identité (le document les porte), sur une fiche dont on peut
// voir la pièce ; créer et modifier suit la hiérarchie des fiches. Logique : entreprise/contrats-travail.ts.
import { join } from 'node:path';
import { Router, type Request, type Response, type NextFunction } from 'express';
import type { Employe } from '../../generated/prisma/client.js';
import { prisma } from '../../socle/db.js';
import { peut } from '../../socle/droits.js';
import { body, intParam, permission } from '../../socle/http.js';
import { limiter } from '../../socle/limites.js';
import { identiteVerifiee } from '../../socle/routes/discord-leger.js';
import { recevoirImage } from '../../socle/images.js';
import {
  adressePiece, deciderGrade, documentPourSigner, documentPublic, documentsDe, dossierPages, DOCUMENTS, enregistrer, envoyerLien,
  gradeAProposer, gradesDocument, modeleDuDocument, prochainDocument, signer, supprimer, titreDe,
} from '../contrats-travail.js';
import { Refus, traiter } from '../refus.js';
import { droitsRh, nomComplet, peutVoirPiece, verifierHierarchie } from '../rh.js';
import { lireImage } from './apparence.js';

export const contratsTravail = Router();

// les droits exigés (requiert) sont revérifiés ici : un grade écrit à la main en base pourrait n'en avoir qu'un
function droitsComplets(req: Request, res: Response, next: NextFunction) {
  const d = droitsRh(req.compte);
  if (d.has('sensible-voir') && d.has('piece-voir')) next();
  else res.status(403).json({ error: 'Consulter les contrats demande aussi de voir le téléphone, le RIB et la pièce d’identité.' });
}
function droitEcriture(req: Request, res: Response, next: NextFunction) {
  if (peut(req.compte, 'rh-contrats')) next();
  else res.status(403).json({ error: 'Vous n’avez pas le droit de créer ni de modifier un contrat.' });
}
const lire = [...permission('rh-contrats-voir'), droitsComplets];
const gerer = [...lire, droitEcriture];
const nomActeur = (req: Request) => req.compte.nom || req.compte.pseudo || 'Compte';

async function ficheVisible(req: Request, id: number): Promise<Employe> {
  const e = await prisma.employe.findUnique({ where: { id } });
  if (!e) throw new Refus('Employé introuvable.', 404);
  if (!peutVoirPiece(req.compte, e)) throw new Refus('Les contrats de cette fiche sont réservés à un grade au-dessus du sien.', 403);
  return e;
}
async function ficheModifiable(req: Request, id: number): Promise<Employe> {
  const e = await ficheVisible(req, id);
  verifierHierarchie(req.compte, e);
  return e;
}
async function documentVisible(req: Request) {
  const d = await prisma.documentContrat.findUnique({ where: { id: intParam(req, 'id') } });
  if (!d) throw new Refus('Document introuvable.', 404);
  return { d, e: await ficheVisible(req, d.employeId) };
}
async function documentModifiable(req: Request) {
  const r = await documentVisible(req);
  verifierHierarchie(req.compte, r.e);
  return r;
}

// images privées (pages du site, pièces d'identité) : jamais gardées ni servies par une adresse publique
const privee = (res: Response) => res.set('Cache-Control', 'private, no-store');
function envoyerPage(res: Response, images: string, n: number) {
  if (!/^[a-z0-9-]{1,40}$/.test(images) || n < 1 || n > 99) throw new Refus('Page introuvable.', 404);
  privee(res).sendFile(join(dossierPages, `${images}-${n}.jpg`), { cacheControl: false }, err => { if (err && !res.headersSent) res.status(404).end(); });
}
async function envoyerPiece(res: Response, url: string | null) {
  if (!url) throw new Refus('Pièce d’identité introuvable.', 404);
  try { privee(res).type('image/webp').send(await lireImage(url)); }
  catch (e) { console.error('[contrats] pièce d’identité illisible :', (e as Error).message); res.status(404).end(); }
}

// ---------- page de signature (publique, par lien à jeton) : déclarée avant /:id pour ne pas être avalée par elle ----------
const limite = limiter(1, 120, 'Trop de tentatives : patientez une minute.');
const identite = (req: Request) => {
  const i = identiteVerifiee(req);
  if (!i) throw new Refus('Connectez-vous avec Discord pour ouvrir ce document.', 401);
  return i;
};
const duJeton = (req: Request) => documentPourSigner(String(req.params.jeton), identite(req));

contratsTravail.get('/api/rh/contrats/signature/:jeton', limite, traiter(async (req, res) => {
  const discord = identiteVerifiee(req);
  if (!discord) { res.json({ discord: null }); return; }
  const d = await duJeton(req);
  res.json({ discord, modele: modeleDuDocument(d), document: documentPublic(d), nom: nomComplet(d.employe), piece: !!adressePiece(d, d.employe) });
}));
contratsTravail.get('/api/rh/contrats/signature/:jeton/page/:n', limite, traiter(async (req, res) => {
  const m = modeleDuDocument(await duJeton(req));
  envoyerPage(res, m.images ?? m.type, intParam(req, 'n'));
}));
contratsTravail.get('/api/rh/contrats/signature/:jeton/piece', limite, traiter(async (req, res) => {
  const d = await duJeton(req);
  await envoyerPiece(res, adressePiece(d, d.employe));
}));
contratsTravail.post('/api/rh/contrats/signature/:jeton', limite, traiter(async (req, res) => {
  await signer(String(req.params.jeton), identite(req), body(req).nom);
  res.json({ ok: true });
}));

// ---------- onglet Contrat de la fiche ----------
contratsTravail.get('/api/rh/employes/:id/contrats', ...lire, traiter(async (req, res) => {
  if (!DOCUMENTS.length) { res.json({ installe: false }); return; }
  const e = await ficheVisible(req, intParam(req, 'id'));
  const docs = await documentsDe(e.id);
  let ecriture = peut(req.compte, 'rh-contrats');
  if (ecriture) { try { verifierHierarchie(req.compte, e); } catch { ecriture = false; } }
  res.json({
    installe: true, ecriture, nom: nomComplet(e), prenom: e.prenom, grade: e.gradeCle, grades: gradesDocument(), modeles: DOCUMENTS, discord: !!e.discordId,
    piece: !!e.pieceIdentiteUrl, gererPiece: ecriture && droitsRh(req.compte).has('piece'),
    documents: docs.map(documentPublic),
    nouveau: ecriture ? await prochainDocument(req.compte, e, docs) : null,
    gradeAProposer: ecriture && peut(req.compte, 'comptes') && droitsRh(req.compte).has('modifier') ? gradeAProposer(e, docs) : null,
  });
}));

contratsTravail.get('/api/rh/contrats/pages/:images/:n', ...lire, traiter(async (req, res) => {
  envoyerPage(res, String(req.params.images), intParam(req, 'n'));
}));
contratsTravail.get('/api/rh/employes/:id/contrats/piece', ...lire, traiter(async (req, res) => {
  await envoyerPiece(res, (await ficheVisible(req, intParam(req, 'id'))).pieceIdentiteUrl);
}));
contratsTravail.get('/api/rh/contrats/:id/piece', ...lire, traiter(async (req, res) => {
  const { d, e } = await documentVisible(req);
  await envoyerPiece(res, adressePiece(d, e));
}));

// document signé ouvert par celui qui l'a envoyé : sa tuile d'Accueil disparaît
contratsTravail.post('/api/rh/contrats/:id/vu', ...lire, traiter(async (req, res) => {
  const { d } = await documentVisible(req);
  if (d.statut === 'signe' && d.envoyeParId === req.compte.id && !d.vuLe) await prisma.documentContrat.update({ where: { id: d.id }, data: { vuLe: new Date() } });
  res.json({ ok: true });
}));

// enregistrement (brouillon, envoi pour signature, signature à la main) : création puis modification
// avec une pièce d'identité choisie dans l'éditeur, l'envoi est un formulaire (image + donnees en JSON)
const avecPiece = recevoirImage.map(m => (req: Request, res: Response, next: NextFunction) => (req.is('multipart/form-data') ? m(req, res, next) : next()));
function corpsDocument(req: Request): Record<string, unknown> {
  if (!req.is('multipart/form-data')) return body(req);
  let b: unknown;
  try { b = JSON.parse(String(body(req).donnees)); } catch { b = null; }
  if (!b || typeof b !== 'object') throw new Refus('Envoi illisible.');
  if (!req.file) throw new Refus('Choisissez une image PNG, JPG ou WebP de 10 Mo au plus.');
  return b as Record<string, unknown>;
}
async function repondre(req: Request, res: Response, e: Employe, id: number | null) {
  const b = corpsDocument(req);
  const d = await enregistrer(req.compte, e, id, b, nomActeur(req), req.file);
  res.status(id === null ? 201 : 200).json({ id: d.id, titre: titreDe(d), envoi: b.action === 'envoyer' ? await envoyerLien(req.compte, d, e) : null });
}
contratsTravail.post('/api/rh/employes/:id/contrats', ...gerer, ...avecPiece, traiter(async (req, res) => {
  await repondre(req, res, await ficheModifiable(req, intParam(req, 'id')), null);
}));
contratsTravail.put('/api/rh/contrats/:id', ...gerer, ...avecPiece, traiter(async (req, res) => {
  const { d, e } = await documentModifiable(req);
  await repondre(req, res, e, d.id);
}));
contratsTravail.post('/api/rh/contrats/:id/renvoyer', ...gerer, traiter(async (req, res) => {
  const { d, e } = await documentModifiable(req);
  res.json({ titre: titreDe(d), envoi: await envoyerLien(req.compte, d, e, body(req).confirme) });
}));
contratsTravail.delete('/api/rh/contrats/:id', ...gerer, traiter(async (req, res) => {
  const { d } = await documentModifiable(req);
  await supprimer(req.compte, d, nomActeur(req));
  res.json({ ok: true });
}));
contratsTravail.post('/api/rh/contrats/:id/grade', ...gerer, traiter(async (req, res) => {
  const { d, e } = await documentVisible(req);
  await deciderGrade(req.compte, e, d.id, body(req).appliquer === true, nomActeur(req));
  res.json({ ok: true });
}));
