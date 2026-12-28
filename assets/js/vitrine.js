/* VITRINE — fiche « Découvrir » d'un service, et photo qui suit la liste des services. Les cartes, les photos et les postes ouverts sont
   déjà dans le HTML (rendus par le serveur, server/src/entreprise/routes/accueil-public.ts) : ce script n'ajoute rien à la page. Tout
   texte arrive par textContent. Chaque style place à sa façon les quatre parties de la fiche (visuel, titre, corps, pied). */
(() => {
  const el = (tag, classe, texte) => { const n = document.createElement(tag); if (classe) n.className = classe; if (texte !== undefined) n.textContent = texte; return n; };

  const etiquettes = liste => {
    const p = el('p', 'etiquettes');
    liste.forEach(t => { const n = el('span', 'etiquette', t.nom); if (/^#[0-9a-f]{6}$/i.test(t.couleur)) n.style.setProperty('--etiquette', t.couleur); p.append(n); });
    return p;
  };

  // la fiche et son contenu, sans aucun comportement : l'aperçu de la gestion (gestion/vitrine.html) montre exactement la même
  window.creerFicheService = () => {
    const dialogue = el('dialog', 'fiche-service fiche');
    dialogue.setAttribute('aria-labelledby', 'fiche-service-titre');
    const visuel = el('div', 'fiche__visuel'), tete = el('div', 'fiche__tete'), corps = el('div', 'fiche__corps'), pied = el('div', 'fiche__pied');
    const titre = el('h2'); titre.id = 'fiche-service-titre';
    const bouton = (classe, texte) => { const b = el('button', classe, texte); b.type = 'button'; return b; };
    const croix = bouton('fermer'); croix.setAttribute('aria-label', 'Fermer');
    croix.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    const devis = bouton('btn btn--accent', 'Demander un devis');   // module « demandes » : la page l'enlève s'il est éteint
    const img = el('img'); img.alt = '';
    visuel.append(img); tete.append(titre, croix); pied.append(devis, bouton('btn btn--ligne', 'Fermer'));
    dialogue.append(visuel, tete, corps, pied);
    const remplir = s => {
      titre.textContent = s.nom;
      const src = s.urlPhoto || '/assets/logo.png';
      if (img.getAttribute('src') !== src) img.src = src;
      visuel.classList.toggle('fiche__visuel--logo', !s.urlPhoto);
      const texte = el('div'), presentation = s.description || s.resume;
      if (s.etiquettes.length) texte.append(etiquettes(s.etiquettes));
      if (presentation) texte.append(el('p', 'fiche__texte', presentation));
      corps.replaceChildren(texte);
      if (s.inclus.length) {
        const bloc = el('div'), ul = el('ul', 'fiche__inclus');
        ul.append(...s.inclus.map(p => el('li', '', p))); bloc.append(el('h3', '', 'Ce qui est inclus'), ul); corps.append(bloc);
      }
    };
    return { dialogue, corps, devis, remplir };
  };

  const donnees = document.getElementById('vitrine-services');
  if (!donnees) return;
  let services;
  try { services = JSON.parse(donnees.textContent); } catch { return; }

  // couleur d'une étiquette : posée par script (un attribut style en ligne est refusé par la CSP) ; seul le point de couleur change
  document.querySelectorAll('.etiquette[data-couleur]').forEach(n => n.style.setProperty('--etiquette', n.dataset.couleur));

  // ligne survolée ou au clavier : sa photo s'affiche (Enseigne : .vue, Nuit : .vitre) ; au doigt, rien ne bouge avant d'avoir choisi
  const cartes = [...document.querySelectorAll('.carte--service')], vues = [...document.querySelectorAll('.vue')], vitres = [...document.querySelectorAll('.vitre[data-service]')];
  const tailles = vitres[0]?.querySelector('img[sizes]')?.sizes;   // celles de la vitre allumée à l'arrivée
  const choisir = i => {
    cartes.forEach((c, k) => c.classList.toggle('actif', k === i));
    vues.forEach((v, k) => v.classList.toggle('actif', k === i));
    if (vitres.some(v => Number(v.dataset.service) === i)) vitres.forEach(v => {
      const allumee = v.classList.toggle('actif', Number(v.dataset.service) === i);
      if (allumee && tailles) v.querySelectorAll('img[sizes]').forEach(img => { if (img.sizes !== tailles) img.sizes = tailles; });   // grande photo, pour rester nette
    });
  };
  for (const type of ['pointerover', 'focusin']) document.addEventListener(type, e => {
    const n = e.target.closest?.('.carte--service, .vitre[data-service]');
    if (n && (type === 'focusin' || e.pointerType === 'mouse')) choisir(n.dataset.service ? Number(n.dataset.service) : cartes.indexOf(n));
  });

  // Enseigne : une vue découpée n'est pas chargée par loading="lazy" ; toutes le sont quand le cadre arrive à l'écran (caché sur petit écran : jamais)
  const cadre = document.getElementById('services-cadre');
  if (cadre && vues.length) new IntersectionObserver(([e], vigie) => {
    if (!e.isIntersecting) return;
    cadre.querySelectorAll('img[loading]').forEach(img => { img.loading = 'eager'; });
    vigie.disconnect();
  }, { rootMargin: '0px 0px -25% 0px' }).observe(cadre);

  // fiche : <dialog> natif (focus piégé, Échap, fond inerte) ; le focus revient au bouton qui l'a ouverte
  const { dialogue, corps, devis, remplir } = window.creerFicheService();
  // module « demandes » allumé (le menu porte le même bouton) : la fiche se ferme et la demande s'ouvre, service déjà choisi (demandes-depot.js)
  if (document.querySelector('#menu [data-ouvrir-demande]')) devis.dataset.ouvrirDemande = 'devis'; else devis.remove();
  document.body.append(dialogue);
  let declencheur = null;
  dialogue.addEventListener('click', e => { if (e.target === dialogue) dialogue.close(); });   // clic sur le fond
  dialogue.querySelectorAll('button').forEach(b => b.addEventListener('click', () => dialogue.close()));
  dialogue.addEventListener('close', () => declencheur?.focus());
  dialogue.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); dialogue.close(); } });   // preventDefault : sinon le SDK du jeu ferme aussi la tablette (guide FBFA, B5)
  function ouvrir(s, depuis) {
    declencheur = depuis;
    devis.dataset.prestation = s.nom;
    remplir(s);
    dialogue.showModal(); corps.scrollTop = 0;
  }
  document.querySelectorAll('[data-service]').forEach(b => b.addEventListener('click', () => ouvrir(services[Number(b.dataset.service)], b)));
})();
