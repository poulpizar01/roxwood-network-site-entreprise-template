// ENTREPRISE — ressources humaines : la fiche employé, source de vérité de l'identité, du grade et du statut (table
// employes). Logique partagée par les routes (routes/rh.ts) et le traitement des candidatures du bot Discord.
// Permissions (vérifiées côté serveur, l'interface ne fait que suivre) : rh-voir, rh-creer, rh-modifier,
// rh-desactiver, rh-reactiver, rh-notes-voir (notes internes), rh-supprimer (suppression définitive d'une fiche), rh-sensible-voir / rh-sensible (téléphone, RIB : consulter / modifier), rh-piece-voir /
// rh-piece (pièce d'identité), rh-sanctions-voir / rh-sanctionner, rh-parametrer (recrutement : origine bot ou site, formulaire, pièces demandées, fiche
// créée à l'acceptation). Elles se cochent par grade dans la page Grades ; le super-admin et le compte propriétaire les ont toutes.
import { recrutementSiteActif } from './recrutement-mode.js';
import { completerDepuisBot, enregistrerEmbauche, ficheActiveDe, nommerFiches } from './prime-recrutement.js';
import crypto from 'node:crypto';
import { Prisma, type Compte, type Employe } from '../generated/prisma/client.js';
import { confirmerEnvoi, type ImageEnregistree } from '../socle/images.js';
import { prisma } from '../socle/db.js';
import { auDessusDe, estAdmin, gradeDe, peut, peutAccorder, permissionsDe, rang, tousLesGrades } from '../socle/droits.js';
import { actualiserGrades } from '../socle/grades-imposes.js';
import { gradeALaConnexion } from '../socle/grade-connexion.js';
import { definirReglage, reglage } from '../socle/reglages.js';
import type { EvenementBot } from '../socle/contrat.js';
import { debutSemaineParis, finSemaineParis, jourParis, jourValide, normaliserPseudo, normaliserTexte, texteBorne as texte, versDate, versJour } from './texte.js';

export const DROITS_RH = ['voir', 'notes-voir', 'creer', 'modifier', 'desactiver', 'reactiver', 'supprimer', 'sensible-voir', 'sensible', 'piece-voir', 'piece', 'parametrer', 'sanctions-voir', 'sanctionner', 'contrats-voir', 'contrats'] as const;
export type DroitRh = typeof DROITS_RH[number];
// droits RH d'un compte ; rien sans rh-voir (toute action suppose de pouvoir consulter les fiches)
export const droitsRh = (c: Compte): Set<DroitRh> =>
  peut(c, 'rh-voir') ? new Set(DROITS_RH.filter(d => peut(c, `rh-${d}`))) : new Set();

import { Refus } from './refus.js';
export { Refus };

// ---------- lecture ----------

export const nomComplet = (e: Pick<Employe, 'prenom' | 'nom' | 'discordPseudo' | 'idUnique'>) =>
  `${e.prenom} ${e.nom}`.trim() || e.discordPseudo || e.idUnique;

// Notes internes : avec rh-notes-voir seulement, sur une fiche d'un grade sous le sien, et jamais la sienne (même si son
// grade de fiche est inférieur à celui de son compte). Le propriétaire du site voit tout.
export const peutLireNotes = (acteur: Compte, e: Pick<Employe, 'discordId' | 'gradeCle'>): boolean =>
  acteur.proprietaire || (droitsRh(acteur).has('notes-voir') && auDessusDe(acteur, e.gradeCle) && (!e.discordId || e.discordId !== acteur.discordId));

// Pièce d'identité : avec le droit de la consulter, sur une fiche d'un grade sous le sien ou sur la sienne. Son adresse
// n'est envoyée qu'avec la fiche détaillée, jamais avec la liste. Le propriétaire du site voit tout.
export const peutVoirPiece = (acteur: Compte, e: Pick<Employe, 'discordId' | 'gradeCle'>): boolean =>
  acteur.proprietaire || (droitsRh(acteur).has('piece-voir') && (auDessusDe(acteur, e.gradeCle) || (!!e.discordId && e.discordId === acteur.discordId)));

// Fiche telle qu'envoyée au navigateur : téléphone et RIB n'y figurent QUE pour un compte qui a rh-sensible-voir, et
// seulement dans la fiche détaillée (`detaillee`), jamais dans la liste de tout l'effectif — jamais masqués côté interface seulement.
export function fichePublique(e: Employe, droits: Set<DroitRh>, detaillee = false) {
  const g = gradeDe(e.gradeCle);
  return {
    id: e.id, idUnique: e.idUnique, idProvisoire: e.idProvisoire, prenom: e.prenom, nom: e.nom, nomComplet: nomComplet(e),
    discordId: e.discordId ?? '', discordPseudo: e.discordPseudo,
    grade: e.gradeCle, gradeLibelle: g?.libelle ?? e.gradeCle, gradeCouleur: g?.couleur ?? null, statut: e.statut,
    dateArrivee: versJour(e.dateArrivee), dateDepart: versJour(e.dateDepart),
    aCompleter: !e.prenom || !e.nom || e.idProvisoire,
    ...(detaillee && droits.has('sensible-voir') && { telephone: e.telephone, rib: e.rib }),
  };
}

// ---------- historique d'une fiche : écrit par le serveur à chaque changement, jamais saisi ----------

type Entree = { type: string; texte: string };
type Journal = Pick<Prisma.TransactionClient, 'historiqueEmploye'>;
// compteId : le compte qui agit (le nom `auteur` n'est qu'un affichage, il se modifie) ; absent pour le bot et les tâches automatiques
export const consignerHistorique = (j: Journal, employeId: number, auteur: string, entrees: Entree[], compteId?: number) =>
  entrees.length ? j.historiqueEmploye.createMany({ data: entrees.map(e => ({ employeId, auteur: auteur.slice(0, 100), compteId: compteId ?? null, type: e.type, texte: e.texte.slice(0, 300) })) }) : Promise.resolve();

const jourFr = (d: Date | null) => { const j = versJour(d); return j ? j.split('-').reverse().join('/') : ''; };
const libelleGrade = (cle: string) => gradeDe(cle)?.libelle ?? cle;

// ce que change une écriture de fiche (`c` : les champs envoyés, déjà contrôlés par lireChamps) ; le téléphone, le RIB
// et les notes sont signalés sans leur valeur
export function lignesHistorique(avant: Employe, c: Champs): Entree[] {
  const l: Entree[] = [];
  if (c.gradeCle && c.gradeCle !== avant.gradeCle) l.push({ type: 'grade', texte: `Grade : ${libelleGrade(avant.gradeCle)} → ${libelleGrade(c.gradeCle)}` });
  const statutChange = !!c.statut && c.statut !== avant.statut;
  if (statutChange) l.push({ type: 'statut', texte: c.statut === 'inactif' ? `Départ enregistré${c.dateDepart ? ` (${jourFr(c.dateDepart)})` : ''}` : 'Réintégré dans l’effectif' });
  const identite = ([['prenom', 'prénom'], ['nom', 'nom'], ['idUnique', 'ID Unique'], ['discordId', 'ID Discord'], ['discordPseudo', 'pseudo Discord']] as const)
    .filter(([cle]) => c[cle] !== undefined && (c[cle] ?? '') !== (avant[cle] ?? '')).map(([, libelle]) => libelle);
  if (identite.length) l.push({ type: 'identite', texte: `Identité modifiée (${identite.join(', ')})` });
  if (!statutChange) {
    const dates = ([['dateArrivee', 'arrivée'], ['dateDepart', 'départ']] as const)
      .filter(([cle]) => c[cle] !== undefined && jourFr(c[cle] ?? null) !== jourFr(avant[cle])).map(([, libelle]) => libelle);
    if (dates.length) l.push({ type: 'dates', texte: `Dates modifiées (${dates.join(', ')})` });
  }
  if (c.telephone !== undefined && c.telephone !== avant.telephone) l.push({ type: 'contact', texte: 'Téléphone modifié' });
  if (c.rib !== undefined && c.rib !== avant.rib) l.push({ type: 'contact', texte: 'RIB modifié' });
  if (c.notes !== undefined && c.notes !== avant.notes) l.push({ type: 'notes', texte: 'Notes internes modifiées' });
  return l;
}

export async function historiqueDe(employeId: number) {
  const lignes = await prisma.historiqueEmploye.findMany({ where: { employeId }, orderBy: [{ creeLe: 'desc' }, { id: 'desc' }], take: 200, select: { id: true, type: true, texte: true, auteur: true, creeLe: true } });
  const nommer = await nommerFiches(lignes.map(l => l.texte));
  return lignes.map(l => ({ ...l, texte: nommer(l.texte) }));
}

// ---------- pièce d'identité : une image par fiche, 90 jours après le départ au plus ----------

const PIECE_JOURS = 90;
// Pose (ou retire, `nouvelle` nul) la pièce. L'image remplacée n'est pas effacée ici : elle part dans la file de
// nettoyage du stockage (images-retirees.ts) dans la même transaction, jamais un fichier en ligne sans trace en base.
export async function changerPieceIdentite(id: number, nouvelle: ImageEnregistree | null, auteur: string, texteHistorique?: string, seulementSiParti?: Date, compteId?: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'piece-identite:' + id}))`;
    const avant = await tx.employe.findUnique({ where: { id }, select: { statut: true, dateDepart: true, pieceIdentiteCle: true, pieceIdentiteUrl: true, pieceIdentiteCleMini: true, pieceIdentiteUrlMini: true } });
    if (!avant) throw new Refus('Employé introuvable.', 404);
    if (!nouvelle && !avant.pieceIdentiteCle) return;
    // purge : l'employé a pu être réintégré entre la lecture de la liste et ce verrou
    if (seulementSiParti && !(avant.statut === 'inactif' && avant.dateDepart && avant.dateDepart < seulementSiParti)) return;
    await tx.employe.update({ where: { id }, data: nouvelle
      ? { pieceIdentiteCle: nouvelle.cle, pieceIdentiteUrl: nouvelle.url, pieceIdentiteCleMini: nouvelle.cleMini, pieceIdentiteUrlMini: nouvelle.urlMini }
      : { pieceIdentiteCle: null, pieceIdentiteUrl: null, pieceIdentiteCleMini: null, pieceIdentiteUrlMini: null } });
    if (nouvelle) await confirmerEnvoi(tx, nouvelle);
    if (avant.pieceIdentiteCle) await tx.imageRetiree.create({ data: { cle: avant.pieceIdentiteCle, url: avant.pieceIdentiteUrl ?? '', cleMini: avant.pieceIdentiteCleMini ?? '', urlMini: avant.pieceIdentiteUrlMini ?? '' } });
    await consignerHistorique(tx, id, auteur, [{ type: 'piece', texte: texteHistorique ?? (nouvelle ? (avant.pieceIdentiteCle ? 'Pièce d’identité remplacée' : 'Pièce d’identité ajoutée') : 'Pièce d’identité retirée') }], compteId);
  });
}

// Suppression définitive d'une fiche : ce qui identifiait la personne part avec elle (sanctions, historique, pièce
// d'identité, candidature). Sur les semaines DOT verrouillées (leur copie JSON est figée) tout part : factures encaissées,
// ventes, services, primes, « payé ». Sur les semaines non verrouillées, chiffre d'affaires, quotas et services ne bougent
// pas : factures, ventes et services restent, détachés de la personne (nom et ID Discord vidés). Ses primes partent sur toutes les semaines. La pièce passe par la file de
// nettoyage du stockage.
export async function supprimerFiche(id: number): Promise<string> {
  const { anonymiserEntretien } = await import('./candidatures.js');   // import tardif : candidatures.ts importe déjà rh.ts
  const nom = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'piece-identite:' + id}))`;
    const e = await tx.employe.findUnique({ where: { id } });
    if (!e) throw new Refus('Employé introuvable.', 404);
    const lie = { where: { employeId: id } };
    // bornes calculées une fois par semaine verrouillée : convertir chaque ligne en semaine de Paris bloquait le serveur
    const plages = (await tx.declarationDot.findMany({ select: { semaine: true } })).map(d => { const debut = debutSemaineParis(versJour(d.semaine)); return { debut, fin: finSemaineParis(debut) }; });
    const figee = (instant: Date) => plages.some(p => instant >= p.debut && instant < p.fin);
    const separer = <T extends { id: number }>(l: T[], date: (x: T) => Date) => ({ figes: l.filter(x => figee(date(x))).map(x => x.id), ouverts: l.filter(x => !figee(date(x))).map(x => x.id) });
    const factures = await tx.facture.findMany({ ...lie, select: { id: true, dateFacture: true, avoirDeId: true } });
    // un avoir suit sa facture d'origine (figée : effacé avec elle ; ouverte : détaché avec elle), jamais sa propre date
    const origines = new Map((await tx.facture.findMany({ where: { id: { in: factures.flatMap(x => x.avoirDeId ? [x.avoirDeId] : []) } }, select: { id: true, dateFacture: true } })).map(o => [o.id, o.dateFacture]));
    const f = separer(factures, x => (x.avoirDeId && origines.get(x.avoirDeId)) || x.dateFacture);
    const r = separer(await tx.run.findMany({ ...lie, select: { id: true, creeLe: true } }), x => x.creeLe);
    const s = separer(await tx.service.findMany({ ...lie, select: { id: true, debut: true } }), x => x.debut);
    // l'avoir d'une facture effacée part avec elle (même sort : sans clé étrangère, il resterait orphelin dans les totaux)
    const avoirs = (await tx.facture.findMany({ where: { avoirDeId: { in: f.figes } }, select: { id: true } })).map(a => a.id);
    await tx.facture.deleteMany({ where: { id: { in: [...f.figes, ...avoirs] } } }); await tx.facture.updateMany({ where: { id: { in: f.ouverts } }, data: { employeId: null } });
    await tx.run.deleteMany({ where: { id: { in: r.figes } } }); await tx.run.updateMany({ where: { id: { in: r.ouverts } }, data: { employeId: null, vendeurNom: '', vendeurDiscordId: null, description: '', motif: '', journal: [] } });
    await tx.service.deleteMany({ where: { id: { in: s.figes } } }); await tx.service.updateMany({ where: { id: { in: s.ouverts } }, data: { employeId: null, employeNom: '', discordId: null } });
    // commissions : sur une semaine ouverte, plus d'émetteur, donc rien d'affiché ni de dû ; une semaine figée reste telle quelle
    const emises = separer(await tx.facture.findMany({ where: { emetteurId: id }, select: { id: true, dateFacture: true } }), x => x.dateFacture);
    await tx.facture.updateMany({ where: { id: { in: emises.ouverts } }, data: { emetteurId: null } });
    // son ID Discord de recruteur sur les candidatures des autres
    if (e.discordId) await tx.arriveeBot.updateMany({ where: { recruteurDiscordId: e.discordId }, data: { recruteurDiscordId: '' } });
    // les lignes qui restent ne gardent ni nom ni ID Discord de la personne (confidentialite.html : la fiche supprimée ne laisse rien d'identifiant)
    if (f.ouverts.length) await tx.$executeRaw`UPDATE factures SET details = details - 'playerDiscord' - 'playerName' - 'description' WHERE id IN (${Prisma.join(f.ouverts)}) AND jsonb_typeof(details) = 'object'`;
    await tx.primeEmployeSemaine.deleteMany(lie);
    // recruteur supprimé : plus personne à payer. Recrue supprimée : la ligne reste, le recruteur garde sa prime (aucun nom dedans).
    await tx.primeRecrutement.updateMany({ where: { recruteurId: id }, data: { recruteurId: null, sansPrime: true, motif: 'Fiche du recruteur supprimée' } });
    await tx.primeRecrutement.updateMany({ where: { employeId: id, recruteurId: null }, data: { sansPrime: true } });
    await tx.annonce.updateMany({ where: { decorateurId: id }, data: { decorateurId: null } });
    await (await import('./tombola.js')).oublierEmploye(tx, id);
    await (await import('./stock.js')).oublierPersonneStock(tx, e.discordId, nomComplet(e));   // mouvements de coffre : gardés, sans son nom
    await (await import('./contrats-travail.js')).retirerImagesDe(tx, id);   // contrats et avenants : supprimés avec la fiche (cascade)
    // candidature déposée sur le site (nom, réponses, pièces) : elle part avec la fiche, ses pièces au nettoyage du stockage
    const candidatures = await tx.candidature.findMany({ where: { OR: [{ employeId: id }, ...(e.discordId ? [{ discordId: e.discordId }] : [])] }, include: { pieces: true } });
    for (const c of candidatures) {
      if (c.pieces.length) await tx.imageRetiree.createMany({ data: c.pieces.map(p => ({ cle: p.cle, url: p.url, cleMini: p.cleMini, urlMini: p.urlMini })) });
      await anonymiserEntretien(tx, c);
      await tx.candidature.delete({ where: { id: c.id } });
    }
    await tx.arriveeBot.deleteMany(lie); await tx.sanction.deleteMany(lie); await tx.paiementFicheDot.deleteMany(lie); await tx.historiqueEmploye.deleteMany(lie);
    if (e.pieceIdentiteCle) await tx.imageRetiree.create({ data: { cle: e.pieceIdentiteCle, url: e.pieceIdentiteUrl ?? '', cleMini: e.pieceIdentiteCleMini ?? '', urlMini: e.pieceIdentiteUrlMini ?? '' } });
    await tx.employe.delete({ where: { id } });
    return e;
  }, { timeout: 60_000 });
  if (nom.statut === 'actif') await actualiserGrades([nom.discordId]);   // son compte retombe sur son rôle Discord
  return nomComplet(nom);
}

// tâche quotidienne (purge.ts) : la pièce d'un employé parti depuis plus de 90 jours est effacée (confidentialite.html)
export async function purgerPiecesIdentite(): Promise<number> {
  const limite = new Date(Date.now() - PIECE_JOURS * 24 * 3600e3);
  const fiches = await prisma.employe.findMany({ where: { statut: 'inactif', dateDepart: { lt: limite }, pieceIdentiteCle: { not: null } }, select: { id: true } });
  let effacees = 0;
  for (const f of fiches) {
    // une fiche en échec ne bloque ni les autres, ni le reste de la purge du jour
    try { await changerPieceIdentite(f.id, null, 'Automatique', `Pièce d’identité effacée (${PIECE_JOURS} jours après le départ)`, limite); effacees++; }
    catch (e) { console.error('[purge] pièce d’identité', f.id, e); }
  }
  return effacees;
}

// Fiche de son propre compte (Mon compte) : téléphone et RIB modifiables par l'employé lui-même — seule exception à
// « sa propre fiche ne se modifie que par un supérieur » (verifierHierarchie), le grade et l'ID restent hors d'atteinte.
export async function maFiche(discordId: string | null | undefined) {
  if (!discordId) return null;
  const e = await prisma.employe.findUnique({ where: { discordId } });
  if (!e) return null;
  return { id: e.id, idUnique: e.idUnique, idProvisoire: e.idProvisoire, telephone: e.telephone, rib: e.rib, dateArrivee: versJour(e.dateArrivee) };
}

export async function definirMaFiche(discordId: string | null | undefined, b: Record<string, unknown>): Promise<void> {
  if (!discordId) throw new Refus('Aucune fiche employé n’est reliée à votre compte Discord.', 404);
  const e = await prisma.employe.findUnique({ where: { discordId } });
  if (!e) throw new Refus('Aucune fiche employé n’est reliée à votre compte Discord.', 404);
  // seuls les champs envoyés changent : un appel qui ne porte que le téléphone ne doit pas effacer le RIB (ni l'inverse)
  const data: { telephone?: string; rib?: string } = {};
  if (b.telephone !== undefined) data.telephone = texte(b.telephone, 30);
  if (b.rib !== undefined) data.rib = texte(b.rib, 60);
  if (Object.keys(data).length) {
    await prisma.$transaction(async tx => {
      await tx.employe.update({ where: { id: e.id }, data });
      await consignerHistorique(tx, e.id, nomComplet(e), lignesHistorique(e, data));
    });
  }
}

// ordre d'affichage : actifs d'abord, puis par grade (position dans la page Grades), puis par nom
export function trierEmployes<T extends { statut: string; grade: string; nomComplet: string }>(liste: T[]): T[] {
  const rang = (cle: string) => gradeDe(cle)?.position ?? Number.MAX_SAFE_INTEGER;
  return liste.sort((a, b) => (a.statut === b.statut ? 0 : a.statut === 'actif' ? -1 : 1) || rang(a.grade) - rang(b.grade) || a.nomComplet.localeCompare(b.nomComplet, 'fr'));
}

// ---------- écriture ----------

type Champs = Partial<Omit<Employe, 'id' | 'creeLe' | 'majLe'>>;

// Champs envoyés par le formulaire → valeurs propres. `existante` : la fiche actuelle (modification), absente à la
// création. Lève Refus avec un message à afficher tel quel.
export function lireChamps(b: Record<string, unknown>, existante: Employe | null): Champs {
  const c: Champs = {};
  const pris = (cle: string) => b[cle] !== undefined;
  if (!existante || pris('idUnique')) {
    const id = texte(b.idUnique, 40);
    if (!id) throw new Refus('L’ID Unique est obligatoire.');
    // l'ID Unique de l'entreprise est un numéro ; seul l'ID provisoire que le site crée lui-même (PROV-…, candidature
    // sans ID) porte des lettres, en attendant d'être remplacé
    if (!/^\d{1,12}$/.test(id) && !/^PROV-[\w-]+$/.test(id)) throw new Refus('L’ID Unique ne contient que des chiffres, par exemple 42.');
    c.idUnique = id;
    c.idUniqueNormalise = id.toLowerCase();
  }
  for (const [cle, libelle] of [['prenom', 'Le prénom'], ['nom', 'Le nom']] as const) {
    if (!existante || pris(cle)) {
      c[cle] = texte(b[cle], 60);
      if (!c[cle]) throw new Refus(`${libelle} est obligatoire.`);
    }
  }
  if (!existante || pris('grade')) {
    const g = gradeDe(texte(b.grade, 20));
    if (!g) throw new Refus('Grade invalide.');
    c.gradeCle = g.cle;
  }
  if (pris('notes')) c.notes = texte(b.notes, 1000);
  if (pris('telephone')) c.telephone = texte(b.telephone, 30);
  if (pris('rib')) c.rib = texte(b.rib, 60);
  if (pris('discordId')) {
    const id = texte(b.discordId, 22);
    if (id && !/^\d{15,22}$/.test(id)) throw new Refus('L’ID Discord est un nombre de 15 à 22 chiffres (clic droit sur le profil → Copier l’identifiant).');
    c.discordId = id || null;
  }
  if (pris('discordPseudo')) {
    c.discordPseudo = texte(b.discordPseudo, 100);
    c.discordPseudoNormalise = c.discordPseudo ? normaliserPseudo(c.discordPseudo) : null;
  }
  for (const [cle, colonne, libelle] of [['dateArrivee', 'dateArrivee', 'La date d’arrivée'], ['dateDepart', 'dateDepart', 'La date de départ']] as const) {
    if (pris(cle)) {
      const v = texte(b[cle], 10);
      if (v && !jourValide(v)) throw new Refus(`${libelle} doit être une date valide (AAAA-MM-JJ).`);
      if (cle === 'dateDepart' && v > jourParis()) throw new Refus('La date de départ ne peut pas être dans le futur : saisissez le jour du départ ou une date passée.');
      c[colonne] = v ? versDate(v) : null;
    }
  }
  if (!existante && !c.dateArrivee) throw new Refus('La date d’arrivée est obligatoire.');
  if (pris('statut')) {
    if (b.statut !== 'actif' && b.statut !== 'inactif') throw new Refus('Statut invalide.');
    c.statut = b.statut;
  }
  const arrivee = c.dateArrivee !== undefined ? c.dateArrivee : existante?.dateArrivee;
  let depart = c.dateDepart !== undefined ? c.dateDepart : existante?.dateDepart;
  // une fiche inactive a toujours une date de départ (à défaut, celle du jour, comme le bouton « Désactiver ») et
  // une fiche active n'en a jamais (comme « Réactiver ») : sinon le statut et la date se contredisent
  const statutFinal = c.statut ?? existante?.statut ?? 'actif';   // une création sans statut est active (routes/rh.ts)
  if (statutFinal === 'inactif' && !depart) { depart = versDate(jourParis()); c.dateDepart = depart; }
  if (statutFinal === 'actif' && depart) { depart = null; c.dateDepart = null; }
  if (arrivee && depart && depart < arrivee) throw new Refus('La date de départ ne peut pas précéder la date d’arrivée.');
  return c;
}

// Hiérarchie, comme pour les comptes (hors propriétaire) : on n'attribue qu'un grade sous le sien, on ne touche qu'aux
// fiches d'un grade sous le sien, et jamais à la sienne. Le grade d'une fiche fixe le salaire et la commission versés
// par la DOT : sans cette règle, un agent qui a rh-modifier se donnerait la rémunération de la Direction.
//
// Seule exception : un Administrateur (permission `admin`) peut, avec `ficheAdmin`, créer et modifier SA fiche (identité,
// grade jamais au-dessus du sien). Réservé aux routes de la fiche : sanctions, contrat de travail, service, pièce
// d'identité, suppression, départ et réactivation gardent la règle stricte (ils n'appellent pas avec `ficheAdmin`).
export const saFicheEnAdmin = (acteur: Compte, e: Pick<Employe, 'discordId'> | null): boolean =>
  !acteur.proprietaire && estAdmin(acteur) && !!e?.discordId && e.discordId === acteur.discordId;

// grade qu'un Administrateur peut mettre sur sa propre fiche : le sien ou un grade en dessous, jamais au-dessus
export function verifierGradeSaFiche(acteur: Compte, gradeCle: string | null | undefined): void {
  if (!gradeCle) return;
  if (rang(gradeCle) < rang(acteur.gradeCle)) throw new Refus('Vous ne pouvez pas vous donner un grade supérieur au vôtre.', 403);
  if (!peutAccorder(acteur, [...permissionsDe({ gradeCle, proprietaire: false })])) throw new Refus('Ce grade porte des permissions que vous ne détenez pas.', 403);
}

export function verifierHierarchie(acteur: Compte, existante: Employe | null, gradeCle?: string | null, ficheAdmin = false): void {
  if (acteur.proprietaire) return;
  if (existante?.discordId && existante.discordId === acteur.discordId) {
    if (!(ficheAdmin && saFicheEnAdmin(acteur, existante))) throw new Refus('Votre propre fiche ne peut être modifiée que par un supérieur.', 403);
    verifierGradeSaFiche(acteur, gradeCle);
    return;
  }
  // sans ID Discord, rien ne dit si la fiche est celle de l'acteur : changer son grade (donc ses droits) exige de la relier d'abord
  if (existante && !existante.discordId && gradeCle && gradeCle !== existante.gradeCle) throw new Refus('Reliez d’abord la fiche à son compte Discord.', 409);
  if (existante && !auDessusDe(acteur, existante.gradeCle)) throw new Refus('Cette fiche est d’un grade égal ou supérieur au vôtre.', 403);
  if (gradeCle && !auDessusDe(acteur, gradeCle)) throw new Refus('Vous ne pouvez attribuer qu’un grade inférieur au vôtre.', 403);
  // comme dans Comptes : on n'accorde pas, par un grade, des permissions qu'on ne détient pas
  if (gradeCle && !peutAccorder(acteur, [...permissionsDe({ gradeCle, proprietaire: false })])) throw new Refus('Ce grade porte des permissions que vous ne détenez pas.', 403);
}

// Sa propre fiche se crée et se relie par un supérieur : sinon un agent qui a rh-creer ou rh-modifier choisirait le
// grade de la fiche qui fixe sa paie (verifierHierarchie ne reconnaît « sa » fiche que par son ID Discord).
export function pasSaPropreFiche(acteur: Compte, discordId: string | null | undefined): void {
  if (!acteur.proprietaire && discordId && discordId === acteur.discordId) {
    throw new Refus('Votre propre fiche est créée ou reliée à votre compte Discord par un supérieur.', 403);
  }
}

// Le grade d'une fiche active est celui du compte sur le site (index.ts, gradesImposes). Donner un autre grade à un
// compte déjà validé, c'est changer ses droits, comme dans Comptes : il faut aussi la permission « comptes ». Un compte
// en attente n'a aucun droit tant qu'il n'est pas validé (dans Comptes, donc par quelqu'un qui l'a).
export async function verifierDroitsDuCompte(acteur: Compte, discordId: string | null | undefined, gradeCle: string): Promise<void> {
  if (!discordId || acteur.proprietaire) return;
  // sa propre fiche en Administrateur : son grade a déjà été borné à « le sien ou en dessous » (verifierGradeSaFiche)
  if (saFicheEnAdmin(acteur, { discordId })) return;
  const c = await prisma.compte.findUnique({ where: { discordId }, select: { statut: true, gradeCle: true, proprietaire: true } });
  if (c?.statut !== 'valide' || c.gradeCle === gradeCle) return;
  if (!peut(acteur, 'comptes')) {
    throw new Refus('Ce grade change les droits sur le site d’un compte déjà validé : il faut aussi la permission « Gérer les comptes ».', 403);
  }
  // comme dans Comptes : on ne change le grade que d'un compte sous le sien (sinon une fiche rétrograderait un supérieur)
  if (c.proprietaire || !auDessusDe(acteur, c.gradeCle)) {
    throw new Refus('Ce compte a un grade égal ou supérieur au vôtre : son grade ne peut pas être changé depuis une fiche.', 403);
  }
}

// Fiche qui cesse d'imposer son grade (départ, suppression, autre ID Discord) : le compte retombe sur son rôle Discord
// (actualiserGrades), parfois plus haut. S'il change ainsi de grade, mêmes conditions que pour un grade donné.
export async function verifierRepli(acteur: Compte, discordId: string | null | undefined): Promise<void> {
  if (!discordId || acteur.proprietaire) return;
  const c = await prisma.compte.findUnique({ where: { discordId }, select: { statut: true, gradeCle: true, rolesDiscord: true } });
  if (c?.statut !== 'valide') return;
  const repli = gradeALaConnexion(tousLesGrades(), c.rolesDiscord, null, false).grade;
  // seule la remontée est contrôlée : un départ qui fait perdre ou baisser le grade reste libre
  const rang = (cle: string | null) => { const i = tousLesGrades().findIndex(g => g.cle === cle); return i < 0 ? Infinity : i; };
  if (rang(repli) >= rang(c.gradeCle)) return;
  if (!peut(acteur, 'comptes')) throw new Refus('Sans cette fiche, le compte relié remonterait au grade de son rôle Discord. Il faut aussi la permission « Gérer les comptes ».', 409);
  if (!auDessusDe(acteur, repli)) throw new Refus('Sans cette fiche, le compte relié reprendrait le grade de son rôle Discord, égal ou supérieur au vôtre : demandez à un supérieur, ou retirez d’abord ce rôle dans Discord.', 409);
}

// unicité (ID Unique sans casse, ID Discord, pseudo) : message clair avant l'écriture ; la base garantit le reste
export async function verifierUnicite(c: Champs, idExclu = 0, tx: Prisma.TransactionClient = prisma): Promise<void> {
  const verifs: [unknown, Prisma.EmployeWhereInput, string][] = [
    [c.idUniqueNormalise, { idUniqueNormalise: c.idUniqueNormalise }, 'Cet ID Unique est déjà attribué.'],
    [c.discordId, { discordId: c.discordId }, 'Cet ID Discord est déjà sur une autre fiche.'],
    [c.discordPseudoNormalise, { discordPseudoNormalise: c.discordPseudoNormalise }, 'Ce pseudo Discord est déjà sur une autre fiche.'],
  ];
  for (const [valeur, where, message] of verifs) {
    if (valeur && await tx.employe.findFirst({ where: { ...where, id: { not: idExclu } }, select: { id: true } })) throw new Refus(message, 409);
  }
}

// violation d'unicité arrivée malgré la vérification (deux écritures simultanées) : même message qu'avant l'écriture
export function refusUnicite(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    const cible = String((e.meta as { target?: unknown } | undefined)?.target ?? '');
    throw new Refus(cible.includes('discord_id') ? 'Cet ID Discord est déjà sur une autre fiche.'
      : cible.includes('pseudo') ? 'Ce pseudo Discord est déjà sur une autre fiche.' : 'Cet ID Unique est déjà attribué.', 409);
  }
  throw e;
}

// ---------- candidatures du bot Discord « Roxwood Network Entreprise » ----------
// Le socle reçoit l'événement recruitment.updated (signature, serveur Discord, doublons : socle/routes/webhooks.ts) :
//   payload { ticketId, candidateId (qui a ouvert le ticket), status, answers: [{ question, answer }], … }
// Le statut ne change que par le staff dans Discord : une candidature passée à ACCEPTED crée la fiche. Les questions du
// formulaire sont libres (réglées dans le bot) : la question qui donne chaque champ de la fiche se règle dans
// Ressources humaines. Le bot ne renvoie jamais un événement traité : une candidature acceptée
// qui ne peut pas encore devenir une fiche (réglage manquant, nom incomplet…) est gardée « à traiter », et RH la
// retraite après correction.
// Règles : un ticket = une fiche ; un compte Discord qui a déjà une fiche n'en reçoit pas une deuxième, et sa fiche
// n'est pas modifiée (RH fait foi) ; sans ID Unique dans les réponses, ID provisoire « PROV-B… ».

export const REGLAGES_BOT = {
  gradeArrivee: 'rh.grade_arrivee',
  questionIdentite: 'rh.question_identite',
  questionPrenom: 'rh.question_prenom',
  questionNom: 'rh.question_nom',
  questionTelephone: 'rh.question_telephone',
  questionRib: 'rh.question_rib',
  questionIdUnique: 'rh.question_id_unique',
} as const;
type Reglages = Record<keyof typeof REGLAGES_BOT, string>;
export const lireReglagesBot = (): Reglages =>
  Object.fromEntries(Object.entries(REGLAGES_BOT).map(([champ, cle]) => [champ, reglage(cle) ?? ''])) as Reglages;

export async function reglerBot(b: Record<string, unknown>, acteur: Compte): Promise<void> {
  const v = Object.fromEntries(Object.keys(REGLAGES_BOT).map(champ => [champ, texte(b[champ], 200)])) as Reglages;
  if (v.gradeArrivee) {
    if (!gradeDe(v.gradeArrivee)) throw new Refus('Grade d’arrivée invalide.');
    // jamais un grade égal ou supérieur à celui de qui règle (ni un grade de direction donné d'office à un inconnu)
    if (!auDessusDe(acteur, v.gradeArrivee)) throw new Refus('Le grade d’arrivée doit être sous le vôtre.', 403);
    // comme dans Comptes : on n'accorde pas, par un grade, des permissions qu'on ne détient pas
    if (!peutAccorder(acteur, [...permissionsDe({ gradeCle: v.gradeArrivee, proprietaire: false })])) throw new Refus('Ce grade porte des permissions que vous ne détenez pas.', 403);
  }
  if (v.questionIdentite && (v.questionPrenom || v.questionNom)) throw new Refus('Choisissez soit une question « Prénom Nom », soit deux questions séparées, pas les deux.');
  if (!!v.questionPrenom !== !!v.questionNom) throw new Refus('Avec des questions séparées, réglez à la fois celle du prénom et celle du nom.');
  for (const [champ, cle] of Object.entries(REGLAGES_BOT)) await definirReglage(cle, v[champ as keyof Reglages] || null);
}

type Reponse = { question: string; answer: string };
export const EN_SUSPENS = ['refusee'];
const RE_ID_DISCORD = /^\d{15,22}$/;

const reponseA = (reponses: Reponse[], libelle: string) => {
  if (!libelle) return '';
  const cible = normaliserTexte(libelle);
  return reponses.find(r => normaliserTexte(r.question) === cible)?.answer.trim() ?? '';
};
const lireReponses = (brut: unknown): Reponse[] => (Array.isArray(brut) ? brut : [])
  .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
  .map(r => ({ question: texte(r.question, 200), answer: texte(r.answer, 500) }))
  .slice(0, 50);
// identité : une question « Prénom Nom » (le premier mot est le prénom), ou deux questions séparées
function identite(reponses: Reponse[], r: Reglages) {
  if (r.questionIdentite) {
    const mots = reponseA(reponses, r.questionIdentite).split(/\s+/).filter(Boolean);
    return { prenom: mots.shift() ?? '', nom: mots.join(' ') };
  }
  return { prenom: reponseA(reponses, r.questionPrenom), nom: reponseA(reponses, r.questionNom) };
}

type Candidature = { ticketId: string; discordId: string; nomRecu: string; accepteLe: string; reponses: Reponse[]; recruteurDiscordId: string };
type Resultat = { resultat: string; motif: string; employeId?: number };

async function ficheDuCompte(discordId: string): Promise<Resultat | null> {
  if (!RE_ID_DISCORD.test(discordId)) return null;
  const e = await prisma.employe.findUnique({ where: { discordId }, select: { id: true, statut: true } });
  return e ? { resultat: 'existante', employeId: e.id, motif: e.statut === 'inactif' ? 'Ce compte Discord a déjà une fiche, inactive : à réactiver dans Ressources humaines.' : 'Ce compte Discord a déjà une fiche.' } : null;
}

// candidature acceptée → fiche
async function creerDepuisCandidature(c: Candidature): Promise<Resultat> {
  if (!RE_ID_DISCORD.test(c.discordId)) return { resultat: 'refusee', motif: 'Le bot n’a pas pu identifier le compte Discord du candidat.' };
  const deja = await ficheDuCompte(c.discordId);
  // fiche déjà créée (nouvelle tentative après un échec) : le grade du compte est réaligné de nouveau, au cas où c'est lui qui avait échoué
  if (deja) { await actualiserGrades([c.discordId]); return deja; }
  const r = lireReglagesBot();
  const questions = c.reponses.map(x => `« ${x.question} »`).join(', ') || 'aucune';
  if (!r.questionIdentite && !(r.questionPrenom && r.questionNom)) return { resultat: 'refusee', motif: `Réglez la question qui donne le prénom et le nom. Questions reçues : ${questions}.` };
  const { prenom, nom } = identite(c.reponses, r);
  if (!prenom || !nom) return { resultat: 'refusee', motif: `Prénom ou nom introuvable dans les réponses. Questions reçues : ${questions}.` };
  if (!gradeDe(r.gradeArrivee)) return { resultat: 'refusee', motif: 'Réglez le grade donné aux arrivées.' };
  // un compte déjà validé avec un autre grade changerait de droits à la création de la fiche (grade imposé) : à traiter à la
  // main, par le chemin qui contrôle les droits (verifierDroitsDuCompte, permission « comptes »)
  const compte = await prisma.compte.findUnique({ where: { discordId: c.discordId }, select: { statut: true, gradeCle: true } });
  if (compte?.statut === 'valide' && compte.gradeCle !== r.gradeArrivee) return { resultat: 'refusee', motif: 'Compte déjà validé avec un autre grade : à traiter à la main.' };
  const idUnique = reponseA(c.reponses, r.questionIdUnique);
  let champs: Champs;
  try {
    champs = lireChamps({
      prenom, nom, grade: r.gradeArrivee, discordId: c.discordId, dateArrivee: jourParis(c.accepteLe || undefined),
      telephone: reponseA(c.reponses, r.questionTelephone), rib: reponseA(c.reponses, r.questionRib),
      // sans ID dans les réponses : provisoire, remplacé ci-dessous par PROV-B + numéro de la fiche
      idUnique: idUnique || `PROV-tmp-${crypto.randomUUID().slice(0, 8)}`,
    }, null);
    await verifierUnicite(champs);
  } catch (e) {
    if (e instanceof Refus) return { resultat: 'refusee', motif: e.message };
    throw e;
  }
  const recruteurId = await ficheActiveDe(c.recruteurDiscordId);   // par ID Discord seulement, jamais par nom
  try {
    const fiche = await prisma.$transaction(async tx => {
      const f = await tx.employe.create({ data: { ...champs, statut: 'actif', idProvisoire: !idUnique } as Prisma.EmployeUncheckedCreateInput });
      await consignerHistorique(tx, f.id, 'Bot Discord', [{ type: 'creation', texte: 'Fiche créée à l’acceptation de la candidature' }]);
      await enregistrerEmbauche(tx, f.id, recruteurId, 'Bot Discord');
      if (idUnique) return f;
      const prov = `PROV-B${String(f.id).padStart(4, '0')}`;
      return tx.employe.update({ where: { id: f.id }, data: { idUnique: prov, idUniqueNormalise: prov.toLowerCase() } });
    });
    await actualiserGrades([fiche.discordId]);   // le compte du site (s'il existe) prend le grade d'arrivée
    return { resultat: 'creee', employeId: fiche.id, motif: '' };
  } catch (e) {
    // deux envois simultanés pour le même compte : le second trouve la fiche du premier
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return (await ficheDuCompte(c.discordId)) ?? { resultat: 'refusee', motif: 'Cet ID Unique est déjà sur une autre fiche.' };
    }
    throw e;
  }
}

// Consigne le résultat d'un ticket. Seul un ticket dans l'un des états `depuis` est mis à jour : un ticket abouti
// n'est plus jamais modifié. `quand` : date de l'événement du bot appliqué (absente pour une action dans le site).
async function consigner(c: Candidature, r: Resultat, quand?: Date | null, depuis: string[] = EN_SUSPENS) {
  // `recuLe` date les deux durées de conservation : ni un renvoi du bot ni « Retraiter » ne la repoussent. Seule exception,
  // un ticket jamais accepté (`accepteLe` vide), ou
  // remis en attente ou refusé depuis : ses réponses arrivent maintenant
  const deja = await prisma.arriveeBot.findUnique({ where: { ticketId: c.ticketId }, select: { accepteLe: true, recuLe: true, resultat: true } });
  // acceptée de nouveau après un refus ou un retour en entretien (`ecartee`, réponses alors effacées) : nouvelle acceptation
  const nouvelle = !!deja && (!deja.accepteLe || deja.resultat === 'ecartee');
  const perimees = !!deja && !nouvelle && deja.recuLe < limiteReponses();
  // l'ID du recruteur et les réponses ne servent qu'à « Retraiter » : gardés pour un ticket en suspens seulement
  const enSuspens = EN_SUSPENS.includes(r.resultat);
  const data = {
    discordId: c.discordId, nomRecu: c.nomRecu, recruteurDiscordId: enSuspens ? c.recruteurDiscordId : '', resultat: r.resultat, motif: r.motif.slice(0, 400), employeId: r.employeId ?? null,
    reponses: enSuspens && !perimees ? (c.reponses as unknown as Prisma.InputJsonValue) : Prisma.DbNull, accepteLe: c.accepteLe,
    ...(nouvelle && { recuLe: new Date() }),
    ...(quand && { evenementLe: quand }),
  };
  await prisma.arriveeBot.upsert({ where: { ticketId: c.ticketId }, create: { ticketId: c.ticketId, ...data }, update: {} });
  await prisma.arriveeBot.updateMany({ where: { ticketId: c.ticketId, resultat: { in: depuis } }, data });
}

const dateEvenement = (v: unknown): Date | null => { const d = new Date(texte(v, 40)); return Number.isNaN(d.getTime()) ? null : d; };

// Traitement de l'événement recruitment.updated (entreprise.webhooks). Une forme inattendue s'ignore : la relancer ne
// la rendrait pas valide (voir docs/webhooks.md). Le bot réessaie un envoi en échec plus tard : un événement peut donc
// arriver après un plus récent du même ticket. Seul compte le plus récent (date d'envoi `sentAt`).
export async function recevoirCandidature(e: EvenementBot): Promise<void> {
  // le site a pris le relais (recrutement-mode.ts) : le bot ne crée plus de fiche, jamais les deux circuits à la fois
  if (recrutementSiteActif()) { console.warn('[rh] candidature du bot ignorée : le recrutement se fait par le site'); return; }
  const p = e.payload as Record<string, unknown>;
  // forme inattendue : ignorée, mais consignée (seule trace si le bot change de format)
  if (!p || typeof p !== 'object') { console.warn('[rh] candidature ignorée : contenu absent'); return; }
  const ticketId = texte(p.ticketId, 100);
  if (!ticketId) { console.warn('[rh] candidature ignorée : pas de ticketId'); return; }
  await aLaFile(ticketId, () => traiterCandidature(e, p, ticketId));
}

// Les traitements d'un même ticket (livraisons simultanées du bot, retraitement depuis RH) passent un par un : file en
// mémoire, comme salonClient (salon-dossier.ts), sans connexion à la base tenue ni délai qui la relâcherait.
// limite connue : valable pour une seule instance du serveur (compose.yaml) ; passer à un verrou en base si le site en lance plusieurs.
const filesTicket = new Map<string, Promise<unknown>>();
function aLaFile<T>(ticketId: string, travail: () => Promise<T>): Promise<T> {
  const suite = (filesTicket.get(ticketId) ?? Promise.resolve()).catch(() => {}).then(travail);
  const fin = suite.catch(() => {});
  filesTicket.set(ticketId, fin);
  void fin.then(() => { if (filesTicket.get(ticketId) === fin) filesTicket.delete(ticketId); });
  return suite;
}

async function traiterCandidature(e: EvenementBot, p: Record<string, unknown>, ticketId: string): Promise<void> {
  const quand = dateEvenement(e.sentAt);
  const deja = await prisma.arriveeBot.findUnique({ where: { ticketId } });
  if (deja?.evenementLe && quand && quand <= deja.evenementLe) return;   // plus ancien que ce qui est déjà appliqué
  const discordId = texte(p.candidateId, 30);
  if (p.status === 'REJECTED') {
    // ticket inconnu : consigné écarté, pour qu'une acceptation plus ancienne arrivée en retard ne crée pas de fiche
    if (!deja) await prisma.arriveeBot.create({ data: { ticketId, discordId, resultat: 'ecartee', motif: 'Candidature refusée dans Discord.', evenementLe: quand } }).catch(e => { if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; });
    // `ecartee` (en attente/entretien) aussi : sinon une acceptation en échec rejouée ensuite passerait le contrôle d'ordre
    else if (EN_SUSPENS.includes(deja.resultat) || deja.resultat === 'ecartee') await prisma.arriveeBot.update({ where: { id: deja.id }, data: { resultat: 'ecartee', motif: 'Candidature refusée dans Discord.', reponses: Prisma.DbNull, recruteurDiscordId: '', evenementLe: quand } });
    // fiche déjà créée : rien n'est défait, RH est prévenue
    else if (deja.resultat === 'creee') await prisma.arriveeBot.update({ where: { id: deja.id }, data: { motif: 'Refusée dans Discord après la création de la fiche : à vérifier.', evenementLe: quand } });
    return;
  }
  if (p.status !== 'ACCEPTED') {
    if (!['PENDING', 'INTERVIEW'].includes(String(p.status))) { console.warn('[rh] candidature ignorée : statut inattendu', String(p.status).slice(0, 40)); return; }
    // le statut le plus récent est consigné : une acceptation plus ancienne livrée ensuite ne doit pas recréer une fiche
    if (!deja) await prisma.arriveeBot.create({ data: { ticketId, discordId, resultat: 'ecartee', motif: 'Candidature en attente ou en entretien dans Discord.', evenementLe: quand } }).catch(e => { if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; });
    // fiche déjà créée : rien n'est défait, RH est prévenue (comme pour un refus)
    else if (deja.resultat === 'creee') await prisma.arriveeBot.update({ where: { id: deja.id }, data: { motif: 'Remise en entretien dans Discord après la création de la fiche : à vérifier.', evenementLe: quand } });
    // acceptée mais restée « à traiter » : plus acceptée, donc plus retraitable (une nouvelle acceptation la reprend)
    else if (EN_SUSPENS.includes(deja.resultat)) await prisma.arriveeBot.update({ where: { id: deja.id }, data: { resultat: 'ecartee', motif: 'Remise en entretien dans Discord.', reponses: Prisma.DbNull, recruteurDiscordId: '', evenementLe: quand } });
    else if (quand) await prisma.arriveeBot.update({ where: { id: deja.id }, data: { evenementLe: quand } });
    return;
  }
  // écartée à la main dans RH : la décision du site tient, même si le bot renvoie le ticket comme accepté (il le fait à
  // chaque changement : recruteur, pièce jointe…) ; RH est prévenue au lieu d'une fiche créée en silence
  if (deja?.resultat === 'ecartee_rh') {
    await prisma.arriveeBot.update({ where: { id: deja.id }, data: { motif: 'Écartée dans Ressources humaines, mais de nouveau acceptée dans Discord : à vérifier (créez la fiche à la main si besoin).', evenementLe: quand } });
    return;
  }
  // abouti (fiche créée ou déjà existante) : jamais repris ; refusé puis de nouveau accepté dans Discord : retraité
  const recruteurDiscordId = texte(p.recruiterId, 30);
  if (deja && !EN_SUSPENS.includes(deja.resultat) && deja.resultat !== 'ecartee') {
    // le bot renvoie le ticket à chaque changement : une assignation tardive complète l'embauche sans recruteur
    if (deja.resultat === 'creee' && deja.employeId !== null) await completerDepuisBot(deja.employeId, recruteurDiscordId);
    // de nouveau acceptée : l'alerte « à vérifier » (refus, retour en entretien) tombe, et un événement plus ancien ne la repose pas
    if (deja.resultat === 'creee') await prisma.arriveeBot.update({ where: { id: deja.id }, data: { motif: '', evenementLe: quand } });
    return;
  }
  const reponses = lireReponses(p.answers);
  const id = identite(reponses, lireReglagesBot());
  // nom affiché à RH (rh-voir) : l'identité lue avec les réglages, sinon rien — jamais une autre réponse, qui pourrait
  // être le téléphone ou le RIB (réservés à rh-sensible)
  const c: Candidature = { ticketId, reponses, discordId, recruteurDiscordId, accepteLe: texte(e.sentAt, 40), nomRecu: `${id.prenom} ${id.nom}`.trim().slice(0, 130) };
  await consigner(c, await creerDepuisCandidature(c), quand, [...EN_SUSPENS, 'ecartee']);
}

// retraiter un ticket « à traiter », avec les réglages actuels
export async function traiterEnSuspens(id: number): Promise<Resultat> {
  const t = await prisma.arriveeBot.findUnique({ where: { id }, select: { ticketId: true } });
  if (!t) throw new Refus('Candidature introuvable.', 404);
  return aLaFile(t.ticketId, () => retraiter(id));
}
async function retraiter(id: number): Promise<Resultat> {
  const a = await prisma.arriveeBot.findUnique({ where: { id } });
  if (!a) throw new Refus('Candidature introuvable.', 404);
  if (!EN_SUSPENS.includes(a.resultat)) throw new Refus('Cette candidature a déjà été traitée.', 409);
  if (!a.reponses) throw new Refus('Les réponses de cette candidature ne sont plus conservées (30 jours) : créez la fiche à la main.', 410);
  const reponses = lireReponses(a.reponses);
  const id_ = identite(reponses, lireReglagesBot());
  const c: Candidature = { ticketId: a.ticketId, discordId: a.discordId, recruteurDiscordId: a.recruteurDiscordId, accepteLe: a.accepteLe, reponses, nomRecu: (`${id_.prenom} ${id_.nom}`.trim() || a.nomRecu).slice(0, 130) };
  const r = await creerDepuisCandidature(c);
  await consigner(c, r);
  return r;
}

export async function ecarter(id: number): Promise<void> {
  const { count } = await prisma.arriveeBot.updateMany({ where: { id, resultat: { in: EN_SUSPENS } }, data: { resultat: 'ecartee_rh', motif: 'Écartée dans Ressources humaines.', reponses: Prisma.DbNull, recruteurDiscordId: '' } });
  if (!count) {
    if (!await prisma.arriveeBot.findUnique({ where: { id } })) throw new Refus('Candidature introuvable.', 404);
    throw new Refus('Cette candidature a déjà été traitée.', 409);
  }
}

export async function arriveesBot() {
  // les 50 dernières, et toutes celles « à traiter » quel que soit leur âge : l'Accueil les compte (routes/accueil.ts)
  const [recentes, enSuspens] = await Promise.all([
    prisma.arriveeBot.findMany({ orderBy: { id: 'desc' }, take: 50 }),
    prisma.arriveeBot.findMany({ where: { resultat: { in: EN_SUSPENS } } }),
  ]);
  const lignes = [...new Map([...recentes, ...enSuspens].map(l => [l.id, l])).values()].sort((a, b) => b.id - a.id);
  const fiches = new Map((await prisma.employe.findMany({ where: { id: { in: lignes.map(l => l.employeId).filter((x): x is number => x !== null) } } })).map(e => [e.id, e]));
  // libellés des questions vues dans les tickets en suspens (jamais les réponses), pour aider au réglage
  const questions = new Set<string>();
  for (const l of lignes) if (l.reponses) for (const r of lireReponses(l.reponses)) if (r.question) questions.add(r.question);
  return {
    reglages: lireReglagesBot(),
    questionsVues: [...questions].sort((a, b) => a.localeCompare(b, 'fr')),
    arrivees: lignes.map(l => {
      const f = l.employeId ? fiches.get(l.employeId) : undefined;
      return {
        id: l.id, ticketId: l.ticketId, discordId: l.discordId, nomRecu: l.nomRecu, resultat: l.resultat, motif: l.motif, recuLe: l.recuLe,
        traitable: EN_SUSPENS.includes(l.resultat) && !!l.reponses,
        ecartable: EN_SUSPENS.includes(l.resultat),
        employe: f ? { id: f.id, idUnique: f.idUnique, nomComplet: nomComplet(f), statut: f.statut } : null,
      };
    }),
  };
}

// réponses d'un ticket resté en suspens : effacées au-delà de 30 jours (elles peuvent contenir téléphone et RIB)
const limiteReponses = () => new Date(Date.now() - 30 * 24 * 3600e3);
export async function purgerReponses(): Promise<void> {
  const { count } = await prisma.arriveeBot.updateMany({ where: { reponses: { not: Prisma.DbNull }, recuLe: { lt: limiteReponses() } }, data: { reponses: Prisma.DbNull } });
  if (count) console.log(`RH : réponses de ${count} candidature(s) en suspens depuis plus de 30 jours effacées`);
}

// grades proposés pour une fiche (tous les grades du site, dans l'ordre de la page Grades)
export const gradesEmployes = () => tousLesGrades().map(g => ({ cle: g.cle, libelle: g.libelle, couleur: g.couleur }));
