// ENTREPRISE — routes du module « annonces » (montées seulement s'il est allumé dans site.json) : annonces (annonces-voir, annonces,
// annonces-supprimer) et réglages du catalogue (annonces-parametrer, dont la lecture sert aussi à remplir une annonce).
import { Router } from 'express';
import { body, intParam, permission } from '../../socle/http.js';
import { avecImagesRecues, recevoirImagesLimitees } from '../../socle/images.js';
import { ajouterPhotos, decorateurs, definirReservee, enregistrerAnnonce, enregistrerReglages, listerAnnonces, PHOTO_MAX_MO, PHOTOS_MAX, poserDepart, reglagesAnnonces, supprimerAnnonce } from '../annonces.js';
import { viderCacheAccueil } from '../cache-accueil.js';
import { traiter } from '../refus.js';

export const annonces = Router();
const voir = permission('annonces-voir'), gerer = permission('annonces'), regler = permission('annonces-parametrer');
// le catalogue public est gardé 60 s en mémoire (routes/accueil-public.ts)
annonces.use('/api/annonces', (req, res, next) => { if (req.method !== 'GET') res.on('finish', viderCacheAccueil); next(); });

annonces.get('/api/annonces', ...voir, traiter(async (_req, res) => {
  const reglages = await reglagesAnnonces();
  res.json({ reglages, ...(reglages.depart ? { annonces: await listerAnnonces(), decorateurs: await decorateurs() } : { annonces: [], decorateurs: [] }) });
}));
annonces.post('/api/annonces', ...gerer, traiter(async (req, res) => { res.status(201).json({ id: await enregistrerAnnonce(null, body(req)) }); }));

annonces.get('/api/annonces/reglages', ...voir, traiter(async (_req, res) => { res.json(await reglagesAnnonces()); }));
annonces.put('/api/annonces/reglages', ...regler, traiter(async (req, res) => { await enregistrerReglages(body(req)); res.json(await reglagesAnnonces()); }));
annonces.post('/api/annonces/depart', ...regler, traiter(async (req, res) => { await poserDepart(body(req).depart); res.json(await reglagesAnnonces()); }));

// déclarées après /reglages et /depart, que « :id » prendrait sinon
annonces.put('/api/annonces/:id', ...gerer, traiter(async (req, res) => { await enregistrerAnnonce(intParam(req, 'id'), body(req)); res.json({ ok: true }); }));
annonces.patch('/api/annonces/:id', ...gerer, traiter(async (req, res) => { await definirReservee(intParam(req, 'id'), body(req).reservee); res.json({ ok: true }); }));   // depuis une demande
annonces.delete('/api/annonces/:id', ...permission('annonces-supprimer'), traiter(async (req, res) => { await supprimerAnnonce(intParam(req, 'id')); res.json({ ok: true }); }));
// plusieurs photos par envoi : la page les a réduites avant (une limite d'envois par compte vaut pour tout le site)
annonces.post('/api/annonces/:id/photos', ...gerer, ...recevoirImagesLimitees(PHOTO_MAX_MO, PHOTOS_MAX), traiter(avecImagesRecues(async (req, res) => {
  res.status(201).json({ ids: await ajouterPhotos(intParam(req, 'id'), (req.files as Express.Multer.File[] | undefined) ?? []) });
})));
