/* GESTION — Quota : les ventes d'une personne (panneau), la saisie à la main d'une vente et l'onglet Réglages
   (produits et objectifs). Chargé après quota.js, dont il reprend l'état (RUN, PALIERS_RUN, chargerRun). Les droits
   sont revérifiés par le serveur (entreprise/ventes.ts). */
const $v = id => document.getElementById(id);
const nbVente = n => n.toLocaleString('fr-FR');
const dateCourte = instant => new Date(instant).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Paris' });
const heureCourte = instant => new Date(instant).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const optionsDe = (liste, choisi) => liste.map(([v, t]) => `<option value="${v}"${String(v) === String(choisi ?? '') ? ' selected' : ''}>${echapper(t)}</option>`).join('');

// ---------- le panneau ----------
let PERSONNE = null, ENVOYER = null, CLIC = null;   // personne dont on lit les ventes (null : ajout direct)

function ouvrirPanneau(titre, sousTitre, corps, pied, focus) {
  nettoyerSelectsPortee('tv');
  $v('tv-titre').textContent = titre;
  $v('tv-sous').textContent = sousTitre;
  $v('tv-corps').innerHTML = corps;
  $v('tv-pied').innerHTML = pied;
  $v('tv-pied').classList.toggle('cache', !pied);
  $v('tv-corps').querySelectorAll('select').forEach(s => ameliorerSelect(s, null, 'tv', s.id === 'v-emp'));
  $v('tv-corps').scrollTop = 0;
  // à l'ouverture, la règle commune des fenêtres place le focus ; ensuite le contenu change sous lui
  const dejaOuvert = !$v('tiroir-ventes').classList.contains('cache');
  $v('tiroir-ventes').classList.remove('cache');
  if (dejaOuvert) ((focus && $v('tv-corps').querySelector(focus)) ?? $v('tiroir-ventes').querySelector('[data-fermer]')).focus();
}
function fermerPanneau() {
  $v('tiroir-ventes').classList.add('cache');
  nettoyerSelectsPortee('tv');
  fermerDateOuverte();
  // le tableau a pu être redessiné depuis l'ouverture : la règle commune ne retrouve plus le bouton d'origine
  const cible = PERSONNE ? `#run-quota-corps tr[data-personne="${PERSONNE.id}"] button` : '#vente-ajouter';
  setTimeout(() => { const a = document.activeElement; if (a === document.body || $v('tiroir-ventes').contains(a)) (document.querySelector(cible) ?? $v('run-recherche')).focus(); }, 50);
}
$v('tiroir-ventes').addEventListener('click', ev => {
  if (ev.target === $v('tiroir-ventes') || ev.target.closest('[data-fermer]')) fermerPanneau();
});
$v('tv-form').addEventListener('submit', ev => { ev.preventDefault(); ENVOYER?.(); });
$v('tv-form').addEventListener('click', ev => CLIC?.(s => ev.target.closest(s)));

async function fichePersonne(id, focus) {
  const g = id ? RUN.employes.find(e => e.id === id) : ligneSansVendeur() ?? { id: 0, nomComplet: 'Vendeur non reconnu', unites: 0, quota: 0 };
  if (!g) return fermerPanneau();
  let donnees;
  try { donnees = await socle.api(`/api/run/ventes?semaine=${RUN_SEMAINE}&employe=${id}`); }
  catch (e) { gestion.notifier(e.message, 'erreur'); return; }
  PERSONNE = g;
  const { figee, droit, ventes } = donnees;
  const actives = ventes.filter(v => !v.supprimee), supprimees = ventes.filter(v => v.supprimee);
  const haut = PALIERS_RUN.filter(p => g.unites >= p.seuil).sort((a, b) => b.seuil - a.seuil)[0];
  const ligne = v => `<button type="button" class="vente-ligne${v.supprimee ? ' vente-ligne--supprimee' : ''}" data-vente="${v.id}"><span class="vente-texte"><b>${nbVente(v.quantite)} ${echapper(v.produit)}</b><small>${dateCourte(v.instant)}${v.manuelle ? '' : ` à ${heureCourte(v.instant)}`} · ${v.manuelle ? 'ajoutée à la main' : `reçue du jeu${v.journal.length ? ', attribuée à la main' : ''}`}</small></span>${gestion.fleche('suivant')}</button>`;
  const { etat, pourcentage } = etatEtLargeur(g.unites, g.quota);
  const interdit = { soi: 'Vos propres ventes : une personne d’un grade supérieur doit les corriger.', grade: 'Cet employé a un grade égal ou supérieur au vôtre.', relier: 'Reliez d’abord la fiche à son compte Discord.' }[droit];
  ouvrirPanneau(g.nomComplet, g.id ? `${g.gradeLibelle}${PALIERS_RUN.length ? ` · prime ${formaterMontant(haut ? haut.prime : 0)}` : ''}` : 'Le nom reçu du jeu ne correspond à aucun employé. Ouvrez une vente pour l’attribuer.',
    `${g.quota > 0 ? `<div class="run-barre run-etat-${etat}" role="progressbar" aria-valuenow="${pourcentage}" aria-valuemin="0" aria-valuemax="100" aria-label="Quota de ${echapper(g.nomComplet)}"><div class="run-barre-remplie run-etat-${etat}" style="width:${pourcentage}%"></div></div>` : ''}
    <p><b>${nbVente(g.unites)}</b>${g.quota > 0 ? ` sur ${nbVente(g.quota)}` : ''}</p>
    ${interdit && !figee ? `<p class="quota-info">${gestion.ico('lock')}<span>${interdit}</span></p>` : ''}
    <h3 class="vente-titre">Ventes de la semaine</h3>${actives.map(ligne).join('') || '<p class="run-vide">Aucune vente cette semaine.</p>'}
    ${supprimees.length ? `<h3 class="vente-titre">Supprimées</h3>${supprimees.map(ligne).join('')}` : ''}`,
    g.id && droit === 'oui' && !figee ? '<button type="button" class="btn btn-or pied-principal" data-ajouter>Ajouter une vente</button>' : '', focus);
  ENVOYER = null;
  CLIC = t => {
    if (t('[data-vente]')) ficheVente(ventes.find(v => v.id === +t('[data-vente]').dataset.vente), donnees);
    if (t('[data-ajouter]')) ficheVente(null, donnees);
  };
}

// jour proposé à l'ajout : aujourd'hui, ou le dimanche de la semaine passée qu'on consulte
const jourPropose = () => (RUN_SEMAINE === SEMAINE_COURANTE ? jourParisISO(new Date())
  : new Date(Date.parse(`${decalerSemaine(RUN_SEMAINE, 1)}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10));

// v : null pour un ajout ; liste : la réponse des ventes de PERSONNE (absente quand on ajoute depuis la page)
function ficheVente(v, liste) {
  const depuis = liste ? PERSONNE : null;
  const figee = liste ? liste.figee : RUN.figee;
  const neuf = !v;
  const cible = v?.employeId ? RUN.employes.find(e => e.id === v.employeId) : null;
  const droit = neuf ? 'oui' : liste.droit === 'lecture' ? 'lecture' : cible ? cible.droit : 'oui';
  const modifiable = neuf || (!figee && droit === 'oui' && (v.manuelle || v.attribuable));
  const bloque = !modifiable || !!v?.supprimee;
  const off = bloque || (v && !v.manuelle) ? ' disabled' : '';

  const personnes = RUN.employes.filter(e => e.droit === 'oui').map(e => [e.id, e.nomComplet]).sort((a, b) => a[1].localeCompare(b[1], 'fr'));
  if (cible && !personnes.some(p => p[0] === cible.id)) personnes.unshift([cible.id, cible.nomComplet]);
  if (neuf && !depuis?.id) personnes.unshift(['', 'Choisir']);
  if (v && !v.employeId) personnes.unshift(['', 'Vendeur non reconnu']);
  const produits = RUN.produits.map(p => [p.id, p.nom]);
  if (v && !produits.some(p => p[0] === v.produitId)) produits.unshift([v.produitId ?? '', v.produit]);
  if (neuf && produits.length > 1) produits.unshift(['', 'Choisir']);
  const avecProduit = RUN.produits.length > 0 || !!v;

  const pourquoi = neuf ? '' : v.supprimee ? 'Cette vente est supprimée : elle ne compte plus.'
    : figee ? 'Semaine validée dans la DOT : cette vente ne change plus.'
    : droit === 'soi' ? 'C’est votre propre vente : une personne d’un grade supérieur doit la corriger.'
    : droit === 'grade' ? 'Cet employé a un grade égal ou supérieur au vôtre.'
    : droit === 'relier' ? 'Reliez d’abord la fiche à son compte Discord.'
    : droit === 'lecture' ? ''
    : v.attribuable ? 'Le jeu a envoyé un nom inconnu : choisissez l’employé. Le reste ne change pas.'
    : v.manuelle ? '' : 'Reçue du jeu : elle ne se modifie pas et ne se supprime pas.';

  const historique = neuf ? '' : `<h3 class="vente-titre">Historique</h3><ul class="vente-journal">
    ${v.recu ? `<li>${dateCourte(v.instant)} à ${heureCourte(v.instant)} · reçue du jeu : ${nbVente(v.quantite)} « ${echapper(v.recu.item)} », vendeur « ${echapper(v.recu.vendeur)} »</li>` : ''}
    ${v.journal.map(e => `<li>${dateCourte(e.le)} à ${heureCourte(e.le)} · ${echapper(e.action)} par ${echapper(e.par || 'un compte supprimé')}${e.detail ? ` : ${echapper(e.detail)}` : ''}</li>`).join('')}</ul>`;

  const pied = neuf ? '<button class="btn btn-or pied-principal">Ajouter</button>'
    : !modifiable ? ''
    : v.supprimee ? '<button type="button" class="btn btn-or pied-principal" data-retablir>Rétablir la vente</button>'
    : v.attribuable ? '<button class="btn btn-or pied-principal">Enregistrer</button>'
    : `<button type="button" class="btn btn-danger pied-secondaire" data-supprimer>${gestion.ico('trash')} Supprimer</button><button class="btn btn-or pied-principal">Enregistrer</button>`;

  ouvrirPanneau(neuf ? 'Ajouter une vente' : `${nbVente(v.quantite)} ${v.produit}`, neuf ? 'Quand le jeu ne l’a pas transmise.' : v.manuelle ? 'Ajoutée à la main' : 'Reçue du jeu', `
    ${depuis ? `<button type="button" class="vente-retour" data-retour>${gestion.fleche('gauche')}Ventes : ${echapper(depuis.nomComplet)}</button>` : ''}
    ${pourquoi ? `<p class="quota-info">${gestion.ico(v.supprimee || v.attribuable ? 'info' : 'lock')}<span>${pourquoi}</span></p>` : ''}
    <div class="champ"><label for="v-emp">Employé</label><select id="v-emp"${bloque ? ' disabled' : ''}>${optionsDe(personnes, v ? v.employeId : depuis?.id)}</select></div>
    <div class="vente-champs">
      ${avecProduit ? `<div class="champ"><label for="v-prod">Produit</label><select id="v-prod"${off}>${optionsDe(produits, v ? v.produitId : '')}</select></div>` : ''}
      <div class="champ"><label for="v-q">Quantité</label><input type="text" id="v-q" inputmode="numeric" maxlength="7" value="${v?.quantite ?? ''}"${off}></div>
    </div>
    <div class="champ"><label for="v-jour">Date de la vente</label><input type="date" id="v-jour"${off}></div>
    ${neuf || v.manuelle ? `<div class="champ"><label for="v-motif">Pourquoi l’ajouter à la main ?</label><input type="text" id="v-motif" maxlength="200" placeholder="Bot hors ligne, n° de ticket" value="${echapper(v?.motif ?? '')}"${off}></div>` : ''}
    <p class="champ-erreur" id="v-erreur" role="alert" hidden></p>
    ${historique}`, pied, bloque ? '[data-retour]' : neuf && depuis ? '#v-q' : '#v-emp');

  champDateFr($v('v-jour'));
  $v('v-jour').value = v?.jour ?? jourPropose();

  const cle = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;   // un double envoi n'ajoute qu'une vente
  const revenir = async message => {
    gestion.notifier(message);
    oublierSaisie($v('tiroir-ventes'));   // enregistré : un refus plus tard ne doit pas réveiller cette saisie
    await chargerRun();
    if (depuis) await fichePersonne(depuis.id, v && `[data-vente="${v.id}"]`);
    else fermerPanneau();
  };
  const refuser = (champ, texte) => {
    $v('v-erreur').textContent = texte; $v('v-erreur').hidden = false; $v(champ)?.focus();
    // l'envoi a mis la saisie de côté (gestion.js) : refusée, elle reste à protéger
    if ($v('tiroir-ventes').hasAttribute('data-saisie-envoyee')) $v('tiroir-ventes').setAttribute('data-saisie', '');
  };
  let enCours = false;
  const envoyer = async (appel, message) => {
    if (enCours) return;
    enCours = true;
    try { await appel(); await revenir(message); }
    catch (e) { refuser('v-q', e.message); }
    finally { enCours = false; }
  };

  ENVOYER = !pied ? null : () => {
    const employeId = Number($v('v-emp').value) || null;
    if (!employeId) return refuser('v-emp', 'Choisissez un employé.');
    if (v && !v.manuelle) return envoyer(() => socle.api(`/api/run/ventes/${v.id}`, { method: 'PUT', body: { employeId } }), 'Vente enregistrée');
    const quantite = $v('v-q').value.trim(), jour = $v('v-jour').value, motif = $v('v-motif').value.trim();
    const produitId = Number($v('v-prod')?.value) || null;
    if (RUN.produits.length && !produitId && (neuf || v.produitId !== null)) return refuser('v-prod', 'Choisissez un produit.');
    if (!/^\d{1,7}$/.test(quantite) || !+quantite) return refuser('v-q', 'Indiquez une quantité : un nombre entier, au moins 1.');
    if (!jour) return refuser('v-jour', 'Choisissez la date de la vente.');
    if (!motif) return refuser('v-motif', 'Dites en quelques mots pourquoi cette vente est ajoutée à la main.');
    const body = { employeId, produitId, quantite: +quantite, jour, motif };
    return neuf
      ? envoyer(() => socle.api('/api/run/ventes', { method: 'POST', body: { ...body, cle } }), 'Vente ajoutée')
      : envoyer(() => socle.api(`/api/run/ventes/${v.id}`, { method: 'PUT', body }), 'Vente enregistrée');
  };

  CLIC = async t => {
    if (t('[data-retour]')) {
      const fond = $v('tiroir-ventes');
      if (fond.hasAttribute('data-saisie') && !await gestion.confirmer('Ce que vous avez saisi dans cette fiche n’est pas enregistré.', 'Revenir sans enregistrer ?', 'Revenir sans enregistrer', { danger: false })) return;
      oublierSaisie(fond);
      fichePersonne(depuis.id, v && `[data-vente="${v.id}"]`);
    }
    if (t('[data-retablir]')) envoyer(() => socle.api(`/api/run/ventes/${v.id}/retablir`, { method: 'POST', body: {} }), 'Vente rétablie');
    if (t('[data-supprimer]') && await gestion.confirmer(`${nbVente(v.quantite)} ${v.produit} ne compteront plus pour ${cible?.nomComplet ?? 'cette personne'}. Vous pourrez la rétablir.`, 'Supprimer cette vente ?', 'Supprimer la vente')) {
      envoyer(() => socle.api(`/api/run/ventes/${v.id}`, { method: 'DELETE' }), 'Vente supprimée');
    }
  };
}

$v('run-table').addEventListener('click', ev => {
  if (ev.target.closest('a')) return;
  const ligne = ev.target.closest('[data-personne]');
  if (ligne && RUN) { ligne.querySelector('.quota-cellule-ouvrir button')?.focus(); fichePersonne(+ligne.dataset.personne); }
});
$v('vente-ajouter').addEventListener('click', () => { if (!RUN) return; PERSONNE = null; ficheVente(null, null); });

// ---------- réglages : un brouillon, rien n'est pris en compte avant « Enregistrer » ----------
let BROUILLON = [], NOUVEAUX = [], MODIFIE = false;
const cleNom = t => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function noter() { MODIFIE = true; $v('rg-etat').textContent = 'Modifications non enregistrées'; }

function dessinerReglages(focus) {
  const pris = new Set(BROUILLON.map(p => cleNom(p.nom)));
  $v('rg-liste').innerHTML = BROUILLON.map((p, i) => `<div class="rg-ligne" data-i="${i}">
      <div class="champ"><input type="text" id="rg-nom-${i}" maxlength="40" aria-label="Nom de l’item dans le jeu" placeholder="Nom dans le jeu" value="${echapper(p.nom)}" data-champ="nom"></div>
      <div class="rg-fin"><label class="interrupteur"><input type="checkbox" data-champ="compte"${p.compte ? ' checked' : ''}> Compte dans le quota</label>
        <button type="button" class="actions-icone actions-icone--erreur" data-retirer aria-label="Retirer ${echapper(p.nom || 'ce produit')}">${gestion.ico('trash')}</button></div>
    </div>`).join('')
    + (BROUILLON.length ? '' : '<p class="run-vide">Aucun produit : toutes les ventes sont additionnées. Ajoutez-en pour les suivre séparément.</p>')
    + NOUVEAUX.filter(n => !pris.has(cleNom(n.nom))).map(n => `<div class="rg-nouveau"><p>Le jeu a envoyé <b>« ${echapper(n.nom)} »</b><br><small>${n.ventes} vente${n.ventes > 1 ? 's' : ''}, pas encore dans la liste.</small></p><button type="button" class="btn btn-fantome" data-adopter="${echapper(n.nom)}">Ajouter</button></div>`).join('');
  if (focus) { const c = $v('f-reglages').querySelector(focus); c?.focus(); c?.select?.(); }
}

async function ouvrirReglages(force) {
  if (MODIFIE && !force) return;
  try {
    const r = await socle.api('/api/run/reglages');
    BROUILLON = r.produits; NOUVEAUX = r.nouveaux; MODIFIE = false;
    $v('o-run').value = r.objectifRun || ''; $v('o-fact').value = r.objectifFacture || '';
    $v('rg-etat').textContent = ''; $v('rg-erreur').hidden = true;
    dessinerReglages();
  } catch (e) { gestion.notifier(e.message, 'erreur'); }
}

function nouveauProduit(nom = '') {
  BROUILLON.push({ nom, compte: true });
  noter();
  dessinerReglages(`#rg-nom-${BROUILLON.length - 1}`);
}
$v('rg-nouveau').addEventListener('click', () => nouveauProduit());
$v('f-reglages').addEventListener('input', ev => {
  const p = BROUILLON[ev.target.closest('[data-i]')?.dataset.i], champ = ev.target.dataset.champ;
  if (p && champ) p[champ] = champ === 'compte' ? ev.target.checked : ev.target.value;
  noter();
});
$v('f-reglages').addEventListener('click', ev => {
  const nom = ev.target.closest('[data-adopter]')?.dataset.adopter;
  if (nom) return nouveauProduit(nom);
  if (!ev.target.closest('[data-retirer]')) return;
  const i = +ev.target.closest('[data-i]').dataset.i;
  const [p] = BROUILLON.splice(i, 1);
  noter();
  dessinerReglages('#rg-nom-0');
  gestion.notifier(`${p.nom || 'Produit'} retiré. Ses ventes passées gardent leur nom.`, 'succes', () => { BROUILLON.splice(i, 0, p); dessinerReglages(`#rg-nom-${i}`); });
});
$v('f-reglages').addEventListener('submit', async ev => {
  ev.preventDefault();
  const run = $v('o-run').value.trim(), fact = $v('o-fact').value.trim(), noms = BROUILLON.map(p => cleNom(p.nom));
  const vide = noms.indexOf(''), double = noms.findIndex((n, i) => noms.indexOf(n) !== i);
  const [erreur, champ] = vide >= 0 ? ['Écrivez le nom de l’item dans le jeu, ou supprimez le produit.', `rg-nom-${vide}`]
    : double >= 0 ? ['Deux produits portent le même nom.', `rg-nom-${double}`]
    : !/^\d{0,7}$/.test(run) ? ['L’objectif de run est un nombre entier, ou vide.', 'o-run']
    : !/^\d{0,7}$/.test(fact) ? ['L’objectif de facturation est un nombre entier, ou vide.', 'o-fact'] : [];
  const refuser = t => { $v('rg-erreur').textContent = t; $v('rg-erreur').hidden = false; };
  if (erreur) { refuser(erreur); $v(champ).focus(); return; }
  try {
    await socle.api('/api/run/reglages', { method: 'PUT', body: { produits: BROUILLON, objectifRun: run, objectifFacture: fact } });
    await Promise.all([ouvrirReglages(true), chargerRun()]);
    gestion.notifier('Réglages enregistrés');
  } catch (e) { refuser(e.message); }
});
