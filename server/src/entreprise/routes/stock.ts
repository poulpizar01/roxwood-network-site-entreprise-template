// ENTREPRISE — routes du module « stock » (gestion/stock.html, et la fiche des coffres de gestion/webhooks.html). Logique :
// entreprise/stock.ts, qui retire partout les coffres que le compte ne voit pas.
import { Router } from 'express';
import { body, entier, intParam, permission } from '../../socle/http.js';
import { traiter } from '../refus.js';
import { coffresARegler, enregistrerInventaire, etatStock, historiqueStock, logsIncompris, reglerCoffre, regrouperObjet, renommerObjet, separerObjet, signalerComptage } from '../stock.js';

export const stock = Router();

stock.get('/api/stock', ...permission('stock-voir'), traiter(async (req, res) => { res.json(await etatStock(req.compte)); }));
stock.get('/api/stock/historique', ...permission('stock-voir'), traiter(async (req, res) => { res.json(await historiqueStock(req.compte, req.query)); }));

stock.put('/api/stock/objets/:id', ...permission('stock'), traiter(async (req, res) => {
  await renommerObjet(req.compte, intParam(req, 'id'), body(req).nom);
  res.json({ ok: true });
}));
stock.post('/api/stock/objets/:id/groupe', ...permission('stock'), traiter(async (req, res) => {
  await regrouperObjet(req.compte, intParam(req, 'id'), entier(body(req).avec) ?? -1);
  res.json({ ok: true });
}));
stock.delete('/api/stock/objets/:id/groupe', ...permission('stock'), traiter(async (req, res) => {
  await separerObjet(req.compte, intParam(req, 'id'));
  res.json({ ok: true });
}));
stock.post('/api/stock/inventaires', ...permission('stock'), traiter(async (req, res) => { res.json(await enregistrerInventaire(req.compte, body(req))); }));
stock.post('/api/stock/coffres/:id/comptage', ...permission('stock'), traiter(async (req, res) => { res.json({ autres: await signalerComptage(req.compte, intParam(req, 'id')) }); }));

// page Bot Discord : nommer un coffre et choisir qui le voit
stock.get('/api/stock/coffres', ...permission('webhooks'), traiter(async (req, res) => { res.json(await coffresARegler(req.compte)); }));
stock.put('/api/stock/coffres/:id', ...permission('webhooks'), traiter(async (req, res) => {
  await reglerCoffre(req.compte, intParam(req, 'id'), body(req));
  res.json({ ok: true });
}));
stock.get('/api/stock/incompris', ...permission('webhooks'), traiter(async (req, res) => { res.json({ logs: await logsIncompris(req.compte) }); }));
