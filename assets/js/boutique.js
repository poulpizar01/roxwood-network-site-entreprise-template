/* VITRINE (module « boutique ») — catalogue, panier et passage de commande (boutique.html). Le panier est gardé dans
   l'onglet (sessionStorage) : il survit à l'aller-retour par Discord. La commande exige une connexion Discord
   (vérification légère du socle) ; au retour (?commande=1&discord=ok), la fenêtre se rouvre sur l'étape « Réception ».
   Le serveur relit prix et frais dans le catalogue : les montants affichés ici ne sont qu'un aperçu. */
(() => {
  const $ = s => document.querySelector(s);
  const esc = socle.esc;
  const MAX = 20;   // quantité maximale par article, revérifiée par le serveur
  const CLE = 'boutique.panier';
  let B = { ouverte: false, message: '', fraisLivraison: 0, livraisonOfferteDes: null, articles: [] };
  let categorie = 'Toutes', identite = null, envoyee = null;
  const panier = new Map((() => { try { return JSON.parse(sessionStorage.getItem(CLE) || '[]'); } catch { return []; } })());
  const garder = () => { try { sessionStorage.setItem(CLE, JSON.stringify([...panier])); } catch { /* navigation privée */ } };

  // montant : espace insécable des milliers, symbole collé par une insécable (jamais coupé sur deux lignes)
  const dollars = n => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} $`;
  const fleche = sens => `<svg class="fleche" viewBox="0 0 24 24" aria-hidden="true"><path d="${{ gauche: 'M15 6l-6 6 6 6', sortie: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5' }[sens]}"/></svg>`;
  const article = id => B.articles.find(a => a.id === id);
  // poids d'une unité en grammes (null : l'article n'en a pas), montré en kg comme le prix l'est en $
  const kg = g => `${(g / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 3 })}\u00a0kg`;
  // poids total du panier ; vide si aucun article n'a de poids, « au moins » s'il en manque un
  const poidsPanier = () => {
    const lignes = [...panier].map(([id, q]) => [article(id).poidsGrammes, q]);
    if (!lignes.some(([g]) => g > 0)) return '';
    return `${kg(lignes.reduce((t, [g, q]) => t + (g > 0 ? g * q : 0), 0))}${lignes.some(([g]) => !(g > 0)) ? ' au moins' : ''}`;
  };
  const sousTotal = () => [...panier].reduce((t, [id, q]) => t + article(id).prix * q, 0);
  const frais = () => (B.livraisonOfferteDes !== null && sousTotal() >= B.livraisonOfferteDes ? 0 : B.fraisLivraison);
  const texteFrais = () => (frais() ? dollars(frais()) : 'offerte');
  const nombre = () => [...panier.values()].reduce((a, b) => a + b, 0);
  const articles = n => `${n} article${n > 1 ? 's' : ''}`;
  const noteLivraison = () => (!B.fraisLivraison ? 'Retrait sur place ou livraison, toujours gratuits.'
    : `Retrait sur place gratuit. Livraison ${dollars(B.fraisLivraison)}${B.livraisonOfferteDes !== null ? `, offerte dès ${dollars(B.livraisonOfferteDes)}` : ''}.`);

  const quantite = (a, q) => `<div class="quantite" role="group" aria-label="Quantité de ${esc(a.nom)}">
    <button type="button" data-moins="${a.id}" aria-label="${q === 1 ? 'Retirer' : 'Un de moins'} : ${esc(a.nom)}">−</button>
    <output aria-live="polite">${q}</output>
    <button type="button" data-plus="${a.id}" aria-label="Un de plus : ${esc(a.nom)}"${q >= MAX ? ' disabled' : ''}>+</button></div>`;

  function produits() {
    const cats = ['Toutes', ...new Set(B.articles.map(a => a.categorie).filter(Boolean))];
    // filtres seulement s'il y a au moins deux catégories (un seul bouton ne filtre rien)
    $('#filtres').innerHTML = cats.length > 2 ? cats.map(c => `<button type="button" class="bq-filtre" data-cat="${esc(c)}" aria-pressed="${c === categorie}">${esc(c)}</button>`).join('') : '';
    const q = $('#recherche').value.trim().toLowerCase();
    const liste = B.articles.filter(a => (categorie === 'Toutes' || a.categorie === categorie) && (!q || `${a.nom} ${a.description}`.toLowerCase().includes(q)));
    $('#produits').removeAttribute('aria-busy');
    $('#produits').innerHTML = !B.articles.length ? '<p class="bq-vide">Aucun article en vente pour le moment. Revenez bientôt !</p>'
      : liste.length ? liste.map(a => {
        const n = panier.get(a.id);
        const action = !a.disponible ? '<span class="indispo">Indisponible</span>'
          : !B.ouverte ? ''
          : n ? quantite(a, n) : `<button type="button" class="btn btn--accent btn--petit" data-ajouter="${a.id}">Ajouter</button>`;
        return `<article class="produit${a.disponible ? '' : ' produit--indispo'}">
          <div class="produit__visuel">${a.photoMini ? `<img src="${esc(a.photoMini)}" alt="" loading="lazy">` : ''}${a.categorie ? `<span class="produit__cat">${esc(a.categorie)}</span>` : ''}</div>
          <div class="produit__corps"><h3>${esc(a.nom)}</h3><p>${esc(a.description)}</p>
          <div class="produit__pied"><span class="produit__prix"><span class="prix">${dollars(a.prix)}</span>${a.poidsGrammes > 0 ? `<span class="produit__poids">${kg(a.poidsGrammes)}</span>` : ''}</span>${action}</div></div></article>`;
      }).join('') : `<p class="bq-vide">Aucun article ne correspond à « ${esc(q)} ». <button type="button" class="lien" data-effacer>Effacer la recherche</button></p>`;
  }

  function contenuPanier(avecTete) {
    const n = nombre();
    const tete = avecTete ? `<div class="panier__tete"><h2 id="panier-titre">Panier</h2><span>${articles(n)}</span></div>` : '';
    if (!n) return `${tete}<div class="panier__vide"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1.2 11.1a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/></svg>Votre panier est vide.<br>Ajoutez un article pour commencer.</div>`;
    const lignes = [...panier].map(([id, q]) => {
      const a = article(id);
      return `<li class="panier__ligne"><b>${esc(a.nom)}</b><span class="prix">${dollars(a.prix * q)}</span>
        ${quantite(a, q)}<span class="panier__unite">L’unité\u00a0: ${dollars(a.prix)}${a.poidsGrammes > 0 ? ` · ${kg(a.poidsGrammes)}` : ''}</span></li>`;
    }).join('');
    const poids = poidsPanier();
    return `${tete}<ul class="panier__lignes">${lignes}</ul>
      <div class="panier__pied"><div class="panier__total"><span>Sous-total</span><span class="prix">${dollars(sousTotal())}</span></div>
      ${poids ? `<div class="panier__poids"><span>Poids total</span><span>${poids}</span></div>` : ''}
      <p class="panier__note">${noteLivraison()} À régler à la réception${B.facturation ? ', sur facture' : ''} : rien n’est débité maintenant.</p>
      <button type="button" class="btn btn--accent btn--grand" data-commander${B.ouverte ? '' : ' disabled'}>${B.ouverte ? 'Commander' : 'Boutique fermée'}</button></div>`;
  }

  function rendre() {
    produits();
    $('#panier-cote').innerHTML = contenuPanier(true);
    if ($('#fenetre-panier').open) $('#panier-fenetre').innerHTML = contenuPanier(false);
    const n = nombre();
    $('#bq-barre').hidden = !n;
    document.body.classList.toggle('avec-barre', n > 0);
    const poids = n ? poidsPanier() : '';
    $('#bq-barre-texte').textContent = `${articles(n)} · ${dollars(n ? sousTotal() : 0)}${poids ? ` · ${poids}` : ''}`;
    $('#bq-fermee').hidden = B.ouverte;
    $('#bq-fermee-message').textContent = B.message || 'Vous pouvez parcourir le catalogue en attendant.';
  }

  // ---- passage de commande ----
  const discordIco = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
  const ok = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const ETAPES = ['Reçue', 'En préparation', 'Prête', 'Terminée'];
  let dernierNom = '', dernierId = '';
  async function etape(e) {
    const c = $('#commande-contenu'), pied = $('#commande-pied');
    const i = { discord: 0, infos: 1, ok: 2 }[e];
    const frise = `<ol class="etapes" aria-label="Étapes de la commande">${['Connexion', 'Réception', 'Envoyée'].map((t, k) => `<li class="${k < i ? 'fait' : ''}"${k === i ? ' aria-current="step"' : ''}>${t}</li>`).join('')}</ol>`;
    if (e === 'discord') {
      const lien = `/api/discord/connecter?next=${encodeURIComponent('/boutique.html?commande=1')}`;
      c.innerHTML = `${frise}<p>Pour suivre votre commande, l’équipe ouvre un salon Discord privé à votre nom. Connectez-vous avec Discord pour continuer : seuls votre identifiant et votre pseudo sont lus.</p>
        <div class="encart"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/></svg><p>Votre panier est gardé pendant la connexion.</p></div>
        <p class="champ-aide seulement-en-jeu">La connexion Discord ne fonctionne pas dans l’ordinateur du jeu : ouvrez ce site dans un navigateur pour commander.</p>
        <p class="avis-etat" role="alert" id="erreur-discord" hidden>La connexion avec Discord a échoué. Réessayez.</p>`;
      pied.innerHTML = `<a class="btn btn--grand bouton-discord" data-hors-jeu href="${esc(lien)}">${discordIco}Se connecter avec Discord</a>`;
    } else if (e === 'infos') {
      const lignes = [...panier].map(([id, q]) => `<li><span>${q} × ${esc(article(id).nom)}</span><span class="prix">${dollars(article(id).prix * q)}</span></li>`).join('');
      c.innerHTML = `${frise}<div class="identite"><span class="avatar" aria-hidden="true">${esc((identite.pseudo || '?').charAt(0).toUpperCase())}</span><p>Connecté avec Discord<small>${esc(identite.pseudo)}</small></p><button type="button" class="lien" data-deconnecter>Se déconnecter</button></div>
        <ul class="recap" aria-label="Votre commande">${lignes}<li><span id="recap-reception">Retrait sur place</span><span class="prix" id="recap-frais">gratuit</span></li><li class="recap__total"><span>Total</span><span class="prix" id="recap-total">${dollars(sousTotal())}</span></li>${poidsPanier() ? `<li class="recap__poids"><span>Poids total</span><span>${poidsPanier()}</span></li>` : ''}</ul>
        <form id="form-commande" novalidate>
          <div class="champ"><label for="c-nom">Nom de votre personnage</label><input id="c-nom" autocomplete="off" maxlength="80" value="${esc(dernierNom)}"></div>
          <div class="champ"><label for="c-id">ID Unique de votre personnage</label><input id="c-id" autocomplete="off" maxlength="40" value="${esc(dernierId)}">${dernierNom ? '<p class="champ-aide">Nom et ID repris de votre dernière commande.</p>' : ''}</div>
          <fieldset class="champ"><legend>Réception</legend>
            <div class="choix">
              <label class="est-choisi"><input type="radio" name="reception" value="retrait" checked>Retrait sur place<small>Vous passez la récupérer · gratuit</small></label>
              <label><input type="radio" name="reception" value="livraison">Livraison<small>L’équipe vous l’apporte · ${texteFrais()}</small></label>
            </div><p class="champ-aide">Le lieu et l’heure se conviennent ensuite dans votre salon Discord.</p></fieldset>
          <div class="champ"><label for="c-note">Précisions pour l’équipe <small>facultatif</small></label><textarea id="c-note" rows="3" maxlength="500" placeholder="Ex. véhicule : Sultan bleu"></textarea></div>
          <p class="avis-etat" role="alert" id="commande-erreur" hidden></p>
        </form>
        <div class="encart"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/></svg><p>Rien à payer maintenant. L’équipe confirme la commande dans votre salon Discord${B.facturation ? ' et y dépose la facture, à régler à la réception' : '. Le règlement se fait à la réception'}.</p></div>`;
      pied.innerHTML = `<button type="button" class="btn btn--ligne" data-retour>${fleche('gauche')}Modifier le panier</button><button type="button" class="btn btn--accent" data-envoyer>Envoyer la commande</button>`;
    } else {
      const heure = new Date().toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
      c.innerHTML = `${frise}<div class="reussite"><span class="reussite__icone">${ok}</span>
        <h3>Commande n° ${esc(envoyee.numero)} envoyée</h3><p>L’équipe l’a reçue. Elle vous écrit dans votre salon Discord dès qu’elle la prend en charge.</p></div>
        <ol class="frise" aria-label="Avancement">${ETAPES.map((t, k) => `<li class="${k === 0 ? 'fait' : ''}"><span class="frise__point">${k === 0 ? ok : ''}</span>${t}${k === 0 ? `<time>Aujourd’hui, ${heure}</time>` : ''}</li>`).join('')}</ol>`;
      pied.innerHTML = `${envoyee.salon ? `<a class="btn btn--ligne" href="${esc(envoyee.salon)}" data-hors-jeu data-nouvel-onglet rel="noopener">Ouvrir mon salon Discord ${fleche('sortie')}</a>` : ''}<a class="btn btn--accent" href="/mes-commandes.html">Suivre ma commande</a>`;
    }
    c.scrollTop = 0;
    (c.querySelector('input,button') || pied.querySelector('button,a'))?.focus();
  }
  async function ouvrirCommande(erreurDiscord) {
    $('#fenetre-panier').close();
    try { identite = (await socle.api('/api/discord/moi')).discord; } catch { identite = null; }
    if (identite && !dernierNom) { try { const d = (await socle.api('/api/boutique/moi')).commandes[0]; dernierNom = d?.nom || ''; dernierId = d?.idUnique || ''; } catch { /* sans historique */ } }
    if (!$('#fenetre-commande').open) $('#fenetre-commande').showModal();
    await etape(identite ? 'infos' : 'discord');
    if (erreurDiscord && $('#erreur-discord')) $('#erreur-discord').hidden = false;
  }
  async function envoyer(bouton) {
    const erreur = $('#commande-erreur');
    const dire = (t, cible) => { erreur.textContent = t; erreur.hidden = false; cible?.focus(); };
    erreur.hidden = true;
    const nom = $('#c-nom').value.trim();
    if (!nom) return dire('Indiquez le nom de votre personnage : l’équipe le reprend sur la facture.', $('#c-nom'));
    const idUnique = $('#c-id').value.trim();
    if (!idUnique) return dire('Indiquez l’ID Unique de votre personnage : l’équipe s’en sert pour vous retrouver en jeu.', $('#c-id'));
    bouton.disabled = true;
    try {
      const reception = document.querySelector('[name="reception"]:checked').value;
      const { id } = await socle.api('/api/boutique/commandes', { method: 'POST', body: { nom, idUnique, reception, precision: $('#c-note').value.trim(), lignes: [...panier].map(([idArticle, q]) => ({ id: idArticle, quantite: q })) } });
      let salon = null;
      try { salon = (await socle.api('/api/boutique/moi')).salon; } catch { /* le lien vers le salon est un plus */ }
      envoyee = { numero: String(id).padStart(4, '0'), salon };
      dernierNom = nom; dernierId = idUnique;
      panier.clear(); garder(); rendre();
      await etape('ok');
    } catch (e) {
      // une identité expirée (15 min) renvoie à la connexion, le panier reste
      if (e.status === 401) { identite = null; await etape('discord'); return; }
      dire(`${e.message}`);
      await charger();   // un article devenu indisponible ou un prix changé : le panier reflète le catalogue du serveur
    } finally { bouton.disabled = false; }
  }

  document.addEventListener('click', async e => {
    const t = e.target.closest('button,a'); if (!t) return;
    const d = t.dataset;
    if (d.ajouter) panier.set(Number(d.ajouter), 1);
    else if (d.plus) panier.set(Number(d.plus), Math.min(MAX, panier.get(Number(d.plus)) + 1));
    else if (d.moins) { const id = Number(d.moins), q = panier.get(id) - 1; if (q) panier.set(id, q); else panier.delete(id); }
    else if (d.cat) categorie = d.cat;
    else if ('effacer' in d) $('#recherche').value = '';
    else if (t.id === 'bq-barre') {
      if (matchMedia('(min-width:1024px)').matches) { $('#panier-cote').scrollIntoView({ block: 'nearest' }); $('#panier-cote').querySelector('button')?.focus(); return; }
      $('#panier-fenetre').innerHTML = contenuPanier(false); $('#fenetre-panier').showModal(); return;
    }
    else if ('commander' in d) { if (B.ouverte && nombre()) ouvrirCommande(); return; }
    else if ('deconnecter' in d) { await socle.api('/api/discord/oublier', { method: 'POST' }).catch(() => {}); identite = null; dernierNom = ''; dernierId = ''; etape('discord'); return; }
    else if ('retour' in d) { $('#fenetre-commande').close(); return; }
    else if ('envoyer' in d) { envoyer(t); return; }
    else if ('fermer' in d) { t.closest('dialog').close(); return; }
    else return;
    garder();
    // garder le focus sur le compteur quand « Ajouter » devient « − 1 + »
    const cible = d.ajouter || d.plus || d.moins;
    const dansFenetre = t.closest('dialog');
    rendre();
    if (cible) ((dansFenetre || document).querySelector(`[data-plus="${cible}"]`) || document.querySelector(`[data-ajouter="${cible}"]`))?.focus();
  });
  document.addEventListener('change', e => {
    if (e.target.name !== 'reception') return;
    document.querySelectorAll('.choix label').forEach(l => l.classList.toggle('est-choisi', l.contains(e.target)));
    const livraison = e.target.value === 'livraison';   // le récapitulatif suit le choix : le total affiché est celui de la facture
    $('#recap-reception').textContent = livraison ? 'Livraison' : 'Retrait sur place';
    $('#recap-frais').textContent = livraison ? texteFrais() : 'gratuit';
    $('#recap-total').textContent = dollars(sousTotal() + (livraison ? frais() : 0));
  });
  // Échap : preventDefault, sinon le SDK du jeu ferme aussi la tablette (guide FBFA, B5) ; clic sur le fond : fermer
  document.querySelectorAll('dialog').forEach(dlg => {
    // focus rendu à l'élément ouvrant à la fermeture ; rendre() redessine les boutons, d'où le repli par leur data-*
    const ouvrir = dlg.showModal.bind(dlg);
    dlg.showModal = () => {
      const o = document.activeElement, [cle, val] = Object.entries(o?.dataset || {})[0] || [];
      dlg._origine = { o, sel: o?.id ? `#${o.id}` : cle ? `[data-${cle.replace(/[A-Z]/g, m => '-' + m.toLowerCase())}="${val}"]` : null };
      ouvrir();
    };
    dlg.addEventListener('close', () => {
      const { o, sel } = dlg._origine || {};
      (o?.isConnected ? o : sel && document.querySelector(sel))?.focus();
    });
    dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); dlg.close(); } });
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  });
  $('#recherche').addEventListener('input', produits);

  async function charger() {
    try { B = await socle.api('/api/boutique'); }
    catch { $('#produits').removeAttribute('aria-busy'); $('#produits').innerHTML = '<p class="bq-vide">Le catalogue n’a pas pu être chargé. Rechargez la page dans un instant.</p>'; return; }
    // un article retiré ou devenu indisponible quitte le panier (le serveur refuserait la commande)
    for (const id of [...panier.keys()]) if (!article(id)?.disponible) panier.delete(id);
    garder(); rendre();
  }

  (async () => {
    await charger();
    // retour de Discord : ?commande=1&discord=ok|erreur ; l'adresse redevient propre
    const p = new URLSearchParams(location.search);
    if (p.get('commande')) {
      const retour = p.get('discord');
      history.replaceState(null, '', location.pathname + location.hash);
      if (B.ouverte && nombre()) ouvrirCommande(retour === 'erreur');
    }
  })();
})();
