// ENTREPRISE — routes de gestion/compte.html (Mon compte) : fiche employé reliée au compte Discord connecté
// (téléphone, RIB — jamais le grade ni l'ID, réservés à un supérieur RH) et son quota de run de la semaine.
import { Router } from 'express';
import { body, valide } from '../../socle/http.js';
import { moduleActif } from '../../socle/site.js';
import { estVerrouillee, fichesPaiePubliees, salariesDot, salariesDotPartage, semaineCourante } from '../dot.js';
import { prisma } from '../../socle/db.js';
import { nomsDesFiches, primeRecrutement } from '../prime-recrutement.js';
import { versDate } from '../texte.js';
import { traiter } from '../refus.js';
import { definirMaFiche, maFiche } from '../rh.js';
import { uniteRun } from '../paie.js';
import { monQuota } from '../run.js';
import { sanctionsDe } from '../sanctions.js';

export const compte = Router();

compte.get('/api/moi/fiche', ...valide, async (req, res) => {
  const fiche = await maFiche(req.compte.discordId);
  const quota = fiche && moduleActif('quota') ? await monQuota(fiche.id) : null;
  res.json({ fiche, quota: quota ? { ...quota, unite: uniteRun() } : null, sanctions: fiche ? (await sanctionsDe(fiche.id)).map(({ auteurNom, ...s }) => s) : [] });   // l'auteur n'est pas affiché ici : jamais envoyé à l'intéressé
});

// mes fiches de paie publiées : seulement si une fiche employé est reliée à mon compte Discord
compte.get('/api/moi/fiches-paie', ...valide, async (req, res) => {
  const fiche = moduleActif('dot') ? await maFiche(req.compte.discordId) : null;
  const fiches = fiche ? await fichesPaiePubliees(fiche.id) : [];
  // les noms des recrues ne sont pas figés dans la déclaration : une fiche supprimée n'y laisse rien
  const noms = await nomsDesFiches(fiches.flatMap(f => f.recrutements?.map(l => l.employeId) ?? []));
  // les recrues par leur nom seulement : ni leurs identifiants de fiche ni le détail par embauche ne partent
  res.json({ fiches: fiches.map(({ recrutements, ...f }) => ({ ...f, recrues: recrutements?.map(l => noms.get(l.employeId) ?? 'Fiche supprimée') })) });
});

// « Ma paie de la semaine » : ma seule ligne du tableau des salariés, calculée en direct (à 15 s près) ou figée si déjà validée
compte.get('/api/moi/paie', ...valide, async (req, res) => {
  const fiche = moduleActif('dot') ? await maFiche(req.compte.discordId) : null;
  if (!fiche) { res.json({ paie: null }); return; }
  const semaine = semaineCourante(), verrouillee = await estVerrouillee(semaine);
  const agents = verrouillee
    ? ((await prisma.declarationDot.findUnique({ where: { semaine: versDate(semaine) }, select: { salaries: true } }))?.salaries as { agents?: Awaited<ReturnType<typeof salariesDot>>['agents'] } | undefined)?.agents ?? []
    : (await salariesDotPartage(semaine)).agents;
  const a = agents.find(x => x.employeId === fiche.id);
  if (!a) { res.json({ paie: null }); return; }
  const noms = await nomsDesFiches((a.recrutements ?? []).map(l => l.employeId));
  res.json({ paie: {
    semaine, verrouillee, salaireTotal: a.salaireTotal, detail: a.detail ?? null, prime: a.prime, heuresServiceMinutes: a.heuresServiceMinutes,
    commission: a.commission ?? 0, nbCommissions: a.commissions?.length ?? 0, recrutement: a.recrutement ?? 0,
    recrues: (a.recrutements ?? []).map(l => noms.get(l.employeId) ?? 'Fiche supprimée'), recrutementActif: primeRecrutement() > 0,
  } });
});

compte.patch('/api/moi/fiche', ...valide, traiter(async (req, res) => {
  await definirMaFiche(req.compte.discordId, body(req));
  res.json({ ok: true });
}));
