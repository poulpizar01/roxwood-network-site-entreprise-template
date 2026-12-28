// ENTREPRISE — style de la vitrine, choisi une fois par projet dans site.json (« style ») : trois mises en page livrées avec le modèle.
// Les pages publiques chargent la feuille du style choisi par {{style}} (assets/css/style-<style>.css), les autres ne partent jamais.
// Calcule aussi ce que theme.css ne peut pas calculer seul : le texte lisible sur la couleur du site, quelle qu'elle soit.
// Module feuille, lu par index.ts avant le premier rendu : il complète les valeurs de site.json (site.ts).
import { site } from '../socle/site.js';

export const STYLES: Record<string, { nom: string; police: string }> = {
  enseigne: { nom: 'Enseigne', police: 'archivo-latin' },
  comptoir: { nom: 'Comptoir', police: 'archivo-latin' },
  nuit: { nom: 'Nuit', police: 'archivo-latin' },
};
export const STYLE_DEFAUT = 'enseigne';

const luminance = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .reduce((l, v, i) => l + (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i]!, 0);
export function contraste(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
// blanc de préférence, sinon encre, sinon noir : le premier qui se lit (4,5:1) ; l'un des trois convient toujours
export const texteSur = (couleur: string) => ['#ffffff', '#17181c', '#000000'].find(t => contraste(couleur, t) >= 4.5) ?? '#000000';

// valeurs ajoutées à celles de site.json ; style absent ou inconnu : Enseigne, signalé dans les journaux, jamais un site sans feuille
export function valeursStyle(s: Record<string, string>): Record<string, string> {
  if (s.style && !Object.hasOwn(STYLES, s.style)) console.warn(`site.json : style inconnu « ${s.style} » (connus : ${Object.keys(STYLES).join(', ')}), ${STYLE_DEFAUT} utilisé`);
  const style = s.style && Object.hasOwn(STYLES, s.style) ? s.style : STYLE_DEFAUT;
  const sur = texteSur(s.couleur!);
  // inverse_accent : texte d'un bouton posé sur un aplat de la couleur (le bouton prend sur_accent en fond)
  return { style, police_style: STYLES[style]!.police, sur_accent: sur, inverse_accent: sur === '#ffffff' ? s.couleur! : '#ffffff' };
}
Object.assign(site, valeursStyle(site));
