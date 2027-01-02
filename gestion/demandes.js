/* GESTION — demandes entrantes (module « demandes »), permissions « demandes-voir » / « demandes-gerer » / « demandes-parametrer ». Boîte unique, filtrée par
   statut ; une ligne ouvre la fiche (tiroir) : détail, salon Discord, notes, changement de statut, conversion en contrat client.
   Droits revérifiés par le serveur (entreprise/routes/demandes.ts) : l'interface ne fait que suivre. */

const $d = id => document.getElementById(id);
let CACHE_DEMANDES = [];
let FILTRE_STATUT = '';
let MOI = null;

const LIBELLES_TYPE = { contact: 'Contact', devis: 'Devis', annonce: 'Annonce' };
const LIBELLES_STATUT = { nouvelle: 'Nouvelle', en_cours: 'En cours', traitee: 'Traitée', refusee: 'Refusée' };
const PUCE_STATUT_DEMANDE = { nouvelle: 'puce-or', en_cours: 'puce-alerte', traitee: 'puce-ok', refusee: 'puce-off' };
const badgeStatutDemande = s => `<span class="puce ${PUCE_STATUT_DEMANDE[s] || ''}">${echapper(LIBELLES_STATUT[s] || s)}</span>`;
const jourCourtFr = iso => socle.premier(new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short' }));
const dateHeureFr = iso => socle.premier(new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));

async function chargerDemandes() {
  gestion.message('zone-message-demandes', '');
  try {
    const { demandes, contacts } = await socle.api('/api/demandes');
    CACHE_DEMANDES = demandes || [];
    afficherContacts(contacts);
    afficherDemandes();
    if (DEMANDE_OUVERTE) gestion.conserverSaisies('tiroir-demande', dessinerTiroir);
  } catch (e) { gestion.message('zone-message-demandes', `Impossible de charger les demandes : ${String(e.message).replace(/[.]+$/, "")}. Rechargez la page ; si le problème continue, prévenez la personne qui s’occupe du site.`); }
}

// ---- contacts ouverts : fermés, plus aucun message ni devis ne part du site ----
function afficherContacts({ ouverts, message, phrase }) {
  $d('contacts-phrase').textContent = phrase;
  $d('contacts').checked = ouverts;
  $d('interrupteur-contacts').classList.remove('reserve-cachee');
  $d('contacts-fermes').classList.toggle('cache', ouverts);
  $d('contacts-message').textContent = message ? ` ${message}` : '';
}
async function definirContacts(ouverts, message = '') {
  try {
    afficherContacts((await socle.api('/api/demandes/contacts', { method: 'PUT', body: { ouverts, message } })).contacts);
    gestion.notifier(ouverts ? 'Contacts ouverts ✓' : 'Contacts fermés ✓');
  } catch (e) { $d('contacts').checked = !ouverts; gestion.message('zone-message-demandes', e.message); }
  $d('contacts').focus();
}
$d('contacts').addEventListener('change', async e => {
  if (e.target.checked) { definirContacts(true); return; }
  e.target.checked = true;   // jusqu'à la confirmation
  const message = await gestion.confirmer('Plus personne ne pourra écrire ni demander un devis depuis le site. Les demandes déjà reçues ne changent pas.', 'Fermer les contacts ?', 'Fermer les contacts',
    { danger: false, champ: { libelle: 'Message aux visiteurs', exemple: 'Ex. Nous répondons de nouveau lundi.', max: 200 } });
  if (message !== false) definirContacts(false, message);
});
$d('rouvrir-contacts').addEventListener('click', () => definirContacts(true));

function ligneDemande(d) {
  return `<button type="button" class="ligne-liste" data-ouvrir-demande="${d.id}">
      <span class="visuellement-cache">Ouvrir la demande de </span>
    <span class="ligne-identite">
      <span class="admin-avatar" aria-hidden="true">${echapper(initiales(d.nom))}</span>
      <span class="ligne-nom"><strong>${echapper(d.nom)}</strong>${d.entrepriseNom ? `<small>${echapper(d.entrepriseNom)}</small>` : ''}</span>
    </span>
    <span class="ligne-cellule" data-libelle="Type">${libelleLu('Type')}${socle.esc(LIBELLES_TYPE[d.type] || d.type)}</span>
    <span class="ligne-cellule" data-libelle="Objet">${libelleLu('Objet')}${echapper(d.annonceTitre || d.prestation || '—')}</span>
    <span class="ligne-cellule" data-libelle="Suivi par">${libelleLu('Suivi par')}${d.prisEnChargeParNom ? echapper(d.prisEnChargeParNom) : '—'}</span>
    <span class="ligne-cellule" data-libelle="Statut">${libelleLu('Statut')}${badgeStatutDemande(d.statut)}</span>
    <span class="ligne-cellule" data-libelle="Reçue le" title="${dateHeureFr(d.creeLe)}">${libelleLu('Reçue le')}${jourCourtFr(d.creeLe)}</span>
    <span class="ligne-chevron" aria-hidden="true">${fleche('droite')}</span>
  </button>`;
}
function afficherDemandes() {
  const terme = normaliserRecherche($d('recherche-demandes').value.trim());
  const filtres = CACHE_DEMANDES.filter(d => (!FILTRE_STATUT || d.statut === FILTRE_STATUT)
    && (!terme || normaliserRecherche(d.nom).includes(terme) || normaliserRecherche(d.entrepriseNom || '').includes(terme)));
  const vide = !CACHE_DEMANDES.length ? 'Aucune demande reçue pour le moment. Elles arrivent ici dès qu’un visiteur en envoie une depuis le site.'
    : !filtres.length ? 'Aucune demande ne correspond à ces critères.' : '';
  $d('demandes-liste').innerHTML = filtres.length
    ? `<div class="liste-entete"><span>Demandeur</span><span>Type</span><span>Objet</span><span>Suivi par</span><span>Statut</span><span>Reçue le</span><span></span></div>${filtres.map(ligneDemande).join('')}`
    : `<p class="comptes-vide">${vide}</p>`;
}
$d('recherche-demandes').addEventListener('input', afficherDemandes);
gestion.listeEnCartes($d('demandes-liste'), 700);
document.querySelectorAll('[data-statut-demande]').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('[data-statut-demande]').forEach(x => { x.classList.toggle('actif', x === b); x.setAttribute('aria-pressed', String(x === b)); });
  FILTRE_STATUT = b.dataset.statutDemande;
  afficherDemandes();
}));
$d('demandes-liste').addEventListener('click', e => {
  const ligne = e.target.closest('[data-ouvrir-demande]');
  if (ligne) ouvrirTiroir(Number(ligne.dataset.ouvrirDemande));
});

// ---- fiche d'une demande (tiroir) ----
let DEMANDE_OUVERTE = null, OUVREUR_TIROIR = null;
const demandeOuverte = () => CACHE_DEMANDES.find(d => d.id === DEMANDE_OUVERTE);
const peutGerer = () => !!MOI && socle.peut(MOI, 'demandes-gerer');
const peutConvertir = () => peutGerer() && socle.peut(MOI, 'contrats');
// répondre par un devis ou une facture : la permission de ce document, en plus de gérer les demandes
const peutDocument = cle => peutGerer() && socle.peut(MOI, cle);

// annonce d'où part le message : telle qu'elle est aujourd'hui, ou son seul titre si elle a été supprimée
function sectionAnnonce(d) {
  if (d.type !== 'annonce') return '';
  const a = d.annonce, etat = (reservee, texte) => `<button type="button" class="segment-mode-bouton${a.reservee === reservee ? ' actif' : ''}" aria-pressed="${a.reservee === reservee}" data-annonce-reservee="${reservee}">${texte}</button>`;
  return `<section class="tiroir-section" aria-labelledby="titre-annonce-demande"><h3 id="titre-annonce-demande">Annonce concernée</h3>${a ? `
    <div class="annonce-citee">${a.photo ? `<img src="${echapper(a.photo)}" alt="">` : ''}<div><strong>${echapper(a.titre)}</strong>${a.prix.map(p => `<span>${a.location ? `${echapper(p.nom)} : ` : ''}${echapper(p.texte.replace(/ /g, '\u00a0'))}</span>`).join('')}</div></div>
    <div class="annonce-citee-pied">${socle.peut(MOI, 'annonces') ? `<div class="segment-mode" role="group" aria-label="État de l’annonce">${etat(false, 'Disponible')}${etat(true, 'Réservé')}</div>` : a.reservee ? '<span class="puce puce-alerte">Réservé</span>' : ''}
    ${socle.peut(MOI, 'annonces-voir') ? `<a class="btn btn-fantome" href="/gestion/annonces.html?annonce=${a.id}">Ouvrir l’annonce</a>` : ''}</div>`
    : `<p class="contrat-notes">${echapper(d.annonceTitre)}${MOI.modules?.includes('annonces') ? ' (annonce supprimée)' : ''}</p>`}</section>`;
}
async function changerEtatAnnonce(d, reservee) {
  await agir(() => socle.api(`/api/annonces/${d.annonce.id}`, { method: 'PATCH', body: { reservee } }), reservee ? 'Annonce réservée ✓' : 'Annonce disponible ✓');
  document.querySelector(`[data-annonce-reservee="${reservee}"]`)?.focus();
}
function sectionDetail(d) {
  return `<dl class="contrat-resume">
    ${d.entrepriseNom ? `<div><dt>Entreprise</dt><dd>${echapper(d.entrepriseNom)}</dd></div>` : ''}
    ${d.prestation ? `<div><dt>Service</dt><dd>${echapper(d.prestation)}</dd></div>` : ''}
    ${d.dateSouhaitee ? `<div><dt>Date souhaitée</dt><dd>${echapper(d.dateSouhaitee.split('-').reverse().join('/'))}</dd></div>` : ''}
    ${d.budget ? `<div><dt>Budget</dt><dd>${echapper(d.budget)}</dd></div>` : ''}
    <div><dt>Discord</dt><dd>${echapper(d.pseudoDiscord)} <small>vérifié</small></dd></div>
    <div><dt>Reçue le</dt><dd>${dateHeureFr(d.creeLe)}</dd></div>
    ${d.prisEnChargeParNom ? `<div><dt>Suivi par</dt><dd>${echapper(d.prisEnChargeParNom)}</dd></div>` : ''}
  </dl>
  <section class="tiroir-section" aria-labelledby="titre-message-demande"><h3 id="titre-message-demande">Message</h3><p class="contrat-notes">${echapper(d.message)}</p></section>
  ${d.contratPartenaire ? `<section class="tiroir-section" aria-labelledby="titre-suite-demande"><h3 id="titre-suite-demande">Suite donnée</h3><div class="modale-boutons"><a class="btn btn-fantome" href="/gestion/contrats.html?contrat=${d.contratId}">Voir le contrat avec ${echapper(d.contratPartenaire)}</a></div></section>` : ''}`;
}
// devis et factures établis pour cette demande (Facturation) : un devis en cours, ou devenu facture (bon pour accord du client ou validation
// à la main), ou une facture saisie directement ; chacun ouvre sa fiche
const argent = v => `${Math.round(Number(v) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} $`;
const PUCE_DEVIS = { EN_ATTENTE: ['puce-or', 'En attente d’accord'], REFUSE: ['puce-off', 'Refusé'], EXPIRE: ['puce-off', 'Expiré'], COMMANDE: ['puce-ok', 'Commandé'] };
const LIBELLE_FACTURE = { EN_ATTENTE: 'En attente', UNPAID: 'Non payée', PAYEE: 'Payée', PAID: 'Payée', ANNULEE: 'Annulée', A_REMBOURSER: 'À rembourser' };
function ligneDocument(x) {
  const lien = (icone, texte) => `<a class="btn btn-fantome" href="/gestion/facturation.html?facture=${x.id}">${gestion.ico(icone)} ${echapper(texte)}</a>`;
  const puce = (classe, texte) => `<span class="puce ${classe}">${echapper(texte)}</span>`;
  const facture = `Facture ${x.numero} · ${LIBELLE_FACTURE[x.statut] || x.statut}`;
  if (x.nature === 'devis') {
    const [classe, texte] = PUCE_DEVIS[x.expire ? 'EXPIRE' : x.statut] || ['', x.statut];
    return `<div class="modale-boutons demande-document"><span>Devis ${echapper(x.numero)} · ${argent(x.total)}</span> ${puce(classe, texte)} ${lien('sheet', 'Ouvrir le devis')}</div>`;
  }
  if (x.issueDuDevis) {
    return `<div class="modale-boutons demande-document"><span>Devis ${echapper(x.numero)} · ${argent(x.total)}</span> ${x.accordEnLigne ? puce('puce-ok', 'Bon pour accord') : puce('puce-or', 'Validé à la main')}<span class="champ-aide">devenu la</span> ${lien('receipt', facture)}</div>`;
  }
  return `<div class="modale-boutons demande-document">${lien('receipt', facture)}</div>`;
}
function sectionDocuments(d) {
  if (!d.documents?.length) return '';
  return `<section class="tiroir-section" aria-labelledby="titre-documents-demande"><h3 id="titre-documents-demande">Devis et factures</h3>${d.documents.map(ligneDocument).join('')}</section>`;
}
function sectionNotes(d) {
  return `<section class="tiroir-section" aria-labelledby="titre-notes-demande">
    <h3 id="titre-notes-demande">Notes internes</h3>
    <div class="champ" style="margin-bottom:0;">
      <textarea id="demande-notes" maxlength="2000" rows="3" aria-label="Notes internes" ${peutGerer() ? '' : 'readonly'}>${echapper(d.notes)}</textarea>
    </div>
  </section>`;
}
// salon Discord du dossier : ouvert automatiquement à l'envoi (catégorie réglée dans Paramètres), recréable ou modifiable à la main ;
// la conversion en contrat le reprend comme salon du contrat
function sectionSalon(d) {
  return `<section class="tiroir-section" aria-labelledby="titre-salon-demande">
    <h3 id="titre-salon-demande">Salon Discord</h3>
    <div class="champ" style="margin-bottom:0;">
      <input type="text" id="demande-salon" inputmode="numeric" placeholder="Identifiant du salon" value="${echapper(d.salonDiscordId || '')}" ${peutGerer() ? '' : 'readonly'} aria-label="Identifiant du salon Discord">
    </div>
    ${d.salonDiscordId ? '' : gestion.blocSansSalon(d.salonProbleme, peutGerer() ? '<button type="button" class="btn btn-fantome" data-creer-salon>Créer le salon</button>' : '')}
  </section>`;
}
function dessinerTiroir() {
  const d = demandeOuverte();
  if (!d) { fermerTiroir(); return; }
  $d('tiroir-demande-avatar').textContent = initiales(d.nom);
  $d('tiroir-demande-titre').textContent = d.nom;
  $d('tiroir-demande-sous-titre').innerHTML = `${badgeStatutDemande(d.statut)}<span>${LIBELLES_TYPE[d.type]}</span>`;
  $d('tiroir-demande-corps').innerHTML = sectionAnnonce(d) + sectionDetail(d) + sectionSalon(d) + sectionDocuments(d) + sectionNotes(d);
  // pied comme celui d'une facture : actions à gauche (icône + libellé), Supprimer puis Enregistrer à droite — un seul bouton
  // d'enregistrement pour le salon et les notes (pas d'Annuler : le ✕ ferme)
  const actions = [];
  const action = (attribut, icone, libelle) => `<button type="button" class="btn btn-fantome" ${attribut}>${gestion.ico(icone)} ${libelle}</button>`;
  if (peutGerer()) {
    if (d.statut === 'nouvelle') actions.push(action('data-statut="en_cours"', 'check', 'Prendre en charge'), action('data-statut="refusee"', 'fermer', 'Refuser'));
    else if (d.statut === 'en_cours') {
      // devis ou facture : le formulaire de Facturation s'ouvre, client repris de la demande
      if (peutDocument('devis')) actions.push(action('data-etablir-devis', 'sheet', 'Établir un devis'));
      if (peutDocument('factures')) actions.push(action('data-facturer-directement', 'receipt', 'Facturer directement'));
      actions.push(action('data-statut="refusee"', 'fermer', 'Refuser'));
      // suivie par quelqu'un d'autre (absent, parti…) : on peut la reprendre, avec confirmation
      if (d.prisEnChargeParId !== MOI.id) actions.push(action('data-reprendre', 'sync', 'Reprendre le suivi'));
      actions.push(action('data-statut="traitee"', 'check', 'Marquer traitée'));
      if (peutConvertir() && d.annonce?.location !== false) actions.push(action('data-convertir-contrat', 'archive', 'Convertir en contrat'));
    }
    else if (d.statut === 'refusee') actions.push(action('data-statut="en_cours"', 'sync', 'Rouvrir'));
  }
  const fin = peutGerer() ? [`<button type="button" class="btn btn-danger" data-supprimer>${gestion.ico('trash')} Supprimer</button>`, '<button type="button" class="btn btn-or" data-enregistrer>Enregistrer</button>'] : [];
  // les actions d'abord (elles se replient entre elles), puis Supprimer et Enregistrer groupés à gauche, sur la dernière ligne
  $d('tiroir-demande-pied').innerHTML = `<div class="tiroir-pied-actions">${gestion.actionsPied(actions)}</div><div class="tiroir-pied-fin">${fin.join('')}</div>`;
}
function ouvrirTiroir(id) {
  DEMANDE_OUVERTE = id;
  OUVREUR_TIROIR = document.activeElement;
  dessinerTiroir();
  $d('tiroir-demande').classList.remove('cache');
  $d('tiroir-demande-corps').scrollTop = 0;
  $d('fermer-tiroir-demande').focus();
}
function fermerTiroir() {
  DEMANDE_OUVERTE = null;
  $d('tiroir-demande').classList.add('cache');
  if (OUVREUR_TIROIR?.isConnected) OUVREUR_TIROIR.focus();
}
$d('fermer-tiroir-demande').addEventListener('click', fermerTiroir);
$d('tiroir-demande').addEventListener('click', async e => {
  if (e.target.id === 'tiroir-demande') { fermerTiroir(); return; }
  const d = demandeOuverte();
  if (!d) return;
  const boutonStatut = e.target.closest('[data-statut]');
  if (boutonStatut) { await changerStatut(d, boutonStatut.dataset.statut); return; }
  const etatAnnonce = e.target.closest('[data-annonce-reservee]');
  if (etatAnnonce) { await changerEtatAnnonce(d, etatAnnonce.dataset.annonceReservee === 'true'); return; }
  if (e.target.closest('[data-enregistrer]')) { await enregistrer(d); return; }
  if (e.target.closest('[data-supprimer]')) { await supprimer(d); return; }
  if (e.target.closest('[data-creer-salon]')) { await creerSalon(d); return; }
  if (e.target.closest('[data-reprendre]')) { await reprendreSuivi(d); return; }
  if (e.target.closest('[data-convertir-contrat]')) { ouvrirModaleContrat(d); return; }
  if (e.target.closest('[data-etablir-devis]')) { location.href = `/gestion/facturation.html?nouveau=devis&demande=${d.id}`; return; }
  if (e.target.closest('[data-facturer-directement]')) { location.href = `/gestion/facturation.html?nouveau=facture&demande=${d.id}`; return; }
});
async function agir(requete, succes) {
  try { await requete(); if (succes) gestion.notifier(succes); }
  catch (e) { gestion.message('zone-message-demandes', e.message); }
  await chargerDemandes();   // aussi après un refus du serveur : la fiche montre l'état réel (prise en charge entre-temps…)
}
async function changerStatut(d, statut) {
  if (statut === 'refusee' && !await gestion.confirmer('La demande reste visible dans « Refusées » et peut être rouverte plus tard.', `Refuser la demande de ${d.nom} ?`, 'Refuser la demande', { danger: true })) return;
  await agir(() => socle.api(`/api/demandes/${d.id}`, { method: 'PATCH', body: { statut } }),
    statut === 'refusee' ? 'Demande refusée ✓' : statut === 'en_cours' ? (d.statut === 'refusee' ? 'Demande rouverte ✓' : 'Prise en charge ✓') : 'Demande marquée traitée ✓');
}
async function reprendreSuivi(d) {
  const texte = d.prisEnChargeParNom ? `Elle est suivie par ${d.prisEnChargeParNom}. Vous en deviendrez le responsable.` : 'Vous en deviendrez le responsable.';
  if (!await gestion.confirmer(texte, `Reprendre le suivi de la demande de ${d.nom} ?`, 'Reprendre le suivi', { danger: false })) return;
  await agir(() => socle.api(`/api/demandes/${d.id}/reprendre`, { method: 'POST', body: {} }), 'Suivi repris ✓');
}
// un seul « Enregistrer » pour ce qui se saisit dans la fiche : salon et notes
const enregistrer = d => agir(() => socle.api(`/api/demandes/${d.id}`, { method: 'PATCH', body: { notes: $d('demande-notes').value, salonDiscordId: $d('demande-salon').value.trim() || null } }), 'Demande enregistrée ✓');
async function supprimer(d) {
  if (!await gestion.confirmer('La demande disparaît définitivement. Le salon Discord et le contrat éventuel ne sont pas touchés.', `Supprimer la demande de ${d.nom} ?`, 'Supprimer la demande', { danger: true })) return;
  try { await socle.api(`/api/demandes/${d.id}`, { method: 'DELETE' }); fermerTiroir(); gestion.notifier('Demande supprimée ✓'); }
  catch (e) { gestion.message('zone-message-demandes', e.message); }
  await chargerDemandes();
}
const creerSalon = d => agir(() => socle.api(`/api/demandes/${d.id}/salon`, { method: 'POST', body: {} }), 'Salon relié ✓');

// ---- convertir en contrat ----
champDateFr($d('contrat-demande-debut'));
champDateFr($d('contrat-demande-fin'));
let OUVREUR_MODALE_CONTRAT = null;
// le libellé du montant suit la périodicité cochée : sinon un montant mensuel se saisirait comme hebdomadaire
const LIBELLES_MONTANT = { journalier: 'Montant par jour', hebdomadaire: 'Montant par semaine', mensuel: 'Montant par mois' };
$d('contrat-demande-periodicite').addEventListener('change', e => {
  if (e.target.name === 'contrat-demande-periodicite') $d('contrat-demande-montant-libelle').textContent = LIBELLES_MONTANT[e.target.value] || LIBELLES_MONTANT.hebdomadaire;
});
function ouvrirModaleContrat(d) {
  gestion.message('zone-message-modale-contrat-demande', '');
  $d('contrat-demande-partenaire').value = d.entrepriseNom || d.nom;
  // location : loyer et rythme de l'annonce ; prix sur demande, montant à saisir
  const rythme = d.annonce && d.annonce.offre !== 'vente' ? { jour: 'journalier', semaine: 'hebdomadaire', mois: 'mensuel' }[d.annonce.periode] : 'hebdomadaire';
  $d('contrat-demande-montant').value = d.annonce?.prixLoyer ?? '';
  $d('contrat-demande-montant-libelle').textContent = LIBELLES_MONTANT[rythme];
  document.querySelector(`[name="contrat-demande-periodicite"][value="${rythme}"]`).checked = true;
  $d('contrat-demande-debut').value = '';
  $d('contrat-demande-fin').value = '';
  OUVREUR_MODALE_CONTRAT = document.activeElement;
  $d('modale-contrat-demande').classList.remove('cache');
  $d('contrat-demande-partenaire').focus();
}
const fermerModaleContrat = () => { $d('modale-contrat-demande').classList.add('cache'); if (OUVREUR_MODALE_CONTRAT?.isConnected) OUVREUR_MODALE_CONTRAT.focus(); };
$d('fermer-modale-contrat-demande').addEventListener('click', fermerModaleContrat);
$d('annuler-modale-contrat-demande').addEventListener('click', fermerModaleContrat);
$d('modale-contrat-demande').addEventListener('click', e => { if (e.target.id === 'modale-contrat-demande') fermerModaleContrat(); });
$d('formulaire-contrat-demande').addEventListener('submit', async e => {
  e.preventDefault();
  const d = demandeOuverte();
  if (!d) return;
  const corps = {
    partenaire: $d('contrat-demande-partenaire').value.trim(),
    periodicite: document.querySelector('[name="contrat-demande-periodicite"]:checked').value,
    montant: Number($d('contrat-demande-montant').value),
    dateDebut: $d('contrat-demande-debut').value, dateFin: $d('contrat-demande-fin').value || null,
  };
  if (!corps.partenaire) { gestion.message('zone-message-modale-contrat-demande', 'Indiquez le nom de l’entreprise.'); $d('contrat-demande-partenaire').focus(); return; }
  if (!(corps.montant > 0)) { gestion.message('zone-message-modale-contrat-demande', 'Indiquez un montant supérieur à 0 $.'); $d('contrat-demande-montant').focus(); return; }
  if (!corps.dateDebut) { gestion.message('zone-message-modale-contrat-demande', 'Indiquez la date de début (jj/mm/aaaa).'); $d('contrat-demande-debut').focus(); return; }
  try {
    await socle.api(`/api/demandes/${d.id}/contrat`, { method: 'POST', body: corps });
    fermerModaleContrat();
    gestion.notifier('Contrat créé ✓ Complétez-le si besoin depuis la page Contrats.');
    await chargerDemandes();
  } catch (err) { gestion.message('zone-message-modale-contrat-demande', err.message); }
});

// ---- Réglages : rôle notifié par type de demande ; rien n'est pris en compte avant « Enregistrer » ----
const rolesSaisis = () => ({ roleDevis: $d('role-devis').value, roleContact: $d('role-contact').value });
let ROLES_ENREGISTRES = null;   // null tant que les réglages ne sont pas lus
const majEtatReglages = () => { $d('reglages-demandes-etat').textContent = ROLES_ENREGISTRES && JSON.stringify(rolesSaisis()) !== JSON.stringify(ROLES_ENREGISTRES) ? 'Modifications non enregistrées' : ''; };
document.querySelectorAll('[data-onglet-demandes]').forEach(btn => btn.addEventListener('click', async () => {
  document.querySelectorAll('[data-onglet-demandes]').forEach(b => { b.classList.toggle('actif', b === btn); b.setAttribute('aria-selected', String(b === btn)); });
  const reglages = btn.dataset.ongletDemandes === 'reglages';
  $d('demandes-panneau-liste').classList.toggle('cache', reglages);
  $d('formulaire-reglages-demandes').classList.toggle('cache', !reglages);
  if (!reglages || ROLES_ENREGISTRES) return;   // une saisie en cours est gardée d'un onglet à l'autre
  gestion.message('zone-message-reglages-demandes', '');
  try {
    const { reglages: r, discord } = await socle.api('/api/demandes/reglages');
    remplirRole('role-devis', r.roleDevis, discord);
    remplirRole('role-contact', r.roleContact, discord);
    ROLES_ENREGISTRES = r;
    $d('enregistrer-reglages-demandes').disabled = false;
  } catch (e) { gestion.message('zone-message-reglages-demandes', `Impossible de charger les réglages : ${e.message} Rouvrez l’onglet pour réessayer.`); }
}));
for (const type of ['change', 'input']) $d('formulaire-reglages-demandes').addEventListener(type, majEtatReglages);
$d('formulaire-reglages-demandes').addEventListener('submit', async e => {
  e.preventDefault();
  if (!ROLES_ENREGISTRES) return;
  gestion.message('zone-message-reglages-demandes', '');
  try {
    ROLES_ENREGISTRES = (await socle.api('/api/demandes/reglages', { method: 'PUT', body: rolesSaisis() })).reglages;
    majEtatReglages();
    gestion.notifier('Réglages enregistrés ✓');
  } catch (err) { gestion.message('zone-message-reglages-demandes', err.message); }
});

gestion.coque('demandes').then(async moi => {
  MOI = moi;
  await chargerDemandes();
  // lien direct vers une demande (« Voir la demande » d'un devis ou d'une facture, page Facturation)
  const id = Number(new URLSearchParams(location.search).get('demande'));
  if (id && CACHE_DEMANDES.some(d => d.id === id)) ouvrirTiroir(id);
});
