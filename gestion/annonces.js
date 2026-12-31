/* GESTION — page Annonces. Onglet Réglages (annonces-parametrer) : point de départ, puis titre, rubriques et détails du catalogue,
   gardés dans E jusqu'à « Enregistrer » (un seul envoi). cle : identifiant en base, ou « n1 » pour une ligne pas encore enregistrée.
   Serveur : entreprise/annonces.ts. */
const $ = id => document.getElementById(id), esc = socle.esc;
let E = null, ouvert = null, neuf = 0;   // réglages à l'écran, détail en cours de modification, compteur des nouvelles lignes
const TYPES = [['nombre', 'Un nombre'], ['choix', 'Une liste de choix'], ['ouinon', 'Oui ou non'], ['texte', 'Un texte court']];
const NOMS = { rubriques: 'la rubrique', details: 'le détail' };
const DEPARTS = { immobilier: 'Des biens à vendre ou à louer.', decoration: 'Des décorations à vendre.' };

// ---- onglets : « Réglages » reste dans l'adresse, pour y revenir après un rechargement ----
function onglet(nom) {
  if (nom === 'reglages' && $('o-reglages').offsetParent === null) nom = 'liste';   // sans le droit, l'onglet est masqué
  document.querySelectorAll('[data-onglet]').forEach(b => { const ici = b.dataset.onglet === nom; b.classList.toggle('actif', ici); b.setAttribute('aria-selected', String(ici)); $(`p-${b.dataset.onglet}`).classList.toggle('cache', !ici); });
  history.replaceState(null, '', nom === 'reglages' ? '#reglages' : location.pathname + location.search);
}
document.querySelectorAll('[data-onglet]').forEach(b => b.addEventListener('click', () => onglet(b.dataset.onglet)));

// ---- dessin ----
const modifie = oui => { $('modifie').hidden = !oui; };
const poignee = nom => `<button type="button" class="service-point-poignee" aria-label="Déplacer « ${esc(nom || 'sans nom')} » (flèches haut et bas)"><span aria-hidden="true">⠿</span></button>`;
const pastille = (regle, actif, texte) => `<button type="button" class="service-etiquette-choix${actif ? ' actif' : ''}" aria-pressed="${actif}" data-regle="${esc(regle)}">${esc(texte)}</button>`;
const exemple = d => (d.type === 'nombre' ? `10 ${d.unite}`.trim() : d.type === 'choix' ? d.choix.slice(0, 2).join(', ') || 'aucune réponse' : d.type === 'ouinon' ? 'Oui' : 'Texte saisi par l’équipe');
const pour = d => (d.rubriques.length ? E.rubriques.filter(r => d.rubriques.includes(r.cle)).map(r => r.nom).join(', ') : 'Toutes les annonces');
const montre = d => ['Page de l’annonce', d.surVignette && 'vignette', d.dansFiltres && 'filtres'].filter(Boolean).join(', ');
const ligneRubrique = r => `<li class="service-point ligne-triable champ" data-cle="${r.cle}">${poignee(r.nom)}<input type="text" maxlength="40" autocomplete="off" data-nom-rubrique aria-label="Nom de la rubrique" value="${esc(r.nom)}"><button type="button" class="actions-icone actions-icone--erreur" data-supprimer="rubriques" aria-label="Supprimer « ${esc(r.nom)} »">${ico('trash')}</button></li>`;
function ligneDetail(d) {
  if (d.cle !== ouvert) return `<li class="an-detail ligne-triable" data-cle="${d.cle}">${poignee(d.nom)}<span><strong>${esc(d.nom || 'Sans nom')}</strong><small>Exemple : ${esc(exemple(d))}</small></span><span class="an-detail-ou">${esc(pour(d))}<small>${esc(montre(d))}</small></span><button type="button" class="btn btn-fantome btn-petit" data-modifier aria-label="Modifier « ${esc(d.nom)} »">Modifier</button></li>`;
  return `<li class="an-detail an-detail--ouvert ligne-triable" data-cle="${d.cle}">
    <div class="champ-deux"><div class="champ"><label for="d-nom">Nom affiché</label><input type="text" id="d-nom" maxlength="40" autocomplete="off" value="${esc(d.nom)}"></div>
      ${d.type === 'nombre' ? `<div class="champ"><label for="d-unite">Unité <span class="champ-facultatif">facultatif</span></label><input type="text" id="d-unite" maxlength="20" autocomplete="off" placeholder="Ex. places, kg, pièces" value="${esc(d.unite)}"></div>`
    : d.type === 'choix' ? `<div class="champ"><label for="d-choix">Réponses, séparées par une virgule</label><input type="text" id="d-choix" autocomplete="off" value="${esc(d.choix.join(', '))}"></div>` : ''}</div>
    <h3 id="d-t-type">Ce que l’équipe remplit</h3><div class="segment-mode" role="group" aria-labelledby="d-t-type">${TYPES.map(([t, texte]) => `<button type="button" class="segment-mode-bouton${d.type === t ? ' actif' : ''}" aria-pressed="${d.type === t}" data-regle="type.${t}">${texte}</button>`).join('')}</div>
    <h3 id="d-t-pour">Pour quelles annonces</h3><div class="an-pastilles" role="group" aria-labelledby="d-t-pour">${pastille('pour.', !d.rubriques.length, 'Toutes')}${E.rubriques.map(r => pastille(`pour.${r.cle}`, d.rubriques.includes(r.cle), r.nom || 'Sans nom')).join('')}</div>
    <h3 id="d-t-ou">En plus de la page de l’annonce, le montrer</h3><div class="an-pastilles" role="group" aria-labelledby="d-t-ou">${pastille('surVignette', d.surVignette, 'Sur la vignette du catalogue')}${d.type === 'texte' ? '' : pastille('dansFiltres', d.dansFiltres, 'Dans les filtres')}</div>
    <div class="an-detail-pied"><button type="button" class="btn btn-danger" data-supprimer="details">${ico('trash')} Supprimer</button><button type="button" class="btn btn-or" data-terminer>Terminé</button></div></li>`;
}
// focus : élément à retrouver après le redessin (le clavier ne repart pas du haut de la page)
function dessiner(focus) {
  $('rubriques').innerHTML = E.rubriques.map(ligneRubrique).join('') || '<li class="comptes-vide">Aucune rubrique : le catalogue montre toutes les annonces ensemble.</li>';
  $('details').innerHTML = E.details.map(ligneDetail).join('') || '<li class="comptes-vide">Aucun détail : une annonce montre son nom, ses photos, son prix et sa description.</li>';
  apercu();
  if (focus) document.querySelector(focus)?.focus({ preventScroll: true });
}

// ---- aperçu : les filtres et trois annonces d'exemple, avec les vraies feuilles du site ----
const cssApercu = fetch('/assets/css/annonces.css').then(r => { if (!r.ok) throw new Error(); return r.text(); });
const valeurExemple = (d, i) => (d.type === 'nombre' ? (d.unite ? `${[10, 4, 2][i]}\u00a0${d.unite}` : `${d.nom} : ${[10, 4, 2][i]}`) : d.type === 'choix' ? d.choix[i % (d.choix.length || 1)] || '' : d.type === 'ouinon' ? d.nom : 'Texte saisi par l’équipe');
function vignette(i) {
  const r = E.rubriques[i % (E.rubriques.length || 1)];
  const valeurs = E.details.filter(d => d.surVignette && (!d.rubriques.length || d.rubriques.includes(r?.cle))).map(d => valeurExemple(d, i)).filter(Boolean);
  const prix = !E.location ? [['Prix', '85\u00a0000\u00a0$']] : [[['Vente', '340\u00a0000\u00a0$']], [['Location', '9\u00a0500\u00a0$ / semaine']], [['Vente', '180\u00a0000\u00a0$'], ['Location', '12\u00a0000\u00a0$ / mois']]][i];
  return `<article class="an-carte"><div class="an-photo an-photo--vide"><img src="/assets/logo-mini.png" alt=""></div><div class="an-corps"><h3>${['Première', 'Deuxième', 'Troisième'][i]} annonce</h3><p class="an-carac">${valeurs.map(v => `<span>${esc(v)}</span>`).join('')}</p><dl class="an-prix">${prix.map(([n, p]) => `<div><dt>${n}</dt><dd>${p}</dd></div>`).join('')}</dl></div></article>`;
}
function apercu() {
  const filtre = (texte, actif = false) => `<button type="button" class="bq-filtre" aria-pressed="${actif}">${esc(texte)}</button>`, liste = texte => `<span class="an-choix">${esc(texte)}</span>`;
  const html = `<div class="an-outils">${E.rubriques.length ? `<div class="bq-filtres">${filtre('Tout', true)}${E.rubriques.map(r => filtre(r.nom || 'Sans nom')).join('')}</div>` : ''}${E.location ? liste('Vente ou location') : ''}${E.details.filter(d => d.dansFiltres).map(d => (d.type === 'ouinon' ? filtre(d.nom) : liste(d.nom))).join('')}</div><div class="an-grille">${[0, 1, 2].map(vignette).join('')}</div>`;
  // :where : la feuille du style garde le dernier mot sur la forme des boutons (pas sur le bouton actif), comme sur la vraie page
  cssApercu.then(css => gestion.apercuVitrine($('apercu'), html, { titre: 'Aperçu des filtres et des vignettes du catalogue', suivre: true, css: `body{padding:16px;min-height:0}.bq-filtres{display:flex;flex-wrap:wrap;gap:8px}:where(.bq-filtre){min-height:44px;padding:0 16px;border:1.5px solid var(--champ);border-radius:var(--rayon-btn);background:none;color:inherit;font:600 15px var(--body)}.bq-filtre[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:var(--bg)}${css}` }))
    .catch(() => { $('apercu').innerHTML = '<p class="champ-aide">L’aperçu n’a pas pu s’afficher. Rechargez la page.</p>'; });
}

// ---- réglages reçus du serveur ----
function appliquer(r) {
  $('attente').classList.add('cache');
  $('depart').classList.toggle('cache', !!r.depart);
  $('reglages').classList.toggle('cache', !r.depart);
  $('depart-retour').classList.add('cache');
  ouvert = null; modifie(false);
  if (!r.depart) { E = null; return; }
  E = { ...r, rubriques: r.rubriques.map(x => ({ ...x, cle: String(x.id) })), details: r.details.map(({ rubriqueIds, ...d }) => ({ ...d, cle: String(d.id), rubriques: rubriqueIds.map(String) })), supprimes: { rubriques: [], details: [] } };
  $('r-titre').value = r.titre; $('r-phrase').value = r.phrase;
  $('bloc-depart').classList.toggle('cache', r.annonces > 0);
  $('depart-actuel').textContent = `${DEPARTS[r.depart]} Se change tant qu’aucune annonce n’est créée.`;
  dessiner();
}

// ---- point de départ ----
document.querySelectorAll('[data-depart]').forEach(b => b.addEventListener('click', async () => {
  if (E && !await gestion.confirmer('Le titre, les rubriques et les détails actuels seront remplacés par ceux de ce point de départ.', 'Changer de point de départ ?', 'Remplacer les réglages', { danger: true })) return;
  try { appliquer(await socle.api('/api/annonces/depart', { method: 'POST', body: { depart: b.dataset.depart } })); $('r-titre').focus(); gestion.notifier('Catalogue préparé ✓'); }
  catch (e) { gestion.notifier(e.message, 'erreur'); }
}));
const choixDepart = oui => { $('depart').classList.toggle('cache', !oui); $('depart-retour').classList.toggle('cache', !oui); $('reglages').classList.toggle('cache', oui); };
$('depart-changer').addEventListener('click', () => { choixDepart(true); document.querySelector('[data-depart]').focus(); });
$('depart-retour').addEventListener('click', () => { choixDepart(false); $('depart-changer').focus(); });

// ---- saisie ----
$('reglages').addEventListener('input', e => {
  const c = e.target, d = E.details.find(x => x.cle === ouvert);
  if (c.id === 'r-titre') E.titre = c.value;
  else if (c.id === 'r-phrase') E.phrase = c.value;
  else if (c.matches('[data-nom-rubrique]')) E.rubriques.find(r => r.cle === c.closest('[data-cle]').dataset.cle).nom = c.value;
  else if (c.id === 'd-nom') d.nom = c.value;
  else if (c.id === 'd-unite') d.unite = c.value;
  else if (c.id === 'd-choix') d.choix = c.value.split(',').map(x => x.trim()).filter(Boolean);
  modifie(true); apercu();
});
// un nom de rubrique se lit aussi dans les détails : redessinés en quittant le champ, jamais pendant la frappe ni sous un clic
$('rubriques').addEventListener('change', () => { $('details').innerHTML = E.details.map(ligneDetail).join(''); });

async function supprimer(liste, cle) {
  const x = E[liste].find(o => o.cle === cle), enBase = /^\d+$/.test(cle);
  if (enBase) {
    const seuls = liste === 'rubriques' ? E.details.filter(d => d.rubriques.length === 1 && d.rubriques[0] === cle).map(d => `« ${d.nom} »`) : [];
    const texte = (liste === 'details' ? 'Il disparaîtra de toutes les annonces, avec ce que l’équipe y avait rempli.'
      : x.annonces ? (x.annonces > 1 ? `Ses ${x.annonces} annonces restent sur le site, sans rubrique.` : 'Son annonce reste sur le site, sans rubrique.') : 'Aucune annonce ne l’utilise.')
      + (seuls.length ? ` Prévu pour elle seule, ${seuls.join(', ')} s’affichera sur toutes les annonces.` : '') + ' Prend effet avec « Enregistrer ».';
    if (!await gestion.confirmer(texte, `Supprimer ${NOMS[liste]} « ${x.nom} » ?`, `Supprimer ${NOMS[liste]}`, { danger: true })) return;
    E.supprimes[liste].push(x.id);
  }
  E[liste] = E[liste].filter(o => o !== x);
  if (liste === 'rubriques') E.details.forEach(d => { d.rubriques = d.rubriques.filter(c => c !== cle); });
  if (ouvert === cle && liste === 'details') ouvert = null;
  modifie(true); dessiner(`[data-ajouter="${liste}"]`);
}
$('reglages').addEventListener('click', e => {
  const b = e.target.closest('button'), cle = b?.closest('[data-cle]')?.dataset.cle;
  if (!b) return;
  if (b.dataset.ajouter) {
    const n = `n${++neuf}`;
    if (b.dataset.ajouter === 'rubriques') E.rubriques.push({ cle: n, nom: '', annonces: 0 });
    else { E.details.push({ cle: n, nom: '', type: 'nombre', unite: '', choix: [], rubriques: [], surVignette: true, dansFiltres: false }); ouvert = n; }
    modifie(true); dessiner(b.dataset.ajouter === 'rubriques' ? `#rubriques [data-cle="${n}"] input` : '#d-nom');
  } else if (b.dataset.supprimer) supprimer(b.dataset.supprimer, cle);
  else if ('modifier' in b.dataset) { ouvert = cle; dessiner('#d-nom'); }
  else if ('terminer' in b.dataset) { ouvert = null; dessiner(`#details [data-cle="${cle}"] [data-modifier]`); }
  else if (b.dataset.regle) {
    const d = E.details.find(x => x.cle === cle), [quoi, v] = b.dataset.regle.split('.');
    if (quoi === 'type') { d.type = v; if (v === 'texte') d.dansFiltres = false; }
    else if (quoi === 'pour') d.rubriques = !v ? [] : d.rubriques.includes(v) ? d.rubriques.filter(c => c !== v) : [...d.rubriques, v];
    else d[quoi] = !d[quoi];
    modifie(true); dessiner(`[data-regle="${b.dataset.regle}"]`);
  }
});
for (const liste of ['rubriques', 'details']) triable($(liste), { ligne: '.ligne-triable', poignee: '.service-point-poignee', surReordre: () => {
  const ordre = [...$(liste).querySelectorAll('[data-cle]')].map(li => li.dataset.cle);
  E[liste].sort((a, b) => ordre.indexOf(a.cle) - ordre.indexOf(b.cle));
  modifie(true); apercu();
} });

$('reglages').addEventListener('submit', async e => {
  e.preventDefault();
  const bouton = e.submitter ?? $('reglages').querySelector('[type=submit]');
  bouton.disabled = true;   // un second envoi créerait deux fois les nouvelles lignes
  try { appliquer(await socle.api('/api/annonces/reglages', { method: 'PUT', body: { titre: E.titre, phrase: E.phrase, rubriques: E.rubriques, details: E.details, supprimes: E.supprimes } })); gestion.notifier('Réglages enregistrés ✓'); }
  catch (err) { gestion.notifier(err.message, 'erreur'); }
  finally { bouton.disabled = false; }
});

gestion.coque('annonces').then(async moi => {
  if (!moi || !socle.peut(moi, 'annonces-parametrer')) return;
  if (location.hash === '#reglages') onglet('reglages');
  try { appliquer(await socle.api('/api/annonces/reglages')); }
  catch (e) { $('attente').classList.add('cache'); gestion.message('zone-message', e.message); }
});
