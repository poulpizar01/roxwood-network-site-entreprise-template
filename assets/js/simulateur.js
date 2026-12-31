/* VITRINE — simulateur de tarifs (module « simulateur ») : calcul du prix. La section est écrite par le serveur
   (server/src/entreprise/simulateur.ts), prix compris (data-prix par catégorie, data-tarif par option) ; rien n'est envoyé ni gardé. */
(() => {
  const categorie = document.getElementById('sim-categorie');
  if (!categorie) return;   // module éteint
  const sim = categorie.closest('.sim'), $ = id => document.getElementById(id);
  const familles = [...sim.querySelectorAll('.sim__famille')], extras = $('sim-extras');
  const dollars = n => `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0$`;

  function calculer() {
    const prix = categorie.selectedOptions[0].dataset.prix.split(' ').map(Number), lignes = [];
    sim.querySelectorAll('[data-tarif]').forEach(p => { p.textContent = dollars(prix[p.dataset.tarif]); });
    const nbExtras = Number(extras.textContent);
    familles.forEach(f => {
      const choisies = [...f.querySelectorAll('[aria-pressed="true"]')].map(o => [o.querySelector('span').textContent, prix[o.querySelector('[data-tarif]').dataset.tarif]]);
      let nombre = choisies.length;
      if (nbExtras && f.contains(extras)) { nombre = nbExtras; choisies.push([`Extras × ${nbExtras}`, nbExtras * prix[f.querySelector('[data-tarif]').dataset.tarif]]); }
      f.querySelector('small').textContent = nombre ? `${nombre}\u00a0choisi${nombre > 1 ? 's' : ''}, ${dollars(choisies.reduce((t, l) => t + l[1], 0))}` : '';
      lignes.push(...choisies);
    });
    const total = dollars(lignes.reduce((t, l) => t + l[1], 0));
    $('sim-total').textContent = total;
    sim.querySelector('.sim__barre b').textContent = total;
    $('sim-effacer').hidden = !lignes.length;
    $('sim-lignes').replaceChildren(...(lignes.length ? lignes : [['Aucune option choisie pour le moment.']]).map(([nom, montant]) => {
      const li = document.createElement('li');
      li.append(nom);
      if (montant !== undefined) li.append(Object.assign(document.createElement('b'), { textContent: dollars(montant) }));
      return li;
    }));
  }
  function regler(n) {
    extras.textContent = n;
    sim.querySelector('[data-extra="-1"]').disabled = n <= 0;
    sim.querySelector('[data-extra="1"]').disabled = n >= 99;
  }

  sim.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('.sim__option')) b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
    else if (b.dataset.extra) regler(Number(extras.textContent) + Number(b.dataset.extra));
    else if (b.id === 'sim-effacer') {
      sim.querySelectorAll('[aria-pressed="true"]').forEach(o => o.setAttribute('aria-pressed', 'false'));
      regler(0);
      $('sim-recap').focus({ preventScroll: true });   // le bouton disparaît : le focus reste dans l'estimation
    } else if (b.hasAttribute('aria-expanded')) {
      // une seule famille ouverte ; celle du dessus qui se ferme ne doit pas emporter hors de l'écran le titre qu'on vient de toucher
      const avant = b.getBoundingClientRect().top, ouvrir = b.getAttribute('aria-expanded') !== 'true';
      familles.forEach(f => {
        const titre = f.querySelector('[aria-expanded]'), ouverte = ouvrir && titre === b;
        titre.setAttribute('aria-expanded', String(ouverte));
        f.querySelector('.sim__options').hidden = !ouverte;
      });
      scrollBy({ top: b.getBoundingClientRect().top - avant, behavior: 'instant' });
      return;
    } else return;
    calculer();
  });
  categorie.addEventListener('change', calculer);
  if (typeof ameliorerSelect === 'function') ameliorerSelect(categorie, true);
  calculer();   // page rechargée : le navigateur peut avoir gardé la catégorie
})();
