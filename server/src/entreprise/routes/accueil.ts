// ENTREPRISE — bloc « À traiter » de l'Accueil de l'espace de gestion : ce qui attend une action, selon les droits du
// compte (demandes d'accès, candidatures du bot restées en attente). Des compteurs et un lien vers la page qui
// traite, rien d'autre ; une liste vide masque le bloc.
import { Router } from 'express';
import { prisma } from '../../socle/db.js';
import { peut, tousLesGrades, estAdmin } from '../../socle/droits.js';
import { valide } from '../../socle/http.js';
import { droitsAgenda, peutValiderAbsences } from '../agenda-regles.js';
import { signaturesAVoir } from '../contrats-travail.js';
import { nombreContratsAFacturer } from '../echeanciers.js';
import { EN_SUSPENS } from '../rh.js';
import { nombreCandidaturesRecues } from '../candidatures.js';
import { nombreDemandesNouvelles } from '../demandes.js';
import { modeBoutique, nombreCommandesRecues, nombreRemboursements } from '../boutique.js';
import { moduleActif } from '../modules.js';
import { recrutementSiteActif } from '../recrutement-mode.js';
import { documentsNonRecus } from '../facture.js';
import { candidaturesSansSalon, commandesSansSalon, demandesSansSalon, nombreSalonsIntrouvables } from '../salon-discord.js';
import { aTraiterStock } from '../stock.js';
import { debutSemaineParis } from '../texte.js';

export const accueil = Router();

type Tache = { cle: string; nombre: number; texte: string; lien: string; alerte?: boolean };
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;

accueil.get('/api/accueil/a-traiter', ...valide, async (req, res) => {
  const c = req.compte, taches: Tache[] = [];
  const rhCreer = peut(c, 'rh-voir') && peut(c, 'rh-creer');
  const grades = tousLesGrades().map(g => g.cle);
  // décomptes indépendants : lancés ensemble, 0 (sans requête) quand le compte n'a pas le droit de les voir
  const sans = Promise.resolve(0);
  const boutique = moduleActif('boutique') && peut(c, 'commandes-voir');
  const [comptes, bot, site, demandes, factures, contratsAFacturer, salons, absences, commandes, remboursements, signatures, stock, envois, sansSalon] = await Promise.all([
    peut(c, 'comptes') ? prisma.compte.count({ where: { statut: 'attente' } }) : sans,
    rhCreer ? prisma.arriveeBot.count({ where: { resultat: { in: EN_SUSPENS } } }) : sans,
    recrutementSiteActif() && rhCreer ? nombreCandidaturesRecues() : sans,
    moduleActif('demandes') && peut(c, 'demandes-voir') ? nombreDemandesNouvelles() : sans,
    // semaine en cours seulement : Facturation n'affiche qu'une semaine à la fois, le lien doit montrer ce qu'il compte
    // mêmes statuts que la catégorie « En attente » de Facturation (facturation.js, CATEGORIES_STATUT)
    peut(c, 'factures-voir') ? prisma.facture.count({ where: { nature: 'facture', statutPaiement: { in: ['EN_ATTENTE', 'UNPAID'] }, dateFacture: { gte: debutSemaineParis() } } }) : sans,
    // facturer un contrat : il faut gérer les contrats (la fiche porte le bouton) et les factures
    peut(c, 'contrats') && peut(c, 'factures') ? nombreContratsAFacturer() : sans,
    // salon Discord introuvable (dernier envoi en 404, salon-discord.ts) : un salon supprimé sur Discord après avoir été
    // renseigné sur un contrat ; à corriger sur sa fiche
    peut(c, 'contrats') ? nombreSalonsIntrouvables().then(r => r.contrats) : sans,
    // valider une absence : réservé à qui gère déjà l'agenda de toute l'équipe (peutValiderAbsences, agenda-regles.ts)
    (async () => {
      const droitsGrade = c.gradeCle ? await prisma.agendaDroitsGrade.findUnique({ where: { gradeCle: c.gradeCle } }) : null;
      return peutValiderAbsences(droitsAgenda(grades, c.gradeCle, estAdmin(c), droitsGrade)) ? prisma.evenementAgenda.count({ where: { statutAbsence: 'en_attente' } }) : 0;
    })(),
    // boutique : les commandes du site (mode bot : elles arrivent en factures) et l'argent dû aux clients, en mode bot aussi
    boutique && modeBoutique() === 'site' ? nombreCommandesRecues() : sans,
    boutique ? nombreRemboursements() : sans,
    // contrats de travail : la personne qui a envoyé un document, et elle seule, voit sa signature
    peut(c, 'rh-contrats-voir') ? signaturesAVoir(c) : [],
    // stock : seulement les coffres que ce compte voit ; nommer un coffre se fait dans Bot Discord
    moduleActif('stock') ? aTraiterStock(c) : { objets: 0, manquants: 0, aNommer: 0 },
    // factures et devis que le client n’a pas reçus sur Discord : à qui peut les renvoyer
    documentsNonRecus([...(peut(c, 'factures') ? ['facture'] : []), ...(peut(c, 'devis') ? ['devis'] : [])]),
    // salon Discord qui n'a pas pu s'ouvrir : à qui peut le recréer depuis la fiche
    Promise.all([
      moduleActif('demandes') && peut(c, 'demandes-gerer') ? demandesSansSalon() : null,
      recrutementSiteActif() && rhCreer ? candidaturesSansSalon() : null,
      boutique && peut(c, 'commandes') ? commandesSansSalon() : null,
    ]),
  ]);
  for (const s of signatures) taches.push({ cle: `contrat-${s.employeId}`, nombre: 1, texte: s.texte, lien: `rh.html?fiche=${s.employeId}&onglet=contrat` });
  if (comptes) taches.push({ cle: 'comptes', nombre: comptes, texte: `${pluriel(comptes, 'demande')} d’accès à valider`, lien: 'comptes.html' });
  if (bot) taches.push({ cle: 'candidatures', nombre: bot, texte: `${pluriel(bot, 'candidature')} à traiter`, lien: 'rh.html#rh-bot' });
  if (site) taches.push({ cle: 'recrutement', nombre: site, texte: `${pluriel(site, 'candidature')} reçue${site > 1 ? 's' : ''} sur le site`, lien: 'rh.html#recrutement' });
  if (commandes) taches.push({ cle: 'commandes', nombre: commandes, texte: `${pluriel(commandes, 'commande')} à traiter`, lien: 'commandes.html' });
  if (remboursements) taches.push({ cle: 'remboursements', nombre: remboursements, texte: `${pluriel(remboursements, 'remboursement')} à faire`, lien: 'commandes.html', alerte: true });
  if (demandes) taches.push({ cle: 'demandes', nombre: demandes, texte: `${pluriel(demandes, 'demande')} à traiter`, lien: 'demandes.html' });
  if (factures) taches.push({ cle: 'factures', nombre: factures, texte: `${pluriel(factures, 'facture')} en attente de paiement cette semaine`, lien: 'facturation.html?statut=attente' });
  if (contratsAFacturer) taches.push({ cle: 'contrats', nombre: contratsAFacturer, texte: `${pluriel(contratsAFacturer, 'contrat')} à facturer`, lien: 'contrats.html?a-facturer=1' });
  if (salons) taches.push({ cle: 'salon-contrats', nombre: salons, texte: `${pluriel(salons, 'contrat')} avec un salon Discord introuvable`, lien: 'contrats.html', alerte: true });
  if (envois.nombre) taches.push({ cle: 'envois-discord', nombre: envois.nombre, texte: envois.texte, lien: `facturation.html?facture=${envois.premier}`, alerte: true });
  for (const [i, [cle, mot, page]] of ([['demandes', 'demande', 'demandes.html?demande='], ['candidatures', 'candidature', 'rh.html#recrutement'], ['commandes', 'commande', 'commandes.html?commande=']] as const).entries()) {
    const s = sansSalon[i];
    if (s?.nombre) taches.push({ cle: `sans-salon-${cle}`, nombre: s.nombre, texte: `${pluriel(s.nombre, mot)} sans salon Discord`, lien: page.endsWith('=') ? page + s.premier : page, alerte: true });
  }
  if (absences) taches.push({ cle: 'absences', nombre: absences, texte: `${pluriel(absences, 'absence')} à valider`, lien: 'agenda.html' });
  if (stock.manquants) taches.push({ cle: 'stock-manquant', nombre: stock.manquants, texte: `Mouvement manquant dans ${pluriel(stock.manquants, 'coffre')}`, lien: 'stock.html', alerte: true });
  if (stock.objets) taches.push({ cle: 'stock-objets', nombre: stock.objets, texte: `${stock.objets} ${stock.objets > 1 ? 'nouveaux objets' : 'nouvel objet'} à inventorier`, lien: 'stock.html' });
  if (stock.aNommer) taches.push({ cle: 'stock-coffres', nombre: stock.aNommer, texte: `${pluriel(stock.aNommer, 'coffre')} à nommer`, lien: 'webhooks.html?coffres=1' });
  res.json({ taches });
});
