// ENTREPRISE — page d'accueil de la vitrine, rendue par le serveur : les sections des modules allumés (services et postes ouverts
// du module « vitrine », avis du module « avis ») sont écrites dans le HTML envoyé, jamais ajoutées par script après coup —
// rien ne saute à l'affichage. Module éteint : sa section reste cachée dans index.html. Monté toujours, sans permission.
import { join } from 'node:path';
import { Router } from 'express';
import { config } from '../../socle/config.js';
import { prisma } from '../../socle/db.js';
import { renderFile, withNonce } from '../../socle/site.js';
import { injecterAvis, listerAvisAccueil } from '../avis.js';
import { cacheAccueil, DUREE_CACHE_ACCUEIL_MS } from '../cache-accueil.js';
import { MODULES, moduleActif, pagesPubliquesInactives, selonModules } from '../modules.js';
import { recrutementSiteActif } from '../recrutement-mode.js';
import { primesPourVitrine } from '../paie.js';
import { injecterTombolas, tombolasVitrine } from '../tombola.js';
import { alternerFonds, injecterPresentation, injecterVitrine, postesPublics, presentationEnregistree, servicesPublics, urlPhoto } from '../vitrine.js';

export const accueilPublic = Router();

// Les sections de l'accueil (services, postes, primes, avis) coûtent une dizaine de requêtes (dont 28 jours de ventes) : on
// les garde 60 s pour tous les visiteurs. Rien de personnel ici ; les routes qui modifient ces données appellent
// viderCacheAccueil() (un chargement déjà parti n'écrase pas un cache vidé : la page suivante en relance un).
type Donnees = { services: Awaited<ReturnType<typeof servicesPublics>>; photos: { cle: string; majLe: Date }[]; postes: Awaited<ReturnType<typeof postesPublics>>; primes: Awaited<ReturnType<typeof primesPourVitrine>>; avis: Awaited<ReturnType<typeof listerAvisAccueil>>; tombolas: Awaited<ReturnType<typeof tombolasVitrine>> };
async function chargerDonnees(): Promise<Donnees> {
  const vitrine = moduleActif('vitrine');
  const [photos, services, postes, primes, avis, tombolas] = await Promise.all([
    vitrine ? prisma.apparenceImage.findMany({ where: { cle: { startsWith: 'service-' } }, select: { cle: true, majLe: true } }) : [],
    vitrine ? servicesPublics(() => null) : [], vitrine ? postesPublics() : [], vitrine ? primesPourVitrine() : [],
    moduleActif('avis') ? listerAvisAccueil() : [],
    moduleActif('tombola') ? tombolasVitrine() : [],
  ]);
  return { photos, services, postes, primes, avis, tombolas } as Donnees;
}
function donneesAccueil(): Promise<Donnees> {
  if (!cacheAccueil.entree || Date.now() - cacheAccueil.entree.le > DUREE_CACHE_ACCUEIL_MS) {
    const donnees = chargerDonnees();
    const entree = { le: Date.now(), donnees };
    cacheAccueil.entree = entree;
    donnees.catch(() => { if (cacheAccueil.entree === entree) cacheAccueil.entree = null; });   // un échec n'est jamais gardé
  }
  return cacheAccueil.entree.donnees as Promise<Donnees>;
}

// Menu de la vitrine : un seul, le même sur chaque page publique, écrit ici d'après les modules allumés (avant, chaque page
// avait le sien et il changeait d'une page à l'autre). Remplace le <nav class="menu"> de la page servie.
async function menuVitrine(courante: string): Promise<string> {
  const liens: [string, string][] = [];
  if (moduleActif('vitrine')) {
    const { services, postes } = await donneesAccueil();
    if (services.length > 0) liens.push(['/#services', 'Services']);
    // la section Recrutement existe s'il y a des postes ouverts, ou en mode site (candidature spontanée)
    if (recrutementSiteActif() || postes.length > 0) liens.push(['/#recrutement', 'Recrutement']);
  }
  liens.push(['/#entreprise', "L'entreprise"]);
  if (moduleActif('boutique')) liens.push(['/boutique.html', 'Boutique']);
  if (moduleActif('avis')) liens.push(['/avis.html', 'Avis']);
  // avec les demandes, le bouton « Demander un devis » mène au contact (fenêtre sur l'accueil) ; « Mes commandes » est au pied de page
  const devis = moduleActif('demandes');
  if (!devis) liens.push(['/#contact', 'Contact']);
  const boutons = (devis ? '<a class="btn btn--accent" href="/#contact" data-ouvrir-demande="devis">Demander un devis</a>\n        ' : '')
    + `<a class="btn ${devis ? 'btn--ligne' : 'btn--accent'}" href="/gestion/">Espace employés</a>`;
  return `<nav class="menu" id="menu">
${liens.map(([href, texte]) => `        <a href="${href}"${href === courante ? ' aria-current="page"' : ''}>${texte}</a>
`).join('')}        ${boutons}
      </nav>`;
}
// menu commun, et lien « Mes commandes » du pied de page sur toutes les pages publiques
const avecMenu = async (html: string, courante: string) => {
  const menu = await menuVitrine(courante);
  if (moduleActif('boutique')) html = html.replace(/ data-si-boutique hidden/g, '');
  return html.replace(/<nav class="menu" id="menu">[\s\S]*?<\/nav>/, () => menu);
};

// sans « .html » : redirigées, sinon le gabarit brut (ou sans menu) serait servi par le dossier statique
accueilPublic.get('/index', (_req, res) => { res.redirect(301, '/'); });
accueilPublic.get(['/avis', '/boutique', '/mes-commandes', '/confidentialite'], (req, res) => { res.redirect(301, `${req.path}.html`); });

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

// confidentialité : ne décrit que les collectes des modules allumés, et ce qui reste des autres
accueilPublic.get('/confidentialite.html', (_req, res, next) => {
  let html: string;
  try { html = renderFile(join(config.root, 'confidentialite.html')); } catch { next(); return; }
  res.type('text/html').send(withNonce(selonModules(html), res));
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
    const { photos, services, postes, primes, avis, tombolas } = await donneesAccueil();
    if (moduleActif('vitrine')) {
      const parCle = new Map(photos.map(p => [p.cle, p]));
      // les photos se résolvent sur la liste déjà lue : une seule lecture des services pour la page et son menu
      html = injecterVitrine(html, services.map(s => ({ ...s, urlPhoto: urlPhoto(s, parCle.get(`service-${s.id}`)), urlPhotoMini: urlPhoto(s, parCle.get(`service-${s.id}`), true) })), postes, primes);
    }
    if (moduleActif('vitrine')) { const p = presentationEnregistree(); if (p) html = injecterPresentation(html, p); }   // réglage en mémoire : rien à mettre en cache
    if (moduleActif('avis')) html = injecterAvis(html, avis);
    if (moduleActif('tombola')) html = injecterTombolas(html, tombolas);
    if (recrutementSiteActif()) {
      // la section Recrutement s'affiche même sans poste ouvert (candidature spontanée), et ses boutons « Postuler » se montrent
      html = html.replace(/ data-si-recrutement hidden/g, '').replace(/(<section[^>]*id="recrutement")[^>]*>/, '$1>');
    }
    // boutons « Demander un devis » / « Nous écrire », et leur texte à la place de celui qui renvoie à Discord
    if (moduleActif('demandes')) html = html.replace(/ data-si-demandes hidden/g, '').replace(/\s*<p data-sans-demandes>[\s\S]*?<\/p>/g, '');
    html = alternerFonds(html);   // en dernier : chaque section est montrée ou laissée cachée
    res.type('text/html').send(withNonce(await avecMenu(html, '/'), res));
  } catch (e) { next(e); }
});
