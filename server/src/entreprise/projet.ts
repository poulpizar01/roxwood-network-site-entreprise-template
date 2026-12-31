// ENTREPRISE — paramétrage du projet (localhost:3000/projet) : identité, couleur, style et modules, choisis à l'écran pendant le
// développement et enregistrés dans site.json. Contrôle ici tout ce qui empêcherait le site de redémarrer (site.ts, modules.ts).
import { estCatalogue, MODULES } from './modules.js';
import { PALETTES, STYLES } from './style.js';

export class ProjetRefuse extends Error {}

// nom livré avec le modèle : tant qu'il est là, le projet n'est pas encore paramétré
export const NOM_MODELE = 'Nom de l\'entreprise';
export const CHAMPS: Record<string, { max: number; vide?: string }> = {
  nom: { max: 50, vide: 'Donnez le nom de l’entreprise.' },
  slogan: { max: 90 }, secteur: { max: 60 }, telephone: { max: 30 }, adresse: { max: 90 }, horaires: { max: 90 },
  description: { max: 300, vide: 'Écrivez une présentation courte : les moteurs de recherche et les aperçus de lien la reprennent.' },
};

// nouvelles valeurs de site.json : les clés que l'écran ne connaît pas (ajoutées par le site) sont gardées telles quelles
export function lireProjet(b: Record<string, unknown>, actuel: Record<string, unknown>): Record<string, unknown> {
  const s: Record<string, unknown> = { ...actuel };
  for (const [cle, { max, vide }] of Object.entries(CHAMPS)) {
    const v = typeof b[cle] === 'string' ? (b[cle] as string).replace(/[\s\p{Cc}]+/gu, m => (/^[\u00a0\u202f]$/.test(m) ? m : ' ')).trim() : '';
    if (!v && vide) throw new ProjetRefuse(vide);
    if (v.length > max) throw new ProjetRefuse(`${max} caractères au plus pour « ${cle} ».`);
    s[cle] = v;
  }
  if (typeof b.couleur !== 'string' || !/^#[0-9a-f]{6}$/i.test(b.couleur)) throw new ProjetRefuse('Choisissez une couleur.');
  for (const c of ['couleur_secondaire', 'couleur_fond']) {
    const v = b[c] ?? '';
    if (typeof v !== 'string' || (v && !/^#[0-9a-f]{6}$/i.test(v))) throw new ProjetRefuse('Choisissez une couleur, ou laissez-la vide.');
    s[c] = v.toLowerCase();
  }
  if (typeof b.style !== 'string' || !Object.hasOwn(STYLES, b.style)) throw new ProjetRefuse('Choisissez un style de vitrine.');
  if (typeof b.palette !== 'string' || !Object.hasOwn(PALETTES, b.palette)) throw new ProjetRefuse('Choisissez une palette.');
  const voulus = Array.isArray(b.modules) ? b.modules : [];
  const inconnu = voulus.find(m => typeof m !== 'string' || !Object.hasOwn(MODULES, m));
  if (inconnu !== undefined) throw new ProjetRefuse('Module inconnu : rechargez la page.');
  for (const m of voulus) for (const r of MODULES[m]!.requiert ?? []) if (!voulus.includes(r)) throw new ProjetRefuse(`Le module « ${m} » a besoin du module « ${r} ».`);
  if (voulus.includes('annonces')) {
    if (!estCatalogue(b.catalogue)) throw new ProjetRefuse('Choisissez ce que présente le catalogue d’annonces.');
    s.catalogue = b.catalogue;
  }
  return { ...s, couleur: b.couleur.toLowerCase(), style: b.style, palette: b.palette, modules: Object.keys(MODULES).filter(m => voulus.includes(m)).join(' ') };
}
