/* VITRINE — fiche « Découvrir » d'un service, et photo qui suit la liste des services. Les cartes, les photos et les postes ouverts sont
   déjà dans le HTML (rendus par le serveur, server/src/entreprise/routes/accueil-public.ts) : ce script n'ajoute rien à la page. Tout
   texte arrive par textContent. Chaque style place à sa façon les quatre parties de la fiche (visuel, titre, corps, pied). */
(() => {
  const donnees = document.getElementById('vitrine-services');
  if (!donnees) return;
  let services;
  try { services = JSON.parse(donnees.textContent); } catch { return; }
  const el = (tag, classe, texte) => { const n = document.createElement(tag); if (classe) n.className = classe; if (texte !== undefined) n.textContent = texte; return n; };

  // couleur d'une étiquette : posée par script (un attribut style en ligne est refusé par la CSP) ; seul le point de couleur change
  document.querySelectorAll('.etiquette[data-couleur]').forEach(n => n.style.setProperty('--etiquette', n.dataset.couleur));
  const etiquettes = liste => {
    const p = el('p', 'etiquettes');
    liste.forEach(t => { const n = el('span', 'etiquette', t.nom); if (/^#[0-9a-f]{6}$/i.test(t.couleur)) n.style.setProperty('--etiquette', t.couleur); p.append(n); });
    return p;
  };

  // ligne survolée ou au clavier : sa photo s'affiche (Enseigne : .vue, Nuit : .vitre) ; au doigt, rien ne bouge avant d'avoir choisi
  const cartes = [...document.querySelectorAll('.carte--service')], vues = [...document.querySelectorAll('.vue')], vitres = [...document.querySelectorAll('.vitre[data-service]')];
  const choisir = i => {
    cartes.forEach((c, k) => c.classList.toggle('actif', k === i));
    vues.forEach((v, k) => v.classList.toggle('actif', k === i));
    if (vitres.some(v => Number(v.dataset.service) === i)) vitres.forEach(v => v.classList.toggle('actif', Number(v.dataset.service) === i));
  };
  for (const type of ['pointerover', 'focusin']) document.addEventListener(type, e => {
    const n = e.target.closest?.('.carte--service, .vitre[data-service]');
    if (n && (type === 'focusin' || e.pointerType === 'mouse')) choisir(n.dataset.service ? Number(n.dataset.service) : cartes.indexOf(n));
  });

  // fiche : <dialog> natif (focus piégé, Échap, fond inerte) ; le focus revient au bouton qui l'a ouverte
  const dialogue = el('dialog', 'fiche-service fiche');
  dialogue.setAttribute('aria-labelledby', 'fiche-service-titre');
  const visuel = el('div', 'fiche__visuel'), tete = el('div', 'fiche__tete'), corps = el('div', 'fiche__corps'), pied = el('div', 'fiche__pied');
  const titre = el('h2'); titre.id = 'fiche-service-titre';
  const bouton = (classe, texte) => { const b = el('button', classe, texte); b.type = 'button'; b.addEventListener('click', () => dialogue.close()); return b; };
  const croix = bouton('fermer'); croix.setAttribute('aria-label', 'Fermer');
  croix.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  tete.append(titre, croix);
  // module « demandes » allumé (le menu porte le même bouton) : la fiche se ferme et la demande s'ouvre, service déjà choisi (demandes-depot.js)
  const devis = document.querySelector('#menu [data-ouvrir-demande]') ? bouton('btn btn--accent', 'Demander un devis') : null;
  if (devis) { devis.dataset.ouvrirDemande = 'devis'; pied.append(devis); }
  pied.append(bouton('btn btn--ligne', 'Fermer'));
  dialogue.append(visuel, tete, corps, pied);
  document.body.append(dialogue);
  let declencheur = null;
  dialogue.addEventListener('click', e => { if (e.target === dialogue) dialogue.close(); });   // clic sur le fond
  dialogue.addEventListener('close', () => declencheur?.focus());
  dialogue.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); dialogue.close(); } });   // preventDefault : sinon le SDK du jeu ferme aussi la tablette (guide FBFA, B5)
  function ouvrir(s, depuis) {
    declencheur = depuis;
    titre.textContent = s.nom;
    if (devis) devis.dataset.prestation = s.nom;
    const img = el('img'); img.src = s.urlPhoto || '/assets/logo.png'; img.alt = '';
    visuel.classList.toggle('fiche__visuel--logo', !s.urlPhoto); visuel.replaceChildren(img);
    const texte = el('div'), presentation = s.description || s.resume;
    if (s.etiquettes.length) texte.append(etiquettes(s.etiquettes));
    if (presentation) texte.append(el('p', 'fiche__texte', presentation));
    corps.replaceChildren(texte);
    if (s.inclus.length) {
      const bloc = el('div'), ul = el('ul', 'fiche__inclus');
      ul.append(...s.inclus.map(p => el('li', '', p))); bloc.append(el('h3', '', 'Ce qui est inclus'), ul); corps.append(bloc);
    }
    dialogue.showModal(); corps.scrollTop = 0;
  }
  document.querySelectorAll('[data-service]').forEach(b => b.addEventListener('click', () => ouvrir(services[Number(b.dataset.service)], b)));
})();
