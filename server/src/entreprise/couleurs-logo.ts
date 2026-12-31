// ENTREPRISE — couleurs reprises du logo sur l'écran de paramétrage (projet.ts) : les plus présentes, sans le transparent, le blanc, le
// noir ni les gris, et celles proposées comme principale et secondaire. Fonction pure (testée) sur des pixels RVBA bruts.
import { memeTeinte, oklab } from './style.js';

type Couleur = { hex: string; lab: [number, number, number]; part: number };
const ecart = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const vivacite = (lab: number[]) => Math.hypot(lab[1]!, lab[2]!);
// vivacité, moins ce qui manque de clarté (ombre) ou en a trop (reflet)
const franchise = (g: Couleur) => vivacite(g.lab) - Math.max(0, 0.5 - g.lab[0], g.lab[0] - 0.8) * 0.5;
const teinte = (g: Couleur) => Math.atan2(g.lab[2], g.lab[1]) * 180 / Math.PI + 360;
const GRIS = 0.045, PROCHE = 0.1, PART_MINI = 0.04, NOMBRE = 5;

export function couleursLogo(pixels: Uint8Array): { couleurs: string[]; principale: string; secondaire: string; foncee: string; conseil: string } {
  // cases de 16 niveaux par composante : la moyenne d'une case redonne la couleur exacte d'un aplat
  let opaques = 0, blancs = 0, lumineux = 0;
  const cases = new Map<number, [number, number, number, number]>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3]! < 200) continue;
    const [r, v, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!], cle = (r >> 4 << 8) | (v >> 4 << 4) | b >> 4, c = cases.get(cle) ?? [0, 0, 0, 0];
    c[0] += r; c[1] += v; c[2] += b; c[3]++; cases.set(cle, c);
  }
  const groupes: Couleur[] = [];
  let total = 0;
  for (const [r, v, b, n] of [...cases.values()].sort((x, y) => y[3] - x[3])) {
    const rvb = [r, v, b].map(x => Math.round(x / n)), lab = oklab(rvb);
    opaques += n; if (lab[0] >= 0.5) lumineux += n; if (lab[0] > 0.92 && vivacite(lab) < 0.03) blancs += n;
    if (vivacite(lab) < GRIS) continue;
    total += n;
    const g = groupes.find(x => ecart(x.lab, lab) < PROCHE);
    if (g) g.part += n; else groupes.push({ hex: '#' + rvb.map(x => x.toString(16).padStart(2, '0')).join(''), lab, part: n });
  }
  // sous 4 %, c'est un liseré ou un mélange de bord
  const gardees = groupes.filter(g => g.part / total >= PART_MINI).sort((x, y) => y.part - x.part).slice(0, NOMBRE);
  // Un logo en relief ou en dégradé donne plusieurs nuances d'une même teinte : c'est la plus franche qu'on retient, ni l'ombre (souvent la
  // plus étendue) ni le reflet. Un bleu nuit seul de sa teinte reste lui-même.
  const poids = (g: Couleur) => g.part * (0.35 + Math.min(vivacite(g.lab), 0.2) / 0.2);   // la plus présente, à vivacité égale
  const familles: Couleur[][] = [];
  for (const g of [...gardees].sort((x, y) => poids(y) - poids(x))) { const f = familles.find(x => memeTeinte(teinte(x[0]!), teinte(g))); if (f) f.push(g); else familles.push([g]); }
  const presence = (f: Couleur[]) => f.reduce((t, g) => t + poids(g), 0);
  const franche = (f: Couleur[]) => f.reduce((m, g) => (franchise(g) > franchise(m) + 0.01 ? g : m));
  familles.sort((x, y) => presence(y) - presence(x));
  const une = familles[0] && franche(familles[0]);
  // une autre teinte seulement : une nuance de la même ferait un site d'une seule couleur, les palettes (style.ts) en tirent de meilleures
  const deux = une && familles.slice(1).map(franche).find(g => ecart(g.lab, une.lab) >= 0.2);
  // le ton sombre du logo portera les fonds ; à défaut, la palette assombrit la principale
  const sombre = gardees.filter(g => g.lab[0] < 0.5).sort((x, y) => x.lab[0] - y.lab[0])[0];
  // du blanc dans le site seulement s'il y en a dans le logo ; un fond sombre seulement si le logo s'y détache
  const conseil = !une || blancs / opaques >= 0.1 ? 'claire' : lumineux / opaques >= 0.45 ? 'sombre' : 'teintee';
  return { couleurs: gardees.map(g => g.hex), principale: une?.hex ?? '', secondaire: deux?.hex ?? '', foncee: sombre && sombre !== une ? sombre.hex : '', conseil };
}
