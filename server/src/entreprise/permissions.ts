// ENTREPRISE — permissions propres à ce site, cochées par grade dans la gestion (page Grades).
// Clé : minuscules, chiffres, tirets, stable dans le temps (elle est enregistrée dans les grades) ; « admin »,
// « comptes », « grades », « parametres » et « webhooks » appartiennent au socle. Fichier qui n'importe que modules.ts
// (le socle le lit avant de charger les routes).
// Libellé : lu sous le titre de son domaine dans la page Grades (« Ressources humaines », « Comptabilité »…) : il ne
// répète pas le domaine, mais se comprend seul (« Ajouter un employé », pas « Ajouter »).
import type { Permission } from '../socle/contrat.js';
import { moduleActif, permissionsInactives } from './modules.js';

const RH = 'Ressources humaines';

const declarees: Permission[] = [
  // Ressources humaines : chaque permission rh-* suppose rh-voir (vérifié par les routes)
  { cle: 'rh-voir', domaine: RH, libelle: 'Consulter les fiches', description: 'Voir les fiches employés, l’effectif et les candidatures reçues, et voter sur une candidature' },
  { cle: 'rh-notes-voir', requiert: ['rh-voir'], domaine: RH, sensible: true, libelle: 'Consulter les notes internes', description: 'Lire les notes internes des fiches d’un grade sous le sien, jamais la sienne ; les écrire demande aussi de pouvoir modifier la fiche' },
  { cle: 'rh-sensible-voir', requiert: ['rh-voir'], domaine: RH, libelle: 'Consulter le téléphone et le RIB', description: 'Voir le téléphone et le RIB des employés, sans pouvoir les modifier' },
  { cle: 'rh-sensible', domaine: RH, libelle: 'Modifier le téléphone et le RIB', description: 'Changer le téléphone et le RIB d’un employé', requiert: ['rh-sensible-voir'] },
  { cle: 'rh-piece-voir', domaine: RH, libelle: 'Consulter la pièce d’identité', description: 'Voir la pièce d’identité des employés d’un grade sous le sien (et la sienne) ; effacée 90 jours après le départ', requiert: ['rh-voir'] },
  { cle: 'rh-piece', domaine: RH, libelle: 'Gérer la pièce d’identité', description: 'Ajouter, remplacer ou retirer la pièce d’identité d’un employé', requiert: ['rh-piece-voir'] },
  { cle: 'rh-modifier', requiert: ['rh-voir'], domaine: RH, libelle: 'Modifier une fiche', description: 'Changer l’identité, le grade ou les dates d’un employé' },
  // la page Sanctions se consulte sans pouvoir sanctionner ; elle liste aussi les employés, d'où rh-voir
  { cle: 'rh-sanctions-voir', domaine: RH, libelle: 'Consulter les sanctions', description: 'Voir les sanctions des employés d’un grade sous le sien, et les siennes (page Sanctions)', requiert: ['rh-voir'] },
  { cle: 'rh-sanctionner', domaine: RH, libelle: 'Gérer les sanctions', description: 'Ajouter ou retirer une sanction sur une fiche employé', requiert: ['rh-sanctions-voir'] },
  { cle: 'rh-creer', requiert: ['rh-voir'], domaine: RH, libelle: 'Ajouter un employé', description: 'Créer une fiche et désigner qui l’a recruté ; voir, attribuer ou retirer la prime de recrutement ; convoquer, accepter, refuser, annoter ou supprimer une candidature' },
  { cle: 'rh-supprimer', domaine: RH, libelle: 'Supprimer une fiche', description: 'Effacer définitivement la fiche d’un employé (préférer le départ, qui garde l’historique)', requiert: ['rh-voir'] },
  { cle: 'rh-reactiver', requiert: ['rh-voir'], domaine: RH, libelle: 'Réintégrer un ancien employé', description: 'Remettre un ancien employé dans l’effectif actif' },
  { cle: 'rh-desactiver', requiert: ['rh-voir'], domaine: RH, libelle: 'Enregistrer un départ', description: 'Passer un employé en « ancien employé »' },
  { cle: 'rh-parametrer', requiert: ['rh-voir'], domaine: RH, libelle: 'Paramétrer le recrutement', description: 'Régler le recrutement : origine (bot ou site), formulaire, pièces demandées, fiche créée à l’acceptation' },
  // contrats de travail : le document porte le RIB et la pièce d'identité, d'où les droits exigés
  { cle: 'rh-contrats-voir', domaine: RH, libelle: 'Consulter les contrats de travail', description: 'Voir les contrats et avenants des employés d’un grade sous le sien (et les siens)', requiert: ['rh-voir', 'rh-sensible-voir', 'rh-piece-voir'] },
  { cle: 'rh-contrats', domaine: RH, libelle: 'Créer et modifier les contrats de travail', description: 'Préparer, envoyer pour signature et supprimer un contrat ou un avenant ; donner à la fiche le grade du poste signé exige aussi « Modifier une fiche » et « Gérer les comptes »', requiert: ['rh-contrats-voir'] },
  // Facturation : factures et devis séparés (un vendeur établit des devis sans toucher aux factures) ; « Transformer en facture »
  // exige les deux. Le catalogue est à part : c'est aussi la liste des articles de la boutique, tenue par qui la gère.
  { cle: 'factures-voir', domaine: 'Facturation', libelle: 'Consulter les factures', description: 'Voir les factures, quelle que soit leur provenance, leur aperçu et les échéanciers' },
  { cle: 'factures', domaine: 'Facturation', libelle: 'Gérer les factures', description: 'Saisir, modifier, supprimer une facture, la marquer payée ou annulée, créer un avoir, l’envoyer sur Discord, la régler en plusieurs fois', requiert: ['factures-voir'] },
  { cle: 'devis-voir', domaine: 'Facturation', libelle: 'Consulter les devis', description: 'Voir les devis et l’accord ou le refus du client' },
  { cle: 'devis', domaine: 'Facturation', libelle: 'Gérer les devis', description: `Établir, modifier, supprimer un devis, l’envoyer et demander l’accord du client ; le transformer en facture exige aussi la gestion des factures${moduleActif('boutique') ? ', en commande le traitement des commandes' : ''}`, requiert: ['devis-voir'] },
  { cle: 'catalogue', domaine: moduleActif('facturation') ? 'Facturation' : 'Boutique', libelle: 'Gérer le catalogue', description: 'Créer, modifier, ordonner ou retirer les prestations et leurs catégories ; avec la boutique, ses articles en vente, leur photo et leur disponibilité' },
  { cle: 'facturation-parametrer', domaine: 'Facturation', libelle: 'Paramétrer la facturation', description: `Onglet Réglages de la Facturation : le RIB proposé sur chaque nouvelle facture (il décide où le client verse l’argent)${moduleActif('boutique') ? ', ce que devient un devis accepté par le client (facture ou commande)' : ''} et, avec aussi la gestion de la paie, la commission sur les factures`, requiert: ['factures-voir'] },
  // Contrats
  { cle: 'contrats-voir', domaine: 'Contrats', libelle: 'Consulter les contrats', description: 'Voir les contrats passés avec d’autres entreprises, leurs échéances et leurs bénéficiaires' },
  { cle: 'contrats', domaine: 'Contrats', libelle: 'Gérer les contrats', description: 'Créer, modifier et terminer les contrats, donner l’accès au client ; les facturer exige aussi la gestion des factures', requiert: ['contrats-voir'] },
  { cle: 'contrats-parametrer', domaine: 'Contrats', libelle: 'Paramétrer les contrats', description: 'Choisir les jours où un client peut modifier sa liste de bénéficiaires (onglet Réglages des Contrats)', requiert: ['contrats-voir'] },
  // indépendante de « contrats » : la Direction coche les deux pour voir aussi la page Bénéficiaires
  { cle: 'contrats-beneficiaires', domaine: 'Contrats', libelle: 'Consulter les bénéficiaires', description: 'Vérifier qui est couvert par un contrat client en cours, sans voir les montants ni gérer les contrats' },
  // Quota (module « quota ») : la page se consulte avec rh-voir ; les ventes à la main et les réglages sont à part
  { cle: 'ventes', domaine: 'Quota', libelle: 'Gérer les ventes', description: 'Ajouter à la main une vente que le jeu n’a pas transmise, la modifier ou la supprimer, et choisir l’employé d’un vendeur non reconnu ; jamais pour un grade égal ou supérieur, ni les siennes (sauf administrateur)', requiert: ['rh-voir'] },
  { cle: 'quota-parametrer', domaine: 'Quota', libelle: 'Régler le quota', description: 'Tenir la liste des produits vendus en run et les objectifs de toute l’équipe. Changer les produits peut recompter les ventes des semaines non validées, les siennes comprises, et donc changer les primes de chacun', requiert: ['rh-voir'] },
  // Paie et DOT : chacune une lecture (« voir ») et une écriture qui l'entraîne
  { cle: 'paie-voir', domaine: 'Paie', libelle: 'Consulter la paie', description: 'Voir le salaire, le taux horaire et le quota de chaque grade, les paliers de prime, et utiliser le simulateur' },
  { cle: 'paie', domaine: 'Paie', libelle: 'Gérer la paie', description: 'Modifier le salaire, le taux horaire et le quota des grades sous le sien ; les paliers de prime communs sont réservés à l’administrateur', requiert: ['paie-voir'] },
  { cle: 'compta-voir', domaine: 'DOT', libelle: 'Consulter la DOT', description: 'Voir le relevé Tablettes, la déclaration de chaque semaine et le graphique' },
  { cle: 'compta', domaine: 'DOT', libelle: 'Gérer la DOT', description: 'Importer le relevé, saisir mouvements, primes et solde bancaire, valider une déclaration, publier les fiches de paie', requiert: ['compta-voir'] },
  { cle: 'agenda-types', domaine: 'Agenda', libelle: 'Gérer les types d’événements', description: 'Créer, renommer, colorer et supprimer les types qui classent les événements de l’agenda' },
  // module « boutique » (site.json) — commandes passées sur la boutique du site ; ses articles relèvent du catalogue
  { cle: 'commandes-voir', domaine: 'Boutique', libelle: 'Consulter les commandes', description: 'Voir les commandes de la boutique du site, leur facture et leur historique' },
  { cle: 'commandes', domaine: 'Boutique', libelle: 'Traiter les commandes', description: 'Saisir une commande, la faire avancer, la modifier, la facturer, l’annuler, la rétablir, confirmer un remboursement ; ouvrir ou fermer la boutique', requiert: ['commandes-voir'] },
  { cle: 'commandes-parametrer', domaine: 'Boutique', libelle: 'Régler les commandes', description: 'Choisir d’où arrivent les commandes (bot Discord ou site), les frais de livraison et le rôle Discord notifié', requiert: ['commandes-voir'] },
  // module « stock » (site.json) — coffres du jeu ; les nommer et choisir qui les voit relève de « webhooks » (page Bot Discord)
  { cle: 'stock-voir', domaine: 'Stock', libelle: 'Consulter le stock', description: 'Voir le contenu et l’historique des coffres ; un coffre réservé à certains grades reste caché aux autres' },
  { cle: 'stock', domaine: 'Stock', libelle: 'Gérer le stock', description: 'Faire un inventaire, corriger le nom d’un objet, regrouper deux écritures du même objet, dans les coffres que l’on voit', requiert: ['stock-voir'] },
  // module « demandes » (site.json) — boîte des messages et des demandes de devis reçus du site
  { cle: 'demandes-voir', domaine: 'Demandes', libelle: 'Consulter les demandes', description: 'Voir la boîte des messages et des demandes de devis reçus du site' },
  { cle: 'demandes-gerer', domaine: 'Demandes', libelle: 'Traiter les demandes', description: 'Prendre en charge, refuser, rouvrir, annoter, supprimer une demande ; ouvrir ou fermer les contacts du site ; y répondre par un devis ou une facture exige aussi leur gestion, la convertir en contrat celle des contrats', requiert: ['demandes-voir'] },
  { cle: 'demandes-parametrer', domaine: 'Demandes', libelle: 'Régler les demandes', description: 'Choisir le rôle Discord notifié à l’arrivée d’une demande (onglet Réglages des Demandes)', requiert: ['demandes-voir'] },
  // module « annonces » (site.json) — catalogue de biens ou de décorations du site
  { cle: 'annonces-voir', domaine: 'Annonces', libelle: 'Consulter les annonces', description: 'Voir toutes les annonces du catalogue, y compris celles qui sont masquées' },
  { cle: 'annonces', domaine: 'Annonces', libelle: 'Gérer les annonces', description: 'Créer, modifier, réserver ou masquer une annonce et ses photos', requiert: ['annonces-voir'] },
  { cle: 'annonces-supprimer', domaine: 'Annonces', libelle: 'Supprimer une annonce', description: 'Effacer définitivement une annonce et ses photos', requiert: ['annonces'] },
  { cle: 'annonces-parametrer', domaine: 'Annonces', libelle: 'Régler le catalogue', description: 'Choisir le titre de la page, les rubriques et les détails demandés pour chaque annonce', requiert: ['annonces-voir'] },
  // module « tombola » (site.json)
  { cle: 'tombola-voir', domaine: 'Tombola', libelle: 'Consulter les tombolas', description: 'Voir les tombolas, leurs participants et leurs gagnants' },
  { cle: 'tombola', domaine: 'Tombola', libelle: 'Organiser les tombolas', description: 'Créer une tombola, ajouter des participants et tirer au sort', requiert: ['tombola-voir'] },
  { cle: 'tombola-annuler', domaine: 'Tombola', libelle: 'Annuler un tirage', description: 'Annuler le tirage d’une tombola pour la remettre en cours, avec un motif ; l’ancien tirage reste dans sa fiche', requiert: ['tombola'] },
  // module « vitrine » (site.json) — services, étiquettes et postes ouverts de la page d'accueil, chacun sa paire consulter / gérer
  { cle: 'vitrine-voir', domaine: 'Vitrine', libelle: 'Consulter les services', description: 'Voir le catalogue de services affiché sur l’accueil et ses étiquettes' },
  { cle: 'vitrine', domaine: 'Vitrine', libelle: 'Gérer les services', description: 'Créer, modifier, ordonner ou supprimer un service ou une étiquette', requiert: ['vitrine-voir'] },
  { cle: 'postes-voir', domaine: 'Vitrine', libelle: 'Consulter les postes ouverts', description: 'Voir les postes affichés dans la section Recrutement de l’accueil' },
  { cle: 'postes', domaine: 'Vitrine', libelle: 'Gérer les postes ouverts', description: 'Créer, modifier ou supprimer un poste ouvert', requiert: ['postes-voir'] },
  // module « avis » (site.json) — file de modération des avis déposés sur la vitrine
  { cle: 'avis-voir', domaine: 'Avis', libelle: 'Consulter les avis', description: 'Voir la file de modération des avis déposés sur la vitrine' },
  { cle: 'avis', domaine: 'Avis', libelle: 'Modérer les avis', description: 'Publier, refuser, épingler ou supprimer un avis', requiert: ['avis-voir'] },
];

// celles d'un module éteint (site.json) ne sont pas déclarées : absentes de la page Grades, refusées par les routes
export const permissions: Permission[] = declarees.filter(p => !permissionsInactives.has(p.cle));
