/* VITRINE (module « boutique ») — carte d'un article : la même sur la boutique (boutique.js) et dans l'aperçu du catalogue
   (gestion/facturation.js). `action` : le bouton écrit par la page, déjà échappé. */
window.carteArticle = (() => {
  const esc = socle.esc;
  // montant : espace insécable des milliers, symbole collé par une insécable (jamais coupé sur deux lignes)
  const dollars = n => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0$`;
  // poids en grammes, montré en kg comme le prix l'est en $
  const kg = g => `${(g / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 3 })}\u00a0kg`;
  const html = (a, action) => `<article class="produit${a.disponible ? '' : ' produit--indispo'}">
          ${a.photoMini ? `<img class="produit__photo" src="${esc(a.photoMini)}" alt="" loading="lazy">` : '<div class="produit__photo produit__photo--vide"><img src="/assets/logo-mini.png" alt="" loading="lazy"></div>'}
          <div class="produit__corps">${a.categorie ? `<small class="produit__cat">${esc(a.categorie)}</small>` : ''}<h3>${esc(a.nom)}</h3>${a.description ? `<p>${esc(a.description)}</p>` : ''}
          <div class="produit__pied"><span class="produit__prix"><span class="prix">${dollars(a.prix)}</span>${a.poidsGrammes > 0 ? `<span class="produit__poids">${kg(a.poidsGrammes)}</span>` : ''}</span>${a.disponible ? action : '<span class="indispo">Indisponible</span>'}</div></div></article>`;
  return { html, dollars, kg };
})();
