// ENTREPRISE — routes de la page gestion/quota.html (/api/run), partie run : classement et progression en unités
// vendues depuis lundi (heure de Paris), permission rh-voir. Le quota d'un grade se règle page Paie (c'est un palier
// commun : /api/paie/grades/:grade/quota/run). Les produits, l'objectif de
// toute l'équipe (onglet Réglages) et les ventes ajoutées à la main : entreprise/ventes.ts. Classement : entreprise/run.ts. Partie factures : routes/compta.ts.
import { Router } from 'express';
import { prisma } from '../../socle/db.js';
import { peut } from '../../socle/droits.js';
import { body, intParam, permission } from '../../socle/http.js';
import { permissionSi } from '../garde.js';
import { paliersCommuns, uniteRun } from '../paie.js';
import { traiter } from '../refus.js';
import { totalFactures } from '../facture.js';
import { moduleActif } from '../modules.js';
import { classementRuns, totalRuns } from '../run.js';
import { tempsServiceSemaine } from '../services.js';
import { debutSemaineParis, jourDeSemaineParis, jourValide, versDate } from '../texte.js';
import { ajouterVente, detailVentes, droitSurVentes, enregistrerReglagesRun, lireReglagesRun, modifierVente, objectifEquipe, produitsRun, supprimerVente } from '../ventes.js';

export const run = Router();

// moiId : la fiche employé reliée au compte connecté (même ID Discord), pour distinguer sa propre carte (« vous »)
// ?semaine=AAAA-MM-JJ : lundi de la semaine consultée (passée ou en cours — jamais future, classementRuns ramène
// alors à la semaine en cours) ; omis ou invalide, c'est la semaine en cours.
// Chaque ligne porte aussi le temps en service de la semaine (services.ts, heures comptées en paie), affiché dans les
// deux tableaux de Quota.
// lundi demandé : une semaine future est ramenée à la semaine en cours, comme dans classementRuns
const lundiDemande = (v: unknown): string => {
  const courante = debutSemaineParis(), demandee = typeof v === 'string' && jourValide(v) ? debutSemaineParis(v) : courante;
  return jourDeSemaineParis(demandee > courante ? courante : demandee);
};

run.get('/api/run', ...permission('rh-voir'), async (req, res) => {
  const semaine = typeof req.query.semaine === 'string' && jourValide(req.query.semaine) ? req.query.semaine : undefined;
  // même semaine que classementRuns : tout se lit d'un coup
  const lundi = lundiDemande(semaine);
  // lus une fois pour cette route et pour le classement (Promise.resolve : une requête Prisma ne part qu'à son « then »)
  const actifs = Promise.resolve(prisma.employe.findMany({ where: { statut: 'actif' } })), lusProduits = Promise.resolve(produitsRun());
  const [classement, moi, service, paliers, produits, declaration, fiches] = await Promise.all([
    classementRuns(semaine, { employes: actifs, produits: lusProduits }),
    req.compte.discordId ? prisma.employe.findUnique({ where: { discordId: req.compte.discordId }, select: { id: true } }) : null,
    tempsServiceSemaine(lundi),
    paliersCommuns(),
    lusProduits,
    prisma.declarationDot.findUnique({ where: { semaine: versDate(lundi) }, select: { semaine: true } }),
    actifs,
  ]);
  const peutGerer = peut(req.compte, 'ventes');
  const droits = new Map(fiches.map(f => [f.id, droitSurVentes(req.compte, f)]));
  const employes = classement.employes.map(e => ({
    ...e, droit: peutGerer ? droits.get(e.id) : 'lecture', minutesService: service.minutes.get(e.id) ?? 0, servicesATraiter: service.aTraiter.get(e.id) ?? 0, enService: service.enService.has(e.id),
  }));
  const minutesServiceEquipe = employes.reduce((s, e) => s + e.minutesService, 0);
  res.json({ ...classement, employes, minutesServiceEquipe, moiId: moi?.id ?? null, paliers: paliers.run, unite: uniteRun(), peutGerer, figee: !!declaration,
    produits: produits.filter(p => !p.retire).map(({ retire, ...p }) => p) });
});

// Accueil : les seuls totaux de l'équipe, semaine en cours et précédente (facture : null sans le module facturation)
run.get('/api/run/totaux', ...permission('rh-voir'), async (_req, res) => {
  const lundi = debutSemaineParis(), veille = new Date(lundi.getTime() - 86_400_000);
  const semaines = [jourDeSemaineParis(lundi), jourDeSemaineParis(debutSemaineParis(jourDeSemaineParis(veille)))];
  const [[total, avant], factures] = await Promise.all([
    Promise.all(semaines.map(totalRuns)),
    moduleActif('facturation') ? Promise.all(semaines.map(totalFactures)) : null,
  ]);
  res.json({ unite: uniteRun(), run: { total, avant, objectif: objectifEquipe('run_objectif_hebdo') },
    facture: factures && { total: factures[0], avant: factures[1], objectif: objectifEquipe('facture_objectif_hebdo') } });
});

// les ventes d'une personne sur la semaine ; employe=0 : celles du vendeur non reconnu
run.get('/api/run/ventes', ...permission('rh-voir'), traiter(async (req, res) => {
  const employe = Number(req.query.employe);
  if (!Number.isInteger(employe) || employe < 0) { res.status(400).json({ error: 'Employé invalide.' }); return; }
  res.json(await detailVentes(req.compte, peut(req.compte, 'ventes'), lundiDemande(req.query.semaine), employe || null));
}));
run.post('/api/run/ventes', ...permissionSi('ventes'), traiter(async (req, res) => { await ajouterVente(req.compte, body(req)); res.json({ ok: true }); }));
run.put('/api/run/ventes/:id', ...permissionSi('ventes'), traiter(async (req, res) => { await modifierVente(req.compte, intParam(req, 'id'), body(req)); res.json({ ok: true }); }));
run.delete('/api/run/ventes/:id', ...permissionSi('ventes'), traiter(async (req, res) => { await supprimerVente(req.compte, intParam(req, 'id'), true); res.json({ ok: true }); }));
run.post('/api/run/ventes/:id/retablir', ...permissionSi('ventes'), traiter(async (req, res) => { await supprimerVente(req.compte, intParam(req, 'id'), false); res.json({ ok: true }); }));

run.get('/api/run/reglages', ...permissionSi('quota-parametrer'), traiter(async (_req, res) => { res.json(await lireReglagesRun()); }));
run.put('/api/run/reglages', ...permissionSi('quota-parametrer'), traiter(async (req, res) => { await enregistrerReglagesRun(body(req)); res.json({ ok: true }); }));

