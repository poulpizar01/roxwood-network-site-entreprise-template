/* VITRINE (module « annonces ») — ce qui se lit d'une annonce (valeurs, prix, vignette) et les filtres du catalogue. Le même fichier sert à la gestion (aperçus),
   au catalogue public et au serveur, qui l'écrit dans la page (entreprise/annonces.ts le charge avec require) : rien d'autre que
   du texte, ni DOM ni socle.
   R : réglages { location, rubriques: [{ id, nom }], details: [{ id, nom, type, unite, choix, rubriqueIds, surVignette }] }
   a : annonce { titre, rubriqueId, offre, prixVente, prixLoyer, periode, reservee, aLaUne, valeurs, photo, lien } — aLaUne, photo et lien facultatifs */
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
  const photo = a => (a.photo ? `<div class="an-photo"><img src="${esc(a.photo)}" alt="" loading="lazy">` : '<div class="an-photo an-photo--vide"><img src="/assets/logo-mini.png" alt="">') + (a.aLaUne ? '<span class="an-etat an-etat--une">À la une</span>' : '') + (a.reservee ? '<span class="an-etat">Réservé</span>' : '') + '</div>';
  const vignette = (R, a) => `<article class="an-carte${a.reservee ? ' an-carte--reservee' : ''}">${photo(a)}<div class="an-corps"><h3>${a.lien ? `<a href="${esc(a.lien)}">${esc(a.titre)}</a>` : esc(a.titre)}</h3><p class="an-carac">${caracs(R, a)}</p>${prixHtml(R, a)}</div></article>`;
  // filtres : les rubriques d'abord, puis les critères alignés (repliés sur téléphone), puis le nombre d'annonces et l'ordre.
  // rubriques : [{ v, nom, actif }] ; criteres : [{ cle, nom, v, options: [[v, texte]] }], sans options pour un oui / non (à la suite des listes)
  const choix = (cle, options, v) => `<select class="an-choix" data-filtre="${cle}">${options.map(([k, t]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  function outils({ rubriques, criteres, total, tri }) {
    const actifs = criteres.filter(c => c.v).length, oui = v => (v ? 'true' : 'false');
    const critere = c => (c.options ? `<label class="an-critere"><span>${esc(c.nom)}</span>${choix(c.cle, [['', 'Tout'], ...c.options], c.v)}</label>`
      : `<button type="button" class="an-bascule" data-filtre="${c.cle}" data-bascule value="1" aria-pressed="${oui(c.v)}">${esc(c.nom)}</button>`);
    return `<div class="an-outils">${rubriques.length ? `<div class="an-rubriques" role="group" aria-label="Rubriques">${rubriques.map(r => `<button type="button" class="an-rubrique" data-filtre="rubrique" value="${esc(r.v)}" aria-pressed="${oui(r.actif)}">${esc(r.nom)}</button>`).join('')}</div>` : ''}${criteres.length ? `<button type="button" class="an-plier" data-plier aria-expanded="false" aria-controls="an-criteres">Filtres${actifs ? `\u00a0(${actifs})` : ''}<svg class="fleche" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><div class="an-criteres${criteres.length < 4 ? ' an-criteres--peu' : ''}" id="an-criteres" role="group" aria-label="Filtres">${[...criteres.filter(c => c.options), ...criteres.filter(c => !c.options)].map(critere).join('')}</div>` : ''}
      <div class="an-bilan"><strong id="an-compte">${total} annonce${total > 1 ? 's' : ''}</strong>${actifs || rubriques.some(r => r.v && r.actif) ? '<button type="button" class="lien" data-vider>Effacer les filtres</button>' : ''}<label class="an-tri"><span>Trier par</span>${choix('tri', [['', 'Les plus récentes'], ['prix', 'Prix croissant']], tri)}</label></div></div>`;
  }
  const carteAnnonce = { esc, milliers, dollars, concerne, reponses, valeur, prix, prixHtml, caracs, photo, vignette, outils };
  if (typeof module !== 'undefined') module.exports = carteAnnonce; else racine.carteAnnonce = carteAnnonce;
})(globalThis);
