/* VITRINE (module « annonces ») — ce qui se lit d'une annonce : valeurs, prix, vignette. Le même fichier sert à la gestion (aperçus),
   au catalogue public et au serveur, qui l'écrit dans la page (entreprise/annonces.ts le charge avec require) : rien d'autre que
   du texte, ni DOM ni socle.
   R : réglages { location, rubriques: [{ id, nom }], details: [{ id, nom, type, unite, choix, rubriqueIds, surVignette }] }
   a : annonce { titre, rubriqueId, offre, prixVente, prixLoyer, periode, reservee, valeurs, photo, lien } — photo et lien facultatifs */
(racine => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  // montant : espace insécable des milliers, symbole collé par une insécable (jamais coupé sur deux lignes)
  const milliers = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  const dollars = n => `${milliers(n)}\u00a0$`;
  const concerne = (d, a) => !d.rubriqueIds.length || d.rubriqueIds.includes(a.rubriqueId);
  // réponses encore proposées, dans l'ordre de la liste : une réponse retirée des réglages ne s'affiche plus
  const reponses = (d, a) => { const v = a.valeurs[d.id]; return d.type === 'choix' && Array.isArray(v) ? d.choix.filter(c => v.includes(c)) : []; };
  // une valeur saisie avant un changement de type vaut « vide » ; l'unité perd son s au singulier (« 1 place »)
  function valeur(d, a) {
    const v = a.valeurs[d.id];
    if (d.type === 'choix') return reponses(d, a).join(', ');
    if (d.type === 'nombre') return typeof v === 'number' ? `${milliers(v)}${d.unite ? `\u00a0${v < 2 ? d.unite.replace(/^(.{3,})s$/, '$1') : d.unite}` : ''}` : '';
    if (d.type === 'ouinon') return v === true ? 'Oui' : '';
    return typeof v === 'string' ? v : '';
  }
  // seule sur la vignette, une valeur doit se comprendre sans son nom : « Meublé », « Étage : 3 »
  const court = (d, a) => { const v = valeur(d, a); return !v ? '' : d.type === 'ouinon' ? d.nom : d.type === 'nombre' && !d.unite ? `${d.nom}\u00a0: ${v}` : v; };
  const prix = (R, a) => {
    const ligne = (nom, n, par = '') => ({ nom, texte: n ? dollars(n) + par : 'Prix sur demande' });
    if (!R.location) return [ligne('Prix', a.prixVente)];
    return [a.offre !== 'location' && ligne('Vente', a.prixVente), a.offre !== 'vente' && ligne('Location', a.prixLoyer, ` / ${a.periode}`)].filter(Boolean);
  };
  const prixHtml = (R, a) => `<dl class="an-prix">${prix(R, a).map(p => `<div><dt>${p.nom}</dt><dd>${esc(p.texte)}</dd></div>`).join('')}</dl>`;
  const caracs = (R, a) => R.details.filter(d => d.surVignette && concerne(d, a)).map(d => court(d, a)).filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('');
  const photo = a => (a.photo ? `<div class="an-photo"><img src="${esc(a.photo)}" alt="" loading="lazy">` : '<div class="an-photo an-photo--vide"><img src="/assets/logo-mini.png" alt="">') + (a.reservee ? '<span class="an-etat">Réservé</span>' : '') + '</div>';
  const vignette = (R, a) => `<article class="an-carte${a.reservee ? ' an-carte--reservee' : ''}">${photo(a)}<div class="an-corps"><h3>${a.lien ? `<a href="${esc(a.lien)}">${esc(a.titre)}</a>` : esc(a.titre)}</h3><p class="an-carac">${caracs(R, a)}</p>${prixHtml(R, a)}</div></article>`;
  const carteAnnonce = { esc, milliers, dollars, concerne, reponses, valeur, prix, prixHtml, caracs, photo, vignette };
  if (typeof module !== 'undefined') module.exports = carteAnnonce; else racine.carteAnnonce = carteAnnonce;
})(globalThis);
