/* GESTION — coffres du module « stock » dans la page Bot Discord : bandeau « Nouveau coffre à nommer », bouton de l'abonnement
   Coffres, fiche latérale (nom, qui voit le coffre) et messages non compris de l'onglet Événements reçus. Un coffre apparaît seul à
   son premier mouvement ; les salons s'ajoutent dans le bot. Chargé après webhooks.js. Serveur : routes/stock.ts (permission « webhooks »). */
(() => {
  const $ = id => document.getElementById(id), e = s => socle.esc(s), type = 'monitoring.storage';
  const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const parNom = (a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base', numeric: true });
  let COFFRES = [], GRADES = [], edite = null, cherche = '', charge = false;
  const origine = c => (c.numero ? `Coffre d’entreprise n° ${c.numero}` : c.salon ? `Salon ${c.nomSalon ? `#${c.nomSalon}` : c.salon}` : c.position ? `Coffre d’entreprise en ${c.position}` : 'Coffre non identifié');
  const quiVoit = c => (c.ferme ? 'Réservé : vous n’y avez pas accès' : !c.nom ? 'Masqué tant qu’il n’a pas de nom' : !c.grades ? 'Visible par tous ceux qui consultent le stock' : c.libelles.length ? `Réservé : ${c.libelles.join(', ')}` : 'Réservé aux administrateurs');
  const sansNom = () => COFFRES.filter(c => c.nom === '');

  async function charger() {
    const r = await socle.api('/api/stock/coffres');
    COFFRES = r.coffres; GRADES = r.grades; charge = true; afficher();
  }
  function afficher() {
    const l = sansNom(), un = l.length === 1, n = COFFRES.length;
    $('a-nommer').innerHTML = l.length ? `<div class="contrat-bandeau contrat-bandeau--proche stock-bandeau">${gestion.ico('alerte')}<p><strong>${un ? 'Nouveau coffre à nommer' : `${l.length} nouveaux coffres à nommer`}</strong>${un ? `${e(origine(l[0]))}. Il reste masqué dans le stock tant qu’il n’a pas de nom.` : `${l.slice(0, 3).map(c => e(origine(c))).join(', ')}${l.length > 3 ? ` et ${l.length - 3} autre${l.length > 4 ? 's' : ''}` : ''}. Ils restent masqués dans le stock tant qu’ils n’ont pas de nom.`}</p><button type="button" class="btn btn-or btn-petit" id="b-nommer">${un ? 'Nommer ce coffre' : 'Nommer les coffres'}</button></div>` : '';
    const zone = document.querySelector(`#liste-abonnements [data-type="${type}"] [data-coffres]`);
    if (zone && charge) zone.innerHTML = `<button type="button" class="btn btn-fantome btn-petit" id="b-coffres">${n > 1 ? `Gérer les ${n} coffres` : n ? 'Gérer le coffre' : 'Relier un coffre'}</button>${l.length ? ` <span class="puce puce-alerte">${l.length} à nommer</span>` : ''}`;
  }
  window.afficherCoffres = afficher;   // webhooks.js redessine la liste des abonnements

  // ---- fiche latérale ----
  const aideAcces = (reserve, n) => (!reserve ? 'Avec la permission « Consulter le stock ».' : !GRADES.length ? 'Aucun grade n’a la permission « Consulter le stock » : seuls les administrateurs le verront.' : n ? 'Les administrateurs le voient aussi.' : 'Aucun grade choisi : seuls les administrateurs le verront.');
  function ligneCoffre(c) {
    if (edite === c.id) {
      const reserve = !!c.grades;
      return `<div class="ligne-coffre ligne-coffre--edition"><div class="champ"><label for="c-nom">Nom du coffre</label><input id="c-nom" type="text" maxlength="40" autocomplete="off" value="${e(c.nom)}"><small>${e(origine(c))}</small></div><div class="acces-coffre"><p id="acces-titre">Qui voit ce coffre dans le stock ?</p><div class="segment-mode" role="group" aria-labelledby="acces-titre">${[['tous', 'Tous les grades'], ['grades', 'Certains grades']].map(([v, l]) => { const on = (v === 'grades') === reserve; return `<button type="button" class="segment-mode-bouton${on ? ' actif' : ''}" data-acces="${v}" aria-pressed="${on}">${l}</button>`; }).join('')}</div><div class="service-etiquettes-choix${reserve ? '' : ' cache'}" id="acces-grades" role="group" aria-label="Grades qui voient ce coffre">${GRADES.map(g => { const on = !!c.grades?.includes(g.cle); return `<button type="button" class="service-etiquette-choix${on ? ' actif' : ''}" data-grade="${e(g.cle)}" aria-pressed="${on}">${e(g.libelle)}</button>`; }).join('')}</div><small id="acces-aide" aria-live="polite">${aideAcces(reserve, c.grades?.length)}</small></div><div id="message-coffre"></div><div class="ligne-coffre-actions"><button type="button" class="btn btn-or btn-petit" id="b-coffre">Enregistrer le coffre</button><button type="button" class="btn btn-danger btn-petit" id="b-annuler-coffre">Annuler</button></div></div>`;
    }
    const action = c.ferme ? '' : c.nom ? `<button type="button" class="actions-icone" data-nommer="${c.id}" aria-label="Modifier ${e(c.nom)}">${gestion.ico('pencil')}</button>` : `<button type="button" class="btn btn-or btn-petit" data-nommer="${c.id}">Nommer</button>`;
    return `<div class="ligne-coffre${c.nom === '' ? ' ligne-coffre--sans-nom' : ''}"><div class="ligne-nom"><strong>${c.ferme ? 'Coffre réservé' : c.nom ? e(c.nom) : 'Coffre à nommer'}</strong><small>${e(origine(c))}, dernier événement : ${c.dernierLe ? dateHeure(c.dernierLe) : 'aucun'}</small><small class="acces-ligne">${c.nom && !c.grades ? '' : gestion.ico('lock')}${e(quiVoit(c))}</small></div>${action}</div>`;
  }
  function liste() {
    const l = COFFRES.filter(c => norm(`${c.nom ?? 'réservé'} ${origine(c)}`).includes(norm(cherche))).sort((a, b) => (a.nom !== '') - (b.nom !== '') || parNom(a.nom ?? '', b.nom ?? ''));
    $('l-coffres').innerHTML = l.map(ligneCoffre).join('') || `<p class="comptes-vide">${COFFRES.length ? 'Aucun coffre ne correspond à cette recherche.' : 'Aucun coffre pour l’instant. Il apparaît ici à son premier dépôt ou retrait.'}</p>`;
  }
  function vueCoffres() {
    $('tiroir-coffres-titre').textContent = 'Coffres'; $('tiroir-coffres-sous-titre').textContent = 'Leur nom, et qui les voit dans la page Stock.';
    $('tiroir-coffres-corps').innerHTML = `<div class="comptes-recherche recherche-coffre"><svg class="ico" aria-hidden="true"><use href="#ico-search"></use></svg><input type="search" id="r-coffres" data-sans-confirmation aria-label="Rechercher un coffre" placeholder="Nom, salon ou numéro" value="${e(cherche)}"></div><div id="l-coffres"></div>`;
    $('tiroir-coffres-pied').innerHTML = `<button type="button" class="btn btn-fantome" id="b-relier">${gestion.ico('plus')} Relier un coffre</button>`; liste();
  }
  function vueRelier() {
    $('tiroir-coffres-titre').textContent = 'Relier un coffre'; $('tiroir-coffres-sous-titre').textContent = 'Il apparaît sur le site à son premier dépôt ou retrait.';
    $('tiroir-coffres-corps').innerHTML = `<h3>Coffre de l’entreprise</h3><p class="aide-coffre">Rien à régler : tous passent par le salon commun. Faites un dépôt en jeu, puis donnez-lui un nom ici.</p><h3>Autre coffre</h3><ol class="webhooks-etapes"><li><div><strong>Choisissez son salon Discord</strong><p>Le salon où le jeu écrit les dépôts et retraits de ce coffre, et de lui seul.</p></div></li><li><div><strong>Ajoutez ce salon au bot</strong><p>Dans le panneau « Monitoring » du bot, ajoutez un salon de coffre.</p></div></li><li><div><strong>Faites un dépôt en jeu</strong><p>Le coffre apparaît dans la liste. Il reste à le nommer.</p></div></li></ol>`;
    $('tiroir-coffres-pied').innerHTML = `<button type="button" class="btn btn-fantome" id="b-retour-coffres">${gestion.fleche('gauche')} Retour aux coffres</button>`; $('tiroir-coffres-corps').scrollTop = 0;
  }
  function ouvrir(id = null) {
    edite = id; cherche = ''; vueCoffres(); $('tiroir-coffres').classList.remove('cache'); $('tiroir-coffres-corps').scrollTop = 0;
    (id === null ? $('fermer-tiroir-coffres') : $('c-nom')).focus();
  }
  const fermer = () => { $('tiroir-coffres').classList.add('cache'); edite = null; ($('b-coffres') || $('onglet-abonnements')).focus(); };
  function choisirAcces(b) {   // un clic sur un bouton n'est pas une saisie pour la coque : la marquer, sinon fermer perdrait le choix sans prévenir
    const poser = (x, on) => { x.classList.toggle('actif', on); x.setAttribute('aria-pressed', on); };
    if (b.dataset.grade) poser(b, !b.classList.contains('actif')); else document.querySelectorAll('[data-acces]').forEach(x => poser(x, x === b));
    const reserve = !document.querySelector('[data-acces=tous].actif');
    $('acces-grades').classList.toggle('cache', !reserve); $('acces-aide').textContent = aideAcces(reserve, document.querySelectorAll('#acces-grades .actif').length); $('tiroir-coffres').setAttribute('data-saisie', '');
  }
  async function enregistrer() {
    const nom = $('c-nom').value.trim(), id = edite, b = $('b-coffre');
    if (!nom) { gestion.message('message-coffre', 'Donnez un nom au coffre.'); return $('c-nom').focus(); }
    b.disabled = true;
    try {
      const grades = document.querySelector('[data-acces=tous].actif') ? null : [...document.querySelectorAll('#acces-grades .actif')].map(x => x.dataset.grade);
      await socle.api(`/api/stock/coffres/${id}`, { method: 'PUT', body: { nom, grades } });
      oublierSaisie($('tiroir-coffres')); await charger();
      edite = sansNom()[0]?.id ?? null; liste();   // le suivant à nommer s'ouvre aussitôt
      (edite === null ? document.querySelector(`[data-nommer="${id}"]`) : $('c-nom'))?.focus(); gestion.notifier('Coffre enregistré.');
    } catch (err) { b.disabled = false; gestion.message('message-coffre', err.message); }
  }
  document.addEventListener('click', ev => {
    if (ev.target.id === 'tiroir-coffres') return fermer();
    const b = ev.target.closest('button'); if (!b) return;
    if (b.id === 'b-nommer') ouvrir(sansNom()[0].id);
    else if (b.id === 'b-coffres') { ouvrir(); if (!COFFRES.length) { vueRelier(); $('b-retour-coffres').focus(); } }
    else if (b.dataset.nommer) { edite = +b.dataset.nommer; liste(); $('c-nom').focus(); $('c-nom').select(); }
    else if (b.dataset.acces || b.dataset.grade) choisirAcces(b);
    else if (b.id === 'b-coffre') enregistrer();
    else if (b.id === 'b-annuler-coffre') { const i = edite; edite = null; oublierSaisie($('tiroir-coffres')); liste(); document.querySelector(`[data-nommer="${i}"]`)?.focus(); }
    else if (b.id === 'b-relier') { edite = null; vueRelier(); $('b-retour-coffres').focus(); }
    else if (b.id === 'b-retour-coffres') { vueCoffres(); $('b-relier').focus(); }
    else if (b.id === 'fermer-tiroir-coffres') fermer();
  });
  document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.id === 'c-nom') { ev.preventDefault(); enregistrer(); } });
  document.addEventListener('input', ev => { if (ev.target.id === 'r-coffres') { cherche = ev.target.value; edite = null; liste(); } });

  // ---- Événements reçus : messages de coffre que le bot n'a pas su lire ----
  window.afficherIncompris = async () => {
    try {
      const { logs } = await socle.api('/api/stock/incompris');
      $('incompris').innerHTML = logs.length ? `<section class="coffres-incompris" aria-labelledby="incompris-titre"><h2 id="incompris-titre">Messages de coffre non compris</h2><p>Le bot les a reçus sans pouvoir en lire l’objet ou la quantité : le stock n’en tient pas compte. Transmettez leur texte à la personne qui s’occupe du bot.</p><div class="liste-lignes">${logs.map(l => `<div class="ligne-liste"><span class="ligne-cellule">${dateHeure(l.date)}</span><span class="ligne-cellule">${l.origine ? e(l.origine.nom || origine(l.origine)) : 'Coffre non identifié'}</span><span class="ligne-cellule coffres-texte">${e(l.texte || 'Texte effacé')}</span></div>`).join('')}</div></section>` : '';
    } catch { $('incompris').innerHTML = ''; }
  };

  // module éteint : l'abonnement n'est pas déclaré, rien ne s'affiche
  window.demarrerCoffres = async m => {
    if (m.modules && !m.modules.includes('stock')) { window.afficherIncompris = null; return; }
    try {
      await charger();
      if (new URLSearchParams(location.search).has('coffres')) ouvrir(sansNom()[0]?.id ?? null);
    } catch (err) { gestion.message('zone-message', `Impossible de charger les coffres : ${err.message}`); }
  };
})();
