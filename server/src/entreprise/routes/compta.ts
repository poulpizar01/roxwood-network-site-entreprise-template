// ENTREPRISE — comptabilité (permission « compta » : relevé Tablettes et DOT ; permission « factures » séparée : gestion
// des factures) : relevé Tablettes collé, mouvements et résumé DOT hebdomadaire. Le calcul d'une semaine (relevé,
// mouvements, salariés, résumé, verrouillage) vit dans ../dot.ts, partagé avec la tâche planifiée de verrouillage
// automatique (verrouillage-dot.ts).
import { Prisma } from '../../generated/prisma/client.js';
import { Router, type Request as RequeteExpress, type RequestHandler, type Response as ReponseExpress } from 'express';
import { prisma } from '../../socle/db.js';
import { body, intParam, permission, valide } from '../../socle/http.js';
import { auDessusDe, gradeDe, peut } from '../../socle/droits.js';
import { definirReglage } from '../../socle/reglages.js';
import {
  ALIAS_NOM_SALARIES, CLE_SOLDE_BANCAIRE, TYPES_ECRITURE, construireEtVerrouiller, corrigerLigneTotale, dernierReleve, ecrituresBrutes,
  ecrireSemaine, enregistrerReleve, estVerrouillee, graphiqueDot, marquerFichePaiePayee, publierFichesPaie, refuserSiVerrouillee, resumeDot, salariesDotEnCours, semaineCourante, semaineDate, semaineDemandee,
} from '../dot.js';
import { CLE_SUITE_ACCORD, clientDeDetails, clientDesigne, clientsConnus, numeroCommande, pseudoClient, raisonSansCommande, suiteAccord, verifierClient, type ClientDiscord, type CompteDroits } from '../boutique.js';
import { CLE_COMMISSION, detailCommission, lireTaux, regularisationsSemaine, tauxCommission, tracerEmetteur, verifierEmetteur } from '../commission.js';
import { regularisationsRecrutement, sansRecruteurSemaine } from '../prime-recrutement.js';
import { verifierFacturationContrat } from '../contrats.js';
import { echeanceDeDetails, lierEcheancesAFacture, planPaiementDeFacture, retablirEcheance } from '../echeanciers.js';
import { ErreurDiscord } from '../../socle/discord.js';
import { identiteVerifiee } from '../../socle/routes/discord-leger.js';
import { limiter } from '../../socle/limites.js';
import { enregistrerImage, recevoirImage } from '../../socle/images.js';
import { imageDocument } from '../facture-image.js';
import { changerImage, lireImage, retirerOuNettoyer } from './apparence.js';
import { storage } from '../../socle/storage.js';
import { moduleActif } from '../../socle/site.js';
import { paliersCommuns } from '../paie.js';
import { ajouterArticleCatalogue, ajouterCategorieCatalogue, listeCategoriesCatalogue, renommerCategorieCatalogue, supprimerCategorieCatalogue, ordonnerCatalogue, classementFactures, contratsAvecSalon, facturesComptees, CLE_RIB, devisExpire, lireRib, RIB_MAX, ribParDefaut, commanderDevis, envoyerFactureManuel, envoyerLienSignature, noterEnvoi, SalonRequis, factureSignable, infoLienSignature, listerCatalogue, refuserDevis, refuserDevisEnLigne, remettreDevisEnAttente, resumeSignature, signerFacture, transformerDevis, modifierArticleCatalogue, supprimerArticleCatalogue } from '../facture.js';
import { Refus, traiter } from '../refus.js';
import { absente, permissionSi } from '../garde.js';
import { permissionsInactives } from '../modules.js';
import { servicesEnSuspensSemaine } from '../services.js';
import { caBrutReleve, estLigneTotal, indexColonne, minuscules, normaliserNom } from '../stats/releve.js';
import { debutSemaineParis, finSemaineParis, instantFacture, jourDeSemaineParis, jourParis, jourValide, versDate } from '../texte.js';
import { exigerSemainesOuvertes, semaineDe, verrouSemaine } from '../verrou-semaine.js';

export const compta = Router();
const gerer = permissionSi('compta');
const gererFactures = permissionSi('factures');
const gererCatalogue = permissionSi('catalogue');
// l'une des permissions suffit : la page Facturation réunit factures, devis et catalogue, chacun avec ses propres droits ;
// chaque route resserre ensuite selon le document visé (exigerDroitSur)
function lUneDe(...cles: string[]): RequestHandler[] {
  for (const c of cles) permissionSi(c);   // même contrôle au démarrage qu'une garde simple : une clé inconnue fait échouer
  // modules de toutes ces permissions éteints : la route n'existe pas, même oubliée dans « api » (modules.ts)
  if (cles.every(c => permissionsInactives.has(c))) return [absente];
  return [...valide, (req, res, next) => { if (cles.some(c => peut(req.compte, c))) next(); else res.status(403).json({ error: 'interdit', permission: cles[0] }); }];
}
const voirDocuments = lUneDe('factures-voir', 'devis-voir');
const gererDocuments = lUneDe('factures', 'devis');
// un devis relève de « devis », tout le reste (facture, avoir) de « factures »
function exigerDroitSur(req: RequeteExpress, nature: string) {
  if (nature === 'devis' ? !peut(req.compte, 'devis') : !peut(req.compte, 'factures'))
    throw new Refus(nature === 'devis' ? 'Il vous faut la permission « Gérer les devis ».' : 'Il vous faut la permission « Gérer les factures ».', 403);
}
const naturesVisibles = (req: RequeteExpress) => [...(peut(req.compte, 'factures-voir') ? ['facture'] : []), ...(peut(req.compte, 'devis-voir') ? ['devis'] : [])];
async function documentOu404(req: RequeteExpress) {
  const f = await prisma.facture.findUnique({ where: { id: intParam(req, 'id') } });
  if (!f) throw new Refus('Facture introuvable.', 404);
  return f;
}
const voirDot = permissionSi('compta-voir');

// ---------- relevé Tablettes ----------
// Le navigateur découpe le tableau collé en colonnes et en lignes ; le serveur revalide ce résultat (jamais de
// confiance aveugle), garde chaque import, et ne renvoie que le plus récent.
// bornes de chaque élément ; le relevé entier est de toute façon limité à 64 Ko (corps JSON, socle) : la page le vérifie
// avant l'envoi
const MAX_COLONNES = 20, MAX_LIGNES = 500, MAX_CELLULE = 300;

// semaine visée par une écriture (relevé, mouvement, prime, « payé », publication, verrouillage) : une semaine à venir est refusée (semaineDemandee la ramènerait en silence
// à la semaine en cours, et le relevé irait sur la mauvaise)
const semaineEcriture = (valeur: unknown): string => {
  if (typeof valeur === 'string' && valeur > semaineCourante()) throw new Refus('Une semaine à venir ne peut pas encore être modifiée.');
  return semaineDemandee(valeur);
};

compta.get('/api/compta/tablettes', ...voirDot, async (req, res) => {
  const semaine = semaineDemandee(req.query.semaine);
  const r = await dernierReleve(semaine);
  res.json({
    semaine, verrouillee: await estVerrouillee(semaine),
    import: r && { colonnes: r.colonnes, lignes: r.lignes, importe_le: r.importeLe, importe_par: r.importePar },
    // CA brut repris par la DOT, calculé ici (même fonction que le résumé) : la ligne TOTAL de la tablette est fausse
    // dès qu'un membre est retiré du relevé
    ca_brut: r ? caBrutReleve(r.colonnes, r.lignes) : null,
  });
});

compta.post('/api/compta/tablettes', ...gerer, traiter(async (req, res) => {
  const b = body(req);
  // seuls les titres vides de fin sont écartés : un titre vide au milieu décalerait d'une colonne toutes les cellules à
  // sa droite (le CA lirait la mauvaise colonne sans erreur visible), donc l'import est refusé
  const colonnes = (Array.isArray(b.colonnes) ? b.colonnes : []).map(c => String(c ?? '').trim().slice(0, MAX_CELLULE)).slice(0, MAX_COLONNES);
  while (colonnes.length && !colonnes.at(-1)) colonnes.pop();
  if (colonnes.some(t => !t)) throw new Refus('Une colonne n’a pas de titre : complétez la première ligne collée (chaque colonne doit avoir un titre).');
  const doublonTitre = colonnes.find((t, i) => colonnes.findIndex(x => x.toLowerCase() === t.toLowerCase()) !== i);
  if (doublonTitre) throw new Refus(`Deux colonnes portent le titre « ${doublonTitre} » : renommez-en une avant d’importer.`);
  if (!colonnes.length) throw new Refus('Aucune colonne détectée : la première ligne collée doit contenir les titres des colonnes.');
  const brutes = (Array.isArray(b.lignes) ? b.lignes : []).slice(0, MAX_LIGNES);
  if (!brutes.length) throw new Refus('Aucune ligne de données détectée sous les titres de colonnes.');
  const lignes = corrigerLigneTotale(colonnes, brutes.map(l => (Array.isArray(l) ? l : []).map(c => String(c ?? '').slice(0, MAX_CELLULE))))
    .map(l => colonnes.map((_, i) => l[i] ?? ''));
  // un membre deux fois (tableau collé en double) compterait deux fois son montant dans le CA brut
  // même colonne (retrouvée par son titre) et même normalisation que le calcul des ventes (dot.ts) : « Rossi-Delacroix » et « Rossi Delacroix » sont le même membre
  const iNom = indexColonne(minuscules(colonnes), ALIAS_NOM_SALARIES);
  // sans colonne de nom, ni doublon détecté ni vente créditée : un tableau collé deux fois doublerait le CA brut
  if (iNom === -1) throw new Refus(`Aucune colonne de nom reconnue : intitulez la colonne des membres ${ALIAS_NOM_SALARIES.map(t => `« ${t[0].toUpperCase()}${t.slice(1)} »`).join(', ')}, puis recollez le tableau.`);
  const noms = lignes.filter(l => !estLigneTotal(l)).map(l => normaliserNom(l[iNom])).filter(Boolean);
  const doublonNom = noms.find((n, i) => noms.indexOf(n) !== i);
  if (doublonNom) throw new Refus(`« ${doublonNom} » apparaît deux fois : le tableau a peut-être été collé deux fois.`);
  // semaine du relevé : la semaine en cours par défaut ; une semaine verrouillée est figée, rien n'y change plus
  const semaine = semaineEcriture(b.semaine);
  refuserSiVerrouillee(await estVerrouillee(semaine));
  await enregistrerReleve(semaine, colonnes, lignes, req.compte.id);
  res.json({ ok: true });
}));

// Retire la ligne `index` d'un relevé. Le nom envoyé sert de garde-fou si le relevé a changé entre-temps : il se compare à la
// colonne du NOM (même titre reconnu que pour le calcul des ventes), pas à la première colonne, qui peut être autre chose.
export function retirerLigneReleve(colonnes: string[], lignes: string[][], index: number, nom: unknown): string[][] {
  if (!Number.isInteger(index) || index < 0 || index >= lignes.length) throw new Refus('Ligne introuvable.', 404);
  const iNom = Math.max(0, indexColonne(minuscules(colonnes), ALIAS_NOM_SALARIES));   // sans colonne de nom reconnue : la première
  if (nom != null && String(lignes[index][iNom] ?? '').trim() !== String(nom).trim()) throw new Refus('Le relevé a changé depuis l’affichage : rechargez la page avant de supprimer.', 409);
  return lignes.filter((_, i) => i !== index);
}

// retirer une ligne (un membre) du dernier relevé : nouvel import sans elle. Lecture et écriture sous le verrou de la
// semaine (ecrireSemaine) : tous les imports de la semaine s'y sérialisent, donc l'import lu est bien le dernier, et deux
// retraits simultanés ne repartent pas de la même base (le second voit le premier et son garde-fou de nom le refuse).
compta.delete('/api/compta/tablettes/lignes/:index', ...gerer, traiter(async (req, res) => {
  const semaine = semaineEcriture(req.query.semaine);
  const index = Number(req.params.index);
  const nom = body(req).nom;
  const restantes = await ecrireSemaine(semaine, async tx => {
    const r = await tx.importCompta.findFirst({ where: { type: 'tablettes', semaine: semaineDate(semaine) }, orderBy: [{ importeLe: 'desc' }, { id: 'desc' }] });
    const colonnes = (r?.colonnes as string[] | undefined) ?? [];
    if (!r || !colonnes.length) throw new Refus('Aucun relevé importé.', 404);   // une réinitialisation enregistre un import sans colonnes
    const lignes = retirerLigneReleve(colonnes, corrigerLigneTotale(colonnes, r.lignes as string[][]), index, nom);
    await tx.importCompta.create({ data: { type: 'tablettes', semaine: semaineDate(semaine), colonnes, lignes, compteId: req.compte.id } });
    return lignes.length;
  });
  res.json({ ok: true, restantes });
}));

// réinitialiser ne supprime rien : un import vide, l'historique reste en base
compta.delete('/api/compta/tablettes', ...gerer, traiter(async (req, res) => {
  const semaine = semaineEcriture(req.query.semaine);
  refuserSiVerrouillee(await estVerrouillee(semaine));
  await enregistrerReleve(semaine, [], [], req.compte.id);
  res.json({ ok: true });
}));

// ---------- mouvements de la DOT (recette exceptionnelle, dépense déductible, retrait), un journal par semaine ----------
// Un mouvement ne se crée, ne se supprime ni ne se réinitialise que sur une semaine non verrouillée (jamais future).
compta.get('/api/compta/dot/ecritures', ...voirDot, async (req, res) => {
  const semaine = semaineDemandee(req.query.semaine);
  const declaree = await prisma.declarationDot.findUnique({ where: { semaine: semaineDate(semaine) }, select: { ecritures: true } });
  res.json({ semaine, verrouillee: !!declaree, ecritures: declaree ? declaree.ecritures : await ecrituresBrutes(semaine) });
});

compta.post('/api/compta/dot/ecritures', ...gerer, traiter(async (req, res) => {
  const b = body(req);
  if (!TYPES_ECRITURE.includes(String(b.type))) throw new Refus('Le type doit être « depense », « retrait » ou « recette ».');
  const justificatif = String(b.justificatif ?? '').trim();
  if (!justificatif) throw new Refus('Le justificatif est obligatoire.');
  if (justificatif.length > 200) throw new Refus('Le justificatif est trop long (200 caractères max).');
  const date = String(b.date ?? '').trim();
  if (date && !/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(date)) throw new Refus('La date doit être au format JJ/MM/AAAA.');
  const montant = Number(b.montant);
  if (b.montant == null || b.montant === '' || !Number.isFinite(montant) || Math.abs(montant) > 2_147_483_647) throw new Refus('Le montant doit être un nombre.');
  // un montant négatif inverserait le mouvement (une dépense augmenterait l'impôt) : on corrige en supprimant la ligne
  if (montant < 0) throw new Refus('Le montant doit être positif : pour annuler un mouvement, supprimez-le.');
  const semaine = semaineEcriture(b.semaine);
  const e = await ecrireSemaine(semaine, tx => tx.ecritureDot.create({ data: { type: String(b.type), semaine: semaineDate(semaine), dateEcriture: date, justificatif, montant: Math.round(montant), compteId: req.compte.id } }));
  res.status(201).json({ id: e.id });
}));

compta.delete('/api/compta/dot/ecritures/:id', ...gerer, traiter(async (req, res) => {
  const e = await prisma.ecritureDot.findUnique({ where: { id: intParam(req, 'id') } });
  if (!e) throw new Refus('Mouvement introuvable.', 404);
  await ecrireSemaine(jourDeSemaineParis(e.semaine), tx => tx.ecritureDot.deleteMany({ where: { id: e.id } }));
  res.json({ ok: true });
}));

// réinitialiser UN type (recette, dépense OU retrait), jamais les autres, pour la semaine demandée
compta.delete('/api/compta/dot/ecritures', ...gerer, traiter(async (req, res) => {
  const type = String(req.query.type ?? '').trim();
  if (!TYPES_ECRITURE.includes(type)) throw new Refus('Le paramètre « type » doit être « depense », « retrait » ou « recette ».');
  const semaine = semaineEcriture(req.query.semaine);
  await ecrireSemaine(semaine, tx => tx.ecritureDot.deleteMany({ where: { type, semaine: semaineDate(semaine) } }));
  res.json({ ok: true });
}));

// ---------- factures (table factures, source order | monitoring | manuel) ----------
const SOURCES_FACTURE = ['order', 'monitoring', 'manuel', 'boutique'];
const STATUTS_PAYES = ['PAID', 'PAYEE'];   // valeurs de statutPaiement valant « payée », bot ou saisie manuelle

// nom affiché de l'auteur d'une saisie manuelle (même règle que dernierReleve)
// liste et fiche : seuls les champs que lisent les pages partent (liste blanche : un champ ajouté à la table reste privé —
// jeton de signature, copie figée, identifiants internes), et de details, pas ceux du bot ni les ID Discord
const CHAMPS_PAGE = ['id', 'source', 'nature', 'numeroFacture', 'clientNom', 'sousTotal', 'livraison', 'reduction', 'total', 'statutPaiement', 'rib', 'dateFacture', 'dateEcheance',
  'contratId', 'periodeDebut', 'periodeFin', 'demandeId', 'commandeId', 'avoirDeId', 'issueDuDevis', 'devisRefuseLe', 'devisRefusePar', 'saisiePar', 'envoiProbleme', 'details'];
const DETAILS_INTERNES = ['ticketId', 'channelId', 'playerDiscord', 'discordId', 'discordPseudo', 'jobId', 'sentAt', 'echeanceId'];
function champsPage(f: Record<string, unknown>) {
  const d = f.details;
  return Object.fromEntries(CHAMPS_PAGE.map(c => [c, c === 'details' && d && typeof d === 'object' && !Array.isArray(d) ? Object.fromEntries(Object.entries(d).filter(([k]) => !DETAILS_INTERNES.includes(k))) : f[c]]));
}

async function avecAuteurs<T extends { compteId: number | null }>(lignes: T[]) {
  const ids = [...new Set(lignes.map(l => l.compteId).filter((id): id is number => id != null))];
  const comptes = ids.length ? await prisma.compte.findMany({ where: { id: { in: ids } }, select: { id: true, nom: true, pseudo: true } }) : [];
  const parId = new Map(comptes.map(c => [c.id, c.nom ? `${c.nom} (@${c.pseudo})` : `@${c.pseudo}`]));
  return lignes.map(l => ({ ...l, saisiePar: l.compteId != null ? parId.get(l.compteId) ?? null : null }));
}

// compléments de lecture d'un lot de factures (liste et fiche) : demande d'origine, salon connu (celui du contrat, sinon celui de la
// demande), possibilité d'envoyer un lien d'accord ou de confirmation, devis expiré. Un devis se signe tant qu'il attend l'accord, et le
// salon se demande s'il n'y en a pas ; une facture, elle, exige le salon de son contrat.
async function contexteFactures(factures: { id: number; contratId: number | null; demandeId: number | null; statutPaiement: string }[]) {
  const ids = (cle: 'contratId' | 'demandeId') => [...new Set(factures.map(f => f[cle]).filter((id): id is number => id !== null))];
  const devisCommandes = factures.filter(f => f.statutPaiement === 'COMMANDE').map(f => f.id);
  const clients = factures.flatMap(f => clientDeDetails((f as { details?: unknown }).details)?.discordId ?? []);
  const [avecSalon, salonsClients, demandes, commandes] = await Promise.all([
    contratsAvecSalon(ids('contratId')),
    clients.length ? prisma.salonClient.findMany({ where: { discordId: { in: clients } }, select: { discordId: true } }) : [],
    ids('demandeId').length ? prisma.demande.findMany({ where: { id: { in: ids('demandeId') } }, select: { id: true, nom: true, salonDiscordId: true } }) : [],
    devisCommandes.length ? prisma.commande.findMany({ where: { devisId: { in: devisCommandes } }, select: { id: true, devisId: true, creeLe: true, saisieParId: true } }) : [],
  ]);
  const auteurs = await prisma.compte.findMany({ where: { id: { in: commandes.flatMap(c => c.saisieParId ?? []) } }, select: { id: true, nom: true, pseudo: true } });
  const parId = new Map(demandes.map(d => [d.id, d]));
  const clientsAvecSalon = new Set(salonsClients.map(s => s.discordId));
  return (f: { id: number; details?: unknown; salonDiscordId: string | null; contratId: number | null; demandeId: number | null; nature: string; statutPaiement: string; dateEcheance: Date | null; source: string; clientNom: string; avoirDeId: number | null }) => {
    const d = f.demandeId !== null ? parId.get(f.demandeId) : undefined;
    const duContrat = f.contratId !== null && avecSalon.has(f.contratId);
    return {
      demandeNom: d?.nom ?? null,
      expire: devisExpire(f),
      salonDiscord: duContrat || !!f.salonDiscordId || !!d?.salonDiscordId || clientsAvecSalon.has(clientDeDetails(f.details)?.discordId ?? ''),
      // client Discord choisi à la saisie : le pseudo seul, jamais l'identifiant
      clientDiscord: pseudoClient(f.details),
      commande: (() => {
        const c = commandes.find(x => x.devisId === f.id), a = c && auteurs.find(x => x.id === c.saisieParId);
        return c ? { id: c.id, numero: numeroCommande(c.id), le: c.creeLe, par: a ? a.nom || `@${a.pseudo}` : null } : null;
      })(),
      signable: f.nature === 'devis' ? factureSignable(f) && f.statutPaiement === 'EN_ATTENTE' && !devisExpire(f) : factureSignable(f) && duContrat,
    };
  };
}

// ---------- catalogue de prestations : raccourci de saisie d'un article (lu par qui saisit une facture ou un devis), et articles de la
// boutique ; tenu par « catalogue » ----------
compta.get('/api/compta/catalogue', ...lUneDe('factures', 'devis', 'catalogue'), async (_req, res) => {
  const [catalogue, categories] = await Promise.all([listerCatalogue(), listeCategoriesCatalogue()]);
  res.json({ catalogue, categories, boutique: moduleActif('boutique'), stockage: storage.accepte });
});

compta.post('/api/compta/catalogue', ...gererCatalogue, traiter(async (req, res) => {
  const a = await ajouterArticleCatalogue(body(req));
  res.status(201).json({ id: a.id });
}));

// catégories (bouton « Catégories » de l'onglet Catalogue) : chaque écriture renvoie la liste à jour
compta.post('/api/compta/catalogue/categories', ...gererCatalogue, traiter(async (req, res) => { await ajouterCategorieCatalogue(body(req).nom); res.status(201).json({ categories: await listeCategoriesCatalogue() }); }));
compta.put('/api/compta/catalogue/categories/:id', ...gererCatalogue, traiter(async (req, res) => { await renommerCategorieCatalogue(intParam(req, 'id'), body(req).nom); res.json({ categories: await listeCategoriesCatalogue() }); }));
compta.delete('/api/compta/catalogue/categories/:id', ...gererCatalogue, traiter(async (req, res) => { await supprimerCategorieCatalogue(intParam(req, 'id')); res.json({ categories: await listeCategoriesCatalogue() }); }));
// déclarée avant /:id, qui la prendrait sinon pour l'id « ordre »
compta.put('/api/compta/catalogue/ordre', ...gererCatalogue, traiter(async (req, res) => { await ordonnerCatalogue(body(req).ids); res.json({ ok: true }); }));
// photo d'un article de la boutique : image d'apparence « article-<id> », lue ici par la gestion (publique seulement en vente, routes/boutique.ts)
const articleOu404 = async (req: RequeteExpress) => {
  const a = await prisma.catalogueFacture.findUnique({ where: { id: intParam(req, 'id') } });
  if (!a) throw new Refus('Prestation introuvable.', 404);
  return a;
};
compta.get('/api/compta/catalogue/:id/photo', ...gererCatalogue, traiter(async (req, res) => {
  const photo = await prisma.apparenceImage.findUnique({ where: { cle: `article-${(await articleOu404(req)).id}` }, select: { urlMini: true } });
  if (!photo) { res.status(404).end(); return; }
  res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store' }).send(await lireImage(photo.urlMini));
}));
compta.post('/api/compta/catalogue/:id/photo', ...gererCatalogue, ...recevoirImage, traiter(async (req, res) => {
  const a = await articleOu404(req);
  const image = await enregistrerImage('apparence', req.file);
  try { await changerImage(`article-${a.id}`, { cleImage: image.cle, url: image.url, cleMini: image.cleMini, urlMini: image.urlMini, compteId: req.compte.id }); }
  catch (e) { await retirerOuNettoyer(image); throw e; }
  res.json({ ok: true });
}));
compta.delete('/api/compta/catalogue/:id/photo', ...gererCatalogue, traiter(async (req, res) => { await changerImage(`article-${(await articleOu404(req)).id}`, null); res.json({ ok: true }); }));

compta.put('/api/compta/catalogue/:id', ...gererCatalogue, traiter(async (req, res) => {
  await modifierArticleCatalogue(intParam(req, 'id'), body(req));
  res.json({ ok: true });
}));

compta.delete('/api/compta/catalogue/:id', ...gererCatalogue, traiter(async (req, res) => {
  await supprimerArticleCatalogue(intParam(req, 'id'));
  res.json({ ok: true });
}));

compta.get('/api/compta/factures', ...voirDocuments, async (req, res) => {
  const source = String(req.query.source ?? '');
  // ?semaine=AAAA-MM-JJ : les documents DATÉS de cette semaine (calendrier de Paris, une semaine à venir est permise : une
  // échéance peut l'être) ; sans elle, les plus récents. `take` borne la réponse, et `tronque` le dit à la page.
  const debut = typeof req.query.semaine === 'string' && jourValide(req.query.semaine) ? debutSemaineParis(req.query.semaine) : null;
  const TAILLE = 300;
  const factures = await prisma.facture.findMany({
    where: { nature: { in: naturesVisibles(req) }, ...(SOURCES_FACTURE.includes(source) ? { source } : {}), ...(debut ? { dateFacture: { gte: debut, lt: finSemaineParis(debut) } } : {}) },
    orderBy: { dateFacture: 'desc' },
    take: TAILLE,
  });
  // avoirEmis (bouton « Créer un avoir » de la liste) : un avoir peut dater d'une autre semaine que l'originale (sa
  // date de facture n'est pas reprise de l'originale), donc pas déductible des seules lignes déjà chargées
  const ids = factures.map(f => f.id);
  // planPaiementId : règlement en plusieurs fois (page Échéanciers) ; son statut suit alors les échéances
  // comptee : entre dans « Total facturé », selon la même règle que l'Accueil, les quotas et la DOT
  const [avoirs, plans, contexte, avecNoms, comptees] = await Promise.all([
    ids.length ? prisma.facture.findMany({ where: { avoirDeId: { in: ids } }, select: { avoirDeId: true } }) : [],
    ids.length ? prisma.echeancier.findMany({ where: { factureId: { in: ids } }, select: { id: true, factureId: true } }) : [],
    contexteFactures(factures),
    avecAuteurs(factures),
    facturesComptees().then(regle => prisma.facture.findMany({ where: { AND: [{ id: { in: ids } }, regle] }, select: { id: true } })),
  ]);
  const avoirsDe = new Set(avoirs.map(a => a.avoirDeId));
  const compteesIds = new Set(comptees.map(f => f.id));
  const planDe = new Map(plans.map(p => [p.factureId, p.id]));
  res.json({ ribParDefaut: ribParDefaut(), commission: tauxCommission() / 10, sansCommande: raisonSansCommande(), tronque: factures.length >= TAILLE, factures: avecNoms.map(f => ({ ...champsPage(f), avoirEmis: avoirsDe.has(f.id), comptee: compteesIds.has(f.id), planPaiementId: planDe.get(f.id) ?? null, ...contexte(f), signature: resumeSignature(f) })) });
});

// onglet Réglages de la Facturation : le RIB proposé sur chaque nouvelle facture (aucune facture existante n'est modifiée)
compta.get('/api/compta/facturation/reglages', ...permissionSi('facturation-parametrer'), (_req, res) => { res.json({ rib: ribParDefaut(), commission: tauxCommission() / 10, suiteAccord: suiteAccord(), sansCommande: raisonSansCommande() }); });
compta.put('/api/compta/facturation/reglages', ...permissionSi('facturation-parametrer'), traiter(async (req, res) => {
  const b = body(req);
  const rib = String(b.rib ?? '').trim();
  if (rib.length > RIB_MAX) throw new Refus(`Le RIB est trop long (${RIB_MAX} caractères au plus).`);
  // le taux change ce que touchent les employés : le changer demande aussi « Gérer la paie » (le RIB seul reste permis sans)
  const taux = b.commission === undefined ? tauxCommission() : lireTaux(b.commission);
  if (taux !== tauxCommission() && !peut(req.compte, 'paie')) throw new Refus('Changer la commission demande aussi la permission « Gérer la paie ».', 403);
  const suite = b.suiteAccord === undefined ? suiteAccord() : b.suiteAccord;
  if (suite !== 'facture' && suite !== 'commande') throw new Refus('Choisissez ce que devient un devis accepté.');
  await definirReglage(CLE_SUITE_ACCORD, suite === 'commande' ? suite : null);
  await definirReglage(CLE_RIB, rib || null);
  await definirReglage(CLE_COMMISSION, taux ? String(taux) : null);
  res.json({ ok: true, rib, commission: taux / 10, suiteAccord: suite, sansCommande: raisonSansCommande() });
}));
// clients Discord proposés à la saisie d'un devis ou d'une facture (les mêmes que « Nouvelle commande »)
// sans l'ID Unique : seule la saisie d'une commande s'en sert (/api/commandes/clients)
compta.get('/api/compta/clients', ...lUneDe('factures', 'devis'), traiter(async (req, res) => { res.json({ clients: (await clientsConnus(req.compte)).map(({ idUnique: _i, ...c }) => c) }); }));
compta.post('/api/compta/clients/verifier', ...lUneDe('factures', 'devis'), traiter(async (req, res) => { res.json({ pseudo: (await verifierClient(body(req).discordId)).pseudo }); }));
// les fiches que l'on peut choisir comme émetteur d'une facture (sans exiger l'accès aux Ressources humaines) : actives et
// reliées à Discord, les seules que verifierEmetteur accepte
compta.get('/api/compta/facturation/emetteurs', ...gererFactures, async (_req, res) => {
  const fiches = await prisma.employe.findMany({ where: { statut: 'actif', discordId: { not: null } }, orderBy: [{ prenom: 'asc' }, { nom: 'asc' }], select: { id: true, prenom: true, nom: true, gradeCle: true } });
  res.json({ emetteurs: fiches.map(f => ({ id: f.id, nom: `${f.prenom} ${f.nom}`, grade: gradeDe(f.gradeCle)?.libelle ?? f.gradeCle })) });
});

// classement de la semaine : déclaré avant /:id pour ne pas être avalé par elle. Le quota d'un grade se règle page Paie.
// Consultation : page Quota (gestion/quota.html, onglets Quota facture et Classements), permission rh-voir comme Run.
compta.get('/api/compta/factures/classement', ...permission('rh-voir'), async (req, res) => {
  const semaine = typeof req.query.semaine === 'string' && jourValide(req.query.semaine) ? req.query.semaine : undefined;
  const [classement, paliers] = await Promise.all([classementFactures(semaine), paliersCommuns()]);
  res.json({ ...classement, paliers: paliers.facture });
});


// ---------- signature par le client (publique, par lien à jeton) : déclarée avant /:id pour ne pas être avalée par elle ----------
const limiteSignature = limiter(1, 30, 'Trop de tentatives : patientez une minute.');
compta.get('/api/compta/factures/signature/:jeton', limiteSignature, traiter(async (req, res) => {
  res.json({ facture: await infoLienSignature(String(req.params.jeton)), discord: identiteVerifiee(req) });
}));
compta.post('/api/compta/factures/signature/:jeton', limiteSignature, traiter(async (req, res) => {
  const identite = identiteVerifiee(req);
  if (!identite) throw new Refus('Connectez-vous avec Discord pour confirmer votre lecture.', 401);
  res.json({ ok: true, ...await signerFacture(String(req.params.jeton), identite) });
}));

// le client refuse le devis (même lien, même identité Discord que son bon pour accord)
compta.post('/api/compta/factures/signature/:jeton/refus', limiteSignature, traiter(async (req, res) => {
  const identite = identiteVerifiee(req);
  if (!identite) throw new Refus('Connectez-vous avec Discord pour répondre à ce devis.', 401);
  await refuserDevisEnLigne(String(req.params.jeton), identite);
  res.json({ ok: true });
}));

compta.get('/api/compta/factures/:id', ...voirDocuments, async (req, res) => {
  const f = await prisma.facture.findUnique({ where: { id: intParam(req, 'id') } });
  if (!f || !naturesVisibles(req).includes(f.nature)) { res.status(404).json({ error: 'Facture introuvable.' }); return; }
  const [avoir, contexte, [avecNom], commission] = await Promise.all([
    prisma.facture.findFirst({ where: { avoirDeId: f.id }, select: { id: true } }), contexteFactures([f]), avecAuteurs([f]), detailCommission(f),
  ]);
  res.json({ ...champsPage(avecNom), commission, avoirEmis: !!avoir, ...contexte(f), signature: resumeSignature(f) });
});

// le document en image (aperçu, copie) ; ?etroit=1 : sur la largeur d'un téléphone
compta.get('/api/compta/factures/:id/image', ...voirDocuments, traiter(async (req, res) => {
  const f = await prisma.facture.findUnique({ where: { id: intParam(req, 'id') } });
  if (!f || !naturesVisibles(req).includes(f.nature)) throw new Refus('Facture introuvable.', 404);
  res.type('png').send(await imageDocument(f, req.query.etroit === '1'));
}));

// un salon à saisir se signale à la page (salonRequis), qui ouvre sa fenêtre ; un échec de Discord garde son message
export function echecEnvoi(res: ReponseExpress, e: unknown): void {
  if (e instanceof SalonRequis) { res.status(e.status).json({ error: e.message, salonRequis: true }); return; }
  if (e instanceof Refus) throw e;
  // statut 0 (Discord injoignable) : pas un statut HTTP
  throw new Refus(e instanceof ErreurDiscord ? e.message : 'Envoi à Discord impossible.', e instanceof ErreurDiscord && e.statut ? e.statut : 502);
}

// envoyer le lien de signature (salon du contrat ; devis : voir envoyerLienSignature)
compta.post('/api/compta/factures/:id/signature', ...gererDocuments, traiter(async (req, res) => {
  exigerDroitSur(req, (await documentOu404(req)).nature);
  try { await envoyerLienSignature(intParam(req, 'id'), String(body(req).salonId ?? '')); }
  catch (e) { echecEnvoi(res, e); return; }
  res.json({ ok: true });
}));

// « Ignorer » un envoi mal parti : l'alerte quitte la fiche et l'Accueil, rien n'est envoyé
compta.delete('/api/compta/factures/:id/envoi-probleme', ...gererDocuments, traiter(async (req, res) => {
  const f = await documentOu404(req);
  exigerDroitSur(req, f.nature);
  await noterEnvoi(f.id, null);
  res.json({ ok: true });
}));

// envoyer la facture sur Discord : salon du contrat, de la demande ou du client ; salonId, saisi à la main, sert quand la
// page l'a demandé faute de salon utilisable (réponse salonRequis)
compta.post('/api/compta/factures/:id/discord', ...gererDocuments, traiter(async (req, res) => {
  exigerDroitSur(req, (await documentOu404(req)).nature);
  try { await envoyerFactureManuel(intParam(req, 'id'), String(body(req).salonId ?? '')); }
  catch (e) { echecEnvoi(res, e); return; }
  res.json({ ok: true });
}));

// saisie manuelle seulement (une facture reçue du bot n'est jamais créée ni modifiée à la main, sauf ses dates ci-
// dessous) : le total n'est pas saisi, pour qu'il ne puisse jamais contredire sous-total + livraison − réduction ; la
// réduction est saisie en pourcentage (même principe que order.updated, discountPercent) et convertie ici en montant.
// Le montant des articles n'est pas saisi non plus : il vient de la liste d'articles (description/quantité/prix
// unitaire), comme pour order.updated — une ligne sans quantité valide ou sans prix est ignorée plutôt que de fausser
// le sous-total ; une ligne sans nom compte quand même (sinon une quantité et un prix déjà saisis disparaîtraient du
// total pour un oubli de libellé), avec un nom par défaut pour ne pas laisser une ligne vide dans le détail de la
// facture. Partagé par la création et la modification d'une facture manuelle (mêmes règles, mêmes messages).
// plafond d'un prix unitaire et de la livraison : le même que celui du formulaire (facturation-saisie.js, ND_MONTANT_MAX)
export const MONTANT_MAX = 99_999_999;
export function construireLigneFacture(b: Record<string, unknown>, client: ClientDiscord | null, devis: boolean) {
  const clientNom = String(b.clientNom ?? '').trim().slice(0, 200);
  if (!clientNom) throw new Refus('Le nom du client est obligatoire.');
  const montant = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 && n <= MONTANT_MAX ? n : null; };
  const articles = (Array.isArray(b.articles) ? b.articles : [])
    .map((a: unknown) => {
      const o = a as Record<string, unknown>;
      const name = String(o?.name ?? '').trim().slice(0, 200) || 'Article';
      const quantity = Math.round(Number(o?.quantity));
      // une ligne sans prix valide est ignorée, mais un prix trop grand se dit : il ne doit pas disparaître en silence
      if (Number(o?.unitPrice) > MONTANT_MAX) throw new Refus('Le prix unitaire est limité à 99 999 999 $.');
      const unitPrice = montant(o?.unitPrice);
      const poids = Math.round(Number(o?.weightGrams)), article = Number(o?.articleId);
      return Number.isInteger(quantity) && quantity > 0 && quantity <= 9999 && unitPrice !== null
        ? { name, quantity, unitPrice, ...(devis && poids > 0 && poids <= 1_000_000_000 ? { weightGrams: poids } : {}), ...(Number.isInteger(article) && article > 0 ? { articleId: article } : {}) } : null;
    })
    .filter((a: unknown): a is { name: string; quantity: number; unitPrice: number } => a !== null);
  // un devis se transforme en commande : 50 lignes au plus ; une facture, 100 (son image doit rester dessinable)
  const maxLignes = devis ? 50 : 100;
  if (articles.length > maxLignes) throw new Refus(`${maxLignes} lignes au plus par ${devis ? 'devis' : 'facture'} : regroupez des articles.`);
  const sousTotal = articles.reduce((s: number, a: { quantity: number; unitPrice: number }) => s + a.quantity * a.unitPrice, 0);
  const livraison = montant(b.livraison ?? 0);
  if (livraison === null) throw new Refus('La livraison doit être un montant de 0 à 99 999 999 $.');
  if (sousTotal + livraison > 2_147_483_647) throw new Refus('Le total de la facture dépasse 2 147 483 647 $ : réduisez les quantités, les prix ou la livraison.');
  const pourcentage = Number(b.reductionPourcentage ?? 0);
  if (!Number.isFinite(pourcentage) || pourcentage < 0 || pourcentage > 100) throw new Refus('La réduction doit être un pourcentage entre 0 et 100.');
  const reduction = Math.round(sousTotal * pourcentage / 100);
  return {
    numeroFacture: String(b.numeroFacture ?? '').trim().slice(0, 100),
    clientNom, sousTotal, livraison, reduction, total: sousTotal + livraison - reduction,
    // Prisma.JsonNull (jamais undefined) : sur une modification, undefined laisserait d'anciens articles en base si
    // la liste est vidée — un update Prisma ignore un champ undefined au lieu de l'effacer.
    details: articles.length || client ? { ...(articles.length ? { articles } : {}), ...(client ? { discordId: client.discordId, discordPseudo: client.pseudo } : {}) } : Prisma.JsonNull,
  };
}

// client Discord d'un document saisi : choisi dans la liste ou vérifié ; null : nom seul
async function clientDocument(v: unknown, compte: CompteDroits): Promise<ClientDiscord | null> {
  return v && typeof v === 'object' ? clientDesigne(v as { ref?: unknown; discordId?: unknown }, compte) : null;
}

// demande d'origine d'un devis ou d'une facture : elle doit exister, et la lier exige aussi le droit de gérer les demandes
async function demandeOuNull(v: unknown, compte: Parameters<typeof peut>[0]): Promise<number | null> {
  if (v === undefined || v === null || v === '') return null;
  if (!moduleActif('demandes')) throw new Refus('Les demandes ne sont pas activées sur ce site.');
  if (!peut(compte, 'demandes-gerer')) throw new Refus('Établir un devis ou une facture pour une demande exige aussi le droit de gérer les demandes.', 403);
  const id = Number(v);
  if (!Number.isInteger(id) || !(await prisma.demande.findUnique({ where: { id }, select: { id: true } }))) throw new Refus('Cette demande n’existe plus : rouvrez la page Demandes.', 409);
  return id;
}

compta.post('/api/compta/factures', ...gererDocuments, traiter(async (req, res) => {
  const b = body(req);
  exigerDroitSur(req, b.nature === 'devis' ? 'devis' : 'facture');   // avant toute validation : un refus de droit ne dépend pas du contenu
  const ligne = construireLigneFacture(b, await clientDocument(b.client, req.compte), b.nature === 'devis');
  // date de la facture : obligatoire à la saisie (la gestion la pré-remplit avec aujourd'hui) ; échéance facultative,
  // jamais déduite
  const dateFacture = String(b.dateFacture ?? '').trim();
  if (!jourValide(dateFacture)) throw new Refus('La date de la facture est obligatoire.');
  const dateEcheance = String(b.dateEcheance ?? '').trim();
  if (dateEcheance && !jourValide(dateEcheance)) throw new Refus('La date d’échéance est invalide.');
  // devis : même saisie, nature « devis » (« valable jusqu'au » = la date d'échéance) ; issu d'une demande, il en reprend le lien
  const nature = b.nature === 'devis' ? 'devis' : 'facture';
  const demandeId = await demandeOuNull(b.demandeId, req.compte);
  const data = {
    ...ligne, source: 'manuel', statutPaiement: 'EN_ATTENTE', compteId: req.compte.id, nature, demandeId,
    dateFacture: instantFacture(dateFacture),
    dateEcheance: dateEcheance ? versDate(dateEcheance) : null,
    // sans RIB dans la requête, celui du réglage ; envoyé vide : volontairement aucun
    rib: b.rib === undefined ? ribParDefaut() : lireRib(b.rib),
  };
  // émetteur facultatif (commission.ts) : une facture seulement (un devis le reçoit une fois transformé) ; le taux est figé ici
  const emetteur = b.emetteurId ?? null;
  const taux = nature === 'facture' ? tauxCommission() : null;
  if (emetteur !== null && !taux) throw new Refus('Aucune commission à verser : un devis reçoit son émetteur une fois transformé en facture, et le taux se règle dans les Réglages.', 409);
  const commission = { commissionTaux: taux, ...(emetteur === null ? {} : { emetteurId: await verifierEmetteur(emetteur), emetteurJournal: tracerEmetteur(null, req.compte.id, emetteur as number) }) };
  // facture d'un contrat client (depuis sa fiche) : les périodes couvertes sont revérifiées, contrat verrouillé, dans
  // la même transaction que la création (jamais deux factures pour une même période)
  const contratId = b.contratId === undefined || b.contratId === null ? null : Number(b.contratId);
  if (contratId !== null && !Number.isInteger(contratId)) throw new Refus('Contrat invalide.');
  if (contratId !== null && nature === 'devis') throw new Refus('Un devis ne se rattache pas à un contrat : facturez le contrat depuis sa fiche.');
  // une facture (pas un devis, qui ne compte nulle part) n'entre pas dans une semaine figée par la DOT ; contrat verrouillé
  // d'abord, puis la semaine (même ordre que facturerEcheances : jamais d'interblocage)
  const ouverte = (tx: Prisma.TransactionClient) => nature === 'facture' ? exigerSemainesOuvertes(tx, [data.dateFacture], 'La déclaration de cette semaine est verrouillée : datez la facture dans une semaine encore ouverte.') : Promise.resolve();
  const f = await prisma.$transaction(async tx => {
    if (contratId === null) {
      await ouverte(tx);
      const creee = await tx.facture.create({ data: { ...data, ...commission } });
      // un devis sans numéro reçoit le sien (gardé quand il devient une facture), dans la même transaction : jamais un devis sans
      // numéro après une erreur, que l'on recréerait en double
      if (nature === 'devis' && !creee.numeroFacture) await tx.facture.update({ where: { id: creee.id }, data: { numeroFacture: `D-${creee.dateFacture.getFullYear()}-${String(creee.id).padStart(3, '0')}` } });
      return creee;
    }
    const p = await verifierFacturationContrat(tx, contratId, b.periodeDebut, b.periodeFin);
    await ouverte(tx);
    const creee = await tx.facture.create({ data: { ...data, ...commission, contratId, periodeDebut: p.debut, periodeFin: p.fin } });
    await lierEcheancesAFacture(tx, contratId, p.debut, p.fin, creee.id, creee.total);   // l'échéancier suit la facture
    return creee;
  });
  res.status(201).json({ id: f.id });
}));

// PATCH et avoir d'une même facture passent l'un après l'autre : ligne verrouillée jusqu'à la fin de la transaction, ce qui est
// lu ensuite est à jour. Toujours APRÈS le verrou de semaine (même ordre que le changement de statut : jamais d'interblocage).
const verrouillerFacture = (tx: Prisma.TransactionClient, id: number) => tx.$queryRaw`SELECT id FROM factures WHERE id = ${id} FOR UPDATE`;

// Modification d'une facture existante : la date de facture et la date d'échéance se modifient sur toute facture
// (bot ou saisie manuelle) — le bot ne fournit aucune des deux (docs/webhooks.md), la date de facture part donc de la
// date de réception (valeur par défaut de la colonne) jusqu'à correction ici ; un renvoi du bot (changement de
// statut) ne les réécrit jamais (recevoirFactureCommande n'inclut pas ces champs dans son upsert). Montants et
// articles, eux, ne se modifient que sur une facture saisie à la main (une facture reçue du bot reflète ce que
// Discord a réellement enregistré, le site ne le corrige pas directement ; un avoir reprend tels quels les montants
// qu'il annule, il ne se modifie pas non plus).
compta.patch('/api/compta/factures/:id', ...gererDocuments, traiter(async (req, res) => {
  const f = await documentOu404(req);
  exigerDroitSur(req, f.nature);
  const b = body(req);
  const dateFacture = String(b.dateFacture ?? '').trim();
  if (!jourValide(dateFacture)) throw new Refus('La date de la facture est invalide.');
  const dateEcheance = String(b.dateEcheance ?? '').trim();
  if (dateEcheance && !jourValide(dateEcheance)) throw new Refus('La date d’échéance est invalide.');
  const dateChangee = dateFacture !== jourParis(f.dateFacture);
  // jour inchangé : l'instant d'origine reste (heure réelle de la saisie ou du paiement reçu du bot), jamais ramené à minuit
  const dates = { dateFacture: dateChangee ? instantFacture(dateFacture) : f.dateFacture, dateEcheance: dateEcheance ? versDate(dateEcheance) : null,
    ...(f.source === 'manuel' && b.rib !== undefined ? { rib: lireRib(b.rib) } : {}) };
  // Changer la date de facture déplace la facture d'une semaine à l'autre, donc des totaux (quota, paie, DOT) : jamais vers le futur, ni pour
  // créditer sa propre fiche
  if (dateChangee) {
    if (dateFacture > jourParis()) throw new Refus('La date de la facture ne peut pas être dans le futur.');
    if (f.employeId !== null) await pasSaPropreLigne(req, f.employeId);   // déplace aussi le palier de prime de la fiche créditée
  }
  // seule une facture saisie à la main, et qui n'est pas elle-même un avoir (il reprend tels quels les montants qu'il
  // annule), a ses montants et articles modifiables ; les autres (bot, avoir) ne modifient que leurs dates
  // une facture dont un avoir a été émis n'a plus ses montants modifiables non plus : l'avoir reprend les anciens tels quels
  const aUnAvoir = f.source === 'manuel' && !f.avoirDeId && !!(await prisma.facture.findFirst({ where: { avoirDeId: f.id }, select: { id: true } }));
  // un plan de règlement ou une échéance de contrat repose sur les montants actuels : les changer le contredirait, mais les dates restent corrigibles
  // (la fenêtre envoie toujours les montants avec les dates : seule la date change alors, sans erreur)
  const montantsFiges = f.source === 'manuel' && !f.avoirDeId && !aUnAvoir
    && (echeanceDeDetails(f.details) !== null || !!(await planPaiementDeFacture(f.id)) || (await prisma.echeance.count({ where: { factureId: f.id } })) > 0);
  if (f.statutPaiement === 'COMMANDE') throw new Refus('Ce devis est devenu une commande : il est figé.', 409);
  const garde = clientDeDetails(f.details), ancienClient = garde && { discordId: garde.discordId, pseudo: garde.pseudoDiscord };
  // un devis modifié n'est plus celui que le client a reçu : le lien d'accord envoyé ne sert plus (à renvoyer)
  const data = f.source === 'manuel' && !f.avoirDeId && !aUnAvoir && !montantsFiges
    ? { ...dates, ...construireLigneFacture(b, b.client === undefined ? ancienClient : await clientDocument(b.client, req.compte), f.nature === 'devis'), ...(f.nature === 'devis' ? { signatureJeton: null, signatureExpireLe: null } : {}) } : dates;
  // changement d'émetteur : facture saisie à la main et toujours due, qui porte un taux (les montants figés ne l'empêchent pas)
  const change = b.emetteurId !== undefined && (b.emetteurId ?? null) !== f.emetteurId;
  let emetteur = {};
  if (change) {
    if (!['manuel', 'boutique'].includes(f.source) || f.nature !== 'facture' || f.avoirDeId || aUnAvoir || !f.commissionTaux) throw new Refus('Cette facture ne porte pas de commission : son émetteur ne se choisit pas.', 409);
    // retirer ou remplacer l'émetteur : le sien ou celui d'une fiche sous son grade (sinon sa commission passerait à un autre)
    const ancien = f.emetteurId === null || req.compte.proprietaire ? null : await prisma.employe.findUnique({ where: { id: f.emetteurId }, select: { discordId: true, gradeCle: true } });
    if (ancien && ancien.discordId !== req.compte.discordId && !auDessusDe(req.compte, ancien.gradeCle)) throw new Refus('L’émetteur actuel est d’un grade égal ou supérieur au vôtre : lui seul ou un supérieur peut le changer.', 403);
    const id = b.emetteurId === null ? null : await verifierEmetteur(b.emetteurId);
    emetteur = { emetteurId: id, emetteurJournal: tracerEmetteur(f.emetteurJournal, req.compte.id, id) };
  }
  await prisma.$transaction(async tx => {
    // une facture (pas un devis) dont la date ou les montants changent : ni son ancienne ni sa nouvelle semaine ne doit être figée
    // (verrou posé et état relu dans cette transaction : une validation de la DOT ne se glisse pas entre les deux)
    if (f.nature === 'facture' && (dateChangee || data !== dates || change)) {
      await exigerSemainesOuvertes(tx, [f.dateFacture, dates.dateFacture], 'La déclaration de l’ancienne ou de la nouvelle semaine est verrouillée : cette facture ne peut plus changer.');
    }
    // un avoir émis entre-temps reprend les anciens montants : plus rien d'autre que les dates ne s'écrit
    await verrouillerFacture(tx, f.id);
    // tout ce qui précède a été lu avant le verrou : devis accepté, paiement ou plan de règlement arrivés entre-temps
    const o = await tx.facture.findUnique({ where: { id: f.id } });
    if (!o || o.nature !== f.nature || o.statutPaiement !== f.statutPaiement || o.signatureSigneeLe?.getTime() !== f.signatureSigneeLe?.getTime()
      || (data !== dates && (await tx.echeancier.count({ where: { factureId: f.id } }) || await tx.echeance.count({ where: { factureId: f.id } })))) {
      throw new Refus('Ce document vient de changer (réponse du client, paiement ou plan de règlement) : rechargez la page.', 409);
    }
    if (f.source === 'manuel' && (data !== dates || change) && await tx.facture.findFirst({ where: { avoirDeId: f.id }, select: { id: true } })) {
      throw new Refus('Un avoir vient d’être émis pour cette facture : rechargez la page.', 409);
    }
    await tx.facture.update({ where: { id: f.id }, data: { ...data, ...emetteur } });
  });
  res.json({ ok: true });
}));

// retirer une saisie manuelle erronée : jamais une facture reçue du bot (son historique fait foi)
compta.delete('/api/compta/factures/:id', ...gererDocuments, traiter(async (req, res) => {
  const f = await documentOu404(req);
  exigerDroitSur(req, f.nature);
  if (f.statutPaiement === 'COMMANDE') throw new Refus('Ce devis est devenu une commande : il se garde avec elle.', 409);
  if (f.source !== 'manuel') throw new Refus('Seule une facture saisie à la main peut être supprimée.', 403);
  if (await planPaiementDeFacture(f.id)) throw new Refus('Cette facture est réglée en plusieurs fois : supprimez d’abord son plan de règlement (page Échéanciers).', 409);
  await prisma.$transaction(async tx => {
    if (f.nature === 'facture') await exigerSemainesOuvertes(tx, [f.dateFacture], 'La déclaration de cette semaine est verrouillée : cette facture ne peut plus être supprimée.');
    // l'originale et son avoir se compensent : en retirer un seul fausserait le facturé (avoir_de_id n'a pas de clé étrangère)
    await verrouillerFacture(tx, f.id);
    const o = await tx.facture.findUnique({ where: { id: f.id } });
    if (!o || o.nature !== f.nature || o.statutPaiement === 'COMMANDE') throw new Refus('Ce document vient de changer : rechargez la page.', 409);
    if (o.avoirDeId) throw new Refus('Un avoir ne se supprime pas : il annule une facture déjà comptée.', 409);
    if (await tx.facture.findFirst({ where: { avoirDeId: f.id }, select: { id: true } })) throw new Refus('Un avoir a été émis pour cette facture : elle ne peut plus être supprimée.', 409);
    await tx.facture.delete({ where: { id: f.id } });
  });
  res.json({ ok: true });
}));

// changer le statut (en attente / payée / annulée) : seulement une saisie manuelle qui n'est pas elle-même un avoir
// (il reprend le statut qu'on lui donne à sa création, jamais corrigé après) — une facture reçue du bot reflète ce
// que Discord a réellement enregistré, le site ne le corrige pas directement. Dans les deux sens (on peut revenir en
// arrière), sauf à sortir de « payée » une fois qu'un avoir en a été émis : il annule des montants déjà payés, les en
// faire disparaître laisserait l'avoir sans base.
const STATUTS_MANUELS = ['EN_ATTENTE', 'PAYEE', 'ANNULEE'];
compta.post('/api/compta/factures/:id/statut', ...gererFactures, traiter(async (req, res) => {
  const f = await prisma.facture.findUnique({ where: { id: intParam(req, 'id') } });
  if (!f) throw new Refus('Facture introuvable.', 404);
  if (f.nature === 'devis') throw new Refus('Un devis ne se paie pas : transformez-le en facture pour l’encaisser.', 409);
  // une facture de la boutique se marque payée (ou de nouveau en attente) ici ; elle s'annule avec sa commande (page Commandes)
  if (!['manuel', 'boutique'].includes(f.source) || f.avoirDeId) throw new Refus('Seule une facture saisie à la main ou de la boutique peut changer de statut.', 403);
  const statut = String(body(req).statut ?? '');
  if (!STATUTS_MANUELS.includes(statut)) throw new Refus('Statut invalide.');
  if (f.source === 'boutique' && (statut === 'ANNULEE' || f.statutPaiement === 'ANNULEE')) throw new Refus('Une facture de la boutique s’annule avec sa commande, depuis la page Commandes.', 409);
  if (statut === f.statutPaiement) { res.json({ ok: true }); return; }
  if (statut !== 'ANNULEE' && await planPaiementDeFacture(f.id)) throw new Refus('Cette facture est réglée en plusieurs fois : son statut suit ses échéances (page Échéanciers).', 409);
  if (await prisma.facture.findFirst({ where: { avoirDeId: f.id }, select: { id: true } })) throw new Refus('Un avoir a été émis pour cette facture : son statut ne peut plus changer.', 409);
  await prisma.$transaction(async tx => {
    // rétablir une facture de contrat : ses périodes ont pu être refacturées depuis son annulation. Contrat verrouillé avant la
    // semaine (même ordre qu'à la création)
    if (f.statutPaiement === 'ANNULEE' && f.contratId !== null && f.periodeDebut && f.periodeFin) {
      await tx.$queryRaw`SELECT id FROM contrats WHERE id = ${f.contratId} FOR UPDATE`;
      const bornes = { periodeDebut: { lte: f.periodeFin }, periodeFin: { gte: f.periodeDebut } };
      const autre = await tx.facture.findFirst({ where: { id: { not: f.id }, statutPaiement: { not: 'ANNULEE' }, avoirDeId: null, OR: [
        { contratId: f.contratId, ...bornes }, { echeances: { some: { echeancier: { contratId: f.contratId }, ...bornes } } },
      ] }, select: { id: true, numeroFacture: true } });
      if (autre) throw new Refus(`Cette période a été refacturée (facture ${autre.numeroFacture || `n° ${autre.id}`}) : annulez d’abord cette autre facture.`, 409);
      await lierEcheancesAFacture(tx, f.contratId, f.periodeDebut, f.periodeFin, f.id, f.total);   // échéances reprises à une refacturation annulée
    }
    // un avoir émis entre-temps (route avoir, annulation de commande) l'emporte : on le revérifie dans la transaction
    if (await tx.facture.findFirst({ where: { avoirDeId: f.id }, select: { id: true } })) throw new Refus('Un avoir a été émis pour cette facture : son statut ne peut plus changer.', 409);
    // annuler ou rétablir fait sortir ou rentrer la facture des totaux de sa semaine ; « en attente » / « payée » ne change aucun total
    if (statut === 'ANNULEE' || f.statutPaiement === 'ANNULEE') await exigerSemainesOuvertes(tx, [f.dateFacture], 'La déclaration de cette semaine est verrouillée : cette facture ne peut plus être annulée ni rétablie.');
    if (f.statutPaiement === 'ANNULEE') await retablirEcheance(tx, f.id);
    const { count } = await tx.facture.updateMany({ where: { id: f.id, statutPaiement: f.statutPaiement }, data: { statutPaiement: statut } });
    if (!count) throw new Refus('Cette facture vient d’être modifiée par quelqu’un d’autre : rechargez la page.', 409);
  });
  res.json({ ok: true });
}));

// gestes de l'équipe sur un devis (facture.ts) : transformer (accord donné hors du site : crée une facture, d'où les deux
// permissions), refuser, remettre en attente d'accord
compta.post('/api/compta/factures/:id/transformer', ...permissionSi('devis'), ...gererFactures, traiter(async (req, res) => { await transformerDevis(intParam(req, 'id')); res.json({ ok: true }); }));
compta.post('/api/compta/factures/:id/commander', ...permissionSi('devis'), ...permissionSi('commandes'), traiter(async (req, res) => { res.status(201).json(await commanderDevis(intParam(req, 'id'), body(req), req.compte.id)); }));
compta.post('/api/compta/factures/:id/refuser', ...permissionSi('devis'), traiter(async (req, res) => { await refuserDevis(intParam(req, 'id')); res.json({ ok: true }); }));
compta.post('/api/compta/factures/:id/remettre', ...permissionSi('devis'), traiter(async (req, res) => { await remettreDevisEnAttente(intParam(req, 'id')); res.json({ ok: true }); }));

// avoir : facture séparée à montants négatifs, liée à l'originale (avoirDeId) — une facture payée seulement, jamais
// un second avoir sur le même avoir ni deux avoirs sur la même facture. Une originale saisie à la main passe à
// « annulée » (le site en est seul responsable) ; une originale reçue du bot garde son statut (PAID reste exact,
// l'avoir est la trace comptable du remboursement, pas une correction de ce que le bot a rapporté).
compta.post('/api/compta/factures/:id/avoir', ...gererFactures, traiter(async (req, res) => {
  const f = await prisma.facture.findUnique({ where: { id: intParam(req, 'id') } });
  if (!f) throw new Refus('Facture introuvable.', 404);
  if (f.avoirDeId) throw new Refus('Un avoir ne peut pas lui-même recevoir un avoir.', 403);
  if (f.source === 'boutique') throw new Refus('Annulez la commande depuis la page Commandes : l’avoir est créé avec, à rembourser au client.', 409);
  if (!STATUTS_PAYES.includes(f.statutPaiement)) throw new Refus('Seule une facture payée peut recevoir un avoir.', 403);
  const dejaEmis = await prisma.facture.findFirst({ where: { avoirDeId: f.id } });
  if (dejaEmis) throw new Refus('Un avoir a déjà été émis pour cette facture.', 409);
  // avoirDeId est unique en base (contrainte) : une seconde requête presque simultanée, passée malgré le contrôle
  // ci-dessus, échoue ici plutôt que de créer un second avoir.
  let avoir;
  // daté de l'instant de création : sa semaine ne doit pas être figée (le facturé qu'il retire s'y compterait après la photo de la DOT)
  const dateAvoir = new Date();
  try {
    avoir = await prisma.$transaction(async tx => {
      if (await verrouSemaine(tx, semaineDe(dateAvoir))) throw new Refus('La déclaration de cette semaine est verrouillée : l’avoir, daté d’aujourd’hui, ne peut pas y être ajouté. Déverrouillez-la ou créez l’avoir à la semaine suivante.', 409);
      // statut et montants relus, ligne verrouillée : repassée « en attente » ou modifiée entre-temps, c'est l'état du moment qui vaut
      await verrouillerFacture(tx, f.id);
      const o = await tx.facture.findUnique({ where: { id: f.id } });
      if (!o) throw new Refus('Facture introuvable.', 404);
      if (!STATUTS_PAYES.includes(o.statutPaiement)) throw new Refus('Seule une facture payée peut recevoir un avoir.', 403);
      const a = await tx.facture.create({
        data: {
          source: o.source, avoirDeId: f.id, dateFacture: dateAvoir,
          numeroFacture: `AVOIR-${o.numeroFacture || f.id}`,
          clientNom: o.clientNom,
          sousTotal: -o.sousTotal, livraison: -o.livraison, reduction: -o.reduction, total: -o.total,
          statutPaiement: 'PAYEE',
          compteId: req.compte.id,
          employeId: o.employeId,   // l'avoir compense la facture d'origine dans le facturé de la même personne
        },
      });
      if (f.source === 'manuel') await tx.facture.update({ where: { id: f.id }, data: { statutPaiement: 'ANNULEE' } });
      return a;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new Refus('Un avoir a déjà été émis pour cette facture.', 409);
    throw e;
  }
  res.status(201).json({ id: avoir.id });
}));

// barème d'imposition de la DOT (dot_bareme_imposition) et barème de l'impôt sur la richesse (dot_bareme_richesse) :
// fixés par l'organisme du serveur, affichés en lecture pour que la Direction comprenne les plafonds et taux appliqués.
compta.get('/api/compta/dot/bareme', ...voirDot, async (_req, res) => {
  const [tranches, tranchesRichesse] = await Promise.all([
    prisma.baremeImposition.findMany({ orderBy: { seuilMin: 'asc' } }),
    prisma.baremeRichesse.findMany({ orderBy: { seuilMin: 'asc' } }),
  ]);
  res.json({ tranches, tranchesRichesse });
});

// ---------- solde bancaire (impôt sur la richesse) ----------
// Saisi à la main (relevé du compte en jeu) : son taux de tranche s'ajoute à celui du bénéfice, pas un second impôt.
// Gardé en réglage (socle/reglages.ts), une seule valeur globale : modifiable seulement si la semaine en cours n'est
// pas verrouillée (une semaine verrouillée garde la valeur figée dans son résumé, jamais celle-ci).
compta.put('/api/compta/dot/solde-bancaire', ...gerer, traiter(async (req, res) => {
  const montant = Math.round(Number(body(req).montant));
  if (!Number.isFinite(montant) || montant < 0 || montant > 999_000_000) throw new Refus('Le solde doit être un nombre positif.');
  refuserSiVerrouillee(await estVerrouillee(semaineCourante()));
  await definirReglage(CLE_SOLDE_BANCAIRE, String(montant));
  res.json({ ok: true });
}));

// ---------- tableau des salariés (à coller dans le document de la DOT) ----------
compta.get('/api/compta/dot/salaries', ...voirDot, async (req, res) => {
  const semaine = semaineDemandee(req.query.semaine);
  const declaree = await prisma.declarationDot.findUnique({ where: { semaine: semaineDate(semaine) }, select: { salaries: true, publieeLe: true } });
  if (!declaree) { res.json({ ...await salariesDotEnCours(semaine), semaine, verrouillee: false }); return; }
  const salaries = declaree.salaries as { agents?: { employeId: number }[] };
  const paiements = await prisma.paiementFicheDot.findMany({ where: { semaine: semaineDate(semaine) }, select: { employeId: true } });
  const payes = new Set(paiements.map(p => p.employeId));
  res.json({
    ...salaries, agents: (salaries.agents ?? []).map(a => ({ ...a, paye: payes.has(a.employeId) })),
    semaine, verrouillee: true, publieeLe: declaree.publieeLe,
  });
});

// « Publier » : les fiches de paie de la semaine (déjà verrouillée) deviennent visibles dans « Mon compte » de chaque
// employé. « Payé » : coché ensuite, employé par employé.
// évolution sur 12 semaines (résumés figés des semaines verrouillées, calcul en direct pour les autres)
compta.get('/api/compta/dot/graphique', ...voirDot, async (req, res) => { res.json(await graphiqueDot(semaineDemandee(req.query.semaine))); });

compta.post('/api/compta/dot/publier', ...gerer, traiter(async (req, res) => {
  const semaine = semaineEcriture(body(req).semaine);
  await publierFichesPaie(semaine);
  res.json({ ok: true, semaine });
}));

// ni sa propre prime ni son propre « payé » (hors super-admin) : sinon un salarié qui a « compta » se verserait ce qu'il veut
// Fiche sans ID Discord : l'auto-attribution ne se détecte pas, refusée aussi.
async function pasSaPropreLigne(req: RequeteExpress, employeId: number): Promise<void> {
  if (req.compte.proprietaire) return;
  const e = await prisma.employe.findUnique({ where: { id: employeId }, select: { discordId: true, gradeCle: true } });
  if (!e?.discordId) throw new Refus('Reliez d’abord la fiche à son compte Discord.', 409);
  if (e.discordId === req.compte.discordId) throw new Refus('Votre propre ligne de paie est réglée par un autre gestionnaire.', 403);
  // comme verifierHierarchie (rh.ts) : jamais la ligne d'un grade égal ou supérieur au sien
  if (!auDessusDe(req.compte, e.gradeCle)) throw new Refus('Cette fiche est d’un grade égal ou supérieur au vôtre.', 403);
}

compta.put('/api/compta/dot/salaries/:employeId/paye', ...gerer, traiter(async (req, res) => {
  const employeId = intParam(req, 'employeId');
  await pasSaPropreLigne(req, employeId);
  const semaine = semaineEcriture(req.query.semaine);
  await marquerFichePaiePayee(semaine, employeId, body(req).paye === true);
  res.json({ ok: true });
}));

// Prime d'un employé, saisie pour une semaine non verrouillée (tableau des salariés) : entre dans « Montant total des
// primes » du résumé DOT.
compta.put('/api/compta/dot/salaries/:employeId/prime', ...gerer, traiter(async (req, res) => {
  const employeId = intParam(req, 'employeId');
  const employe = await prisma.employe.findUnique({ where: { id: employeId }, select: { id: true } });
  if (!employe) throw new Refus('Employé introuvable.', 404);
  await pasSaPropreLigne(req, employeId);
  const montant = Math.round(Number(body(req).montant));
  if (!Number.isFinite(montant) || montant < 0 || montant > 2_147_483_647) throw new Refus('La prime doit être un nombre positif.');
  const semaine = semaineEcriture(req.query.semaine);
  await ecrireSemaine(semaine, tx => tx.primeEmployeSemaine.upsert({ where: { employeId_semaine: { employeId, semaine: semaineDate(semaine) } }, create: { employeId, semaine: semaineDate(semaine), montant }, update: { montant } }));
  res.json({ ok: true });
}));

// ---------- résumé DOT ----------
// Semaine demandée (?semaine=AAAA-MM-JJ, lundi le plus proche, jamais future) : si elle est verrouillée, son résumé
// figé est renvoyé tel quel (aucun recalcul) ; sinon il est calculé à l'instant à partir de l'état actuel.
compta.get('/api/compta/dot/resume', ...voirDot, async (req, res) => {
  const semaine = semaineDemandee(req.query.semaine);
  const declaree = await prisma.declarationDot.findUnique({ where: { semaine: semaineDate(semaine) } });
  const [regularisations, recrutementARecuperer, resume] = await Promise.all([
    regularisationsSemaine(semaine), regularisationsRecrutement(semaine), declaree ? null : resumeDot(semaine),
  ]);
  if (declaree) {
    res.json({ ...(declaree.resume as object), regularisations, recrutementARecuperer, semaine, verrouillee: true, verrouilleeLe: declaree.figeeLe, verrouilleeAuto: declaree.statut === 'auto' });
    return;
  }
  res.json({ ...resume, regularisations, recrutementARecuperer, verrouillee: false, enAttenteVerrouillage: semaine < semaineCourante() });
});

// « Valider la déclaration » : fige la semaine demandée (la semaine en cours par défaut) — résumé, salariés et
// mouvements ne changent plus ensuite, même si le barème, le relevé Tablettes ou le solde bancaire changent après
// coup. Si personne ne valide, la semaine est verrouillée automatiquement la semaine suivante (verrouillage-dot.ts).
// services de la semaine encore ouverts ou en anomalie (leurs heures ne sont pas payées) : prévenu avant de valider
compta.get('/api/compta/dot/services-en-suspens', ...gerer, async (req, res) => { const s = semaineDemandee(req.query.semaine); res.json({ ...await servicesEnSuspensSemaine(s), sansRecruteur: await sansRecruteurSemaine(s) }); });

compta.post('/api/compta/dot/verrouiller', ...gerer, traiter(async (req, res) => {
  const semaine = semaineEcriture(body(req).semaine);
  await construireEtVerrouiller(semaine, req.compte.id, 'validee');
  res.status(201).json({ ok: true, semaine });
}));

