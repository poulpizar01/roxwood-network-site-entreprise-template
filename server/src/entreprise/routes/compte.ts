// ENTREPRISE — routes de gestion/compte.html (Mon compte) : fiche employé reliée au compte Discord connecté
// (téléphone, RIB — jamais le grade ni l'ID, réservés à un supérieur RH) et son quota de run de la semaine.
import { Router } from 'express';
import { body, valide } from '../../socle/http.js';
import { moduleActif } from '../../socle/site.js';
import { fichesPaiePubliees } from '../dot.js';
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
  res.json({ fiches: fiche ? await fichesPaiePubliees(fiche.id) : [] });
});

compte.patch('/api/moi/fiche', ...valide, traiter(async (req, res) => {
  await definirMaFiche(req.compte.discordId, body(req));
  res.json({ ok: true });
}));
