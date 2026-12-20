// ENTREPRISE — routes du module « tombola » (gestion/tombola.html, et les tickets de la page Quota). Logique : entreprise/tombola.ts.
import { Router } from 'express';
import { peut } from '../../socle/droits.js';
import { body, intParam, permission } from '../../socle/http.js';
import { traiter } from '../refus.js';
import { ajouterParticipant, annulerTirage, creerTombola, detailTombola, listerTombolas, modifierParticipant, modifierTombola, optionsTombola, retirerParticipant, supprimerTombola, ticketsQuota, tirerTombola } from '../tombola.js';

export const tombola = Router();

tombola.get('/api/tombolas', ...permission('tombola-voir'), traiter(async (_req, res) => {
  const [tombolas, { unite }] = await Promise.all([listerTombolas(), optionsTombola()]);
  res.json({ tombolas, unite });
}));
// avant « :id » : la page Quota (rh-voir) n'a besoin d'aucun droit de tombola
tombola.get('/api/tombolas/quota', ...permission('rh-voir'), traiter(async (_req, res) => { res.json({ html: await ticketsQuota() }); }));
tombola.get('/api/tombolas/options', ...permission('tombola'), traiter(async (_req, res) => { res.json(await optionsTombola()); }));
tombola.get('/api/tombolas/:id', ...permission('tombola-voir'), traiter(async (req, res) => {
  const [detail, { unite }] = await Promise.all([detailTombola(intParam(req, 'id'), peut(req.compte, 'rh-voir')), optionsTombola()]);
  res.json({ ...detail, unite });
}));
tombola.post('/api/tombolas', ...permission('tombola'), traiter(async (req, res) => { res.json({ id: await creerTombola(body(req)) }); }));
tombola.put('/api/tombolas/:id', ...permission('tombola'), traiter(async (req, res) => {
  await modifierTombola(intParam(req, 'id'), body(req));
  res.json({ ok: true });
}));
tombola.delete('/api/tombolas/:id', ...permission('tombola'), traiter(async (req, res) => {
  await supprimerTombola(intParam(req, 'id'));
  res.json({ ok: true });
}));
tombola.delete('/api/tombolas/:id/participants/:participant', ...permission('tombola'), traiter(async (req, res) => {
  await retirerParticipant(intParam(req, 'id'), intParam(req, 'participant'));
  res.json({ ok: true });
}));
tombola.put('/api/tombolas/:id/participants/:participant', ...permission('tombola'), traiter(async (req, res) => {
  res.json(await modifierParticipant(intParam(req, 'id'), intParam(req, 'participant'), body(req)));
}));
tombola.post('/api/tombolas/:id/participants', ...permission('tombola'), traiter(async (req, res) => {
  res.json(await ajouterParticipant(intParam(req, 'id'), body(req), { compteId: req.compte.id, nom: req.compte.nom || req.compte.pseudo }));
}));
tombola.post('/api/tombolas/:id/tirage', ...permission('tombola'), traiter(async (req, res) => {
  await tirerTombola(intParam(req, 'id'));
  res.json({ ok: true });
}));
// droit à part : défaire un tirage n'est pas organiser (motif obligatoire, ancien tirage gardé dans la fiche)
tombola.post('/api/tombolas/:id/tirage/annulation', ...permission('tombola-annuler'), traiter(async (req, res) => {
  await annulerTirage(intParam(req, 'id'), body(req), req.compte.nom || req.compte.pseudo);
  res.json({ ok: true });
}));
