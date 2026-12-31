// ENTREPRISE — ce que ce site branche sur le socle (contrat : src/socle/contrat.ts).
// Tout src/entreprise/ est libre : ajouter des routes (routes/), des modules métier, des tâches planifiées.
import './style.js';   // d'abord : complète site.json avant tout rendu
import { Router } from 'express';
import type { Entreprise } from '../socle/contrat.js';
import { config } from '../socle/config.js';
import { prisma } from '../socle/db.js';
import { actualiserGrades } from '../socle/grades-imposes.js';
import { chargerReglages, reglage } from '../socle/reglages.js';
import { simulerBotsDiscord } from './discord-simulation.js';
import { planifierNettoyageImages } from './images-retirees.js';
import { apiInactives, moduleActif, pagesDesModules, pagesInactives, pagesPubliquesInactives } from './modules.js';
import { absente } from './garde.js';
import { PARAMETRES } from './parametres.js';
import { planifierPurge } from './purge.js';
import { planifierFinContrats } from './contrats.js';
import { planifierEcheanciers, planifierFacturationAutomatique } from './echeanciers.js';
import { modeBoutique, oublierAuteurCommandes } from './boutique.js';
import { oublierAuteurTirages } from './tombola.js';
import { recevoirFactureCommande, recevoirFactureMonitoring } from './facture.js';
import { recevoirCandidature } from './rh.js';
import { recevoirRun } from './run.js';
import { anonymiserJournalVentes } from './ventes.js';
import { planifierServices, recevoirDuty } from './services.js';
import { oublierCompteStock, retirerGradeStock } from './stock.js';
import { recevoirMouvement } from './stock-reception.js';
import { planifierVerrouillageDot } from './verrouillage-dot.js';
import { accueil } from './routes/accueil.js';
import { agenda } from './routes/agenda.js';
import { apparence } from './routes/apparence.js';
import { compte } from './routes/compte.js';
import { compta } from './routes/compta.js';
import { contratsTravail } from './routes/contrats-travail.js';
import { contrats } from './routes/contrats.js';
import { echeanciers } from './routes/echeanciers.js';
import { paie } from './routes/paie.js';
import { rh } from './routes/rh.js';
import { run } from './routes/run.js';
import { services } from './routes/services.js';
import { accueilPublic } from './routes/accueil-public.js';

// routes d'un module : importées seulement s'il est allumé (permission() refuse, au chargement, la clé d'un module éteint)
// adresses des modules éteints (modules.ts) : 404, avant les routes
const fermees = Router();
if (apiInactives.length) fermees.use(apiInactives, absente);

const routesVitrine = moduleActif('vitrine') ? [(await import('./routes/vitrine.js')).vitrine] : [];
const routesAvis = moduleActif('avis') ? [(await import('./routes/avis.js')).avis] : [];
const routesDemandes = moduleActif('demandes') ? [(await import('./routes/demandes.js')).demandes] : [];
const routesRecrutement = moduleActif('recrutement') ? [(await import('./routes/candidatures.js')).candidatures] : [];
const routesTombola = moduleActif('tombola') ? [(await import('./routes/tombola.js')).tombola] : [];
const routesAnnonces = moduleActif('annonces') ? [(await import('./routes/annonces.js')).annonces] : [];
const routesStock = moduleActif('stock') ? [(await import('./routes/stock.js')).stock] : [];
const routesBoutique = moduleActif('boutique') ? [(await import('./routes/boutique.js')).boutique] : [];
// paramétrage du projet : en développement seulement, l'adresse n'existe pas en ligne
const routesProjet = config.devLogin ? [(await import('./routes/projet.js')).projet] : [];

export const entreprise: Entreprise = {
  // niveau d'accès de chaque page de gestion/ (sans .html) : 'public', 'connecte', 'valide' ou une permission.
  // Non déclarée = compte validé. index, attente, refuse, aide, parametres et webhooks sont réglées par le socle.
  pages: {
    accueil: 'valide',
    compte: 'valide',
    agenda: 'valide',
    comptes: 'comptes',
    grades: 'grades',
    rh: 'rh-voir',
    sanctions: 'rh-sanctions-voir',
    'contrat-signature': 'public',   // l'employé signe par un lien à jeton, identité Discord vérifiée
    services: 'rh-voir',
    paie: 'paie-voir',
    parametres: 'parametres',
    ...(pagesDesModules as Entreprise['pages']),   // pages des modules allumés (modules.ts)
  },

  // pages des modules éteints dans site.json (modules.ts) : 404
  pagesInactives,
  pagesPubliquesInactives,

  // apparence en premier : elle répond sur les adresses des images de la marque, avant le fichier livré
  routes: [...routesProjet, fermees, apparence, accueilPublic, agenda, rh, contratsTravail, run, compta, contrats, echeanciers, paie, services, accueil, compte, ...routesVitrine, ...routesAvis, ...routesDemandes, ...routesRecrutement, ...routesBoutique, ...routesTombola, ...routesStock, ...routesAnnonces],

  // page Paramètres (socle) : liens et réglages de ce site, déclarés dans parametres.ts
  parametres: PARAMETRES,

  // événements du bot Discord entreprise (docs/webhooks.md) : un traitement par type d'événement reçu, libelle et
  // description affichés dans l'onglet Abonnements de gestion/webhooks.html
  webhooks: {
    'recruitment.updated': { libelle: 'Candidatures', description: 'Candidature acceptée sur Discord → fiche RH', traiter: recevoirCandidature },
    'monitoring.duty': { libelle: 'Prises de service', description: 'Prise et fin de service (journaux FiveM lus par le bot) : indicateur « En service » et Accueil', traiter: recevoirDuty },
    'monitoring.sale': { libelle: 'Ventes', description: 'Vente d’objet en jeu annoncée dans le salon de monitoring', traiter: recevoirRun },
    ...(moduleActif('stock') ? { 'monitoring.storage': { libelle: 'Coffres', description: 'Dépôts et retraits dans les coffres : Stock', traiter: recevoirMouvement } } : {}),
    // boutique du site (module « boutique ») réglée sur « Le site » : les commandes du bot sont mises de côté, jamais les deux
    // factures venues du bot : seulement avec le module « facturation »
    ...(moduleActif('facturation') ? {
      'order.updated': { libelle: 'Commandes', description: 'Commande boutique validée côté client, puis chaque (re)génération de facture', traiter: async e => {
        if (modeBoutique() === 'site' && moduleActif('boutique')) { console.log('[boutique] order.updated ignoré : les commandes arrivent par le site'); return; }
        await recevoirFactureCommande(e);
      } },
      'monitoring.invoice': { libelle: 'Paiements', description: 'Paiement constaté en jeu par le monitoring FiveM', traiter: recevoirFactureMonitoring },
    } : {}),
  },

  // Factures et comptabilité restent (historique de la paie), détachées du compte. Son agenda personnel et ses
  // invitations disparaissent ; ses événements partagés restent pour l'équipe, sans son nom.
  avantSuppressionCompte: async (compteId, tx) => {
    const compte = await tx.compte.findUnique({ where: { id: compteId }, select: { discordId: true } });
    await anonymiserJournalVentes(tx, compteId);
    await tx.facture.updateMany({ where: { compteId }, data: { compteId: null } });
    await tx.importCompta.updateMany({ where: { compteId }, data: { compteId: null } });
    await tx.ecritureDot.updateMany({ where: { compteId }, data: { compteId: null } });
    await tx.apparenceImage.updateMany({ where: { compteId }, data: { compteId: null } });
    await tx.sanction.updateMany({ where: { compteId }, data: { compteId: null, auteurNom: '' } });
    await tx.documentContrat.updateMany({ where: { envoyeParId: compteId }, data: { envoyeParId: null } });
    await tx.historiqueEmploye.updateMany({ where: { compteId }, data: { compteId: null, auteur: '' } });   // l'historique reste, son auteur redevient anonyme
    await tx.contrat.updateMany({ where: { compteId }, data: { compteId: null } });
    await tx.declarationDot.updateMany({ where: { compteId }, data: { compteId: null } });
    await tx.demande.updateMany({ where: { prisEnChargeParId: compteId }, data: { prisEnChargeParId: null } });
    await oublierAuteurCommandes(tx, compteId);   // avant : saisieParId retrouve les saisies
    await oublierAuteurTirages(tx, compteId);
    await tx.commande.updateMany({ where: { saisieParId: compteId }, data: { saisieParId: null } });
    await tx.candidatureVote.deleteMany({ where: { compteId } });
    await tx.participantTombola.updateMany({ where: { compteId }, data: { compteId: null, saisiPar: '' } });
    await tx.echeancier.updateMany({ where: { compteId }, data: { compteId: null } });
    if (compte) await oublierCompteStock(tx, compte.discordId);   // ses inventaires restent (ils fixent les quantités), sans son nom
    if (compte) await tx.invitationAgenda.deleteMany({ where: { discordId: compte.discordId } });
    await tx.evenementAgenda.deleteMany({ where: { compteId, destination: 'perso' } });
    await tx.evenementAgenda.updateMany({ where: { compteId }, data: { compteId: null, auteurNom: '' } });
  },

  avantSuppressionGrade: async (gradeCle, tx) => {
    // une fiche RH active avec ce grade continuerait d'exister sans qu'aucun grade ne corresponde plus : les
    // calculs de paie/quota qui relisent gradeDe(e.gradeCle) retomberaient silencieusement à zéro (annule la suppression)
    const porteurs = await tx.employe.count({ where: { gradeCle, statut: 'actif' } });
    if (porteurs) throw new Error(`Ce grade est encore porté par ${porteurs} fiche(s) RH active(s) : change-leur de grade d’abord.`);
    await tx.remunerationGrade.deleteMany({ where: { gradeCle } });
    await tx.runsQuotaGrade.deleteMany({ where: { gradeCle } });
    await tx.facturesQuotaGrade.deleteMany({ where: { gradeCle } });
    await tx.agendaDroitsGrade.deleteMany({ where: { gradeCle } });
    await retirerGradeStock(tx, gradeCle);   // un coffre réservé à ce seul grade reste réservé : aux administrateurs
    // le grade d'arrivée des recrutements : recréer un grade sous la même clé ne doit pas le redonner aux nouveaux arrivants
    // dans la transaction : un grade dont la suppression échoue garde son réglage. Le cache de réglages n'a pas de crochet après validation :
    // limite connue : rechargé 3 s plus tard (juste ou annulé, il relit la base), à remplacer si le socle expose un « après commit »
    if (reglage('rh.grade_arrivee') === gradeCle) {
      await tx.reglage.deleteMany({ where: { cle: 'rh.grade_arrivee' } });
      setTimeout(() => { chargerReglages().catch(e => console.error('[rh] rechargement des réglages', e)); }, 3000).unref();
    }
    const droits = await tx.agendaDroitsGrade.findMany();
    for (const ligne of droits) {
      await tx.agendaDroitsGrade.update({
        where: { gradeCle: ligne.gradeCle },
        data: {
          consulter: ligne.consulter.filter(cle => cle !== gradeCle),
          creer: ligne.creer.filter(cle => cle !== gradeCle),
          modifier: ligne.modifier.filter(cle => cle !== gradeCle),
        },
      });
    }
    await tx.evenementAgenda.updateMany({
      where: { destination: 'grade', destinationGrade: gradeCle },
      data: { destination: 'perso', destinationGrade: null },
    });
  },

  // une seule vérité pour le grade : celui de la fiche RH active donne les droits sur le site (socle/grades-imposes.ts)
  gradesImposes: async discordIds => {
    const fiches = await prisma.employe.findMany({ where: { statut: 'actif', discordId: { in: discordIds } }, select: { discordId: true, gradeCle: true } });
    return new Map(fiches.map(f => [f.discordId as string, { grade: f.gradeCle, raison: 'Fiche RH' }]));
  },

  demarrage: async () => {
    // fiches actives : grade du compte aligné dès le démarrage (fiches créées avant cette règle, base restaurée)
    // une erreur (lecture comprise) ne doit pas empêcher les tâches planifiées de partir (elles ne repartiraient qu'au prochain démarrage)
    await prisma.employe.findMany({ where: { statut: 'actif', discordId: { not: null } }, select: { discordId: true } })
      .then(fiches => actualiserGrades(fiches.map(f => f.discordId)))
      .catch(e => console.error('[demarrage] alignement des grades', e));
    if (moduleActif('annonces')) await (await import('./annonces.js')).preparerCatalogue().catch(e => console.error('[demarrage] catalogue d’annonces', e));
    planifierNettoyageImages();
    planifierPurge();
    planifierServices();
    if (moduleActif('dot')) planifierVerrouillageDot();
    if (moduleActif('contrats')) {
      planifierFinContrats();
      planifierFacturationAutomatique(planifierEcheanciers());
    }
    simulerBotsDiscord();   // développement seulement (DISCORD_BOT_TOKEN=simulation)
  },
};
