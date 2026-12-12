// ENTREPRISE — réglages de la page Paramètres (socle/parametres.ts : validation, enregistrement, routes, permission
// « parametres »). Ici seulement ce que ce site règle, et la lecture typée dont le reste du site a besoin.
//   - privés : lus par le serveur ou servis aux comptes validés (Google Sheets, registre, services, agenda) ;
//   - publics : liens des pages publiques (GET /api/liens, data-lien) ; un lien vide masque son bouton.
import type { GroupeParametres } from '../socle/contrat.js';
import { entierParametre, idsParametre, parametre } from '../socle/parametres.js';
import { moduleActif } from '../socle/site.js';
import { JOURS_SEMAINE } from './texte.js';

// Onglets de la page Paramètres : Discord (Apparence : propre à la page). Les aides parlent à la direction, pas à un
// administrateur : ni .env ni jargon ; un réglage Discord se choisit par son nom (discord).
export const PARAMETRES: GroupeParametres[] = [
  { onglet: 'Discord', titre: 'Site public', intro: 'Un lien vide masque son bouton.', reglages: [
    { cle: 'discord_entreprise', type: 'lien', public: true, libelle: 'Discord de l’entreprise', aide: 'Bouton « Rejoindre le Discord » de la page d’accueil et lien de la page Confidentialité.' },
  ] },
  // les prises et fins de service arrivent du bot (événement monitoring.duty, services.ts) ; rien à régler ici — l'état
  // de l'abonnement s'affiche plus bas (afficherEtats, gestion/parametres.html)
  // Agenda : qui voit, crée et modifie quoi se règle par grade (page Grades) ; ici, seulement où trouver les tickets
  // modules « demandes » et « boutique » : un seul salon par client, pour ses demandes comme pour ses commandes
  // (salon-dossier.ts, salonClient) ; la clé garde son nom d'origine (réglages déjà enregistrés) ; groupe absent si les deux sont éteints
  ...(moduleActif('demandes') || moduleActif('boutique') ? [{ onglet: 'Discord', titre: 'Salon de chaque client', intro: 'Un seul salon par client, pour ses demandes comme pour ses commandes : il s’ouvre à son premier envoi, la personne y est ajoutée (son Discord est vérifié), et les envois suivants le reprennent. Il porte les droits de la catégorie choisie ; sans catégorie ou sans bot relié, la demande ou la commande existe quand même, sans salon. Les candidatures gardent leur propre catégorie.', reglages: [
    { cle: 'demandes_categorie_discord', type: 'id-discord' as const, discord: 'categorie' as const, libelle: 'Catégorie des salons clients', aide: 'Le bot doit pouvoir y créer des salons et en régler les droits. Qui voit ces salons se règle sur la catégorie, dans Discord. Changer de catégorie ne déplace pas les salons déjà ouverts.' },
  ] }] : []),
  // module « recrutement » : le salon de suivi de chaque candidature (salon-dossier.ts) ; groupe absent si le module est éteint
  ...(moduleActif('recrutement') ? [{ onglet: 'Discord', titre: 'Recrutement : salon par candidature', intro: 'À l’envoi d’une candidature, un salon s’ouvre pour le suivi et le candidat y est ajouté (son Discord est vérifié) ; l’entretien, le refus et l’acceptation lui y sont annoncés. Le salon reprend exactement les droits de la catégorie choisie ; sans catégorie ou sans bot relié : la candidature existe quand même, sans salon (bouton « Créer le salon » sur sa fiche).', reglages: [
    { cle: 'candidatures_categorie_discord', type: 'id-discord' as const, discord: 'categorie' as const, libelle: 'Catégorie des salons de candidature', aide: 'Catégorie où ouvrir le salon de chaque candidature (le bot doit pouvoir y créer des salons et en régler les droits). Qui voit ces salons se règle sur la catégorie, dans Discord.' },
  ] }] : []),
  { onglet: 'Discord', titre: 'Agenda : prévenir sur Discord', intro: 'Un événement créé pour quelqu’un d’autre lui est posté sur Discord : dans son ticket s’il en a un, sinon en message privé. Qui voit, crée et modifie les événements se règle dans la fiche de chaque grade.', reglages: [
    { cle: 'agenda_categories_tickets', type: 'ids-discord', discord: 'categorie', libelle: 'Catégories des tickets',
      aide: 'Les catégories où le bot de tickets les ouvre : le site y cherche le ticket de la personne (le bot doit pouvoir y voir les salons et écrire). Vide : message privé seulement.' },
  ] },
  // Quota : les paliers (seuils et primes) et le quota de chaque grade se règlent page Paie ; ici, le nom de l'unité
  // vendue et l'objectif de toute l'équipe, comparé au total de la semaine (page Quota).
  { onglet: 'Quota', titre: 'Run', reglages: [
    { cle: 'unite_run', type: 'texte', max: 30, libelle: 'Nom de l’unité vendue',
      aide: 'Au pluriel (« cartons », « bidons »…), repris dans Quota, Paie et sur la vitrine. Vide : « unités ».' },
    ...(moduleActif('quota') ? [{ cle: 'run_objectif_hebdo', type: 'entier' as const, min: 0, max: 1000000, defaut: 0, libelle: 'Objectif hebdomadaire (unités vendues)',
      aide: 'Total d’unités que toute l’équipe vise à vendre chaque semaine. 0 = pas d’objectif affiché.' }] : []),
  ] },
  ...(moduleActif('quota') && moduleActif('facturation') ? [{ onglet: 'Quota', titre: 'Factures', reglages: [
    { cle: 'facture_objectif_hebdo', type: 'entier', min: 0, max: 1000000, defaut: 0, libelle: 'Objectif hebdomadaire ($)',
      aide: 'Montant que toute l’équipe vise à facturer chaque semaine. 0 = pas d’objectif affiché.' },
  ] as GroupeParametres['reglages'] }] : []),
  // accès client aux contrats (lien à jeton, gestion/contrat-client.html) : jours où le client peut modifier sa
  // liste de bénéficiaires (entreprise/contrats.ts, joursAccesContrats)
  ...(moduleActif('contrats') ? [{ onglet: 'Contrats', titre: 'Accès client', intro: 'Jours où un client peut modifier la liste des bénéficiaires de son contrat, depuis son lien d’accès.', reglages: [
    { cle: 'contrats_jours_acces', type: 'texte', libelle: 'Jours autorisés', aide: 'Aucun jour coché : la liste n’est jamais modifiable par le client.',
      lire: (v) => {
        const jours = v.split(/[,;]+/).map(j => j.trim().toLowerCase()).filter(Boolean);
        const invalide = jours.find(j => !(JOURS_SEMAINE as readonly string[]).includes(j));
        if (invalide) return { erreur: `« ${invalide} » n’est pas un jour de la semaine.` };
        return [...new Set(jours)].sort((a, b) => JOURS_SEMAINE.indexOf(a as typeof JOURS_SEMAINE[number]) - JOURS_SEMAINE.indexOf(b as typeof JOURS_SEMAINE[number])).join(',');
      },
      afficher: (v: string) => v.split(',').filter(Boolean).map(j => j[0].toUpperCase() + j.slice(1)).join(', '),
    },
  ] as GroupeParametres['reglages'] }] : []),
];

// jours (minuscules) où un client peut modifier sa liste de bénéficiaires ; vide = jamais
export const joursAccesContrats = (): string[] => parametre('contrats_jours_acces').split(',').filter(Boolean);

// ---- lecture typée, pour le reste du site ----
export { parametre };
export const idsRegles = idsParametre;
export const entierRegle = entierParametre;
