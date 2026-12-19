// ENTREPRISE — routes de la page gestion/paie.html (permission « paie ») : paliers de prime communs à tous (run,
// facture), salaire de base, taux horaire et quotas par grade, et le simulateur (chiffres saisis à la main, ou vraies données d'un employé sur une
// semaine). Logique : entreprise/paie.ts.
import { Router } from 'express';
import { prisma } from '../../socle/db.js';
import { auDessusDe, estAdmin, gradeDe } from '../../socle/droits.js';
import { body, permission } from '../../socle/http.js';
import { definirReglage, reglage } from '../../socle/reglages.js';
import { CLE_PRIME_RECRUTEMENT, lireMontant, primeRecrutement } from '../prime-recrutement.js';
import {
  calculerPaie, definirPaliersCommuns, definirQuotaGrade, definirSalaireBase, definirTauxHoraire, DOMAINES_PALIER,
  employesPourSimulateur, montantHoraire, normaliserPaliers, paieGrades, paliersCommuns, prixMoyenRecent, primesSurVitrine,
  seuilsUtilises, statsEmployeSemaine, uniteRun, verifierAdminPaliers,
} from '../paie.js';
import { CLE_GRADE_ARRIVEE } from '../recrutement-mode.js';
import { Refus, traiter } from '../refus.js';
import { viderCacheAccueil } from '../cache-accueil.js';
import { heuresServiceSemaine } from '../services.js';
import { jourValide } from '../texte.js';
import { moduleActif } from '../../socle/site.js';

export const paie = Router();
const gerer = permission('paie');
const voir = permission('paie-voir');

// une seule lecture pour la page : les grades (sans les listes de paliers, communes à tous), les paliers, ceux qui servent
// de quota (non retirables), l'unité, le prix moyen constaté et l'affichage sur la vitrine
paie.get('/api/paie/grades', ...voir, async (req, res) => {
  const [grades, paliers, utilises, prixMoyen] = await Promise.all([paieGrades(), paliersCommuns(), seuilsUtilises(), prixMoyenRecent()]);
  const utilisesJson = Object.fromEntries(DOMAINES_PALIER.map(d => [d, Object.fromEntries(utilises[d])]));
  res.json({
    grades: grades.map(({ paliersRun, paliersFacture, ...g }) => g), paliers, utilises: utilisesJson,
    unite: uniteRun(), prixMoyen, primesVitrine: primesSurVitrine(), gradeArrivee: reglage(CLE_GRADE_ARRIVEE),
    peutModifierPaliers: estAdmin(req.compte),   // la page passe l'onglet Primes en lecture seule sinon
    primeRecrutement: moduleActif('dot') ? primeRecrutement() : null,
  });
});

paie.put('/api/paie/grades/:grade/salaire', ...gerer, traiter(async (req, res) => {
  const grade = String(req.params.grade);
  if (!gradeDe(grade)) throw new Refus('Grade introuvable.', 404);
  if (!auDessusDe(req.compte, grade)) throw new Refus('Vous ne gérez que les grades sous le vôtre.', 403);
  const b = body(req);
  const salaireActif = !!b.salaireActif;
  const salaireFixe = Math.round(Number(b.salaireFixe));
  if (salaireActif && (!Number.isFinite(salaireFixe) || salaireFixe < 0 || salaireFixe > 1_000_000)) {
    throw new Refus('Le salaire de base doit être un nombre entier positif.');
  }
  await definirSalaireBase(grade, salaireActif ? salaireFixe : null, salaireActif);
  res.json({ ok: true });
}));

// taux horaire : $ par heure de service, payé en plus du salaire de base et des primes (dot.ts) ; 0 = pas de paie à l'heure
paie.put('/api/paie/grades/:grade/taux-horaire', ...gerer, traiter(async (req, res) => {
  const grade = String(req.params.grade);
  if (!gradeDe(grade)) throw new Refus('Grade introuvable.', 404);
  if (!auDessusDe(req.compte, grade)) throw new Refus('Vous ne gérez que les grades sous le vôtre.', 403);
  const tauxHoraire = Math.round(Number(body(req).tauxHoraire));
  if (!Number.isFinite(tauxHoraire) || tauxHoraire < 0 || tauxHoraire > 100_000) throw new Refus('Le taux horaire doit être un nombre entier positif (100 000 $ au plus).');
  await definirTauxHoraire(grade, tauxHoraire);
  res.json({ ok: true });
}));

// paliers communs : les deux listes et l'affichage vitrine enregistrés ensemble (un seuil qui sert de quota ne se retire pas) ;
// réservés à l'administrateur (communs à tous les grades : voir verifierAdminPaliers). La prime de recrutement, commune elle
// aussi, part avec eux (module DOT) : contrôlée avant toute écriture
paie.put('/api/paie/paliers', ...gerer, traiter(async (req, res) => {
  verifierAdminPaliers(req.compte);
  const b = body(req);
  const montant = moduleActif('dot') && b.primeRecrutement !== undefined ? lireMontant(b.primeRecrutement) : null;
  await definirPaliersCommuns({ run: normaliserPaliers(b.run), facture: normaliserPaliers(b.facture) }, b.primesVitrine !== false);
  if (montant !== null) await definirReglage(CLE_PRIME_RECRUTEMENT, montant ? String(montant) : null);
  viderCacheAccueil();   // les primes sont dans la page d'accueil publique (cache de 60 s)
  res.json({ ok: true });
}));

// quota d'un grade : 0 ou le seuil d'un palier ; mêmes règles de hiérarchie que le salaire (les grades sous le sien)
paie.put('/api/paie/grades/:grade/quota/:domaine', ...gerer, traiter(async (req, res) => {
  const grade = String(req.params.grade);
  if (!gradeDe(grade)) throw new Refus('Grade introuvable.', 404);
  if (!auDessusDe(req.compte, grade)) throw new Refus('Vous ne gérez que les grades sous le vôtre.', 403);
  const domaine = String(req.params.domaine);
  if (!DOMAINES_PALIER.includes(domaine as typeof DOMAINES_PALIER[number])) throw new Refus('Le domaine doit être « run » ou « facture ».', 404);
  const quota = Math.round(Number(body(req).quota));
  if (!Number.isFinite(quota) || quota < 0) throw new Refus('Le quota doit être un des paliers réglés.');
  await definirQuotaGrade(grade, domaine as typeof DOMAINES_PALIER[number], quota);
  viderCacheAccueil();   // le quota du grade d'arrivée est affiché sur l'accueil public
  res.json({ ok: true });
}));

paie.get('/api/paie/employes', ...voir, async (_req, res) => { res.json({ employes: await employesPourSimulateur() }); });

// simulateur : grade+runs+factures saisis à la main, ou employeId(+semaine) pour reprendre ses vraies données
paie.get('/api/paie/simuler', ...voir, traiter(async (req, res) => {
  const q = req.query;
  const [grades, paliers] = await Promise.all([paieGrades(), paliersCommuns()]);
  let gradeCle: string, runs: number, factures: number, minutesService = 0, source: 'manuel' | 'reel', debutSemaine: string | null = null;
  if (q.employeId != null && q.employeId !== '') {
    const employeId = Math.round(Number(q.employeId));
    const employe = Number.isFinite(employeId) ? await prisma.employe.findUnique({ where: { id: employeId } }) : null;
    if (!employe) throw new Refus('Employé introuvable.', 404);
    const semaine = typeof q.semaine === 'string' && jourValide(q.semaine) ? q.semaine : undefined;
    const stats = await statsEmployeSemaine(employeId, semaine);
    gradeCle = employe.gradeCle; runs = stats.runs; factures = stats.factures; source = 'reel'; debutSemaine = stats.debutSemaine;
    minutesService = (await heuresServiceSemaine(stats.debutSemaine)).get(employeId) ?? 0;   // comme la DOT : la paie à l'heure s'ajoute
  } else {
    gradeCle = String(q.grade ?? '');
    if (!gradeDe(gradeCle)) throw new Refus('Grade introuvable.', 404);
    runs = Math.max(0, Math.round(Number(q.runs ?? 0))) || 0;
    factures = Math.max(0, Math.round(Number(q.factures ?? 0))) || 0;
    source = 'manuel';
  }
  const config = grades.find(g => g.cle === gradeCle);
  if (!config) throw new Refus('Grade introuvable.', 404);
  // module éteint : ni prime de factures (sans « facturation »), ni paie à l'heure (sans « dot »), même avec d'anciennes données
  if (!moduleActif('facturation')) { factures = 0; paliers.facture = []; }
  if (!moduleActif('dot')) minutesService = 0;
  const resultat = calculerPaie({
    salaireFixe: config.salaireFixe, salaireActif: config.salaireActif,
    paliersRun: config.paliersRun, runs, paliersFacture: paliers.facture, factures,
  });
  const paieHoraire = montantHoraire(minutesService, config.tauxHoraire);
  res.json({ grade: gradeCle, gradeLibelle: config.libelle, runs, factures, source, debutSemaine, paliers, unite: uniteRun(), ...resultat, minutesService, paieHoraire, total: resultat.total + paieHoraire });
}));
