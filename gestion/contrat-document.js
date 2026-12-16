/* GESTION — affichage d'un contrat ou d'un avenant : les pages du site (images) et les textes variables réécrits par-dessus,
   aux zones décrites par le modèle de document (server/src/entreprise/contrats-travail-documents.ts, coordonnées en points
   d'une page A4). Sert à l'éditeur, à la lecture (rh.html) et à la page de signature (contrat-signature.html). */
'use strict';
window.contratDocument = (() => {
  const L = 595, H = 842;
  const esc = t => socle.esc(t ?? '');
  const tient = (c, v) => !c || (c.vaut === undefined ? !!v[c.champ] : v[c.champ] === c.vaut);
  const champsDe = m => m.sections.flatMap(s => s.champs.flat());
  const jourFr = iso => (/^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(0, 10).split('-').reverse().join('/') : iso || '');
  const minuscule = t => (t ? t[0].toLocaleLowerCase('fr') + t.slice(1) : t);
  const avecDe = t => (t ? (/^[aeiouyàâéèêëîïôùûh]/i.test(t) ? 'd’' : 'de ') + minuscule(t) : t);

  // valeur d'un champ telle qu'elle s'écrit dans le document : nom du grade, date à la française
  function lisible(m, cle, valeurs, grades) {
    const v = valeurs[cle] || '';
    const champ = champsDe(m).find(c => c.cle === cle);
    if (champ?.saisie === 'grade') return grades[v] || v;
    return champ?.saisie === 'date' || cle === 'fait' ? jourFr(v) : v;
  }
  // le gabarit vient du site, les valeurs d'un utilisateur : le balisage se lit dans le gabarit seul, les valeurs après
  function remplir(m, texte, valeurs, grades, vide) {
    return esc(texte).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/__(.+?)__/g, '<u>$1</u>').replace(/\{(\w+)(?:\|(\w+))?\}/g, (_t, cle, filtre) => {
      let v = lisible(m, cle, valeurs, grades);
      if (!v) return vide;
      if (filtre === 'min') v = minuscule(v);
      if (filtre === 'de') v = avecDe(v);
      return esc(v);
    });
  }
  const resume = (m, valeurs, grades) => {
    const r = m.resume.find(x => tient(x.si, valeurs));
    return r ? remplir(m, r.texte, valeurs, grades, '…') : '';
  };

  const polices = new Set();
  function chargerPolices(m) {
    for (const { nom, fichier, poids = '400' } of m.polices || []) {
      const cle = `${nom} ${poids}`;
      if (polices.has(cle)) continue;
      polices.add(cle);
      document.fonts.add(new FontFace(nom, `url("/assets/fonts/${encodeURIComponent(fichier)}")`, { weight: poids }));
    }
  }
  const famille = z => (z.police ? `"${z.police}", serif` : 'inherit');

  // Pose les pages dans `conteneur`. edition : les zones sont des boutons dorés qui mènent à leur champ (surZone).
  // Renvoie rendre(valeurs, grades, etat) et aller(cle), qui amène la zone d'un champ à l'écran.
  function creer(conteneur, m, { urlPage, urlPiece, edition = false, libelles = {}, surZone } = {}) {
    chargerPolices(m);
    const balise = edition ? 'button type="button"' : 'div';
    conteneur.innerHTML = Array.from({ length: m.pages }, (_p, i) => `<div class="contrat-page">
      <img src="${esc(urlPage(i + 1))}" alt="Page ${i + 1} sur ${m.pages}" loading="lazy">
      ${m.zones.map((z, j) => (z.page === i + 1 ? `<${balise} class="contrat-zone${z.multiligne ? ' multiligne' : ''}${z.signature ? ' signature' : ''}" data-z="${j}"></${edition ? 'button' : 'div'}>` : '')).join('')}
    </div>
    <div class="contrat-page-outils"><button type="button" class="btn btn-petit btn-fantome contrat-agrandir">Agrandir la page ${i + 1}</button></div>`).join('');
    const zones = [...conteneur.querySelectorAll('.contrat-zone')];
    let dernier = null;

    function rendre(valeurs, grades, etat = {}) {
      dernier = [valeurs, grades, etat];
      const manquants = etat.manquants || [];
      const vide = edition ? '<i>à remplir</i>' : '';
      for (const el of zones) {
        const z = m.zones[el.dataset.z], page = el.parentElement;
        const unite = page.clientWidth / L;   // un point de la page, en pixels : pas d'unité cqw, inconnue du navigateur en jeu
        // l'employé n'a pas encore signé : l'éditeur montre où il signera
        const attente = z.signature === 'employe' && valeurs.modeSig !== 'main' && !valeurs.sig;
        const visible = attente ? edition && !z.si : tient(z.si, valeurs);
        el.classList.toggle('cache', !visible);
        if (!visible) continue;
        const st = el.style;
        st.top = `${z.y / H * 100}%`;
        if (z.d !== undefined) st.right = `${z.d / L * 100}%`; else st.left = `${z.x / L * 100}%`;
        if (z.w) st.width = `${z.w / L * 100}%`;
        if (z.h) st.height = `${z.h / H * 100}%`;
        st.fontSize = `${(attente ? 14 : z.s) * unite}px`;
        st.fontFamily = attente ? '' : famille(z);
        st.fontWeight = z.gras && !attente ? '700' : '400';
        st.color = z.gris ? '#595959' : '';
        st.textAlign = z.centre ? 'center' : '';
        st.lineHeight = z.interligne || '';   // texte qui revient à la ligne : l'interligne du document
        el.classList.toggle('attente', attente);
        if (z.photo) {
          const src = etat.piece ?? urlPiece;
          el.innerHTML = src ? `<img src="${esc(src)}" alt="Pièce d’identité">` : vide;
        } else {
          const html = attente ? 'L’employé signera ici<br>depuis son lien Discord' : remplir(m, z.texte, valeurs, grades, vide);
          el.innerHTML = z.signature ? `<span>${html}</span>` : html;
        }
        if (edition) {
          el.setAttribute('aria-label', `Modifier : ${libelles[z.champs[0]] || z.champs[0]}`);
          el.classList.toggle('manque', !attente && z.champs.some(c => manquants.includes(c)));
          el.classList.toggle('active', z.champs.includes(etat.actif));
        }
        // un texte d'une seule ligne (un long nom) garde sa place : jusqu'à sa zone, sinon à 40 points du bord de la page
        if (!z.signature && !z.multiligne && !z.photo) {
          const place = (z.w || L - (z.d ?? z.x) - 40) * unite;
          if (el.scrollWidth > place + 1) st.fontSize = `${z.s * unite * place / el.scrollWidth}px`;
        }
        // une signature trop large pour sa zone rétrécit au lieu d'être coupée
        if (z.signature && !attente && el.firstChild?.offsetWidth) {
          const ratio = Math.min(1, el.clientWidth * 0.94 / el.firstChild.offsetWidth);
          if (ratio < 1) st.fontSize = `${z.s * unite * ratio}px`;
        }
      }
    }
    const redessiner = () => { if (dernier && conteneur.isConnected) rendre(...dernier); };
    let largeur = 0;
    new ResizeObserver(() => { if (conteneur.clientWidth !== largeur) { largeur = conteneur.clientWidth; redessiner(); } }).observe(conteneur);
    document.fonts.ready.then(redessiner);
    Promise.all((m.polices || []).map(p => document.fonts.load(`${p.poids?.split(' ')[0] || 400} 20px "${p.nom}"`))).then(redessiner).catch(() => {});

    // La page en grand : le même élément passe dans une fenêtre, ses textes se recalculent à la nouvelle largeur.
    function agrandir(page, bouton) {
      const d = document.createElement('dialog'), repere = document.createComment('');
      d.className = 'contrat-grand';
      d.setAttribute('aria-label', `${bouton.textContent.replace('Agrandir la', 'La')} en grand`);
      d.innerHTML = '<button type="button" class="btn btn-or">Fermer</button>';
      page.replaceWith(repere);
      d.append(page);
      page.inert = true;
      document.body.append(d);
      d.querySelector('button').onclick = () => d.close();
      // les fenêtres de la gestion écoutent le clavier sur le document : Échap fermerait aussi l'éditeur derrière
      d.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); d.close(); } });
      d.addEventListener('close', () => { document.documentElement.style.overflow = ''; page.inert = false; repere.replaceWith(page); d.remove(); bouton.focus(); redessiner(); });
      document.documentElement.style.overflow = 'hidden';   // une seule barre : celle de la page en grand
      d.showModal();
      redessiner();
    }
    conteneur.onclick = e => {
      const bouton = e.target.closest('.contrat-agrandir');
      if (bouton) { agrandir(bouton.parentElement.previousElementSibling, bouton); return; }
      if (edition) { const el = e.target.closest('.contrat-zone'); if (el) surZone?.(m.zones[el.dataset.z]); return; }
      const page = e.target.closest('.contrat-page');   // hors édition, toucher la page l'agrandit aussi
      if (page) agrandir(page, page.nextElementSibling.firstElementChild);
    };
    return {
      rendre,
      aller(cle) {
        const el = zones.find(z => !z.classList.contains('cache') && m.zones[z.dataset.z].champs.includes(cle));
        if (!el) return;
        const p = conteneur.getBoundingClientRect(), r = el.getBoundingClientRect();
        if (p.height && (r.top < p.top + 20 || r.bottom > p.bottom - 20)) conteneur.scrollTop += r.top - p.top - p.height / 3;
      },
    };
  }
  return { creer, resume, champsDe, tient, jourFr };
})();
