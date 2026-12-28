/* GESTION — recrutement sur le site (module « recrutement », mode « site »), dans les onglets Candidatures et Réglages de la page Employés (rh.html),
   permissions « rh-voir » (consulter, voter) et « rh-creer » (convoquer, accepter, refuser, annoter). Colonnes par statut ; une carte
   ouvre la fiche (tiroir). Changer de colonne : glisser la carte ou un bouton du pied — mêmes actions, jamais un autre chemin. Droits
   revérifiés par le serveur (entreprise/routes/candidatures.ts). rh.js l'appelle : window.recrutementSite.init(moi). */
(() => {

const $r = id => document.getElementById(id);
// Sortable (44 Ko) ne sert qu'aux onglets Candidatures (mode site) et Réglages (recrutement) : chargé à la première demande, pas avec la page
// (même recette que le catalogue de facturation.js) ; recrutement-reglages.js l'appelle aussi. Sans la bibliothèque, l'ordre reste fixe.
let sortableChargement = null;
window.chargerSortable = () => sortableChargement ||= new Promise(resolve => {
  if (typeof Sortable !== 'undefined') { resolve(); return; }
  const s = document.createElement('script');
  s.src = '/gestion/vendor/Sortable.min.js';
  s.onload = () => resolve();
  s.onerror = () => { sortableChargement = null; resolve(); };
  document.head.appendChild(s);
});
let jetonColonnes = 0;
let CACHE_CANDIDATURES = [], MON_VOTE = null, MOI = null;
let CANDIDATURE_OUVERTE = null, OUVREUR_TIROIR = null;

const COLONNES = [['recue', 'Reçues'], ['entretien', 'Entretien'], ['acceptee', 'Acceptées'], ['refusee', 'Refusées']];
// cible possible depuis cette colonne (une refusée peut être rouverte : le refus était peut-être une erreur) : mêmes transitions
// que les boutons du pied, rien que le serveur n'accepterait pas déjà
const TRANSITIONS = { recue: ['entretien', 'acceptee', 'refusee'], entretien: ['acceptee', 'refusee'], refusee: ['entretien', 'acceptee'] };
const peutGerer = () => !!MOI && socle.peut(MOI, 'rh-creer');
const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;
const dateHeureFr = iso => socle.premier(new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));

async function chargerCandidatures() {
  gestion.message('zone-message-candidatures', '');
  try {
    CACHE_CANDIDATURES = (await socle.api('/api/candidatures')).candidatures || [];
    afficherColonnes();
    if (CANDIDATURE_OUVERTE) await dessinerTiroir();
  } catch (e) { gestion.message('zone-message-candidatures', `Impossible de charger les candidatures : ${String(e.message).replace(/[.]+$/, "")}. Rechargez la page ; si le problème continue, prévenez la personne qui s’occupe du site.`); }
}

function carte(c) {
  return `<button type="button" class="carte-statut candidature-carte" data-ouvrir-candidature="${c.id}" aria-label="Ouvrir la candidature de ${echapper(c.prenom)} ${echapper(c.nom)}">
    <span class="candidature-carte-nom">${echapper(c.prenom)} ${echapper(c.nom)}</span>
    ${c.poste ? `<span class="candidature-carte-poste">${echapper(c.poste)}</span>` : ''}
    <span class="candidature-carte-votes"><span>Pour <b>${c.votes.pour}</b></span><span>Contre <b>${c.votes.contre}</b></span></span>
  </button>`;
}
function afficherColonnes() {
  $r('candidatures-colonnes').innerHTML = COLONNES.map(([statut, libelle]) => {
    const liste = CACHE_CANDIDATURES.filter(c => c.statut === statut);
    return `<div class="colonne-statut">
      <div class="colonne-statut-titre">${echapper(libelle)}<span class="compte-colonne">${liste.length}</span></div>
      <div class="colonne-statut-cartes" data-statut="${statut}">${liste.length ? liste.map(carte).join('') : '<p class="colonne-statut-vide">Aucune.</p>'}</div>
    </div>`;
  }).join('');
  // glisser-déposer : composant commun (glisserColonnes, gestion.js), partagé avec les avis ; sans droit, aucune transition
  // un dessin plus récent annule l'attache en attente (sinon deux instances Sortable sur les mêmes colonnes)
  const jeton = ++jetonColonnes;
  window.chargerSortable().then(() => {
    if (jeton === jetonColonnes && typeof Sortable !== 'undefined') glisserColonnes('#candidatures-colonnes', { carte: '.candidature-carte', transitions: peutGerer() ? TRANSITIONS : {}, surDepot: (item, _de, vers) => deposer(item, vers) });
  });
}
async function deposer(item, vers) {
  const c = CACHE_CANDIDATURES.find(x => x.id === Number(item.dataset.ouvrirCandidature));
  if (c) {
    await decider(c, vers);
  }
  // la carte a déjà bougé (Sortable) : un rechargement la remet dans sa vraie colonne si l'action est annulée ou attend sa saisie
  await chargerCandidatures();
}
$r('candidatures-colonnes').addEventListener('click', e => {
  const c = e.target.closest('[data-ouvrir-candidature]');
  if (c) ouvrirTiroir(Number(c.dataset.ouvrirCandidature));
});

// ---- fiche d'une candidature (tiroir) ----
const candidatureOuverte = () => CACHE_CANDIDATURES.find(c => c.id === CANDIDATURE_OUVERTE);

function sectionDetail(c) {
  return `<dl class="contrat-resume">
    ${c.poste ? `<div><dt>Poste</dt><dd>${echapper(c.poste)}</dd></div>` : ''}
    <div><dt>Discord</dt><dd>${echapper(c.pseudoDiscord)} <small>vérifié</small></dd></div>
    <div><dt>Reçue le</dt><dd>${dateHeureFr(c.creeLe)}</dd></div>
    ${c.entretienLe ? `<div><dt>Entretien</dt><dd>${dateHeureFr(c.entretienLe)}</dd></div>` : ''}
  </dl>
  <section class="tiroir-section" aria-labelledby="titre-piece-candidature">
    <h3 id="titre-piece-candidature">Pièces jointes</h3>
    ${(c.pieces || []).length
      ? `<div class="pieces-apercus">${c.pieces.map(p => `<figure class="piece-apercu"><button type="button" class="candidature-identite-apercu" data-agrandir-piece="${echapper(p.url)}" data-libelle="${echapper(p.libelle)}" aria-label="Agrandir « ${echapper(p.libelle)} » de ${echapper(c.prenom)} ${echapper(c.nom)}"><img src="${echapper(p.urlMini)}" alt="" loading="lazy"></button><figcaption>${echapper(p.libelle)}</figcaption></figure>`).join('')}</div>
         <p class="champ-aide" style="margin:8px 0 0;">Effacées 90 jours après réception. Celle rangée dans la fiche de l’employé lui est transmise à l’acceptation.</p>`
      : `<p class="champ-aide">${c.nombrePieces ? 'Réservées à qui peut voir les pièces d’identité.' : c.statut === 'acceptee' ? 'Aucune autre pièce (celle de la fiche est sur la fiche).' : 'Aucune pièce jointe.'}</p>`}
  </section>
  <section class="tiroir-section" aria-labelledby="titre-reponses-candidature"><h3 id="titre-reponses-candidature">Réponses</h3>${(c.reponses || []).length
    ? c.reponses.map(r => `<p class="champ-aide" style="margin:0 0 2px;">${echapper(r.libelle)}</p><p class="contrat-notes" style="margin:0 0 12px;">${echapper(r.valeur)}</p>`).join('')
    : '<p class="champ-aide">Aucune question posée dans le formulaire.</p>'}</section>`;
}
// une pastille par votant (photo Discord, ou initiales) : qui a voté quoi, pas seulement combien ; le nom complet au survol et pour les lecteurs d'écran
function pastille(v) {
  return v.avatar
    ? `<img class="vote-votant" src="${echapper(v.avatar)}" alt="" title="${echapper(v.nom)}" loading="lazy">`
    : `<span class="vote-votant vote-votant--lettres" title="${echapper(v.nom)}" aria-hidden="true">${echapper(initiales(v.nom))}</span>`;
}
function sectionVote(c) {
  const options = [['pour', 'Pour', 'check'], ['contre', 'Contre', 'fermer'], ['abstention', 'Abstention', 'points']];
  return `<section class="tiroir-section" aria-labelledby="titre-vote-candidature">
    <h3 id="titre-vote-candidature">Vote de l’équipe</h3>
    <p class="champ-aide" style="margin:0 0 12px;">Chacun vote pour soi ; la décision (convoquer, accepter, refuser) reste à qui en a le droit.</p>
    <div class="contrat-choix-options contrat-choix-options--trois vote-options" role="radiogroup" aria-label="Mon vote">
      ${options.map(([v, l, icone]) => {
        const votants = (c.votants && c.votants[v]) || [], actif = MON_VOTE === v;
        return `<label class="contrat-option vote-option vote-option--${v}${actif ? ' vote-option--actif' : ''}">
          <input type="radio" name="vote-candidature" value="${v}" ${actif ? 'checked' : ''}>
          ${gestion.ico(icone)}
          <span><strong>${l}</strong><small>${pluriel(votants.length, 'vote', 'votes')}</small>
            ${votants.length ? `<span class="vote-votants" aria-hidden="true">${votants.map(pastille).join('')}</span><span class="visuellement-cache">${votants.map(vt => echapper(vt.nom)).join(', ')}</span>` : ''}
          </span>
        </label>`;
      }).join('')}
    </div>
  </section>`;
}
// salon et notes : un seul « Enregistrer » dans le pied (comme Demandes)
function sectionSalon(c) {
  return `<section class="tiroir-section" aria-labelledby="titre-salon-candidature">
    <h3 id="titre-salon-candidature">Salon Discord</h3>
    <div class="champ" style="margin-bottom:0;"><input type="text" id="candidature-salon" inputmode="numeric" placeholder="Identifiant du salon" value="${echapper(c.salonDiscordId || '')}" ${peutGerer() ? '' : 'readonly'} aria-label="Identifiant du salon Discord"></div>
    ${c.salonDiscordId ? '' : '<p class="champ-aide">Aucun salon : le bot n’était pas relié à l’envoi, ou la catégorie n’était pas réglée (Paramètres → Discord).</p>'}
    ${peutGerer() && !c.salonDiscordId ? '<div class="modale-boutons" style="margin-top:8px;"><button type="button" class="btn btn-fantome" data-creer-salon>Créer le salon</button></div>' : ''}
  </section>`;
}
function sectionNotes(c) {
  return `<section class="tiroir-section" aria-labelledby="titre-notes-candidature">
    <h3 id="titre-notes-candidature">Notes internes</h3>
    <p class="champ-aide" style="margin:0 0 10px;">Partagées par toute l’équipe RH, à part du vote de chacun ci-dessus.</p>
    <div class="champ" style="margin-bottom:0;"><textarea id="candidature-notes" maxlength="2000" rows="3" aria-label="Notes internes" ${peutGerer() ? '' : 'readonly'}>${echapper(c.notes)}</textarea></div>
  </section>`;
}
const ACTIONS = { entretien: ['sync', 'Convoquer à l’entretien'], acceptee: ['check', 'Accepter'], refusee: ['fermer', 'Refuser'] };
async function dessinerTiroir() {
  const c = candidatureOuverte();
  if (!c) { fermerTiroir(); return; }
  MON_VOTE = await socle.api(`/api/candidatures/${c.id}/mon-vote`).then(r => r.vote).catch(() => null);
  $r('tiroir-candidature-avatar').textContent = initiales(`${c.prenom} ${c.nom}`);
  $r('tiroir-candidature-titre').textContent = `${c.prenom} ${c.nom}`;
  $r('tiroir-candidature-sous-titre').textContent = c.poste || '';
  $r('tiroir-candidature-sous-titre').classList.toggle('cache', !c.poste);
  gestion.conserverSaisies('tiroir-candidature', () => { $r('tiroir-candidature-corps').innerHTML = sectionDetail(c) + sectionVote(c) + sectionSalon(c) + sectionNotes(c); });
  // pied comme celui d'une demande : actions (changer de colonne) au-dessus, puis Supprimer et un seul Enregistrer, en bas à gauche
  const actions = peutGerer() ? (TRANSITIONS[c.statut] || []).map(vers => `<button type="button" class="btn btn-fantome" data-vers="${vers}">${gestion.ico(ACTIONS[vers][0])} ${ACTIONS[vers][1]}</button>`) : [];
  const fin = peutGerer() ? [`<button type="button" class="btn btn-danger" data-supprimer>${gestion.ico('trash')} Supprimer</button>`, '<button type="button" class="btn btn-or" data-enregistrer>Enregistrer</button>'] : [];
  $r('tiroir-candidature-pied').innerHTML = `<div class="tiroir-pied-actions">${gestion.actionsPied(actions)}</div><div class="tiroir-pied-fin">${fin.join('')}</div>`;
  $r('tiroir-candidature-pied').classList.toggle('cache', !actions.length && !fin.length);
}
function ouvrirTiroir(id) {
  CANDIDATURE_OUVERTE = id;
  OUVREUR_TIROIR = document.activeElement;
  dessinerTiroir();
  $r('tiroir-candidature').classList.remove('cache');
  $r('tiroir-candidature-corps').scrollTop = 0;
  $r('fermer-tiroir-candidature').focus();
}
function fermerTiroir() {
  CANDIDATURE_OUVERTE = null;
  $r('tiroir-candidature').classList.add('cache');
  if (OUVREUR_TIROIR?.isConnected) OUVREUR_TIROIR.focus();
}
$r('fermer-tiroir-candidature').addEventListener('click', fermerTiroir);
$r('tiroir-candidature').addEventListener('click', async e => {
  if (e.target.id === 'tiroir-candidature') { fermerTiroir(); return; }
  const c = candidatureOuverte();
  if (!c) return;
  const vers = e.target.closest('[data-vers]')?.dataset.vers;
  if (vers) { await decider(c, vers); return; }
  if (e.target.closest('[data-enregistrer]')) { await agir(() => socle.api(`/api/candidatures/${c.id}`, { method: 'PATCH', body: { notes: $r('candidature-notes').value, salonDiscordId: $r('candidature-salon').value.trim() || null } }), 'Candidature enregistrée ✓'); return; }
  if (e.target.closest('[data-creer-salon]')) { await agir(() => socle.api(`/api/candidatures/${c.id}/salon`, { method: 'POST', body: {} }), 'Salon créé ✓'); return; }
  if (e.target.closest('[data-supprimer]')) { await supprimer(c); return; }
  const piece = e.target.closest('[data-agrandir-piece]');
  if (piece) ouvrirImage(piece.dataset.agrandirPiece, `${piece.dataset.libelle} — ${c.prenom} ${c.nom}`);
});
$r('tiroir-candidature').addEventListener('change', async e => {
  const radio = e.target.closest('[name="vote-candidature"]');
  const c = candidatureOuverte();
  if (!radio || !c) return;
  await agir(() => socle.api(`/api/candidatures/${c.id}/vote`, { method: 'PUT', body: { valeur: radio.value } }), 'Vote enregistré ✓');
});
async function agir(requete, succes) {
  try { await requete(); if (succes) gestion.notifier(succes); }
  catch (e) { gestion.message('zone-message-candidatures', e.message); }
  await chargerCandidatures();   // aussi après un refus du serveur : la fiche montre l'état réel
}

async function supprimer(c) {
  if (!await gestion.confirmer('La candidature et sa pièce d’identité disparaissent définitivement. Le salon Discord n’est pas touché.', `Supprimer la candidature de ${c.prenom} ${c.nom} ?`, 'Supprimer la candidature', { danger: true })) return;
  try { await socle.api(`/api/candidatures/${c.id}`, { method: 'DELETE' }); fermerTiroir(); gestion.notifier('Candidature supprimée ✓'); }
  catch (e) { gestion.message('zone-message-candidatures', e.message); }
  await chargerCandidatures();
}

// ---- pièce d'identité en grand : jamais dans un nouvel onglet ----
let OUVREUR_IMAGE = null;
function ouvrirImage(url, titre) {
  $r('modale-image-candidature-img').src = url;
  $r('modale-image-candidature-img').alt = titre;
  $r('modale-image-candidature-titre').textContent = titre;
  OUVREUR_IMAGE = document.activeElement;
  $r('modale-image-candidature').classList.remove('cache');
  $r('fermer-modale-image-candidature').focus();
}
const fermerImage = () => { $r('modale-image-candidature').classList.add('cache'); $r('modale-image-candidature-img').src = ''; if (OUVREUR_IMAGE?.isConnected) OUVREUR_IMAGE.focus(); };
$r('fermer-modale-image-candidature').addEventListener('click', fermerImage);
$r('modale-image-candidature').addEventListener('click', e => { if (e.target.id === 'modale-image-candidature') fermerImage(); });

// ---- décision : convoquer, refuser, accepter (une seule fenêtre : complément facultatif et aperçu de ce que le candidat lira) ----
const DECISIONS = {
  entretien: { type: 'convocation', route: 'entretien', titre: 'Convoquer', bouton: 'Convoquer et envoyer', classe: 'btn-or', aide: '', succes: 'Entretien programmé ✓', echec: 'Entretien enregistré' },
  refusee: { type: 'refus', route: 'refuser', titre: 'Refuser', bouton: 'Refuser et envoyer', classe: 'btn-danger', aide: 'La candidature reste visible dans « Refusées » et peut être rouverte.', succes: 'Candidature refusée ✓', echec: 'Refus enregistré' },
  acceptee: { type: 'acceptation', route: 'accepter', titre: 'Accepter', bouton: 'Accepter et envoyer', classe: 'btn-or', aide: 'Une fiche est créée dans Employés, avec sa pièce d’identité.', succes: 'Candidature acceptée, fiche créée ✓', echec: 'Acceptation enregistrée' },
};
champDateFr($r('entretien-jour'));
champHeureFr($r('entretien-heure'));
let OUVREUR_ENTRETIEN = null, DECISION = null;   // { c, d, modele }
let PRIME = null;   // { montant, semaine, choix } : de quoi remplir « Recruteur » à l'acceptation
const dollars = n => `${Math.round(n).toLocaleString('fr-FR')}\u00a0$`;
function aideRecruteur() {
  const choisi = PRIME.choix.find(f => String(f.id) === $r('entretien-recruteur').value);
  const lundi = socle.premier(new Date(`${PRIME.semaine}T12:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long' }));
  $r('entretien-recruteur-aide').textContent = choisi
    ? `${dollars(PRIME.montant)} pour ${choisi.nom}, avec la paie de la semaine du ${lundi}.`
    : `Aucune prime pour l’instant : l’embauche restera « À traiter » jusqu’au choix d’un recruteur.`;
}
async function preparerRecruteur(vers) {
  PRIME = null;
  $r('entretien-recruteur-bloc').classList.add('cache');
  if (vers !== 'acceptee') return;
  const r = await socle.api('/api/candidatures/recruteurs');
  if (!r.montant) return;
  PRIME = r;
  remplirSelect('entretien-recruteur', r.choix.map(f => ({ valeur: f.id, libelle: `${f.nom}, ${f.grade}` })), { placeholder: 'À attribuer' });
  const moi = r.choix.find(f => f.moi);
  const select = $r('entretien-recruteur');
  select.value = moi ? String(moi.id) : '';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  $r('entretien-recruteur-bloc').classList.remove('cache');
  aideRecruteur();
}
$r('entretien-recruteur').addEventListener('change', () => { if (PRIME) aideRecruteur(); });
function apercu() {
  if (!DECISION) return;
  const { c, modele } = DECISION;
  const jour = $r('entretien-jour').value;
  const valeurs = { prenom: c.prenom, nom: c.nom, recruteur: MOI.nom || MOI.pseudo, entreprise: socle.nomSite,
    date: jour ? jour.split('-').reverse().join('/') : 'jj/mm/aaaa', heure: $r('entretien-heure').value || 'hh:mm' };
  const complement = $r('entretien-complement').value.trim();
  $r('entretien-apercu').textContent = modele.replace(/\{(\w+)\}/g, (entier, v) => valeurs[v] ?? entier) + (complement ? `\n\n${complement}` : '');
}
$r('formulaire-entretien').addEventListener('input', apercu);
$r('formulaire-entretien').addEventListener('change', apercu);
async function decider(c, vers) {
  const d = DECISIONS[vers];
  OUVREUR_ENTRETIEN = document.activeElement;
  let modele;
  try {
    // le modèle est relu à chaque fois : le texte a pu changer
    const [reglages] = await Promise.all([socle.api('/api/candidatures/reglages'), preparerRecruteur(vers)]);
    modele = reglages.messages[d.type].texte;
  }
  catch (e) { gestion.message('zone-message-candidatures', e.message); return; }
  DECISION = { c, d, modele };
  gestion.message('zone-message-modale-entretien', '');
  $r('modale-entretien-titre').textContent = `${d.titre} ${c.prenom} ${c.nom}`;
  $r('entretien-aide').textContent = d.aide;
  $r('entretien-aide').classList.toggle('cache', !d.aide);
  $r('entretien-creneau').classList.toggle('cache', vers !== 'entretien');
  for (const id of ['entretien-jour', 'entretien-heure', 'entretien-complement']) $r(id).value = '';
  $r('entretien-envoyer').textContent = d.bouton;
  $r('entretien-envoyer').className = `btn ${d.classe}`;
  $r('entretien-envoyer').disabled = false;
  $r('formulaire-entretien').classList.remove('cache');
  $r('entretien-echec').classList.add('cache');
  apercu();
  $r('modale-entretien').classList.remove('cache');
  $r(vers === 'entretien' ? 'entretien-jour' : 'entretien-complement').focus();
}
// message parti : on ferme ; sinon la fenêtre dit pourquoi et permet de réparer
function apresEnvoi(envoi, succes) {
  if (envoi.envoye) { fermerModaleEntretien(); gestion.notifier(succes); return; }
  gestion.message('zone-message-modale-entretien', '');
  $r('formulaire-entretien').classList.add('cache');
  $r('entretien-echec-titre').textContent = `${DECISION.d.echec}, mais le message n’a pas été envoyé`;
  $r('entretien-echec-raison').textContent = envoi.raison;
  $r('entretien-creer-salon').classList.toggle('cache', envoi.salon);
  $r('entretien-echec').classList.remove('cache');
  $r(envoi.salon ? 'entretien-renvoyer' : 'entretien-creer-salon').focus();
}
function fermerModaleEntretien() {
  DECISION = null;
  $r('modale-entretien').classList.add('cache');
  if (OUVREUR_ENTRETIEN?.isConnected) OUVREUR_ENTRETIEN.focus();
}
$r('fermer-modale-entretien').addEventListener('click', fermerModaleEntretien);
$r('modale-entretien').addEventListener('click', e => { if (e.target.id === 'modale-entretien') fermerModaleEntretien(); });
$r('formulaire-entretien').addEventListener('submit', async e => {
  e.preventDefault();
  if (!DECISION) return;
  const { c, d } = DECISION;
  const corps = { complement: $r('entretien-complement').value };
  if (PRIME) corps.recruteurId = Number($r('entretien-recruteur').value) || null;
  if (d.type === 'convocation') {
    corps.jour = $r('entretien-jour').value; corps.heure = $r('entretien-heure').value;
    if (!corps.jour) { gestion.message('zone-message-modale-entretien', 'Indiquez la date (jj/mm/aaaa).'); $r('entretien-jour').focus(); return; }
    if (!corps.heure) { gestion.message('zone-message-modale-entretien', 'Indiquez l’heure (hh:mm).'); $r('entretien-heure').focus(); return; }
  }
  $r('entretien-envoyer').disabled = true;   // un double clic ne décide pas deux fois
  try {
    const { message } = await socle.api(`/api/candidatures/${c.id}/${d.route}`, { method: 'POST', body: corps });
    apresEnvoi(message, d.succes);
    await chargerCandidatures();
  } catch (err) { gestion.message('zone-message-modale-entretien', err.message); $r('entretien-envoyer').disabled = false; }
});
async function reparer(chemin, corps, suite) {
  if (!DECISION) return;
  const boutons = [$r('entretien-creer-salon'), $r('entretien-renvoyer')];
  boutons.forEach(b => { b.disabled = true; });
  try {
    const r = await socle.api(`/api/candidatures/${DECISION.c.id}/${chemin}`, { method: 'POST', body: corps });
    boutons.forEach(b => { b.disabled = false; });
    suite(r);
    await chargerCandidatures();
  } catch (err) { gestion.message('zone-message-modale-entretien', err.message); boutons.forEach(b => { b.disabled = false; }); }
}
$r('entretien-creer-salon').addEventListener('click', () => reparer('salon', {}, () => {
  $r('entretien-creer-salon').classList.add('cache');
  gestion.message('zone-message-modale-entretien', '');
  gestion.notifier('Salon créé ✓');
  $r('entretien-renvoyer').focus();
}));
$r('entretien-renvoyer').addEventListener('click', () => reparer('message', { complement: $r('entretien-complement').value }, r => apresEnvoi(r.message, 'Message envoyé ✓')));

// rh.js appelle init une fois la coque dessinée : le glisser-déposer lit les droits du compte (MOI), connus au premier affichage
window.recrutementSite = { init: async moi => { MOI = moi; await chargerCandidatures(); }, recharger: chargerCandidatures };
})();
