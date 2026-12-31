/* VITRINE (personnalisable) — menu burger. Scripts de la vitrine : ici ou dans d'autres fichiers de assets/js/. */
const burger = document.querySelector('.burger'), menu = document.getElementById('menu');
if (burger && menu) {
  const basculer = ouvert => { burger.setAttribute('aria-expanded', String(ouvert)); menu.classList.toggle('is-open', ouvert); };
  burger.addEventListener('click', () => basculer(burger.getAttribute('aria-expanded') !== 'true'));
  // un lien choisi (ancre de la page) referme le menu
  menu.addEventListener('click', e => { if (e.target.closest('a')) basculer(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && menu.classList.contains('is-open')) { e.preventDefault(); basculer(false); burger.focus(); } });   // le focus revient au bouton, pas sur la page
}

// repère du menu : le lien de la section lue est marqué, Avis et annonces compris (leur lien mène à une autre page) ; aucun si la section n'en a pas.
// « defile » : la page a quitté le haut (en-tête posé sur une photo : style Nuit)
const liens = menu ? [...menu.querySelectorAll('a:not(.btn)')] : [];
const sections = [...document.querySelectorAll('main > section')].filter(s => s.offsetHeight).map(s => ({ s, a: liens.find(a => a.getAttribute('href') === `/#${s.id}` || (['avis', 'annonces'].includes(s.id) && a.pathname === `/${s.id}.html`)) }));
let prevu = false;
const situer = () => {
  prevu = false;
  document.body.classList.toggle('defile', scrollY > 60);
  if (!sections.some(x => x.a)) return;   // autre page que l'accueil : le serveur a déjà marqué son lien
  const lue = sections.filter(x => x.s.getBoundingClientRect().top < innerHeight * .45).sort((x, y) => y.s.offsetTop - x.s.offsetTop)[0]?.a;
  liens.forEach(l => (l === lue ? l.setAttribute('aria-current', 'true') : l.removeAttribute('aria-current')));
};
addEventListener('scroll', () => { if (!prevu) { prevu = true; requestAnimationFrame(situer); } }, { passive: true });
situer();

// derniers avis qui défilent de côté (style Nuit) : les flèches ne se montrent que si tout ne tient pas, et s'éteignent en bout de course
const rail = document.querySelector('.avis__rail + .avis__suite'), fleches = document.querySelectorAll('[data-rail]');
if (rail) {
  const etat = () => {
    const reste = rail.scrollWidth - rail.clientWidth;
    fleches[0].parentNode.classList.toggle('utile', reste > 4);
    fleches[0].disabled = rail.scrollLeft < 4; fleches[1].disabled = rail.scrollLeft > reste - 4;
  };
  fleches.forEach(b => b.addEventListener('click', () => rail.scrollBy({ left: Number(b.dataset.rail) * rail.clientWidth * .8, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' })));
  rail.addEventListener('scroll', etat, { passive: true }); addEventListener('resize', etat); etat();
}

// Fenêtres <dialog> modales de la vitrine (panier, commande, avis, demande, candidature, facture) : Tab boucle dans la fenêtre.
// Sans cela, après le dernier bouton le focus part vers la barre du navigateur, jamais vers la page cachée derrière mais hors de la fenêtre.
addEventListener('keydown', e => {
  if (e.key !== 'Tab') return;
  const fenetre = document.querySelector('dialog[open]');
  if (!fenetre) return;
  const liste = [...fenetre.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter(el => !el.disabled && !el.hidden && !el.closest('[hidden]') && (el.offsetWidth || el.offsetHeight));
  if (!liste.length) return;
  const premier = liste[0], dernier = liste[liste.length - 1];
  if (!fenetre.contains(document.activeElement)) { e.preventDefault(); premier.focus(); }
  else if (e.shiftKey && document.activeElement === premier) { e.preventDefault(); dernier.focus(); }
  else if (!e.shiftKey && document.activeElement === dernier) { e.preventDefault(); premier.focus(); }
});
