// ENTREPRISE — demandes entrantes du site (module « demandes ») : contact, demande de devis et question sur une annonce, déposées par une personne dont
// l'identité est prouvée par Discord (vérification légère du socle, jamais saisie), suivies dans la gestion, converties en
// contrat client. Permissions « demandes-voir » et « demandes-gerer » (suppose demandes-voir, vérifié par les routes).
import { prisma } from '../socle/db.js';
import { ID_DISCORD } from '../socle/discord.js';
import { definirReglage, reglage } from '../socle/reglages.js';
import type { IdentiteVerifiee } from '../socle/routes/discord-leger.js';
import { annonceEnLigne, annoncesCitees } from './annonces.js';
import { devisExpire } from './devis.js';
import { moduleActif } from '../socle/site.js';
import { Refus } from './refus.js';
import type { Demande } from '../generated/prisma/client.js';
import { accueillir, enArrierePlan, salonClient, tenterSalon } from './salon-dossier.js';
import { brut, encadre, lireRole } from './salon-message.js';

export const TYPES_DEMANDE = ['contact', 'devis', 'annonce'] as const;
export type TypeDemande = typeof TYPES_DEMANDE[number];
export const STATUTS_DEMANDE = ['nouvelle', 'en_cours', 'traitee', 'refusee'] as const;
export type StatutDemande = typeof STATUTS_DEMANDE[number];

// transitions exactes (jamais un statut imposé à la main hors de ce chemin) : une demande refusée peut être rouverte (le refus
// était peut-être une erreur) ; « traitee » n'est atteint que par la conversion en contrat ou « Marquer traitée » (contact).
const TRANSITIONS: Record<StatutDemande, StatutDemande[]> = { nouvelle: ['en_cours', 'refusee'], en_cours: ['traitee', 'refusee'], traitee: [], refusee: ['en_cours'] };
export const statutDemandeValide = (actuel: StatutDemande, nouveau: StatutDemande) => (TRANSITIONS[actuel] ?? []).includes(nouveau);
const LIBELLES: Record<StatutDemande, string> = { nouvelle: 'Nouvelle', en_cours: 'En cours', traitee: 'Traitée', refusee: 'Refusée' };

// ---- « Contacts ouverts » (en tête de la page Demandes) : fermés, plus aucun message ni devis ne part du site ----
export const CONTACTS_FERMES = 'Nous ne prenons pas de message pour le moment.';
export const contactsSite = () => ({ phrase: CONTACTS_FERMES, ouverts: reglage('demandes.ouvertes') !== '0', message: reglage('demandes.message_fermees') ?? '' });
export async function definirContacts(b: Record<string, unknown>): Promise<void> {
  const ouverts = b.ouverts === true;
  if (!ouverts) await definirReglage('demandes.message_fermees', texte(b.message, 200) || null);
  await definirReglage('demandes.ouvertes', ouverts ? '1' : '0');
}

// ---- rôle notifié à l'ouverture du salon (Demandes → Réglages) : un pour les devis, un pour les messages (contact, annonce) ----
const CLES_ROLES = { devis: 'site.demandes_role_devis', contact: 'site.demandes_role_contact' };
export const reglagesDemandes = () => ({ roleDevis: reglage(CLES_ROLES.devis) ?? '', roleContact: reglage(CLES_ROLES.contact) ?? '' });
export async function definirReglagesDemandes(b: Record<string, unknown>): Promise<void> {
  const devis = lireRole(b.roleDevis), contact = lireRole(b.roleContact);   // les deux contrôlés avant la première écriture
  await definirReglage(CLES_ROLES.devis, devis);
  await definirReglage(CLES_ROLES.contact, contact);
}
const roleNotifie = (type: string) => reglage(type === 'devis' ? CLES_ROLES.devis : CLES_ROLES.contact);

const TITRES: Record<TypeDemande, string> = { contact: 'Message de contact', devis: 'Demande de devis', annonce: 'Question sur une annonce' };
export const referenceDemande = (id: number) => `DEM-${String(id).padStart(5, '0')}`;
// récapitulatif posté dans le salon (pur, testé) : ce que le client a saisi, champs vides omis
export function encadreDemande(d: Pick<Demande, 'id' | 'type' | 'nom' | 'discordId' | 'entrepriseNom' | 'prestation' | 'dateSouhaitee' | 'budget' | 'annonceTitre' | 'message'>) {
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.dateSouhaitee ?? '');
  const sujet = d.prestation ?? d.annonceTitre;
  return encadre(TITRES[d.type as TypeDemande] ?? 'Demande', referenceDemande(d.id), {
    lignes: sujet ? [brut(sujet)] : [],
    champs: [
      ['Demandeur', brut(d.nom)], ['Discord', `<@${d.discordId}>`], ['Entreprise', brut(d.entrepriseNom ?? '')],
      ['Date souhaitée', date ? `${date[3]}/${date[2]}/${date[1]}` : brut(d.dateSouhaitee ?? '')], ['Budget', brut(d.budget ?? '')],
    ],
    texte: ['Message', brut(d.message)],
  });
}

const texte = (v: unknown, max: number): string => String(v ?? '').trim().slice(0, max);

// date souhaitée : AAAA-MM-JJ (le champ de date de la vitrine renvoie ce format), ou vide ; une date impossible (31/02) est refusée
function lireDate(v: unknown): string | null {
  const t = texte(v, 10);
  if (!t) return null;
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const date = d ? new Date(Date.UTC(+d[1], +d[2] - 1, +d[3])) : null;
  if (!d || date!.getUTCMonth() !== +d[2] - 1 || date!.getUTCDate() !== +d[3]) throw new Refus('La date souhaitée n’est pas valide (jj/mm/aaaa).');
  return t;
}

// ---- lecture des champs (fonction pure, testée) ----
export function lireChampsDemande(b: Record<string, unknown>) {
  if (!TYPES_DEMANDE.includes(b.type as TypeDemande)) throw new Refus('Choisissez un type de demande.');
  const nom = texte(b.nom, 100);
  if (!nom) throw new Refus('Le nom est obligatoire.');
  const message = texte(b.message, 2000);
  if (!message) throw new Refus('Le message est obligatoire.');
  const type = b.type as TypeDemande;
  return {
    type, nom, message,
    entrepriseNom: type === 'annonce' ? null : texte(b.entrepriseNom, 100) || null,
    // service, date et budget n'ont de sens que pour un devis : ignorés pour un simple contact
    prestation: type === 'devis' ? texte(b.prestation, 120) || null : null,
    dateSouhaitee: type === 'devis' ? lireDate(b.dateSouhaitee) : null,
    budget: type === 'devis' ? texte(b.budget, 60) || null : null,
  };
}

const DELAI_DEMANDE_MS = 3_600_000;
// ---- formulaire public : identité Discord exigée (lue du cookie signé par la route, jamais du corps) ----
export async function creerDemande(b: Record<string, unknown>, identite: IdentiteVerifiee | null) {
  if (!identite) throw new Refus('Connectez-vous avec Discord pour envoyer votre demande.', 401);
  const contacts = contactsSite();
  if (!contacts.ouverts) throw new Refus(`${CONTACTS_FERMES} ${contacts.message}`.trim(), 409);
  const champs = lireChampsDemande(b);
  // titre relu en base et gardé : la demande se lit encore quand l'annonce est supprimée
  const annonce = champs.type === 'annonce' ? await annonceEnLigne(Number(b.annonceId)) : null;
  if (champs.type === 'annonce' && !annonce) throw new Refus('Cette annonce n’est plus en ligne.', 409);
  if (annonce?.reservee) throw new Refus('Cette annonce est réservée : elle n’accepte plus de demande.', 409);   // réservée pendant la saisie
  // plusieurs demandes ouvertes permises (plusieurs annonces l'intéressent, elles partagent son salon), mais une seule envoyée par
  // heure et par personne ; compte et création sous un verrou : des envois simultanés ne passent pas tous
  const demande = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'demandes:' + identite.id}))`;
    const derniere = await tx.demande.findFirst({ where: { discordId: identite.id, creeLe: { gt: new Date(Date.now() - DELAI_DEMANDE_MS) } }, orderBy: { creeLe: 'desc' }, select: { creeLe: true } });
    if (derniere) {
      const minutes = Math.max(1, Math.ceil((derniere.creeLe.getTime() + DELAI_DEMANDE_MS - Date.now()) / 60_000));
      throw new Refus(`Vous avez déjà envoyé une demande il y a moins d’une heure. Vous pourrez en envoyer une autre dans ${minutes} minute${minutes > 1 ? 's' : ''}.`, 429);
    }
    return tx.demande.create({ data: { ...champs, ...(annonce && { annonceId: annonce.id, annonceTitre: annonce.titre }), discordId: identite.id, pseudoDiscord: identite.pseudo.slice(0, 100) } });
  });
  // le salon du client (partagé avec ses commandes) se crée après la réponse ; sans lui, la demande se traite et le salon se crée à la main
  enArrierePlan('demandes', () => ouvrirSalonDemande(demande));
  return demande;
}

// ---- gestion ----
// prisEnChargeParId et le contrat n'ont pas de relation Prisma : noms résolus ici
export async function listerDemandes() {
  // celles à traiter, plus les traitées ou refusées de l'année : la liste ne grossit pas sans fin
  const depuis = new Date(Date.now() - 365 * 86_400_000);
  const demandes = await prisma.demande.findMany({ where: { OR: [{ statut: { in: ['nouvelle', 'en_cours'] } }, { creeLe: { gte: depuis } }] }, orderBy: { creeLe: 'desc' }, take: 1000 });
  // devis et factures établis pour ces demandes (page Demandes, bloc « Devis et factures ») : l'état d'un devis est celui que Facturation affiche
  const [comptes, contrats, documents, annonces] = await Promise.all([
    prisma.compte.findMany({ where: { id: { in: [...new Set(demandes.map(d => d.prisEnChargeParId).filter((id): id is number => id !== null))] } }, select: { id: true, nom: true, pseudo: true } }),
    prisma.contrat.findMany({ where: { id: { in: [...new Set(demandes.map(d => d.contratId).filter((id): id is number => id !== null))] } }, select: { id: true, partenaire: true } }),
    prisma.facture.findMany({ where: { demandeId: { in: demandes.map(d => d.id) } }, orderBy: { id: 'asc' }, select: { id: true, demandeId: true, nature: true, numeroFacture: true, total: true, statutPaiement: true, dateEcheance: true, issueDuDevis: true, signatureSigneeLe: true } }),
    annoncesCitees(demandes.map(d => d.annonceId).filter((id): id is number => id !== null)),
  ]);
  const documentsDe = new Map<number, { id: number; nature: string; numero: string; total: number; statut: string; expire: boolean; issueDuDevis: boolean; accordEnLigne: boolean }[]>();
  for (const x of documents) {
    const liste = documentsDe.get(x.demandeId!) ?? [];
    liste.push({ id: x.id, nature: x.nature, numero: x.numeroFacture || `n° ${x.id}`, total: x.total, statut: x.statutPaiement, expire: devisExpire(x), issueDuDevis: x.issueDuDevis, accordEnLigne: x.signatureSigneeLe !== null });
    documentsDe.set(x.demandeId!, liste);
  }
  const nomCompte = new Map(comptes.map(c => [c.id, c.nom || c.pseudo]));
  const partenaire = new Map(contrats.map(c => [c.id, c.partenaire]));
  return demandes.map(({ discordId: _id, ...d }) => ({
    ...d, prisEnChargeParNom: d.prisEnChargeParId === null ? null : nomCompte.get(d.prisEnChargeParId) ?? null,
    contratPartenaire: d.contratId === null || !moduleActif('contrats') ? null : partenaire.get(d.contratId) ?? null,
    annonce: d.annonceId === null ? null : annonces.get(d.annonceId) ?? null,   // null aussi : annonce supprimée, ou module éteint
    documents: moduleActif('facturation') ? documentsDe.get(d.id) ?? [] : [],
  }));
}

// ce que le formulaire d'un devis ou d'une facture reprend de la demande ; prix null : à saisir (« Prix sur demande », ou
// « introuvable » : annonce supprimée ou module éteint)
export async function demandePourDocument(id: number) {
  const d = await prisma.demande.findUnique({ where: { id }, select: { id: true, nom: true, entrepriseNom: true, annonceId: true, annonceTitre: true } });
  if (!d) throw new Refus('Cette demande n’existe plus : rouvrez la page Demandes.', 404);
  const { annonceId, annonceTitre, ...client } = d;
  if (annonceId === null) return client;
  const a = (await annoncesCitees([annonceId])).get(annonceId), loyer = a?.offre === 'location';
  return { ...client, article: { nom: loyer ? `${annonceTitre} (loyer par ${a.periode})` : annonceTitre!, prix: (loyer ? a.prixLoyer : a?.prixVente) ?? null, ...(!a && { introuvable: true }) } };
}

async function demandeOu404(id: number) {
  const d = await prisma.demande.findUnique({ where: { id } });
  if (!d) throw new Refus('Demande introuvable.', 404);
  return d;
}
const suiviPar = async (id: number | null) => {
  const c = id === null ? null : await prisma.compte.findUnique({ where: { id }, select: { nom: true, pseudo: true } });
  return c ? ` par ${c.nom || c.pseudo}` : '';
};

// changement conditionné à l'état lu (updateMany) : deux personnes qui agissent en même temps ne prennent pas la demande deux fois
export async function changerStatutDemande(id: number, statut: unknown, compteId: number): Promise<void> {
  const demande = await demandeOu404(id);
  const actuel = demande.statut as StatutDemande;
  if (!STATUTS_DEMANDE.includes(statut as StatutDemande)) throw new Refus('Statut invalide.');
  const nouveau = statut as StatutDemande;
  if (actuel === 'en_cours' && nouveau === 'en_cours') throw new Refus(`Déjà prise en charge${await suiviPar(demande.prisEnChargeParId)}. Rechargez la page.`, 409);
  if (!statutDemandeValide(actuel, nouveau)) throw new Refus(`Cette demande est déjà « ${LIBELLES[actuel]} » : rechargez la page.`, 409);
  const { count } = await prisma.demande.updateMany({ where: { id, statut: actuel }, data: { statut: nouveau, ...(nouveau === 'en_cours' ? { prisEnChargeParId: compteId } : {}) } });
  if (!count) throw new Refus('Cette demande vient d’être modifiée par quelqu’un d’autre : rechargez la page.', 409);
}

// « Reprendre le suivi » : une demande en cours suivie par quelqu'un d'autre (absent, parti…) change de responsable
export async function reprendreSuiviDemande(id: number, compteId: number): Promise<void> {
  const demande = await demandeOu404(id);
  if (demande.statut !== 'en_cours') throw new Refus('Seule une demande en cours peut changer de responsable : rechargez la page.', 409);
  if (demande.prisEnChargeParId === compteId) throw new Refus('Vous suivez déjà cette demande.', 409);
  await prisma.demande.update({ where: { id }, data: { prisEnChargeParId: compteId } });
}

export async function modifierNotesDemande(id: number, notes: unknown): Promise<void> {
  await demandeOu404(id);
  await prisma.demande.update({ where: { id }, data: { notes: texte(notes, 2000) } });
}

// salon posé à la main (ou recréé) par-dessus celui ouvert à l'envoi
export async function modifierSalonDemande(id: number, salonDiscordId: unknown): Promise<void> {
  await demandeOu404(id);
  const v = salonDiscordId === null || salonDiscordId === undefined || salonDiscordId === '' ? null : String(salonDiscordId);
  if (v !== null && !ID_DISCORD.test(v)) throw new Refus('Salon Discord invalide.');
  await prisma.demande.update({ where: { id }, data: { salonDiscordId: v, ...(v && { salonProbleme: null }) } });
}

// suppression définitive : le salon Discord et le contrat né de la demande ne sont pas touchés (l'équipe les gère à part) ; ses devis
// et factures restent, détachés
export async function supprimerDemande(id: number): Promise<void> {
  await demandeOu404(id);
  await prisma.$transaction([prisma.facture.updateMany({ where: { demandeId: id }, data: { demandeId: null } }), prisma.demande.delete({ where: { id } })]);
}

// à l'envoi, et par « Créer le salon » ; un salon posé à la main entre-temps est gardé (salonDiscordId null)
async function ouvrirSalonDemande(d: Demande) {
  const r = await tenterSalon('demandes_categorie_discord', () => salonClient(d.discordId, d.pseudoDiscord));
  const { count } = await prisma.demande.updateMany({ where: { id: d.id, salonDiscordId: null }, data: { salonDiscordId: r.salon, salonProbleme: r.probleme } });
  if (r.salon && count) await accueillir(r.salon, d.discordId, 'Bonjour ! Voici le récapitulatif de votre demande. L’équipe vous répond dans ce salon.', { encadre: encadreDemande(d), role: roleNotifie(d.type) });
  return r;
}
// « Créer le salon » : secours quand l'ouverture automatique a échoué (bot absent à l'envoi, catégorie réglée depuis)
export async function creerSalonPourDemande(id: number): Promise<string> {
  const d = await demandeOu404(id);
  if (d.salonDiscordId) throw new Refus('Cette demande a déjà un salon.', 409);
  const { salon, probleme } = await ouvrirSalonDemande(d);
  if (!salon) throw new Refus(`Le salon n’a pas pu s’ouvrir. ${probleme}`, 409);
  return salon;
}

// ---- conversion en contrat client : le salon de la demande devient celui du contrat ; la demande est « traitée » ----
export async function convertirEnContrat(demandeId: number, b: Record<string, unknown>, compteId: number) {
  const demande = await demandeOu404(demandeId);
  // import tardif : contrats.ts remonte jusqu'à index.ts, que les routes de ce module (importées par index.ts) ne peuvent pas attendre
  const { creerContrat } = await import('./contrats.js');
  if (demande.statut !== 'en_cours') throw new Refus('Prenez d’abord la demande en charge : seule une demande en cours se convertit en contrat.', 409);
  const contrat = await creerContrat({ ...b, notes: b.notes ?? (demande.annonceTitre ? `Annonce : ${demande.annonceTitre}` : ''), partenaire: b.partenaire ?? demande.entrepriseNom ?? demande.nom, partie: 'client', salonDiscordId: demande.salonDiscordId }, compteId);
  // conditionné à l'état « en cours » : deux conversions simultanées ne créent pas deux liens (le second contrat resterait seul)
  const { count } = await prisma.demande.updateMany({ where: { id: demandeId, statut: 'en_cours' }, data: { statut: 'traitee', contratId: contrat.id } });
  if (!count) throw new Refus(`Le contrat « ${contrat.partenaire} » a été créé, mais la demande vient d’être modifiée par quelqu’un d’autre : vérifiez-la.`, 409);
  return contrat;
}

export const nombreDemandesNouvelles = () => prisma.demande.count({ where: { statut: 'nouvelle' } });
