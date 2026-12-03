// ENTREPRISE — page d'accueil de la vitrine, rendue par le serveur : les sections des modules allumés (services et postes ouverts
// du module « vitrine », avis du module « avis ») sont écrites dans le HTML envoyé, jamais ajoutées par script après coup —
// rien ne saute à l'affichage. Module éteint : sa section reste cachée dans index.html. Monté toujours, sans permission.
import { join } from 'node:path';
import { Router } from 'express';
import { config } from '../../socle/config.js';
import { prisma } from '../../socle/db.js';
import { renderFile, withNonce } from '../../socle/site.js';
import { injecterAvis, listerAvisAccueil } from '../avis.js';
import { MODULES, moduleActif, pagesPubliquesInactives } from '../modules.js';
import { recrutementSiteActif } from '../recrutement-mode.js';
import { injecterVitrine, postesPublics, servicesPublics, urlPhoto } from '../vitrine.js';

export const accueilPublic = Router();

// Menu de la vitrine : un seul, le même sur chaque page publique, écrit ici d'après les modules allumés (avant, chaque page
// avait le sien et il changeait d'une page à l'autre). Remplace le <nav class="menu"> de la page servie.
async function menuVitrine(courante: string): Promise<string> {
  const liens: [string, string][] = [];
  if (moduleActif('vitrine') && (await servicesPublics(() => null)).length) liens.push(['/#services', 'Services']);
  liens.push(['/#entreprise', "L'entreprise"]);
  if (moduleActif('boutique')) liens.push(['/boutique.html', 'Boutique']);
  if (moduleActif('avis')) liens.push(['/avis.html', 'Avis']);
  liens.push(['/#contact', 'Contact']);
  if (moduleActif('boutique')) liens.push(['/mes-commandes.html', 'Mes commandes']);
  return `<nav class="menu" id="menu">
${liens.map(([href, texte]) => `        <a href="${href}"${href === courante ? ' aria-current="page"' : ''}>${texte}</a>
`).join('')}        <a class="btn btn--accent" href="/gestion/">Espace employés</a>
      </nav>`;
}
const avecMenu = async (html: string, courante: string) => { const menu = await menuVitrine(courante); return html.replace(/<nav class="menu" id="menu">[\s\S]*?<\/nav>/, () => menu); };

// autres pages publiques qui portent le menu ; celle d'un module éteint continue vers le 404 habituel
accueilPublic.get(['/boutique.html', '/mes-commandes.html', '/avis.html'], async (req, res, next) => {
  try {
    const page = req.path.slice(1, -'.html'.length);
    if (pagesPubliquesInactives.includes(page)) { next(); return; }
    let html: string;
    try { html = renderFile(join(config.root, `${page}.html`)); } catch { next(); return; }
    res.type('text/html').send(withNonce(await avecMenu(html, req.path), res));
  } catch (e) { next(e); }
});

// plan du site : les pages publiques d'un module n'y figurent que s'il est allumé (avis.html sans le module répond 404)
accueilPublic.get('/sitemap.xml', (_req, res, next) => {
  let xml: string;
  try { xml = renderFile(join(config.root, 'sitemap.xml')); } catch { next(); return; }
  const pages = Object.entries(MODULES).filter(([m]) => moduleActif(m)).flatMap(([, d]) => d.publiques ?? []);
  const lignes = pages.map(p => `  <url>\n    <loc>${config.baseUrl}/${p}.html</loc>\n  </url>`).join('\n');
  res.type('application/xml').send(xml.replace(/ *<!-- pages publiques[^>]*-->/, lignes));
});

accueilPublic.get(['/', '/index.html'], async (_req, res, next) => {
  try {
    let html: string;
    try { html = renderFile(join(config.root, 'index.html')); } catch { next(); return; }
    if (moduleActif('vitrine')) {
      const photos = new Map((await prisma.apparenceImage.findMany({ where: { cle: { startsWith: 'service-' } }, select: { cle: true, majLe: true } })).map(p => [p.cle, p]));
      html = injecterVitrine(html, await servicesPublics(s => urlPhoto(s, photos.get(`service-${s.id}`))), await postesPublics());
    }
    if (moduleActif('avis')) html = injecterAvis(html, await listerAvisAccueil());
    if (recrutementSiteActif()) {
      // la section Recrutement s'affiche même sans poste ouvert (candidature spontanée), et ses boutons « Postuler » se montrent
      html = html.replace(/ data-si-recrutement hidden/g, '').replace(/(<section[^>]*id="recrutement")[^>]*>/, '$1>');
    }
    if (moduleActif('demandes')) html = html.replace(/ data-si-demandes hidden/g, '');   // boutons « Demander un devis » / « Nous écrire »
    if (moduleActif('boutique')) html = html.replace(/ data-si-boutique hidden/g, '');   // lien « Boutique » du menu
    res.type('text/html').send(withNonce(await avecMenu(html, '/'), res));
  } catch (e) { next(e); }
});
