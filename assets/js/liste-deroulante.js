/* VITRINE — liste déroulante habillée : même composant que l'espace de gestion (ameliorerSelect, gestion/gestion.js), version publique.
   Un <select> natif ne se stylise pas (sa liste reste grise, à la police du système) : ameliorerSelect() l'habille. Le <select> reste dans la
   page (clavier, vraie valeur) ; son ouverture affiche une liste flottante aux couleurs du site. Un seul menu ouvert à la fois. Dans une
   fenêtre <dialog> ouverte (showModal), la liste s'y attache : un dialog modal passe au-dessus de tout, aucun z-index n'y change rien. */
(() => {
  let ouvert = null;   // { select, flottant, enveloppe, positionner }
  function fermer() {
    if (ouvert) { ouvert.flottant.hidden = true; ouvert.enveloppe.classList.remove('ouvert'); ouvert = null; }
  }
  document.addEventListener('mousedown', ev => { if (ouvert && !ouvert.flottant.contains(ev.target) && ev.target !== ouvert.select) fermer(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && ouvert) { ev.preventDefault(); ev.stopPropagation(); const { select } = ouvert; fermer(); select.focus(); } }, true);
  // recherche en cours : le clavier du téléphone redimensionne ou fait défiler la page, la liste suit au lieu de se fermer
  const suivre = () => { if (ouvert && ouvert.flottant.contains(document.activeElement)) ouvert.positionner(); else fermer(); };
  addEventListener('resize', suivre);
  // en capture pour voir le défilement d'un conteneur (la fenêtre de dépôt défile) ; celui de la liste elle-même ne la ferme pas
  addEventListener('scroll', ev => { if (ouvert && ouvert.flottant.contains(ev.target)) return; suivre(); }, true);

  // rechercher : ajoute un champ de recherche en tête de la liste, comme dans la gestion
  window.ameliorerSelect = function ameliorerSelect(select, rechercher) {
    if (!select || select.dataset.ameliore) return;
    select.dataset.ameliore = '1';
    const enveloppe = document.createElement('span');
    enveloppe.className = 'liste-enveloppe';
    select.parentNode.insertBefore(enveloppe, select);
    enveloppe.appendChild(select);
    const flottant = document.createElement('div');
    flottant.className = 'liste-flottante';
    flottant.hidden = true;
    const zone = document.createElement('div');
    zone.className = 'liste-options';
    zone.setAttribute('role', 'listbox');
    // sans accents ni majuscules ; Entrée prend le premier résultat
    const simple = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    let champ = null;
    if (rechercher) {
      champ = Object.assign(document.createElement('input'), { type: 'text', className: 'liste-recherche-champ', placeholder: 'Rechercher…', autocomplete: 'off' });
      champ.setAttribute('aria-label', 'Rechercher dans la liste');
      champ.addEventListener('input', () => { rendre(); positionner(); });
      champ.addEventListener('keydown', ev => {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        const premier = zone.querySelector('[data-valeur]:not(.desactivee)');
        if (premier) { premier.dispatchEvent(new MouseEvent('mousedown')); select.focus(); }
      });
      // sur la liste et pas seulement le champ : sa zone d'options, qui défile, prend aussi le focus
      flottant.addEventListener('focusout', () => setTimeout(() => { if (ouvert && ouvert.select === select && !flottant.contains(document.activeElement) && document.activeElement !== select) fermer(); }, 120));
      const tete = document.createElement('div');
      tete.className = 'liste-recherche';
      tete.append(champ);
      flottant.append(tete);
    }
    flottant.appendChild(zone);

    function rendre() {
      const cherche = simple(champ ? champ.value.trim() : '');
      zone.replaceChildren(...Array.from(select.options).filter(o => simple(o.textContent).includes(cherche)).map(o => {
        const d = document.createElement('div');
        d.className = `liste-option${o.value === select.value ? ' selectionnee' : ''}${o.disabled ? ' desactivee' : ''}`;
        d.dataset.valeur = o.value;
        d.setAttribute('role', 'option');
        d.setAttribute('aria-selected', String(o.value === select.value));
        d.textContent = o.textContent;
        d.addEventListener('mousedown', ev => {
          ev.preventDefault(); ev.stopPropagation();
          if (o.disabled) return;
          if (select.value !== o.value) { select.value = o.value; select.dispatchEvent(new Event('change', { bubbles: true })); }
          fermer();
        });
        return d;
      }));
      if (champ && !zone.children.length) zone.append(Object.assign(document.createElement('p'), { className: 'liste-vide', textContent: 'Aucun résultat.' }));
    }
    function positionner() {
      const r = select.getBoundingClientRect();
      const visible = document.documentElement.clientWidth, largeur = Math.round(r.width);
      let gauche = Math.round(r.left);
      if (gauche + largeur > visible - 8) gauche = Math.round(r.right) - largeur;
      flottant.style.left = Math.max(8, Math.min(gauche, visible - largeur - 8)) + 'px';
      flottant.style.width = largeur + 'px';
      // hauteur mesurée (liste affichée, largeur posée) ; près du bas elle s'ouvre vers le haut, et se réduit à la place libre
      flottant.style.maxHeight = '';
      const hauteur = flottant.offsetHeight, dessous = innerHeight - r.bottom - 14, dessus = r.top - 14;
      const enHaut = hauteur > dessous && dessus > dessous, h = Math.min(hauteur, enHaut ? dessus : dessous);
      flottant.style.maxHeight = h + 'px';
      flottant.style.top = Math.round(enHaut ? r.top - h - 6 : r.bottom + 6) + 'px';
    }
    function ouvrir() {
      if (select.disabled) return;
      fermer();
      if (champ) champ.value = '';
      (select.closest('dialog[open]') || document.body).appendChild(flottant);
      rendre();
      flottant.hidden = false;
      positionner();
      enveloppe.classList.add('ouvert');
      ouvert = { select, flottant, enveloppe, positionner };
      if (champ) champ.focus({ preventScroll: true });
    }
    select.addEventListener('mousedown', ev => {
      ev.preventDefault();
      select.focus();
      if (ouvert && ouvert.select === select) fermer(); else ouvrir();
    });
    select.addEventListener('blur', () => { setTimeout(() => { if (ouvert && ouvert.select === select && !flottant.contains(document.activeElement)) fermer(); }, 120); });
    // au clavier, le select natif reste responsable du choix et de son annonce (comme dans la gestion)
    select.addEventListener('keydown', ev => { if (ouvert && ouvert.select === select && ev.key !== 'Escape') fermer(); });
  };
})();
