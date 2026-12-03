/* VITRINE (personnalisable) — menu burger. Scripts de la vitrine : ici ou dans d'autres fichiers de assets/js/. */
const burger = document.querySelector('.burger'), menu = document.getElementById('menu');
if (burger && menu) {
  const basculer = ouvert => { burger.setAttribute('aria-expanded', String(ouvert)); menu.classList.toggle('is-open', ouvert); };
  burger.addEventListener('click', () => basculer(burger.getAttribute('aria-expanded') !== 'true'));
  // un lien choisi (ancre de la page) referme le menu
  menu.addEventListener('click', e => { if (e.target.closest('a')) basculer(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && menu.classList.contains('is-open')) { e.preventDefault(); basculer(false); burger.focus(); } });   // le focus revient au bouton, pas sur la page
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
