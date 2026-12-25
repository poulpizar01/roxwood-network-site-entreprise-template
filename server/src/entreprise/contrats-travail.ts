// ENTREPRISE — contrats de travail et avenants d'un employé. Le mécanisme est ici ; les documents (pages et zones) sont
// ceux du site (contrats-travail-documents.ts). Un seul document en attente par employé ; signé, il ne change plus.
// L'employé signe par un lien à jeton (identité Discord = celle de sa fiche) ou le RH écrit son nom à sa place.
import crypto from 'node:crypto';
import { join } from 'node:path';
import { Prisma, type Compte, type DocumentContrat, type Employe } from '../generated/prisma/client.js';
import { config } from '../socle/config.js';
import { prisma } from '../socle/db.js';
import { appelBot, botDiscordConfigure, ErreurDiscord, ID_DISCORD, posterMessage } from '../socle/discord.js';
import { gradeDe, peut, tousLesGrades } from '../socle/droits.js';
import { actualiserGrades } from '../socle/grades-imposes.js';
import { confirmerEnvoi, enregistrerImage, retirerImage, type ImageEnregistree } from '../socle/images.js';
import type { IdentiteVerifiee } from '../socle/routes/discord-leger.js';
import { choisirTicket, douteTicket, texteDoute, type Doute } from './agenda-regles.js';
import { DOCUMENTS, type Champ, type Condition, type ModeleDocument } from './contrats-travail-documents.js';
import { idsRegles } from './parametres.js';
import { Refus } from './refus.js';
import { changerPieceIdentite, consignerHistorique, droitsRh, lignesHistorique, nomComplet, verifierDroitsDuCompte, verifierHierarchie } from './rh.js';
import { lireImage } from './routes/apparence.js';
import { jourParis, jourValide, versJour } from './texte.js';

export { DOCUMENTS };
export const dossierPages = join(config.root, 'server', 'src', 'entreprise', 'documents');
const VALIDITE_LIEN_MS = 7 * 24 * 3600e3;
const CONSERVATION_JOURS = 90;
const PARTI = 'Cet employé est parti : un lien de signature ne s’envoie qu’à un employé actif.';

export type Valeurs = Record<string, string>;
export const modeleDe = (type: string): ModeleDocument => {
  const m = DOCUMENTS.find(d => d.type === type);
  if (!m) throw new Refus('Aucun document de ce type n’est installé sur ce site.', 404);
  return m;
};
export const titreDe = (d: Pick<DocumentContrat, 'type' | 'numero'>) => (d.type === 'contrat' ? 'Contrat de travail' : `Avenant n° ${d.numero}`);
// envoyé ou signé, un document garde la description qui l'a produit : changer le document du site ne le change pas
export const modeleDuDocument = (d: Pick<DocumentContrat, 'type' | 'modele'>) => (d.modele as ModeleDocument | null) ?? modeleDe(d.type);
const champsDe = (m: ModeleDocument): Champ[] => m.sections.flatMap(s => s.champs.flat());
const tient = (c: Condition | undefined, v: Valeurs) => !c || (c.vaut === undefined ? !!v[c.champ] : v[c.champ] === c.vaut);

// ---------- valeurs saisies ----------

// Seuls les champs du document et ceux des signatures passent. `complet` : envoi ou signature, tout champ visible est
// exigé ; un brouillon garde ce qu'il a.
export function lireValeurs(m: ModeleDocument, brut: unknown, complet: boolean): { valeurs: Valeurs; grades: Valeurs } {
  const b = brut && typeof brut === 'object' && !Array.isArray(brut) ? brut as Record<string, unknown> : {};
  const texte = (cle: string) => String(b[cle] ?? '').trim().slice(0, 100);
  const champs = champsDe(m).filter(c => c.saisie !== 'piece');
  const valeurs: Valeurs = {}, grades: Valeurs = {};
  for (const c of champs) valeurs[c.cle] = texte(c.cle);
  for (const c of champs) {
    const v = valeurs[c.cle];
    if (c.saisie === 'choix' && !c.options?.some(o => o[0] === v)) valeurs[c.cle] = c.options?.[0]?.[0] ?? '';
    else if (c.saisie === 'grade' && v) {
      const g = gradeDe(v);
      if (!g) throw new Refus(`${c.libelle} : ce grade n’existe plus, choisissez-en un autre.`);
      grades[v] = g.libelle;
    } else if (c.saisie === 'date' && v && !jourValide(v)) throw new Refus(`${c.libelle} : date invalide.`);
    else if (c.saisie === 'nombre' && v && !/^\d{1,9}$/.test(v)) throw new Refus(`${c.libelle} : des chiffres uniquement.`);
    const min = c.auMoins ? champs.find(x => x.cle === c.auMoins) : undefined;
    if (complet && min && v && valeurs[min.cle] && tient(c.si, valeurs) && Number(v) < Number(valeurs[min.cle])) throw new Refus(`${c.libelle} : ne peut pas être inférieur à « ${min.libelle} ».`);
  }
  for (const cle of ['sigE', 'fait'] as const) valeurs[cle] = texte(cle);
  if (valeurs.fait && !jourValide(valeurs.fait)) throw new Refus('Fait le : date invalide.');
  valeurs.modeSig = b.modeSig === 'main' ? 'main' : 'discord';
  valeurs.sig = valeurs.modeSig === 'main' ? texte('sig') : '';
  if (complet) {
    const requis: [string, string][] = [
      ...champs.filter(c => tient(c.si, valeurs)).map(c => [c.cle, c.libelle] as [string, string]),
      ['sigE', 'Signature de l’employeur'], ...(valeurs.modeSig === 'main' ? [['sig', 'Nom de l’employé'] as [string, string]] : []), ['fait', 'Fait le'],
    ];
    const manquants = requis.filter(([cle]) => !valeurs[cle]).map(([, libelle]) => libelle.toLowerCase());
    if (manquants.length) throw new Refus(`Reste à remplir : ${manquants.join(', ')}.`);
  }
  return { valeurs, grades };
}

// ---------- création : valeurs proposées ----------

async function auteur(compte: Compte): Promise<{ nom: string; grade: string }> {
  const fiche = compte.discordId ? await prisma.employe.findUnique({ where: { discordId: compte.discordId } }) : null;
  return { nom: fiche ? nomComplet(fiche) : compte.nom || compte.pseudo || '', grade: fiche?.gradeCle ?? compte.gradeCle ?? '' };
}

// Le prochain document d'un employé : le contrat tant qu'aucun n'est signé, un avenant ensuite. `null` : aucun document
// de ce type sur le site, ou un document déjà en attente.
export async function prochainDocument(compte: Compte, e: Employe, docs: DocumentContrat[]) {
  if (docs.some(d => d.statut !== 'signe')) return null;
  const contrat = docs.find(d => d.type === 'contrat');
  const m = DOCUMENTS.find(d => d.type === (contrat ? 'avenant' : 'contrat'));
  if (!m) return null;
  const moi = await auteur(compte), origine = (contrat?.valeurs ?? {}) as Valeurs;
  const sources: Valeurs = {
    nomEmploye: nomComplet(e), telephone: e.telephone, rib: e.rib, gradeFiche: e.gradeCle,
    arrivee: versJour(e.dateArrivee) || jourParis(), aujourdhui: jourParis(), auteurNom: moi.nom, auteurGrade: moi.grade,
  };
  const valeurs: Valeurs = {};
  for (const c of champsDe(m)) {
    if (c.saisie === 'piece') continue;
    let v = c.source?.startsWith('contrat:') ? origine[c.source.slice(8)] ?? '' : sources[c.source ?? ''] ?? c.defaut ?? c.options?.[0]?.[0] ?? '';
    if (c.saisie === 'grade' && v && !gradeDe(v)) v = '';
    valeurs[c.cle] = v;
  }
  Object.assign(valeurs, { sigE: moi.nom, modeSig: 'discord', sig: '', fait: jourParis() });
  return { type: m.type, numero: m.type === 'avenant' ? docs.filter(d => d.type === 'avenant').length + 1 : 0, valeurs };
}

// ---------- ce que la fiche affiche ----------

export const documentsDe = (employeId: number) => prisma.documentContrat.findMany({ where: { employeId }, orderBy: { id: 'asc' } });

export function documentPublic(d: DocumentContrat) {
  return {
    id: d.id, type: d.type, numero: d.numero, titre: titreDe(d), statut: d.statut, valeurs: d.valeurs as Valeurs, grades: d.grades as Valeurs,
    envoye: !!d.envoyeLe, expireLe: d.expireLe, signeLe: d.signeLe, modele: d.modele as ModeleDocument | null,
  };
}

// grade à proposer : le dernier document signé dont le poste diffère du grade de la fiche, tant que la question n'a pas
// eu de réponse
export function gradeAProposer(e: Employe, docs: DocumentContrat[]): { id: number; grade: string } | null {
  const d = docs.filter(x => x.statut === 'signe').at(-1);
  if (!d || d.gradeDecideLe) return null;
  const champ = DOCUMENTS.find(m => m.type === d.type)?.champPoste;
  const grade = champ ? (d.valeurs as Valeurs)[champ] : '';
  return grade && grade !== e.gradeCle && gradeDe(grade) ? { id: d.id, grade } : null;
}

// ---------- pièce d'identité du document ----------

const imageDe = (d: DocumentContrat) => ({ cle: d.pieceCle!, url: d.pieceUrl ?? '', cleMini: d.pieceCleMini ?? '', urlMini: d.pieceUrlMini ?? '' });
async function retirer(j: Pick<Prisma.TransactionClient, 'imageRetiree'>, docs: DocumentContrat[]): Promise<void> {
  const data = docs.filter(d => d.pieceCle).map(imageDe);
  if (data.length) await j.imageRetiree.createMany({ data });
}
export const adressePiece = (d: DocumentContrat, e: Employe): string | null => d.pieceUrl ?? e.pieceIdentiteUrl;

// à l'envoi ou à la signature à la main : le document garde SA copie, la fiche peut changer (ou être purgée) ensuite
async function copierPiece(m: ModeleDocument, e: Employe, choisie?: Express.Multer.File): Promise<ImageEnregistree | null> {
  if (!champsDe(m).some(c => c.saisie === 'piece')) return null;
  // l'image choisie dans l'éditeur ; `{ buffer }` seul : le créneau d'envoi se libère avec l'image de la fiche, ensuite
  if (choisie) return enregistrerImage('identites', { buffer: choisie.buffer } as Express.Multer.File);
  if (!e.pieceIdentiteUrl) throw new Refus('Reste à remplir : pièce d’identité.');
  let buffer: Buffer;
  try { buffer = await lireImage(e.pieceIdentiteUrl); }
  catch { throw new Refus('La pièce d’identité est illisible sur le stockage : remplacez-la, puis réessayez.', 502); }
  return enregistrerImage('identites', { buffer } as Express.Multer.File);
}

// image déposée mais finalement pas gardée : jamais un fichier sur le stockage sans trace en base
async function abandonner(...images: (ImageEnregistree | null)[]): Promise<void> {
  for (const image of images) {
    if (!image) continue;
    const { cle, url, cleMini, urlMini } = image;
    await retirerImage(image).catch(() => prisma.imageRetiree.create({ data: { cle, url, cleMini, urlMini } }).catch(() => {}));
  }
}

// ---------- écriture ----------

// une écriture à la fois par employé : « un seul document en attente » se vérifie dans la transaction
const verrou = (tx: Prisma.TransactionClient, employeId: number) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'contrat-travail:' + employeId}))`;

// Crée (id nul) ou modifie un document non signé. Modifier annule le lien déjà envoyé. `fichier` : la pièce d'identité
// choisie dans l'éditeur, qui n'entre sur la fiche que si le document est enregistré.
export async function enregistrer(acteur: Compte, e: Employe, id: number | null, b: Record<string, unknown>, nomActeur: string, fichier?: Express.Multer.File): Promise<DocumentContrat> {
  const action = b.action === 'envoyer' || b.action === 'signer' ? b.action : 'brouillon';
  const docs = await documentsDe(e.id);
  const existant = id === null ? null : docs.find(d => d.id === id);
  if (existant === undefined) throw new Refus('Document introuvable.', 404);
  if (existant?.statut === 'signe') throw new Refus('Un document signé ne se modifie plus.', 409);
  const type = existant?.type ?? (docs.some(d => d.type === 'contrat' && d.statut === 'signe') ? 'avenant' : 'contrat');
  const m = modeleDe(type);
  const { valeurs, grades } = lireValeurs(m, b.valeurs, action !== 'brouillon');
  if (action === 'envoyer') {
    if (valeurs.modeSig !== 'discord') throw new Refus('Choisissez « Envoyer un lien à signer ».');
    if (!e.discordId) throw new Refus('Reliez d’abord la fiche à son compte Discord.', 409);
    if (e.statut !== 'actif') throw new Refus(PARTI, 409);
  }
  if (action === 'signer' && valeurs.modeSig !== 'main') throw new Refus('Choisissez « Écrire son nom ici ».');
  if (fichier && !droitsRh(acteur).has('piece')) throw new Refus('Vous n’avez pas le droit de gérer les pièces d’identité.', 403);
  const piece = action === 'brouillon' ? null : await copierPiece(m, e, fichier);
  let fiche: ImageEnregistree | null = null;
  try { if (fichier) fiche = await enregistrerImage('identites', fichier); }
  catch (err) { await abandonner(piece); throw err; }
  const data = {
    valeurs, grades,
    modele: action === 'brouillon' ? Prisma.DbNull : m as unknown as Prisma.InputJsonValue,
    statut: action === 'signer' ? 'signe' : action === 'envoyer' ? 'attente' : 'brouillon',
    jeton: action === 'envoyer' ? crypto.randomBytes(24).toString('hex') : null,
    expireLe: action === 'envoyer' ? new Date(Date.now() + VALIDITE_LIEN_MS) : null,
    envoyeLe: null, envoyeParId: action === 'envoyer' ? acteur.id : null, signeLe: action === 'signer' ? new Date() : null,
    pieceCle: piece?.cle ?? null, pieceUrl: piece?.url ?? null, pieceCleMini: piece?.cleMini ?? null, pieceUrlMini: piece?.urlMini ?? null,
  };
  const document = await prisma.$transaction(async tx => {
    await verrou(tx, e.id);
    const avant = await tx.documentContrat.findMany({ where: { employeId: e.id } });
    let d: DocumentContrat;
    if (id === null) {
      if (avant.some(x => x.statut !== 'signe')) throw new Refus('Un document est déjà en attente pour cet employé.', 409);
      if (type === 'contrat' && avant.some(x => x.type === 'contrat')) throw new Refus('Cet employé a déjà un contrat : créez un avenant.', 409);
      d = await tx.documentContrat.create({ data: { ...data, employeId: e.id, type, numero: type === 'avenant' ? avant.filter(x => x.type === 'avenant').length + 1 : 0 } });
    } else {
      const cible = avant.find(x => x.id === id);
      if (!cible || cible.statut === 'signe') throw new Refus('Ce document vient d’être signé ou supprimé.', 409);
      await retirer(tx, [cible]);
      d = await tx.documentContrat.update({ where: { id }, data });
    }
    if (piece) await confirmerEnvoi(tx, piece);
    const quoi = action === 'signer' ? 'signé (nom écrit à la main)' : action === 'envoyer' ? 'envoyé pour signature' : id === null ? 'créé' : 'modifié';
    await consignerHistorique(tx, e.id, nomActeur, [{ type: 'contrat', texte: `${titreDe(d)} : ${quoi}` }], acteur.id);
    return d;
  }).catch(async err => { await abandonner(piece, fiche); throw err; });
  if (fiche) {
    try { await changerPieceIdentite(e.id, fiche, nomActeur, undefined, undefined, acteur.id); }
    catch (err) { await abandonner(fiche); throw err; }
  }
  return document;
}

export async function supprimer(acteur: Compte, d: DocumentContrat, nomActeur: string): Promise<void> {
  await prisma.$transaction(async tx => {
    await verrou(tx, d.employeId);
    const cible = await tx.documentContrat.findUnique({ where: { id: d.id } });
    if (!cible || cible.statut === 'signe') throw new Refus('Un document signé ne se supprime pas.', 409);
    await tx.documentContrat.delete({ where: { id: d.id } });
    await retirer(tx, [cible]);
    await consignerHistorique(tx, d.employeId, nomActeur, [{ type: 'contrat', texte: `${titreDe(d)} : supprimé` }], acteur.id);
  });
}

// ---------- envoi sur Discord : ticket de l'employé, sinon message privé ----------

export type Envoi = { ou: 'ticket' | 'prive' } | { erreur: string } | { aConfirmer: { texte: string; pour: string; confirme: string } };

// un ticket aussi ouvert à une autre personne n'est utilisé qu'avec la confirmation de ce qui a été montré (`confirme`)
async function deposer(discordId: string, content: string, confirme: unknown): Promise<'ticket' | 'prive' | { doute: Doute }> {
  const categories = idsRegles('agenda_categories_tickets');
  const salons = categories.length ? await appelBot('GET', `/guilds/${config.discord.guildId}/channels`) : null;
  const ticket = salons ? choisirTicket(salons, discordId, categories) : null;
  if (ticket) {
    const doute = await douteTicket(salons, discordId, categories, config.discord.guildId, appelBot);
    if (doute && confirme !== doute.cle) return { doute };
    await posterMessage(ticket, { content }, [discordId]);
    return 'ticket';
  }
  const prive = await appelBot('POST', '/users/@me/channels', { recipient_id: discordId }) as { id?: unknown } | null;
  if (!prive || !ID_DISCORD.test(String(prive.id))) throw new ErreurDiscord(0, 'Discord n’a pas ouvert la conversation privée.');
  await posterMessage(String(prive.id), { content });
  return 'prive';
}

// Envoie (ou renvoie) le lien d'un document en attente. Un lien expiré est remplacé. L'échec ne défait rien : le
// document reste « Pas encore envoyé » et le lien se renvoie.
export async function envoyerLien(acteur: Compte, d: DocumentContrat, e: Employe, confirme?: unknown): Promise<Envoi> {
  if (d.statut !== 'attente') throw new Refus('Ce document n’attend pas de signature.', 409);
  if (!e.discordId) throw new Refus('Reliez d’abord la fiche à son compte Discord.', 409);
  if (e.statut !== 'actif') throw new Refus(PARTI, 409);
  const jeton = d.jeton && d.expireLe && d.expireLe.getTime() > Date.now() ? d.jeton : crypto.randomBytes(24).toString('hex');
  await prisma.documentContrat.update({ where: { id: d.id }, data: { jeton, expireLe: new Date(Date.now() + VALIDITE_LIEN_MS), envoyeParId: acteur.id } });
  if (!botDiscordConfigure()) return { erreur: 'Le bot Discord n’est pas relié au site : demandez-le à la personne qui s’occupe du site.' };
  const prenom = e.prenom.replace(/[\\*_~`|>@#[\]()-]/g, c => `\\${c}`);
  const quoi = d.type === 'contrat' ? 'contrat de travail' : 'avenant';
  try {
    const ou = await deposer(e.discordId, `Bonjour ${prenom}, votre **${quoi}** est prêt. Relisez-le puis signez-le : [lien valable 7 jours](${config.baseUrl}/gestion/contrat-signature.html?jeton=${jeton}).`, confirme);
    if (typeof ou !== 'string') return { aConfirmer: { texte: texteDoute([{ nom: nomComplet(e), doute: ou.doute }]), pour: nomComplet(e), confirme: ou.doute.cle } };
    await prisma.documentContrat.update({ where: { id: d.id }, data: { envoyeLe: new Date() } });
    return { ou };
  } catch (err) {
    if (!(err instanceof ErreurDiscord)) throw err;
    console.error('[contrats] lien non envoyé :', err.message);
    return { erreur: err.code === 50007 ? `${nomComplet(e)} n’a pas de ticket et ses messages privés sont fermés. Demandez-lui de les ouvrir, puis renvoyez le lien.` : `${err.message} Renvoyez le lien.` };
  }
}

// ---------- page de signature ----------

// inconnu, déjà servi, périmé ou employé parti : même réponse (rien n'indique qu'un jeton a existé)
// le document porte le RIB et la pièce d'identité : seul l'employé concerné le lit par ce lien
export async function documentPourSigner(jeton: string, identite: IdentiteVerifiee) {
  const d = /^[0-9a-f]{48}$/.test(jeton) ? await prisma.documentContrat.findUnique({ where: { jeton }, include: { employe: true } }) : null;
  if (!d || d.statut !== 'attente' || !d.expireLe || d.expireLe.getTime() < Date.now() || d.employe.statut !== 'actif') throw new Refus('Ce lien n’existe pas, a déjà servi ou a expiré. Demandez-en un nouveau.', 404);
  if (d.employe.discordId !== identite.id) throw new Refus('Ce document est destiné à une autre personne : connectez-vous avec votre propre compte Discord.', 403);
  return d;
}

export async function signer(jeton: string, identite: IdentiteVerifiee, nom: unknown): Promise<void> {
  const d = await documentPourSigner(jeton, identite);
  const sig = String(nom ?? '').trim().slice(0, 100);
  if (!sig) throw new Refus('Écrivez votre nom pour signer.');
  await prisma.$transaction(async tx => {
    await verrou(tx, d.employeId);
    const { count } = await tx.documentContrat.updateMany({
      where: { id: d.id, jeton, statut: 'attente' },
      data: { statut: 'signe', signeLe: new Date(), jeton: null, expireLe: null, signataireDiscordId: identite.id, signatairePseudo: identite.pseudo.slice(0, 100), valeurs: { ...d.valeurs as Valeurs, sig } },
    });
    if (!count) throw new Refus('Ce lien a déjà servi. Demandez-en un nouveau.', 404);
    await consignerHistorique(tx, d.employeId, nomComplet(d.employe), [{ type: 'contrat', texte: `${titreDe(d)} : signé` }]);
  });
}

// ---------- grade après signature ----------

export async function deciderGrade(acteur: Compte, e: Employe, documentId: number, appliquer: boolean, nomActeur: string): Promise<void> {
  const p = gradeAProposer(e, await documentsDe(e.id));
  if (!p || p.id !== documentId) throw new Refus('Ce grade a déjà été traité.', 409);
  if (appliquer) {
    if (!droitsRh(acteur).has('modifier')) throw new Refus('Changer le grade demande aussi la permission « Modifier une fiche ».', 403);
    if (!peut(acteur, 'comptes')) throw new Refus('Changer le grade demande aussi la permission « Gérer les comptes ».', 403);
    verifierHierarchie(acteur, e, p.grade);
    await verifierDroitsDuCompte(acteur, e.discordId, p.grade);
  } else verifierHierarchie(acteur, e);
  await prisma.$transaction(async tx => {
    if (appliquer) {
      await tx.employe.update({ where: { id: e.id }, data: { gradeCle: p.grade } });
      await consignerHistorique(tx, e.id, nomActeur, lignesHistorique(e, { gradeCle: p.grade }), acteur.id);
    }
    await tx.documentContrat.update({ where: { id: documentId }, data: { gradeDecideLe: new Date() } });
  });
  if (appliquer) await actualiserGrades([e.discordId]);
}

// ---------- accueil, suppression de fiche, purge ----------

// documents signés par l'employé que la personne qui les a envoyés n'a pas encore traités (Accueil)
export async function signaturesAVoir(compte: Compte): Promise<{ employeId: number; texte: string }[]> {
  // pas de « take » en base : les documents déjà vus, sans grade à confirmer, gardent gradeDecideLe vide et rempliraient la page
  const docs = await prisma.documentContrat.findMany({ where: { envoyeParId: compte.id, statut: 'signe', signataireDiscordId: { not: null }, gradeDecideLe: null }, select: { type: true, valeurs: true, vuLe: true, employeId: true, employe: true }, orderBy: { signeLe: 'desc' } });
  return docs.flatMap(d => {
    const champ = DOCUMENTS.find(m => m.type === d.type)?.champPoste;
    const grade = champ ? (d.valeurs as Valeurs)[champ] : '';
    const aConfirmer = !!grade && grade !== d.employe.gradeCle && !!gradeDe(grade) && peut(compte, 'comptes') && droitsRh(compte).has('modifier');
    if (!aConfirmer && d.vuLe) return [];
    return [{ employeId: d.employeId, texte: `${d.type === 'contrat' ? 'contrat' : 'avenant'} signé par ${nomComplet(d.employe)}${aConfirmer ? ' : grade à confirmer' : ''}` }];
  }).slice(0, 20);
}

// fiche supprimée : ses documents partent avec elle (cascade), leurs copies de pièce vont au nettoyage du stockage
export async function retirerImagesDe(tx: Prisma.TransactionClient, employeId: number): Promise<void> {
  await retirer(tx, await tx.documentContrat.findMany({ where: { employeId, pieceCle: { not: null } } }));
}

// tâche quotidienne (purge.ts) : documents d'un employé parti depuis plus de 90 jours (confidentialite.html)
export async function purgerContrats(): Promise<number> {
  const limite = new Date(Date.now() - CONSERVATION_JOURS * 24 * 3600e3);
  return prisma.$transaction(async tx => {
    const docs = await tx.documentContrat.findMany({ where: { employe: { statut: 'inactif', dateDepart: { lt: limite } } } });
    await retirer(tx, docs);
    return (await tx.documentContrat.deleteMany({ where: { id: { in: docs.map(d => d.id) } } })).count;
  });
}

export const gradesDocument = () => tousLesGrades().map(g => ({ cle: g.cle, libelle: g.libelle }));
