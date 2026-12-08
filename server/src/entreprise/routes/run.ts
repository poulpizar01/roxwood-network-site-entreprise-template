// ENTREPRISE — routes de la page gestion/quota.html (/api/run), partie run : classement et progression en unités
// vendues depuis lundi (heure de Paris), permission rh-voir. Le quota d'un grade se règle page Paie (c'est un palier
// commun : /api/paie/grades/:grade/quota/run). L'objectif de toute l'équipe se règle dans Paramètres → Quota. Logique : entreprise/run.ts. Partie factures : routes/compta.ts.
import { Router } from 'express';
import { prisma } from '../../socle/db.js';
import { permission } from '../../socle/http.js';
import { paliersCommuns, uniteRun } from '../paie.js';
import { classementRuns } from '../run.js';
import { tempsServiceSemaine } from '../services.js';
import { debutSemaineParis, jourDeSemaineParis, jourValide } from '../texte.js';

export const run = Router();

// moiId : la fiche employé reliée au compte connecté (même ID Discord), pour distinguer sa propre carte (« vous »)
// ?semaine=AAAA-MM-JJ : lundi de la semaine consultée (passée ou en cours — jamais future, classementRuns ramène
// alors à la semaine en cours) ; omis ou invalide, c'est la semaine en cours.
// Chaque ligne porte aussi le temps en service de la semaine (services.ts, heures comptées en paie), affiché dans les
// deux tableaux de Quota.
run.get('/api/run', ...permission('rh-voir'), async (req, res) => {
  const semaine = typeof req.query.semaine === 'string' && jourValide(req.query.semaine) ? req.query.semaine : undefined;
  // même semaine que classementRuns (une semaine future est ramenée à la semaine en cours) : tout se lit d'un coup
  const courante = debutSemaineParis(), demandee = semaine ? debutSemaineParis(semaine) : courante;
  const lundi = jourDeSemaineParis(demandee > courante ? courante : demandee);
  const [classement, moi, service, paliers] = await Promise.all([
    classementRuns(semaine),
    req.compte.discordId ? prisma.employe.findUnique({ where: { discordId: req.compte.discordId }, select: { id: true } }) : null,
    tempsServiceSemaine(lundi),
    paliersCommuns(),
  ]);
  const employes = classement.employes.map(e => ({
    ...e, minutesService: service.minutes.get(e.id) ?? 0, servicesATraiter: service.aTraiter.get(e.id) ?? 0, enService: service.enService.has(e.id),
  }));
  const minutesServiceEquipe = employes.reduce((s, e) => s + e.minutesService, 0);
  res.json({ ...classement, employes, minutesServiceEquipe, moiId: moi?.id ?? null, paliers: paliers.run, unite: uniteRun() });
});

