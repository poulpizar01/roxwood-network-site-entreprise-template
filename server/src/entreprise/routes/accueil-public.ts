// ENTREPRISE — page d'accueil de la vitrine, rendue par le serveur : les sections des modules allumés (services et postes ouverts
// du module « vitrine », avis du module « avis ») sont écrites dans le HTML envoyé, jamais ajoutées par script après coup —
// rien ne saute à l'affichage. Module éteint : sa section reste cachée dans index.html. Monté toujours, sans permission.
import { join } from 'node:path';
import { Router } from 'express';
import { config } from '../../socle/config.js';
import { prisma } from '../../socle/db.js';
import { lienParametre } from '../../socle/parametres.js';
import { renderFile, site, withNonce } from '../../socle/site.js';
import { habillerAccueil, mesurerPresentation, sansLignesVides } from '../accueil-style.js';
import { carteAvisHtml, injecterAvis, listerAvisAccueil, listerAvisPublics } from '../avis.js';
import { reglagesBoutique } from '../boutique.js';
import { cacheAccueil, DUREE_CACHE_ACCUEIL_MS } from '../cache-accueil.js';
import { MODULES, moduleActif, pagesPubliquesInactives, selonModules } from '../modules.js';
import { recrutementSiteActif } from '../recrutement-mode.js';
import { primesPourVitrine } from '../paie.js';
import { injecterSimulateur } from '../simulateur.js';
import { injecterTombolas, tombolasVitrine } from '../tombola.js';
import { photoAccueil } from './apparence.js';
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
    moduleActif('avis') ? listerAvisAccueil(site.style === 'nuit' ? 8 : 3) : [],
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

// Menu de la vitrine : un seul, le même sur chaque page publique, écrit ici d'après les modules allumés. Remplace le
// <nav class="menu"> de la page servie.
async function menuVitrine(courante: string): Promise<string> {
  // dans l'ordre où la page d'accueil les montre au défilement, puis les autres pages ; Nuit présente l'entreprise avant ses services
  const liens: [string, string][] = [['/#entreprise', "L'entreprise"]];
  if (moduleActif('vitrine')) {
    const { services, postes } = await donneesAccueil();
    if (services.length > 0) liens.splice(site.style === 'nuit' ? 1 : 0, 0, ['/#services', 'Services']);
    // la section Recrutement existe s'il y a des postes ouverts, ou en mode site (candidature spontanée)
    if (recrutementSiteActif() || postes.length > 0) liens.push(['/#recrutement', 'Recrutement']);
  }
  if (moduleActif('simulateur')) {   // section placée juste après les services
    const services = liens.findIndex(([href]) => href === '/#services');
    liens.splice(services >= 0 ? services + 1 : site.style === 'nuit' ? 1 : 0, 0, ['/#simulateur', 'Simulateur']);
  }
  if (moduleActif('avis')) liens.push(['/avis.html', 'Avis']);
  if (moduleActif('boutique')) liens.push(['/boutique.html', 'Boutique'], ['/mes-commandes.html', 'Mes commandes']);
  // avec les demandes, le bouton « Demander un devis » mène au contact (fenêtre sur l'accueil)
  const devis = moduleActif('demandes');
  if (!devis) liens.push(['/#contact', 'Contact']);
  const boutons = (devis ? '<a class="btn btn--accent" href="/#contact" data-ouvrir-demande="devis">Demander un devis</a>\n        ' : '')
    + `<a class="btn ${devis ? 'btn--ligne' : 'btn--accent'}" href="/gestion/">Espace employés</a>`;
  return `<nav class="menu" id="menu">
${liens.map(([href, texte]) => `        <a href="${href}"${href === courante ? ' aria-current="page"' : ''}>${texte}</a>
`).join('')}        ${boutons}
      </nav>`;
}
// repères du panneau latéral (style Comptoir) : horaires, adresse, téléphone de site.json, ceux qui sont renseignés
const infosPanneau = () => {
  const { horaires, adresse, telephone } = site;
  if (site.style !== 'comptoir' || !(horaires || adresse || telephone)) return '';
  return `<p class="entete__infos">${horaires ? `<b>${esc(horaires)}</b>` : ''}${adresse ? `<span>${esc(adresse)}</span>` : ''}${telephone ? `<span>Téléphone : ${esc(telephone)}</span>` : ''}</p>`;
};
// menu commun, et lien « Mes commandes » du pied de page sur toutes les pages publiques
const avecMenu = async (html: string, courante: string) => {
  const menu = await menuVitrine(courante) + infosPanneau();
  // lien du Discord posé tout de suite : ajouté par socle.js après coup, il poussait ses voisins
  const discord = lienParametre('discord_entreprise');
  if (discord) html = html.replace(/<a\b[^>]*data-lien="discord_entreprise"[^>]*>/g, a => a.replace(' hidden', '').replace('<a', `<a href="${esc(discord)}"`));
  if (moduleActif('boutique')) html = html.replace(/ data-si-boutique hidden/g, '');
  // un lien de plus : sans menu burger, il écraserait le nom de l'entreprise jusqu'à 1 260 px (Comptoir a son panneau latéral)
  if (moduleActif('simulateur') && site.style !== 'comptoir') html = html.replace('<header class="entete">', '<header class="entete entete--long">');
  return sansLignesVides(html).replace(/<nav class="menu" id="menu">[\s\S]*?<\/nav>/, () => menu);
};

// Boutique fermée et avis : écrits dans la page servie. Arrivés après coup par script, le bandeau poussait la grille et la
// liste chassait le bouton de dépôt. Mêmes textes que assets/js/boutique.js et avis.js, qui réécrivent ensuite à l'identique.
const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
function injecterFermeture(html: string): string {
  const r = reglagesBoutique();
  if (r.mode === 'site' && r.ouverte) return html;
  const message = r.mode === 'bot' ? 'Les commandes se passent sur notre Discord.' : r.message || 'Vous pouvez parcourir le catalogue en attendant.';
  return html.replace('id="bq-fermee" role="status" hidden', 'id="bq-fermee" role="status"')
    .replace('<span id="bq-fermee-message"></span>', () => `<span id="bq-fermee-message">${esc(message)}</span>`);
}
async function injecterPageAvis(html: string, demandee: number): Promise<string> {
  const { avis, page, totalPages, total } = await listerAvisPublics(demandee);
  const liste = avis.length ? avis.map(carteAvisHtml).join('') : '<p class="avis-vide">Aucun avis publié pour le moment.</p>';
  const compte = total ? `${total} avis publié${total > 1 ? 's' : ''}, vérifiés avant mise en ligne.` : '';
  html = html.replace('id="avis-compte"></p>', () => `id="avis-compte">${compte}</p>`)
    .replace('<p class="avis-vide">Chargement…</p>', () => liste);
  return totalPages <= 1 ? html : html.replace('aria-label="Pages d\'avis" hidden', 'aria-label="Pages d\'avis"')
    .replace('id="avis-page-texte"></span>', () => `id="avis-page-texte">Page ${page} sur ${totalPages}</span>`);
}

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
    if (page === 'boutique') html = injecterFermeture(html);
    if (page === 'avis') html = await injecterPageAvis(html, Number(req.query.page) || 1);
    res.type('text/html').send(withNonce(await avecMenu(html, req.path), res));
  } catch (e) { next(e); }
});

// confidentialité : ne décrit que les collectes des modules allumés, et ce qui reste des autres
accueilPublic.get('/confidentialite.html', async (_req, res, next) => {
  let html: string;
  try { html = renderFile(join(config.root, 'confidentialite.html')); } catch { next(); return; }
  try { res.type('text/html').send(withNonce(await avecMenu(selonModules(html), ''), res)); } catch (e) { next(e); }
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
    const parCle = new Map(photos.map(p => [p.cle, p]));
    const illustres = services.map(s => ({ ...s, urlPhoto: urlPhoto(s, parCle.get(`service-${s.id}`)), urlPhotoMini: urlPhoto(s, parCle.get(`service-${s.id}`), true) }));
    if (moduleActif('vitrine')) {
      // les photos se résolvent sur la liste déjà lue : une seule lecture des services pour la page et son menu
      html = injecterVitrine(html, illustres, postes, primes);
    }
    if (moduleActif('vitrine')) { const p = presentationEnregistree(); if (p) html = injecterPresentation(html, p); }   // réglage en mémoire : rien à mettre en cache
    html = mesurerPresentation(html);
    html = habillerAccueil(html, site.style!, illustres, await photoAccueil());
    if (moduleActif('avis')) html = injecterAvis(html, avis, site.style === 'nuit');
    if (moduleActif('simulateur')) html = injecterSimulateur(html);
    if (moduleActif('tombola')) html = injecterTombolas(html, tombolas);
    if (recrutementSiteActif()) {
      // la section Recrutement s'affiche même sans poste ouvert (candidature spontanée), et ses boutons « Postuler » se montrent
      html = html.replace(/ data-si-recrutement hidden/g, '').replace(/(<section[^>]*id="recrutement")[^>]*>/, '$1>');
    }
    // boutons « Demander un devis » / « Nous écrire », et leur texte à la place de celui qui renvoie à Discord
    if (moduleActif('demandes')) html = html.replace(/ data-si-demandes hidden/g, '').replace(/\s*<(p|a)\b[^>]* data-sans-demandes[^>]*>[\s\S]*?<\/\1>/g, '');
    html = alternerFonds(html, site.style === 'nuit' ? 'entreprise' : '');   // en dernier : chaque section est montrée ou laissée cachée
    res.type('text/html').send(withNonce(await avecMenu(html, '/'), res));
  } catch (e) { next(e); }
});
