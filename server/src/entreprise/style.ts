// ENTREPRISE — style de la vitrine, choisi une fois par projet dans site.json (« style ») : trois mises en page livrées avec le modèle.
// Les pages publiques chargent la feuille du style choisi par {{style}} (assets/css/style-<style>.css), les autres ne partent jamais.
// Calcule aussi ce que theme.css ne peut pas calculer seul : le texte lisible sur la couleur du site, quelle qu'elle soit.
// Module feuille, lu par index.ts avant le premier rendu : il complète les valeurs de site.json (site.ts).
import { site } from '../socle/site.js';

// approche : espacement des lettres du nom sur l'accueil (en em, le letter-spacing de .hero__titre) ; avances : largeur des caractères
// 32 à 126 de la police, en centièmes d'em, à la graisse du titre. Les deux servent à largeurNom et se remesurent si la police change.
type Style = { nom: string; police: string; approche: number; avances: string };
const ARCHIVO = '20 29 45 59 54 97 74 25 36 36 41 64 30 33 30 30 58 58 58 58 58 58 58 58 58 58 34 34 64 64 64 61 100 71 71 72 73 67 61 80 74 29 59 70 57 85 74 78 67 78 72 67 62 73 68 96 69 68 64 34 30 34 64 51 21 56 60 55 60 57 31 59 59 26 25 55 26 87 59 60 60 60 37 54 32 59 53 77 55 53 51 39 25 39 64';
export const STYLES: Record<string, Style> = {
  enseigne: { nom: 'Enseigne', police: 'archivo-latin', approche: -0.05, avances: ARCHIVO },
  comptoir: { nom: 'Comptoir', police: 'archivo-latin', approche: -0.05, avances: ARCHIVO },
  nuit: { nom: 'Nuit', police: 'archivo-latin', approche: -0.05, avances: ARCHIVO },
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

// Le nom de l'entreprise remplit la largeur de l'accueil, qu'il ait 3 ou 50 lettres. La feuille du style calcule sa taille d'après la
// ligne la plus longue s'il est écrit sur 1, 2 ou 3 lignes (--l1, --l2, --l3, en em) : rien à mesurer dans le navigateur, rien ne saute.
export function largeurNom(nom: string, { approche, avances }: Pick<Style, 'approche' | 'avances'>): string {
  const table = avances.split(' ').map(Number);
  const large = (t: string) => [...t.normalize('NFD').replace(/\p{M}/gu, '')].reduce((l, c) => l + (table[c.codePointAt(0)! - 32] ?? 70) / 100 + approche, 0);
  const mots = nom.trim().split(/\s+/).map(large), espace = large(' ');
  // plus petite largeur où les mots tiennent sur n lignes : celle que trouve aussi le navigateur en coupant au fil du texte
  const lignes = (max: number) => { let n = 1, l = -espace; for (const m of mots) { if (l + espace + m > max + 1e-9) { n++; l = m; } else l += espace + m; } return n; };
  const suites = mots.flatMap((_, i) => mots.slice(i).map((_m, k) => mots.slice(i, i + k + 1).reduce((t, m) => t + m + espace, -espace))).sort((a, b) => a - b);
  const mini = Math.max(...mots);
  return [1, 2, 3].map(n => `--l${n}:${(suites.find(l => l >= mini - 1e-9 && lignes(l) <= n)! * 1.02).toFixed(2)}`).join(';');
}

// valeurs ajoutées à celles de site.json ; style absent ou inconnu : Enseigne, signalé dans les journaux, jamais un site sans feuille
export function valeursStyle(s: Record<string, string>): Record<string, string> {
  if (s.style && !Object.hasOwn(STYLES, s.style)) console.warn(`site.json : style inconnu « ${s.style} » (connus : ${Object.keys(STYLES).join(', ')}), ${STYLE_DEFAUT} utilisé`);
  const style = s.style && Object.hasOwn(STYLES, s.style) ? s.style : STYLE_DEFAUT;
  const sur = texteSur(s.couleur!);
  // inverse_accent : texte d'un bouton posé sur un aplat de la couleur (le bouton prend sur_accent en fond)
  return { style, police_style: STYLES[style]!.police, largeur_nom: largeurNom(s.nom ?? '', STYLES[style]!), sur_accent: sur, inverse_accent: sur === '#ffffff' ? s.couleur! : '#ffffff' };
}
Object.assign(site, valeursStyle(site));
