// ENTREPRISE — routes des membres en service (/api/services/…) : indicateur du menu et Accueil, état de la réception
// dans Paramètres (logique : entreprise/services.ts ; les services arrivent du bot, événement monitoring.duty).
import { Router, type RequestHandler } from 'express';
import { prisma } from '../../socle/db.js';
import { body, intParam, permission, valide } from '../../socle/http.js';
import { traiter } from '../refus.js';
import { droitsRh, nomComplet } from '../rh.js';
import { anomaliesATraiter, corrigerService, ignorerAnomalie, terminerMonService } from '../services.js';

export const services = Router();

// qui est en service, depuis quand (indicateur du menu, Accueil) : tout compte validé ; moi : la ligne du compte connecté
services.get('/api/services/en-cours', ...valide, async (req, res) => {
  const [ouverts, etat] = await Promise.all([prisma.service.findMany({ where: { fin: null }, orderBy: { debut: 'asc' }, take: 100 }), prisma.serviceEtat.findUnique({ where: { id: 1 } })]);
  const fiches = new Map((await prisma.employe.findMany({ where: { id: { in: ouverts.map(o => o.employeId).filter((x): x is number => x !== null) } } })).map(e => [e.id, e]));
  res.json({
    // affiché dès qu'au moins une prise ou fin de service a été reçue du bot (sinon l'abonnement n'est pas fait)
    regle: !!etat?.derniereLecture,
    enService: ouverts.map(o => { const f = o.employeId ? fiches.get(o.employeId) : undefined; return { nom: f ? nomComplet(f) : o.employeNom, depuis: o.debut, moi: !!o.discordId && o.discordId === req.compte.discordId }; }),
  });
});

// état de la réception (Paramètres) : dernier événement reçu du bot, anomalies récentes
services.get('/api/services/etat', ...permission('parametres'), async (_req, res) => {
  const [etat, anomalies, enService, abonnement] = await Promise.all([
    prisma.serviceEtat.findUnique({ where: { id: 1 } }),
    prisma.service.findMany({ where: { anomalie: { not: '' } }, orderBy: [{ majLe: 'desc' }, { id: 'desc' }], take: 10, select: { employeNom: true, debut: true, fin: true, causeFin: true, anomalie: true } }),
    prisma.service.count({ where: { fin: null } }),
    // abonnement du type monitoring.duty configuré depuis la page Bot Discord (gestion/webhooks.html)
    prisma.abonnementWebhook.findUnique({ where: { type: 'monitoring.duty' } }),
  ]);
  res.json({
    abonnementPossible: !!abonnement,
    dernierRecu: etat?.derniereLecture ?? null, recus: etat?.nbReconnus ?? 0, enService, anomalies,
  });
});

// terminer son propre service en cours, depuis son profil (Mon compte) : utile quand le bot ne l'annonce pas (déco,
// changement de job…) sans attendre la clôture automatique de 16 h.
services.post('/api/services/terminer', ...valide, traiter(async (req, res) => {
  await terminerMonService(req.compte.discordId);
  res.json({ ok: true });
}));

// anomalies à traiter (page Anomalies, services.html) : tant qu'une ligne n'est pas corrigée ou ignorée, ses heures ne comptent
// pas dans la paie à l'heure de la DOT (services.ts, heuresServiceSemaine).
services.get('/api/services/anomalies', ...permission('rh-voir'), async (req, res) => {
  res.json({ anomalies: await anomaliesATraiter(), peutCorriger: droitsRh(req.compte).has('modifier') });
});

// corriger ou ignorer : rh-modifier, qui suppose rh-voir (droitsRh est vide sans lui)
const corriger: RequestHandler = (req, res, next) => {
  if (droitsRh(req.compte).has('modifier')) next();
  else res.status(403).json({ error: 'Vous n’avez pas le droit de corriger les heures.' });
};

services.put('/api/services/:id', ...permission('rh-voir'), corriger, traiter(async (req, res) => {
  const b = body(req);
  await corrigerService(intParam(req, 'id'), String(b.jour ?? ''), String(b.heure_debut ?? ''), String(b.heure_fin ?? ''), req.compte);
  res.json({ ok: true });
}));

services.post('/api/services/:id/ignorer', ...permission('rh-voir'), corriger, traiter(async (req, res) => {
  await ignorerAnomalie(intParam(req, 'id'), req.compte);
  res.json({ ok: true });
}));
