// ENTREPRISE — routes du module « demandes » (montées seulement s'il est allumé dans site.json) : formulaire public (identité
// Discord vérifiée exigée) et boîte de gestion. « demandes-voir » : lecture ; « demandes-gerer » : traiter (suppose
// demandes-voir) ; « demandes-parametrer » : onglet Réglages (rôles notifiés) ; convertir en contrat exige en plus « contrats » (traiter une demande ne donne pas le droit de créer un contrat).
import { Router } from 'express';
import { body, intParam, permission } from '../../socle/http.js';
import { limiter, parCompte } from '../../socle/limites.js';
import { identiteVerifiee } from '../../socle/routes/discord-leger.js';
import {
  changerStatutDemande, contactsSite, convertirEnContrat, creerDemande, creerSalonPourDemande, definirContacts, definirReglagesDemandes, demandePourDocument, listerDemandes, modifierNotesDemande, modifierSalonDemande,
  reglagesDemandes,  reprendreSuiviDemande, supprimerDemande,
} from '../demandes.js';
import { traiter } from '../refus.js';
import { rolesNotifiables } from '../salon-message.js';
import { permissionSi } from '../garde.js';

export const demandes = Router();
const voir = permission('demandes-voir');
const gerer = permission('demandes-gerer');
const parametrer = permission('demandes-parametrer');
const versContrat = [...gerer, ...permissionSi('contrats')];

// ---- formulaire public ----
const limiteDemandes = limiter(60, 10, 'Trop de demandes envoyées, réessayez plus tard.', parCompte);
demandes.post('/api/demandes', limiteDemandes, traiter(async (req, res) => {
  const d = await creerDemande(body(req), identiteVerifiee(req));
  res.status(201).json({ id: d.id });
}));

// ---- boîte « Demandes » (gestion) ----
demandes.get('/api/demandes', ...voir, traiter(async (_req, res) => { res.json({ demandes: await listerDemandes(), contacts: contactsSite() }); }));
demandes.put('/api/demandes/contacts', ...gerer, traiter(async (req, res) => { await definirContacts(body(req)); res.json({ contacts: contactsSite() }); }));
// avant « /:id », qui prendrait « reglages » pour un identifiant
demandes.get('/api/demandes/reglages', ...parametrer, traiter(async (_req, res) => { res.json({ reglages: reglagesDemandes(), discord: await rolesNotifiables() }); }));
demandes.put('/api/demandes/reglages', ...parametrer, traiter(async (req, res) => { await definirReglagesDemandes(body(req)); res.json({ reglages: reglagesDemandes() }); }));
// une seule demande, pour préremplir son devis ou sa facture (Facturation) : ce que le formulaire reprend, rien d'autre
demandes.get('/api/demandes/:id', ...voir, traiter(async (req, res) => { res.json(await demandePourDocument(intParam(req, 'id'))); }));

demandes.patch('/api/demandes/:id', ...gerer, traiter(async (req, res) => {
  const b = body(req);
  if ('statut' in b) await changerStatutDemande(intParam(req, 'id'), b.statut, req.compte.id);
  // le salon d'abord : un identifiant invalide refuse l'enregistrement avant que les notes ne soient écrites
  if ('salonDiscordId' in b) await modifierSalonDemande(intParam(req, 'id'), b.salonDiscordId);
  if ('notes' in b) await modifierNotesDemande(intParam(req, 'id'), b.notes);
  res.json({ ok: true });
}));
demandes.delete('/api/demandes/:id', ...gerer, traiter(async (req, res) => { await supprimerDemande(intParam(req, 'id')); res.json({ ok: true }); }));
demandes.post('/api/demandes/:id/reprendre', ...gerer, traiter(async (req, res) => { await reprendreSuiviDemande(intParam(req, 'id'), req.compte.id); res.json({ ok: true }); }));
demandes.post('/api/demandes/:id/salon', ...gerer, traiter(async (req, res) => { res.status(201).json({ salonDiscordId: await creerSalonPourDemande(intParam(req, 'id')) }); }));
demandes.post('/api/demandes/:id/contrat', ...versContrat, traiter(async (req, res) => {
  const c = await convertirEnContrat(intParam(req, 'id'), body(req), req.compte.id);
  res.status(201).json({ id: c.id });
}));
