// ENTREPRISE — ce que chaque style montre d'images sur l'accueil : photo d'ouverture (Enseigne, Comptoir), photo qui suit la liste
// des services (Enseigne), vitres (Nuit), fond du contact (Nuit). Écrit dans le HTML envoyé, à la place des conteneurs vides
// d'index.html (hero-visuel, services-cadre, contact-fond) ; une page sans ces conteneurs est rendue telle quelle. Fonction pure (testée).
import type { ServicePublic } from './vitrine.js';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const EMBLEME = '<img class="embleme" src="/assets/logo.png" alt="" width="512" height="512">';
const VITRES_MAX = 4;
// la photo d'une vitre est cadrée sur 58 % de l'écran et toute la hauteur (style-nuit.css) ; sur téléphone, une vitre éteinte n'est qu'une
// bande étroite : la miniature suffit, assets/js/vitrine.js lui donne les tailles de l'allumée quand elle s'allume
const TAILLES_VITRE = 'max(58vw, 178vh)';

// accueil : photo réglée dans Paramètres → Images ; sans elle, celle du dernier service qui en a une (pas du premier, montré juste dessous)
export function habillerAccueil(html: string, style: string, services: Pick<ServicePublic, 'nom' | 'resume' | 'urlPhoto' | 'urlPhotoMini'>[], accueil: string | null): string {
  const avecPhoto = services.map((s, i) => ({ ...s, i })).filter(s => s.urlPhoto);
  const derniere = avecPhoto[avecPhoto.length - 1]?.urlPhoto ?? null;
  const photo = accueil ?? derniere;
  if (style === 'nuit') {
    const photosVitre = (s: (typeof avecPhoto)[number], k: number) => {
      const source = `sizes="${k ? '(max-width:860px) 100px, ' : ''}${TAILLES_VITRE}" srcset="${esc(s.urlPhotoMini)} 600w, ${esc(s.urlPhoto)} 1800w" src="${esc(s.urlPhoto)}" alt="" fetchpriority="${k ? 'low' : 'high'}"`;
      return `<img ${source}><img class="teinte" ${source}>`;
    };
    // vitres : les services à photo, sinon les premiers services, teintés à la couleur du site ; aucun service : la devanture seule, sans texte
    const vitres = (avecPhoto.length ? avecPhoto : services.map((s, i) => ({ ...s, i }))).slice(0, VITRES_MAX);
    html = html.replace('<div class="hero__visuel" id="hero-visuel"></div>', () => vitres.length
      ? `<div class="hero__visuel vitres" id="hero-visuel">${vitres.map((s, k) => `<button type="button" class="vitre${k ? '' : ' actif'}" data-service="${s.i}">${s.urlPhoto ? photosVitre(s, k) : EMBLEME}<span><b>${esc(s.nom)}</b><small>${esc(s.resume)}</small></span></button>`).join('')}</div>`
      : `<div class="hero__visuel vitres vitres--vides" id="hero-visuel">${'<div class="vitre"></div>'.repeat(3)}<div class="vitre actif">${EMBLEME}</div></div>`)
      .replace('<div class="contact__fond" id="contact-fond"></div>', () => (derniere ? `<div class="contact__fond" id="contact-fond"><img src="${esc(derniere)}" alt="" loading="lazy"></div>` : ''));
    return avecPhoto.length ? html : html.replace('<section class="hero">', '<section class="hero hero--sans-photo">');
  }
  if (style === 'enseigne' && services.length) {
    html = html.replace('<div class="services__cadre" id="services-cadre"></div>', () =>
      `<div class="services__cadre" id="services-cadre" aria-hidden="true"><div>${services.map((s, i) => `<div class="vue${s.urlPhoto ? '' : ' vue--logo'}${i ? '' : ' actif'}">${s.urlPhoto ? `<img src="${esc(s.urlPhoto)}" alt="" loading="lazy">` : EMBLEME}</div>`).join('')}</div></div>`);
  }
  // Comptoir : les tuiles sont grandes, la miniature de 600 px y serait floue ; le navigateur choisit selon l'écran
  if (style === 'comptoir') {
    avecPhoto.forEach(s => { html = html.replace('<img class="carte__photo" src=', () => `<img class="carte__photo" sizes="(max-width:760px) 100vw, 75vw" srcset="${esc(s.urlPhotoMini)} 600w, ${esc(s.urlPhoto)} 1800w" src=`); });
  }
  html = html.replace('<div class="hero__visuel" id="hero-visuel"></div>', () => `<div class="hero__visuel" id="hero-visuel">${photo ? `<img class="hero__photo" src="${esc(photo)}" alt="" fetchpriority="high">` : EMBLEME}</div>`);
  return photo ? html : html.replace('<section class="hero">', '<section class="hero hero--sans-photo">');
}

// « Qui sommes-nous » s'ouvre sur son premier paragraphe en grand (.texte__une), les autres suivent à part (.texte__suite) ; au-delà d'une
// phrase ou deux, la feuille du style le remet à une taille de lecture. Une page sans <div class="texte"> est rendue telle quelle
export const mesurerPresentation = (html: string): string => html.replace(/<div class="texte">\s*<p>([\s\S]*?)<\/p>([\s\S]*?)<\/div>/, (_t, une: string, suite: string) =>
  `<div class="texte${une.length > 420 ? ' texte--long' : une.length > 190 ? ' texte--moyen' : ''}"><p class="texte__une">${une}</p>${suite.trim() ? `<div class="texte__suite">${suite}</div>` : ''}</div>`);
// une valeur laissée vide dans site.json n'affiche ni libellé seul ni ligne vide ; au pied de page seulement (le bouton du menu est dessiné par un <span> vide)
export const sansLignesVides = (html: string): string => html.replace(/ — <\/title>/, '</title>').replace(/\s*<div><dt>[^<]*<\/dt><dd>\s*<\/dd><\/div>/g, '').replace(/<p class="pied__ligne">[\s\S]*?<\/p>/g, p => p.replace(/<span>(?:Téléphone : )?<\/span>/g, ''));
