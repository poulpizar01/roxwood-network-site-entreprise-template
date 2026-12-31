/* VITRINE (module « annonces ») — catalogue et page d'une annonce. Le serveur écrit tout ; ici : un filtre changé redemande la page à
   sa nouvelle adresse et n'en remplace que le catalogue (l'adresse reste partageable, le retour en arrière retrouve les filtres). */
(() => {
  const catalogue = document.getElementById('an-catalogue');
  const garder = cle => { try { if (cle === undefined) return sessionStorage.getItem('annonces.filtres'); sessionStorage.setItem('annonces.filtres', cle); } catch { /* stockage refusé : le retour mène au catalogue entier */ } };
  let demande = null;
  // filtres dépliés sur téléphone : l'état tient à la page, le catalogue étant redessiné à chaque filtre
  const plier = ouvert => { if (ouvert !== undefined) catalogue.classList.toggle('an-ouvert', ouvert); catalogue.querySelector('[data-plier]')?.setAttribute('aria-expanded', String(catalogue.classList.contains('an-ouvert'))); };
  const habiller = () => { catalogue.querySelectorAll('select').forEach(s => window.ameliorerSelect?.(s)); plier(); garder(location.search); };
  async function charger(params, focus) {
    demande?.abort();
    const ici = demande = new AbortController(), adresse = `${location.pathname}${params.size ? `?${params}` : ''}`;
    try {
      const r = await fetch(adresse, { signal: ici.signal });
      if (!r.ok) throw new Error();
      const neuf = new DOMParser().parseFromString(await r.text(), 'text/html').getElementById('an-catalogue');
      document.querySelectorAll('.liste-flottante').forEach(l => l.remove());   // listes des filtres remplacés
      catalogue.replaceChildren(...neuf.childNodes);
      history.replaceState(null, '', adresse); habiller();
      document.getElementById('an-annonce').textContent = document.getElementById('an-compte')?.textContent || '';
      (focus && catalogue.querySelector(focus) || catalogue.querySelector('[data-filtre]'))?.focus({ preventScroll: true });
    } catch { if (!ici.signal.aborted) location.href = adresse; }   // réseau ou serveur en défaut : la page entière dira quoi
  }
  if (catalogue) {
    habiller();
    // un filtre remet à la première page
    const changer = (nom, v, focus) => { const p = new URLSearchParams(location.search); p.delete('page'); if (v) p.set(nom, v); else p.delete(nom); charger(p, focus); };
    catalogue.addEventListener('change', e => { const s = e.target.closest('select[data-filtre]'); if (s) changer(s.dataset.filtre, s.value, `[data-filtre="${s.dataset.filtre}"]`); });
    catalogue.addEventListener('click', e => {
      const b = e.target.closest('button[data-filtre]');
      if (b) changer(b.dataset.filtre, 'bascule' in b.dataset && b.getAttribute('aria-pressed') === 'true' ? '' : b.value, `[data-filtre="${b.dataset.filtre}"][value="${b.value}"]`);
      else if (e.target.closest('[data-plier]')) plier(!catalogue.classList.contains('an-ouvert'));
      else if (e.target.closest('[data-vider]')) charger(new URLSearchParams());
    });
  }

  // page d'une annonce
  const retour = document.querySelector('[data-retour]'), filtres = retour && garder();
  if (filtres) retour.href += filtres;
  const grande = document.querySelector('[data-agrandir] img'), vues = [...document.querySelectorAll('[data-vue]')];
  let vue = 0;
  function montrer(i) {
    vue = (i + vues.length) % vues.length;
    grande.src = vues[vue].dataset.vue;
    vues.forEach((x, n) => x.setAttribute('aria-pressed', String(n === vue)));
  }
  vues.forEach((b, i) => b.addEventListener('click', () => montrer(i)));

  // photo en grand : <dialog> natif (focus piégé, rendu au bouton à la fermeture)
  if (grande) {
    const d = document.createElement('dialog'), titre = grande.alt, dessin = t => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${t}"/></svg>`;
    d.className = 'an-visionneuse'; d.setAttribute('aria-label', 'Photo en grand');
    d.innerHTML = `<img alt=""><p aria-live="polite"></p><button type="button" class="fermer" aria-label="Fermer">${dessin('M6 6l12 12M18 6L6 18')}</button>${vues.length > 1 ? `<button type="button" data-pas="-1" aria-label="Photo précédente">${dessin('M15 5l-7 7 7 7')}</button><button type="button" data-pas="1" aria-label="Photo suivante">${dessin('M9 5l7 7-7 7')}</button>` : ''}`;
    const [image, compte] = d.children;
    const afficher = () => { image.src = grande.src; image.alt = titre; compte.textContent = vues.length > 1 ? `Photo ${vue + 1} sur ${vues.length}` : ''; };
    const avancer = pas => { if (vues.length > 1) { montrer(vue + pas); afficher(); } };
    document.body.append(d);
    grande.parentNode.addEventListener('click', () => { afficher(); d.showModal(); });
    d.addEventListener('click', e => { const pas = e.target.closest('[data-pas]'); if (pas) avancer(Number(pas.dataset.pas)); else d.close(); });   // croix, photo ou fond
    d.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); d.close(); }   // preventDefault : sinon le SDK du jeu ferme aussi la tablette (guide FBFA, B5)
      else if (e.key === 'ArrowLeft') avancer(-1); else if (e.key === 'ArrowRight') avancer(1);
    });
  }
  document.querySelector('[data-copier]')?.addEventListener('click', async e => {
    const b = e.currentTarget, adresse = location.href.split('#')[0];
    const etat = document.querySelector('.an-copie');
    etat.textContent = '';   // vidée d'abord : un second clic est annoncé lui aussi
    let fait = false;
    try { await navigator.clipboard.writeText(adresse); fait = true; } catch {   // presse-papiers refusé dans le navigateur du jeu
      const t = Object.assign(document.createElement('textarea'), { value: adresse }); t.style.cssText = 'position:fixed;opacity:0';
      document.body.append(t); t.select(); try { fait = document.execCommand('copy'); } catch { /* rien de plus à tenter */ } t.remove(); b.focus();
    }
    etat.textContent = fait ? 'Lien copié.' : `Copie impossible ici. Sélectionnez puis copiez cette adresse : ${adresse}`;
  });
})();
