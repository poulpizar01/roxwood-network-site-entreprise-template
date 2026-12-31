/* GESTION — page Annonces : liste et fiche d'une annonce (annonces-voir, annonces, annonces-supprimer). L'onglet Réglages est dans
   annonces-reglages.js, chargé ensuite. Ce qui se lit d'une annonce (prix, valeurs, vignette) vient de assets/js/carte-annonce.js,
   le même code que le site. Serveur : entreprise/annonces.ts, routes/annonces.ts. */
const $ = id => document.getElementById(id), esc = socle.esc;
const PHOTOS_MAX = 12, LOT_MAX = 6, PHOTO_COTE = 1800, ENVOI_MAX = 8e6;   // ENVOI_MAX : sous la limite de nginx (11 Mo par requête)
let R = null, ANNONCES = [], DECORATEURS = [], PEUT = false, filtre = 'toutes';
let F = null;   // annonce ouverte dans la fiche ; photos : { id, url, urlMini } en ligne, ou { fichier, urlMini } pas encore envoyée

// ---- onglets : « Réglages » reste dans l'adresse, pour y revenir après un rechargement ----
function onglet(nom) {
  if (nom === 'reglages' && $('o-reglages').offsetParent === null) nom = 'liste';   // sans le droit, l'onglet est masqué
  document.querySelectorAll('[data-onglet]').forEach(b => { const ici = b.dataset.onglet === nom; b.classList.toggle('actif', ici); b.setAttribute('aria-selected', String(ici)); $(`p-${b.dataset.onglet}`).classList.toggle('cache', !ici); });
  history.replaceState(null, '', nom === 'reglages' ? '#reglages' : location.pathname + location.search);
}
document.querySelectorAll('[data-onglet]').forEach(b => b.addEventListener('click', () => onglet(b.dataset.onglet)));

// ---- liste ----
const FILTRES = [['toutes', 'Toutes', () => true], ['ligne', 'En ligne', a => !a.masquee], ['masquees', 'Masquées', a => a.masquee]];
const cherchable = t => normaliserRecherche(t);
function carte(a) {
  const photo = a.photos[0];
  return `<article class="vitrine-carte${a.masquee ? ' vitrine-carte--masquee' : ''}"><span class="vitrine-carte-photo">${photo ? `<img src="${esc(photo.urlMini)}" alt="" loading="lazy">` : '<span class="vitrine-carte-sans-photo">Sans photo</span>'}</span><span class="vitrine-carte-corps">
    <button type="button" class="vitrine-carte-ouvrir" data-ouvrir="${a.id}">${esc(a.titre)}</button><span class="vitrine-carte-extrait">${esc(R.rubriques.find(r => r.id === a.rubriqueId)?.nom || 'Sans rubrique')}</span>
    <span class="an-prix-liste">${carteAnnonce.prix(R, a).map(p => `<span>${esc(p.texte)}</span>`).join('')}</span>
    <span class="vitrine-carte-meta"><span class="catalogue-puces">${a.masquee ? '<span class="puce puce-masquee">Masquée</span>' : '<span class="puce puce-ok">En ligne</span>'}${a.reservee ? ' <span class="puce puce-alerte">Réservé</span>' : ''}${a.aLaUne ? ' <span class="puce puce-or">À la une</span>' : ''}</span></span></span></article>`;
}
function dessinerListe() {
  $('filtre').innerHTML = FILTRES.map(([cle, nom, f]) => `<button type="button" class="segment-mode-bouton${filtre === cle ? ' actif' : ''}" aria-pressed="${filtre === cle}" data-filtre="${cle}">${nom} (${ANNONCES.filter(f).length})</button>`).join('');
  const q = cherchable($('cherche').value.trim()), l = ANNONCES.filter(a => FILTRES.find(([c]) => c === filtre)[2](a) && cherchable(a.titre).includes(q));
  $('liste').innerHTML = l.map(carte).join('') || `<p class="etat-vide">${ANNONCES.length ? 'Aucune annonce ne correspond.' : !R.depart ? 'Le catalogue n’a pas pu être préparé au démarrage du site. Relancez le site, puis rechargez la page.' : PEUT ? 'Aucune annonce pour le moment. Ajoutez la première avec « Nouvelle annonce ».' : 'Aucune annonce pour le moment.'}</p>`;
  $('liste').removeAttribute('aria-busy');
  $('nouvelle').classList.toggle('cache', !R.depart); $('nouvelle').classList.remove('reserve-cachee');
}
async function charger() {
  const d = await socle.api('/api/annonces');
  R = d.reglages.depart ? d.reglages : { depart: null, location: true, rubriques: [], details: [] }; ANNONCES = d.annonces; DECORATEURS = d.decorateurs;
  dessinerListe();
}
// réglages enregistrés dans l'autre onglet : le serveur a répondu avec eux, seules les annonces d'une rubrique supprimée changent
const reglagesChanges = r => {
  R = r;
  ANNONCES.forEach(a => { if (!R.rubriques.some(x => x.id === a.rubriqueId)) a.rubriqueId = null; });
  dessinerListe();
};
$('filtre').addEventListener('click', e => { const b = e.target.closest('[data-filtre]'); if (b) { filtre = b.dataset.filtre; dessinerListe(); $('filtre').querySelector(`[data-filtre="${filtre}"]`).focus(); } });
$('cherche').addEventListener('input', dessinerListe);
const ENVOIS = new Set();   // fiches en cours d'enregistrement, fermées ou non : rouvertes avant la fin, elles montreraient l'ancienne version
$('liste').addEventListener('click', e => {
  const b = e.target.closest('[data-ouvrir]');
  if (!b) return;
  const a = ANNONCES.find(x => x.id === Number(b.dataset.ouvrir));
  if ([...ENVOIS].some(f => f.id === a.id)) return gestion.notifier(`« ${a.titre} » est en cours d’enregistrement : réessayez dans un instant.`, 'erreur');
  ouvrirAnnonce(a);
});
$('nouvelle').addEventListener('click', () => ouvrirAnnonce(null));

// ---- fiche ----
const choixUn = (nom, regle, liste, v) => `<div class="segment-mode" role="group" aria-label="${nom}">${liste.map(([k, t]) => `<button type="button" class="segment-mode-bouton${v === k ? ' actif' : ''}" aria-pressed="${v === k}" data-choix="${regle}.${k}">${t}</button>`).join('')}</div>`;
const pastilleAnnonce = (regle, actif, texte) => `<button type="button" class="service-etiquette-choix${actif ? ' actif' : ''}" aria-pressed="${actif}" data-choix="${esc(regle)}">${esc(texte)}</button>`;
const champMontant = (id, nom, v, unite) => `<div class="champ"><label for="${id}">${esc(nom)}</label><div class="an-montant"><input type="text" id="${id}" inputmode="numeric" maxlength="14" autocomplete="off" value="${esc(typeof v === 'number' ? v.toLocaleString('fr-FR') : v ?? '')}">${unite ? `<span aria-hidden="true">${esc(unite)}</span>` : ''}</div></div>`;
const enChiffres = v => (v === '' || v === undefined || v === null ? null : Number(String(v).replace(/\s/g, '')) || null);

function dessinerRubrique() { $('bloc-rubrique').innerHTML = R.rubriques.length ? `<h3 id="t-rubrique">Rubrique</h3><div class="an-pastilles" role="group" aria-labelledby="t-rubrique">${R.rubriques.map(r => pastilleAnnonce(`rubrique.${r.id}`, F.rubriqueId === r.id, r.nom)).join('')}</div>` : ''; }
function dessinerPrix() {
  $('bloc-prix').innerHTML = `${R.location ? `<h3>Vente ou location</h3>${choixUn('Vente ou location', 'offre', [['vente', 'Vente'], ['location', 'Location'], ['deux', 'Les deux']], F.offre)}` : ''}
    <div class="an-prix-saisie">${F.offre === 'location' ? '' : champMontant('a-prixVente', R.location ? 'Prix de vente' : 'Prix', F.prixVente, '$')}${F.offre === 'vente' ? '' : `${champMontant('a-prixLoyer', 'Loyer', F.prixLoyer, '$')}<div class="an-periode"><span class="an-libelle">Loyer par</span>${choixUn('Loyer par', 'periode', [['jour', 'Jour'], ['semaine', 'Semaine'], ['mois', 'Mois']], F.periode)}</div>`}</div>
    <p class="champ-aide">99 999 999 $ au plus. Laissé vide, le site affiche « Prix sur demande ».</p>`;
  $('a-prixLoyer')?.closest('.champ').classList.add('an-loyer');
}
function dessinerDetails() {
  const l = R.details.filter(d => carteAnnonce.concerne(d, F)), de = t => l.filter(d => d.type === t), bascules = de('ouinon');
  $('bloc-details').classList.toggle('cache', !l.length);
  $('bloc-details').innerHTML = `<h3>Détails</h3><div class="an-saisies">${l.filter(d => d.type === 'nombre' || d.type === 'texte').map(d => (d.type === 'nombre' ? champMontant(`v-${d.id}`, d.nom, F.valeurs[d.id], d.unite) : `<div class="champ"><label for="v-${d.id}">${esc(d.nom)}</label><input type="text" id="v-${d.id}" maxlength="80" autocomplete="off" value="${esc(F.valeurs[d.id] ?? '')}"></div>`)).join('')}</div>
    ${bascules.length ? `<div class="an-pastilles" role="group" aria-label="Oui ou non">${bascules.map(d => pastilleAnnonce(`oui.${d.id}`, F.valeurs[d.id] === true, d.nom)).join('')}</div>` : ''}
    ${de('choix').map(d => `<div class="an-multi" role="group" aria-labelledby="m-${d.id}"><span id="m-${d.id}">${esc(d.nom)} <small>une ou plusieurs</small></span><div class="an-pastilles">${d.choix.map((c, i) => pastilleAnnonce(`parmi.${d.id}.${i}`, carteAnnonce.reponses(d, F).includes(c), c)).join('')}</div></div>`).join('')}`;
}
const dessinerEtat = () => { $('bloc-etat').innerHTML = `<h3>État</h3>${choixUn('État', 'etat', [['disponible', 'Disponible'], ['reserve', 'Réservé']], F.reservee ? 'reserve' : 'disponible')}`; };
function dessinerPhotos() {
  $('photos').innerHTML = F.photos.map((p, i) => `<li data-photo="${i}"><button type="button" class="an-photo-deplacer" aria-label="Photo ${i + 1}${i ? '' : ', couverture'} : déplacer (flèches haut et bas)"${PEUT ? '' : ' disabled'}><img src="${esc(p.urlMini)}" alt=""></button>${i ? '' : '<span>Couverture</span>'}${PEUT ? `<button type="button" class="actions-icone actions-icone--erreur" data-photo-retirer aria-label="Retirer la photo ${i + 1}">${ico('trash')}</button>` : ''}</li>`).join('');
  $('photos-compteur').textContent = `${F.photos.length} / ${PHOTOS_MAX}`;
  $('photos-ajouter').disabled = F.photos.length >= PHOTOS_MAX;
}
function apercuAnnonce() {
  const a = { ...F, titre: F.titre.trim() || 'Nom de l’annonce', prixVente: enChiffres(F.prixVente), prixLoyer: enChiffres(F.prixLoyer), photo: F.photos[0]?.urlMini, valeurs: valeursSaisies() };
  gestion.apercuVitrine($('apercu-annonce'), carteAnnonce.vignette(R, a), { titre: 'Aperçu de la vignette de l’annonce', page: '/annonces.html', suivre: true, css: 'html{overflow:hidden}body{padding:12px;min-height:0}' });
}
// pour l'aperçu, un nombre tapé doit redevenir un nombre ; le serveur contrôle la saisie d'origine
const valeursSaisies = () => Object.fromEntries(R.details.map(d => [d.id, d.type === 'nombre' ? (/^\d+$/.test(String(F.valeurs[d.id] ?? '').replace(/\s/g, '')) ? Number(String(F.valeurs[d.id]).replace(/\s/g, '')) : undefined) : F.valeurs[d.id]]));

function ouvrirAnnonce(a) {
  F = a ? { ...a, valeurs: { ...a.valeurs }, photos: [...a.photos], retirees: [] }
    : { id: null, titre: '', texte: '', rubriqueId: R.rubriques[0]?.id ?? null, offre: 'vente', prixVente: null, prixLoyer: null, periode: 'semaine', reservee: false, masquee: false, aLaUne: false, decorateurId: null, valeurs: {}, photos: [], retirees: [] };
  gestion.message('zone-message-annonce', '');
  $('titre-annonce').textContent = a ? a.titre : 'Nouvelle annonce';
  $('a-titre').value = F.titre; $('a-texte').value = F.texte; $('a-une').checked = F.aLaUne; $('a-visible').checked = !F.masquee;
  $('bloc-decorateur').classList.toggle('cache', R.location);
  // un décorateur parti n'est proposé que sur l'annonce qui le nomme encore
  $('a-decorateur').value = '';
  remplirSelect('a-decorateur', DECORATEURS.filter(d => !d.parti || d.id === F.decorateurId).map(d => ({ valeur: d.id, libelle: d.parti ? `${d.nom} (parti, non affiché)` : d.nom })), { placeholder: 'Ne pas afficher', rechercher: DECORATEURS.length > 10 });
  $('a-decorateur').value = F.decorateurId ?? ''; $('a-decorateur').dispatchEvent(new Event('change'));
  dessinerPhotos(); dessinerRubrique(); dessinerPrix(); dessinerDetails(); dessinerEtat(); apercuAnnonce();
  $('champs').disabled = !PEUT; $('fiche').querySelector('.service-fiche-pied').classList.toggle('cache', !PEUT);   // en lecture seule, pas de barre vide
  $('supprimer-annonce').classList.toggle('cache', !a); $('enregistrer-annonce').disabled = false;   // l'envoi d'une fiche fermée peut l'avoir laissé grisé
  $('enregistrer-annonce').textContent = a ? 'Enregistrer' : 'Ajouter l’annonce';
  $('modale-annonce').classList.remove('cache');
  $('fiche').querySelector('.service-fiche-corps').scrollTop = 0;
  (PEUT ? $('a-titre') : $('fermer-annonce')).focus({ preventScroll: true });
}
// un clic sur une pastille ou une photo compte comme une saisie : la coque demande avant de fermer sans enregistrer
const saisi = () => { $('modale-annonce').setAttribute('data-saisie', ''); apercuAnnonce(); };
const liberer = p => { if (p.urlMini.startsWith('blob:')) URL.revokeObjectURL(p.urlMini); };   // envoyée ou non, elle retient la photo en mémoire
const fermerAnnonce = () => { $('modale-annonce').classList.add('cache'); F?.photos.forEach(liberer); F = null; };
$('fermer-annonce').addEventListener('click', fermerAnnonce);
$('modale-annonce').addEventListener('click', e => { if (e.target.id === 'modale-annonce') fermerAnnonce(); });

$('fiche').addEventListener('input', e => {
  const c = e.target;
  if (!F || c.type === 'file') return;
  if (c.id.startsWith('v-')) F.valeurs[c.id.slice(2)] = c.value;
  else if (c.id === 'a-une') F.aLaUne = c.checked;
  else if (c.id === 'a-visible') F.masquee = !c.checked;
  else if (['a-titre', 'a-texte', 'a-prixVente', 'a-prixLoyer'].includes(c.id)) F[c.id.slice(2)] = c.value;
  else return;
  saisi();
});
$('a-decorateur').addEventListener('change', e => { const v = Number(e.target.value) || null; if (F && v !== F.decorateurId) { F.decorateurId = v; saisi(); } });
$('fiche').addEventListener('click', e => {
  const b = e.target.closest('[data-choix]');
  if (!b) return;
  const [quoi, v, rang] = b.dataset.choix.split('.');
  if (quoi === 'rubrique') { F.rubriqueId = Number(v); dessinerRubrique(); dessinerDetails(); }
  else if (quoi === 'offre' || quoi === 'periode') { F[quoi] = v; dessinerPrix(); }
  else if (quoi === 'etat') { F.reservee = v === 'reserve'; dessinerEtat(); }
  else if (quoi === 'oui') { F.valeurs[v] = F.valeurs[v] !== true; dessinerDetails(); }
  else { const d = R.details.find(x => x.id === Number(v)), pris = carteAnnonce.reponses(d, F), c = d.choix[rang]; F.valeurs[v] = pris.includes(c) ? pris.filter(x => x !== c) : [...pris, c]; dessinerDetails(); }
  $('fiche').querySelector(`[data-choix="${b.dataset.choix}"]`)?.focus({ preventScroll: true });
  saisi();
});

// ---- photos : réduites ici (une photo de téléphone pèse 5 à 10 Mo), envoyées à l'enregistrement ----
async function reduire(fichier) {
  const image = await createImageBitmap(fichier), k = Math.min(1, PHOTO_COTE / Math.max(image.width, image.height)), toile = document.createElement('canvas');
  toile.width = Math.max(1, Math.round(image.width * k)); toile.height = Math.max(1, Math.round(image.height * k));
  const dessin = toile.getContext('2d');
  dessin.fillStyle = '#fff'; dessin.fillRect(0, 0, toile.width, toile.height);   // JPEG : une transparence deviendrait noire
  dessin.drawImage(image, 0, 0, toile.width, toile.height); image.close();
  return new Promise((ok, non) => toile.toBlob(b => (b ? ok(b) : non(new Error())), 'image/jpeg', 0.86));
}
$('photos-ajouter').addEventListener('click', () => $('photos-fichiers').click());
$('photos-fichiers').addEventListener('change', async e => {
  const choisis = [...e.target.files], place = PHOTOS_MAX - F.photos.length, fiche = F, refusees = [];
  e.target.value = '';
  if (!choisis.length) return;
  $('photos-ajouter').disabled = $('enregistrer-annonce').disabled = true;
  for (const f of choisis.slice(0, place)) {
    try { const fichier = await reduire(f); fiche.photos.push({ fichier, urlMini: URL.createObjectURL(fichier) }); } catch { refusees.push(f.name); }
    if (F !== fiche) { fiche.photos.forEach(liberer); break; }   // fiche fermée pendant la lecture
    dessinerPhotos();
  }
  if (F !== fiche) return;
  $('enregistrer-annonce').disabled = false;
  dessinerPhotos(); saisi();
  gestion.message('zone-message-annonce', [choisis.length > place && `${PHOTOS_MAX} photos au plus : ${choisis.length - place} n’${choisis.length - place > 1 ? 'ont' : 'a'} pas été ajoutée${choisis.length - place > 1 ? 's' : ''}.`, refusees.length && `Image illisible, à enregistrer en JPEG, PNG ou WebP : ${refusees.join(', ')}.`].filter(Boolean).join(' '));
});
$('photos').addEventListener('click', e => {
  const b = e.target.closest('[data-photo-retirer]');
  if (!b) return;
  const [p] = F.photos.splice(Number(b.closest('li').dataset.photo), 1);
  if (p.id) F.retirees.push(p.id);
  liberer(p);
  dessinerPhotos(); saisi(); $('photos-ajouter').focus();
});
triable($('photos'), { ligne: 'li', poignee: '.an-photo-deplacer', surReordre: li => {
  const place = [...$('photos').children].indexOf(li);
  F.photos = [...$('photos').children].map(x => F.photos[Number(x.dataset.photo)]);
  dessinerPhotos(); $('photos').children[place].querySelector('button').focus();
  saisi();
} });
// envoi par lots : chaque photo reçoit son identifiant dès que son lot est arrivé, un nouvel essai ne renvoie que le reste
async function envoyerPhotos(fiche) {
  for (let reste; (reste = fiche.photos.filter(p => p.fichier)).length;) {
    const lot = []; let poids = 0;
    for (const p of reste) { if (lot.length === LOT_MAX || lot.length && poids + p.fichier.size > ENVOI_MAX) break; lot.push(p); poids += p.fichier.size; }
    const corps = new FormData(); lot.forEach((p, i) => corps.append('images', p.fichier, `photo-${i}.jpg`));
    fiche.lot = lot;   // reste posé si la réponse n'arrive pas : voir relirePhotos
    const { ids } = await socle.api(`/api/annonces/${fiche.id}/photos`, { method: 'POST', body: corps });
    lot.forEach((p, i) => { p.id = ids[i]; delete p.fichier; });
    fiche.lot = null;
  }
}
// après un envoi resté sans réponse : le lot a pu être enregistré (tout ou rien, à la suite, dans l'ordre d'envoi)
// shortcut: reconnu au nombre de photos inconnues ; un serveur encore en train de les traiter, ou un ajout par quelqu'un d'autre au
// même moment, peut donner des doublons. Un identifiant d'envoi par photo côté serveur si cela arrive.
async function relirePhotos(fiche) {
  const lot = fiche.lot;
  if (!lot) return;
  const enLigne = (await socle.api('/api/annonces')).annonces.find(a => a.id === fiche.id)?.photos ?? [];
  const connues = new Set([...fiche.photos.map(p => p.id), ...fiche.retirees]), recues = enLigne.filter(p => !connues.has(p.id));
  if (recues.length === lot.length) lot.forEach((p, i) => {
    p.id = recues[i].id; delete p.fichier;
    if (!fiche.photos.includes(p)) fiche.retirees.push(p.id);   // retirée de la fiche depuis l'échec
  });
  fiche.lot = null;
}

$('fiche').addEventListener('submit', async e => {
  e.preventDefault();
  const fiche = F, nouvelle = !fiche.id, aEnvoyer = fiche.photos.some(p => p.fichier), bouton = $('enregistrer-annonce');
  const corps = () => ({ titre: fiche.titre, texte: fiche.texte, rubriqueId: fiche.rubriqueId, offre: fiche.offre, prixVente: fiche.prixVente, prixLoyer: fiche.prixLoyer, periode: fiche.periode, reservee: fiche.reservee, masquee: fiche.masquee, aLaUne: fiche.aLaUne, decorateurId: fiche.decorateurId, valeurs: fiche.valeurs, photos: fiche.photos.filter(p => p.id).map(p => p.id), photosRetirees: fiche.retirees, majLe: fiche.majLe });
  // majLe : le serveur refuse d'écraser ce qu'une autre personne a changé depuis l'ouverture ; chaque PUT rend le nouveau
  const enregistrer = async () => { fiche.majLe = (await socle.api(`/api/annonces/${fiche.id}`, { method: 'PUT', body: corps() })).majLe; };
  gestion.message('zone-message-annonce', '');
  bouton.disabled = $('champs').disabled = true; bouton.textContent = aEnvoyer ? 'Envoi des photos…' : 'Enregistrement…';
  let creee = false;
  ENVOIS.add(fiche);
  try {
    if (nouvelle) { const a = await socle.api('/api/annonces', { method: 'POST', body: corps() }); fiche.id = a.id; fiche.majLe = a.majLe; creee = true; }
    else { await relirePhotos(fiche); await enregistrer(); }   // avant l'envoi : les photos retirées libèrent la place, un conflit n'ajoute rien
    if (aEnvoyer) { await envoyerPhotos(fiche); await enregistrer(); }
    gestion.notifier(nouvelle ? 'Annonce ajoutée ✓' : 'Annonce enregistrée ✓');
    await charger().catch(() => {});   // liste à jour avant de rendre la main : rouvrir sur l'ancienne serait refusé
    const ici = F === fiche;   // fermée entre-temps : la fenêtre ouverte est peut-être celle d'une autre annonce
    if (ici) { $('champs').disabled = false; fermerAnnonce(); }
    if (!F && (ici || document.activeElement === document.body)) ($('liste').querySelector(`[data-ouvrir="${fiche.id}"]`) ?? $('nouvelle')).focus();
  } catch (err) {
    await charger().catch(() => {});
    const texte = creee && err.status !== 409 ? `L’annonce est créée, mais ses photos ne sont pas toutes parties : ${err.message}` : err.message;
    if (F !== fiche) return gestion.notifier(`« ${fiche.titre} » : ${texte}`, 'erreur');
    gestion.message('zone-message-annonce', creee && err.status !== 409 ? `${texte} Cliquez sur « Enregistrer » pour réessayer.` : texte);
    $('fiche').querySelector('.service-fiche-corps').scrollTop = 0;
    if (creee) { $('titre-annonce').textContent = fiche.titre; $('supprimer-annonce').classList.remove('cache'); }
  } finally { ENVOIS.delete(fiche); if (F === fiche) { bouton.disabled = false; $('champs').disabled = !PEUT; bouton.textContent = fiche.id ? 'Enregistrer' : 'Ajouter l’annonce'; } }
});
$('supprimer-annonce').addEventListener('click', async () => {
  const fiche = F, nom = fiche.titre.trim() || 'cette annonce';
  if (!await gestion.confirmer('L’annonce et ses photos seront effacées. Pour seulement la retirer du site, éteignez « Visible sur le site ».', `Supprimer l’annonce « ${nom} » ?`, 'Supprimer l’annonce', { danger: true })) return;
  try { await socle.api(`/api/annonces/${fiche.id}`, { method: 'DELETE' }); gestion.notifier('Annonce supprimée ✓'); if (F === fiche) fermerAnnonce(); await charger(); if (!F) $('nouvelle').focus(); }
  catch (err) { if (F === fiche) gestion.message('zone-message-annonce', err.message); else gestion.notifier(`« ${nom} » : ${err.message}`, 'erreur'); }
});

gestion.coque('annonces').then(async moi => {
  if (!moi) return;
  PEUT = socle.peut(moi, 'annonces');
  const regle = socle.peut(moi, 'annonces-parametrer');
  try {
    if (regle && location.hash === '#reglages') onglet('reglages');
    await charger();
    if (regle) appliquer(R);   // annonces-reglages.js
    const citee = ANNONCES.find(a => a.id === Number(new URLSearchParams(location.search).get('annonce')));   // « Ouvrir l'annonce » d'une demande
    if (citee) ouvrirAnnonce(citee);
  } catch (e) { $('attente').classList.add('cache'); $('liste').replaceChildren(); gestion.message('zone-message', e.message); }
});
