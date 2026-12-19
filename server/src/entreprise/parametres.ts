// ENTREPRISE — réglages de la page Paramètres (socle/parametres.ts : validation, enregistrement, routes, permission
// « parametres »). Ici seulement ce que ce site règle, et la lecture typée dont le reste du site a besoin.
//   - privés : lus par le serveur ou servis aux comptes validés ;
//   - publics : liens des pages publiques (GET /api/liens, data-lien) ; un lien vide masque son bouton.
import type { GroupeParametres } from '../socle/contrat.js';
import { reglage } from '../socle/reglages.js';
import { entierParametre, idsParametre, parametre } from '../socle/parametres.js';
import { moduleActif } from '../socle/site.js';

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
];

// jours (minuscules) où un client peut modifier sa liste de bénéficiaires ; vide = jamais. Réglé dans Contrats, onglet
// Réglages (routes/contrats.ts) ; la clé garde son nom du temps de Paramètres (réglage déjà enregistré)
export const CLE_JOURS_ACCES = 'site.contrats_jours_acces';
export const joursAccesContrats = (): string[] => reglage(CLE_JOURS_ACCES)?.split(',').filter(Boolean) ?? [];

// ---- lecture typée, pour le reste du site ----
export { parametre };
export const idsRegles = idsParametre;
export const entierRegle = entierParametre;
