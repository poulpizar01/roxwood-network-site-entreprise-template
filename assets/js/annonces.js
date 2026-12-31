/* VITRINE (module « annonces ») — catalogue et page d'une annonce. Le serveur écrit tout ; ici : un filtre changé redemande la page à
   sa nouvelle adresse et n'en remplace que le catalogue (l'adresse reste partageable, le retour en arrière retrouve les filtres). */
(() => {
  const catalogue = document.getElementById('an-catalogue');
  const garder = cle => { try { if (cle === undefined) return sessionStorage.getItem('annonces.filtres'); sessionStorage.setItem('annonces.filtres', cle); } catch { /* stockage refusé : le retour mène au catalogue entier */ } };
  let demande = null;
  const habiller = () => { catalogue.querySelectorAll('select').forEach(s => window.ameliorerSelect?.(s)); garder(location.search); };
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
      else if (e.target.closest('[data-vider]')) charger(new URLSearchParams());
    });
  }

  // page d'une annonce
  const retour = document.querySelector('[data-retour]'), filtres = retour && garder();
  if (filtres) retour.href += filtres;
  document.querySelector('.an-vues')?.addEventListener('click', e => {
    const b = e.target.closest('[data-vue]');
    if (!b) return;
    document.querySelector('#an-grande img').src = b.dataset.vue;
    document.querySelectorAll('[data-vue]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  });
  document.querySelector('[data-copier]')?.addEventListener('click', async e => {
    const b = e.currentTarget, adresse = location.href.split('#')[0];
    let fait = false;
    try { await navigator.clipboard.writeText(adresse); fait = true; } catch {   // presse-papiers refusé dans le navigateur du jeu
      const t = Object.assign(document.createElement('textarea'), { value: adresse }); t.style.cssText = 'position:fixed;opacity:0';
      document.body.append(t); t.select(); try { fait = document.execCommand('copy'); } catch { /* rien de plus à tenter */ } t.remove(); b.focus();
    }
    b.textContent = fait ? 'Lien copié' : 'Copie impossible ici'; setTimeout(() => { b.textContent = 'Copier le lien'; }, 2500);
  });
})();
