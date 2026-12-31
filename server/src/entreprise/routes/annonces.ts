// ENTREPRISE — routes du module « annonces » (montées seulement s'il est allumé dans site.json) : réglages du catalogue
// (annonces-parametrer). Leur lecture sert aussi à remplir une annonce : annonces-voir suffit.
import { Router } from 'express';
import { body, permission } from '../../socle/http.js';
import { enregistrerReglages, poserDepart, reglagesAnnonces } from '../annonces.js';
import { traiter } from '../refus.js';

export const annonces = Router();
const regler = permission('annonces-parametrer');

annonces.get('/api/annonces/reglages', ...permission('annonces-voir'), traiter(async (_req, res) => { res.json(await reglagesAnnonces()); }));
annonces.put('/api/annonces/reglages', ...regler, traiter(async (req, res) => { await enregistrerReglages(body(req)); res.json(await reglagesAnnonces()); }));
annonces.post('/api/annonces/depart', ...regler, traiter(async (req, res) => { await poserDepart(body(req).depart); res.json(await reglagesAnnonces()); }));
