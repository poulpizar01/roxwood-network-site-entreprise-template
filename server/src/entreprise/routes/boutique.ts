// ENTREPRISE — routes du module « boutique » (montées seulement s'il est allumé dans site.json). Public : catalogue, photo
// d'un article, commande et « Mes commandes » (identité Discord vérifiée exigée, jamais la session). Gestion : page
// Commandes. « commandes-voir » : lecture ; « commandes » : traiter (suppose commandes-voir), facturer comprise ;
// « commandes-parametrer » : onglet Réglages de Commandes (bot ou site, frais de livraison, rôle notifié).
import { Router, type Response } from 'express';
import { config } from '../../socle/config.js';
import { prisma } from '../../socle/db.js';
import { peut } from '../../socle/droits.js';
import { body, intParam, permission } from '../../socle/http.js';
import { limiter, parCompte } from '../../socle/limites.js';
import { identiteVerifiee } from '../../socle/routes/discord-leger.js';
import {
  annulerCommande, annulerParClient, annulerRemboursement, articlesBoutique, changerStatut, clientsConnus, commissionPourcent, confirmerLecture, creerCommande, creerCommandeEquipe, emetteursPossibles, verifierClient, creerSalonCommande, definirSalonCommande,
  definirOuverture, definirReglagesBoutique, espaceClient, facturerCommande, listerCommandes, marquerPayee, marquerRembourse, modifierCommande, modifierNotes, reglagesBoutique,
} from '../boutique.js';
import { Refus, traiter } from '../refus.js';
import { rolesNotifiables } from '../salon-message.js';
import { CACHE_COURT, lireImage } from './apparence.js';

export const boutique = Router();
const voir = permission('commandes-voir');
const gerer = permission('commandes');
const parametrer = permission('commandes-parametrer');

const identite = (req: Parameters<typeof identiteVerifiee>[0]) => {
  const i = identiteVerifiee(req);
  if (!i) throw new Refus('Connectez-vous avec Discord pour voir vos commandes.', 401);
  return i;
};

// ---- public ----
boutique.get('/api/boutique', traiter(async (_req, res) => {
  const r = reglagesBoutique();
  // mode bot : la boutique du site est fermée, les commandes se passent sur Discord
  res.json({ ouverte: r.mode === 'site' && r.ouverte, message: r.mode === 'bot' ? 'Les commandes se passent sur notre Discord.' : r.message, fraisLivraison: r.fraisLivraison, livraisonOfferteDes: r.livraisonOfferteDes, facturation: r.facturation, articles: await articlesBoutique() });
}));

// photo d'un article en vente : image d'apparence « article-<id> » (même traitement qu'un service de la vitrine) ; la
// variante « -mini » d'abord, sinon « :id » prendrait « 7-mini » pour un identifiant
async function servirPhoto(res: Response, id: number, mini: boolean, cache: string): Promise<void> {
  const photo = await prisma.apparenceImage.findUnique({ where: { cle: `article-${id}` }, select: { url: true, urlMini: true } });
  if (!photo) { res.status(404).end(); return; }
  try { res.set({ 'Content-Type': 'image/webp', 'Cache-Control': cache }).send(await lireImage(mini ? photo.urlMini : photo.url)); }
  catch (e) { console.error(`[boutique] photo de l’article ${id} illisible sur le stockage (${(e as Error).message})`); res.status(404).end(); }
}
for (const mini of [true, false]) {
  boutique.get(`/assets/img/article-:id${mini ? '-mini' : ''}.webp`, traiter(async (req, res) => {
    const a = await prisma.catalogueFacture.findUnique({ where: { id: Number(req.params.id) || 0 }, select: { enBoutique: true } });
    if (!a?.enBoutique) { res.status(404).end(); return; }   // une prestation qui ne sert qu'aux factures n'est pas publique
    await servirPhoto(res, Number(req.params.id), mini, CACHE_COURT);
  }));
}

const limiteCommandes = limiter(60, 10, 'Trop de commandes envoyées, réessayez plus tard.', parCompte);
boutique.post('/api/boutique/commandes', limiteCommandes, traiter(async (req, res) => {
  const c = await creerCommande(body(req), identiteVerifiee(req));
  // le lien « Ouvrir mon salon Discord » de l'écran de réussite : celui de la personne qui vient de commander (creerCommande
  // a exigé son identité), même adresse que « Mes commandes » ; sans lui, la commande est quand même passée
  const salon = (await prisma.salonClient.findUnique({ where: { discordId: c.discordId! } }).catch(() => null))?.salonId;
  res.status(201).json({ id: c.id, salon: salon ? `https://discord.com/channels/${config.discord.guildId}/${salon}` : null });
}));
boutique.get('/api/boutique/moi', traiter(async (req, res) => { res.json(await espaceClient(identite(req))); }));
boutique.post('/api/boutique/moi/commandes/:id/annuler', traiter(async (req, res) => { await annulerParClient(intParam(req, 'id'), identite(req)); res.json({ ok: true }); }));
boutique.post('/api/boutique/moi/factures/:id/lue', traiter(async (req, res) => { await confirmerLecture(intParam(req, 'id'), identite(req)); res.json({ ok: true }); }));

// ---- gestion : page Commandes ----
boutique.get('/api/commandes', ...voir, traiter(async (req, res) => {
  // catalogue (nom et prix) : de quoi ajouter un article à une commande depuis sa fiche
  // de quoi saisir et facturer : émetteurs et taux de commission seulement pour qui traite les commandes
  const gere = peut(req.compte, 'commandes');
  const [catalogue, commandes, emetteurs] = await Promise.all([
    prisma.catalogueFacture.findMany({ select: { id: true, nom: true, prix: true, poidsGrammes: true, disponible: true }, orderBy: [{ position: 'asc' }, { nom: 'asc' }] }),
    listerCommandes(),
    gere ? emetteursPossibles() : null,
  ]);
  res.json({ commandes, reglages: reglagesBoutique(), catalogue, ...(gere ? { emetteurs, commission: commissionPourcent() } : {}) });
}));
// « Nouvelle commande » : saisie par l'équipe, mêmes règles de prix que la boutique
boutique.get('/api/commandes/clients', ...gerer, traiter(async (req, res) => { res.json({ clients: await clientsConnus(req.compte) }); }));
boutique.post('/api/commandes/clients/verifier', ...gerer, traiter(async (req, res) => { res.json({ pseudo: (await verifierClient(body(req).discordId)).pseudo }); }));
boutique.post('/api/commandes', ...gerer, traiter(async (req, res) => { const r = await creerCommandeEquipe(body(req), req.compte.id, req.compte); res.status(r.existante ? 200 : 201).json(r); }));
boutique.put('/api/commandes/ouverture', ...gerer, traiter(async (req, res) => { await definirOuverture(body(req)); res.json({ reglages: reglagesBoutique() }); }));
boutique.get('/api/commandes/roles', ...parametrer, traiter(async (_req, res) => { res.json(await rolesNotifiables()); }));
boutique.put('/api/commandes/reglages', ...parametrer, traiter(async (req, res) => { await definirReglagesBoutique(body(req)); res.json({ reglages: reglagesBoutique() }); }));
boutique.post('/api/commandes/:id/statut', ...gerer, traiter(async (req, res) => { res.json({ ok: true, avertissement: await changerStatut(intParam(req, 'id'), body(req).statut, req.compte.id) }); }));
boutique.post('/api/commandes/:id/annuler', ...gerer, traiter(async (req, res) => { res.json({ ok: true, avertissement: await annulerCommande(intParam(req, 'id'), body(req).motif, req.compte.id) }); }));
// la facture d'une commande reprend ce que la commande a figé (aucune saisie libre) : « Traiter les commandes » suffit
boutique.post('/api/commandes/:id/facturer', ...gerer, traiter(async (req, res) => { res.status(201).json(await facturerCommande(intParam(req, 'id'), req.compte.id, body(req).emetteurId)); }));
boutique.put('/api/commandes/:id/paiement', ...gerer, traiter(async (req, res) => { await marquerPayee(intParam(req, 'id'), body(req).payee === true, req.compte.id); res.json({ ok: true }); }));
boutique.post('/api/commandes/:id/rembourser', ...gerer, traiter(async (req, res) => { res.json({ ok: true, avertissement: await marquerRembourse(intParam(req, 'id'), req.compte.id) }); }));
boutique.delete('/api/commandes/:id/rembourser', ...gerer, traiter(async (req, res) => { await annulerRemboursement(intParam(req, 'id')); res.json({ ok: true }); }));
boutique.put('/api/commandes/:id/contenu', ...gerer, traiter(async (req, res) => { res.json({ ok: true, avertissement: await modifierCommande(intParam(req, 'id'), body(req), req.compte.id) }); }));
boutique.patch('/api/commandes/:id', ...gerer, traiter(async (req, res) => { await modifierNotes(intParam(req, 'id'), body(req).notes); res.json({ ok: true }); }));
boutique.put('/api/commandes/:id/salon', ...gerer, traiter(async (req, res) => { await definirSalonCommande(intParam(req, 'id'), body(req).salonId, req.compte.id); res.json({ ok: true }); }));
boutique.post('/api/commandes/:id/salon', ...gerer, traiter(async (req, res) => { res.status(201).json({ salon: await creerSalonCommande(intParam(req, 'id')) }); }));
