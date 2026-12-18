/* GESTION — Tombola : la liste, ou avec ?id= la page d'une tombola (participants, tickets, tirage). Droits revérifiés par le
   serveur (entreprise/routes/tombola.ts) : l'interface ne fait que masquer ce qui serait refusé. */
const $t = id => document.getElementById(id);
const ID_TOMBOLA = Number(new URLSearchParams(location.search).get('id')) || null;
const LOTS_MAX = 10;
let PEUT_ORGANISER = false, PEUT_ANNULER = false, TOMBOLA = null, PUBLIQUE = true, LISTE = [], FILTRE = '';
$t('tombola-filtres').classList.toggle('cache', !!ID_TOMBOLA);
$t('tombola-retour').classList.toggle('cache', !ID_TOMBOLA);
$t('tombola-retour').firstElementChild.insertAdjacentHTML('afterbegin', gestion.fleche('gauche'));

const nb = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const pl = (n, mot) => `${nb(n)} ${mot}${n > 1 ? 's' : ''}`;
const jour = iso => iso.split('-').reverse().join('/');
const moisJour = iso => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
const ajouterJours = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const quoi = t => (t.palierRun && t.palierFacture ? 'Quota run et factures' : t.palierFacture ? 'Quota factures' : 'Quota run');
const pastille = publique => (publique ? 'Tout public' : 'Employés');

// ---- liste ----
function resume(t) {
  if (t.tireeLe) return `Tirée le ${jour(t.tireeLe)} · ${t.publique ? pl(t.participants, 'participant') : `1er lot : ${t.gagnants?.[0] ?? 'personne'}`}`;
  if (t.publique) return `${nb(t.tickets)} ticket${t.tickets > 1 ? 's' : ''} vendu${t.tickets > 1 ? 's' : ''}${t.nbTickets ? ` sur ${nb(t.nbTickets)}` : ''} · ${nb(t.prix)} $ le ticket · tirage le ${jour(t.dateTirage)}`;
  return `${quoi(t)} · ${pl(t.participants, 'participant')} · ${pl(t.tickets, 'ticket')} · tirage le ${jour(t.dateTirage)}`;
}
function dessinerListe() {
  const liste = LISTE.filter(t => !FILTRE || !!t.tireeLe === (FILTRE === 'tirees'));
  $t('tombola-contenu').innerHTML = liste.length
    ? `<ul class="tombola-liste">${liste.map(t => `<li><a class="tombola-carte${t.tireeLe ? ' tombola-carte--tiree' : ''}" href="tombola.html?id=${t.id}">
        <span class="tombola-carte-tete"><strong>${echapper(t.nom)}</strong><span class="tombola-pastille tombola-pastille--${t.publique ? 'public' : 'employes'}">${pastille(t.publique)}</span><span class="tombola-etat ${t.tireeLe ? 'tombola-etat--tiree' : 'tombola-etat--cours'}">${t.tireeLe ? 'Tirée' : 'En cours'}</span></span>
        <span class="tombola-carte-resume">${echapper(resume(t))}</span></a></li>`).join('')}</ul>`
    : LISTE.length ? `<div class="etat-vide"><p>Aucune tombola ${FILTRE === 'tirees' ? 'tirée' : 'en cours'}.</p></div>`
    : `<div class="etat-vide"><p>Aucune tombola pour le moment.${PEUT_ORGANISER ? ' Créez la première avec « Nouvelle tombola ».' : ''}</p></div>`;
}
document.querySelectorAll('[data-etat]').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('[data-etat]').forEach(x => { x.classList.toggle('actif', x === b); x.setAttribute('aria-pressed', String(x === b)); });
  FILTRE = b.dataset.etat;
  dessinerListe();
}));

// ---- page d'une tombola ----
// colonnes : [titre, alignée à droite]
const droite = col => (col[1] ? ' class="tombola-droite"' : '');
const tableau = (colonnes, lignes, pied, vide) => `<div class="carte-table"><table class="table-admin tombola-table">
    <thead><tr>${colonnes.map((c, i) => `<th${i ? '' : ' data-titre'}${droite(c)}>${c[0]}</th>`).join('')}</tr></thead>
    <tbody>${lignes.map(l => `<tr>${l.map((v, i) => `<td${droite(colonnes[i])}>${v}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${colonnes.length}" class="run-vide">${vide}</td></tr>`}</tbody>
    <tfoot><tr>${pied.map((v, i) => `<th${droite(colonnes[i])}${i && v !== '' ? ` data-libelle="${colonnes[i][0]}"` : ''}>${v}</th>`).join('')}</tr></tfoot></table></div>`;

const ventes = (t, e) => [t.palierRun ? `${nb(e.unites)} ${echapper(t.unite)}` : '', t.palierFacture ? `${nb(e.montant)} $` : ''].filter(Boolean).join(' · ');
function regle(t) {
  const paliers = [t.palierRun ? `par palier de ${nb(t.palierRun)} ${t.unite}` : '', t.palierFacture ? `par palier de ${nb(t.palierFacture)} $ facturés` : ''].filter(Boolean).join(' et ');
  const sur = t.palierRun && t.palierFacture ? 'les ventes run et les factures' : t.palierFacture ? 'les factures' : 'les ventes run';
  const fin = ajouterJours(t.semaine, 6);
  const du = t.semaine.slice(5, 7) === fin.slice(5, 7) ? Number(t.semaine.slice(8)) : moisJour(t.semaine);
  return `Un ticket ${paliers} atteint, sur ${sur} du ${du} au ${moisJour(fin)} : rien à saisir.`;
}

function dessinerDetail(t) {
  TOMBOLA = t;
  $t('tombola-h1').textContent = t.nom;
  const type = $t('tombola-type');
  type.textContent = pastille(t.publique);
  type.className = `tombola-pastille tombola-pastille--${t.publique ? 'public' : 'employes'}`;
  $t('bouton-supprimer').classList.toggle('cache', !PEUT_ORGANISER);
  $t('bouton-modifier').classList.toggle('cache', !PEUT_ORGANISER);
  $t('bouton-annuler-tirage').classList.toggle('cache', !(PEUT_ANNULER && t.tireeLe));
  $t('bouton-participant').classList.toggle('cache', !(PEUT_ORGANISER && t.publique && !t.tireeLe));
  $t('bouton-tirer').classList.toggle('cache', !(PEUT_ORGANISER && !t.tireeLe));

  const gagnants = t.tireeLe ? `<div class="tombola-gagnants"><strong>Tirée le ${jour(t.tireeLe)}</strong><ol>${t.lots.map((l, i) => `<li><span>${i ? `${i + 1}e` : '1er'} lot : ${echapper(l)}</span><b>${echapper(t.gagnants[i] ?? 'personne')}</b></li>`).join('')}</ol></div>` : '';
  let table, note = '';
  if (t.publique) {
    const gerer = PEUT_ORGANISER && !t.tireeLe;
    const actions = (p, i) => `<span class="tombola-ligne-actions"><button type="button" class="actions-icone" data-modifier-participant="${i}" aria-label="Modifier ${echapper(p.nom)}">${gestion.ico('pencil')}</button><button type="button" class="actions-icone actions-icone--erreur" data-retirer-participant="${i}" aria-label="Retirer ${echapper(p.nom)}">${gestion.ico('trash')}</button></span>`;
    table = tableau([['Participant'], ['ID Unique'], ['Téléphone'], ['Saisi par'], ['Tickets', 1], ['Montant', 1], ...(gerer ? [['', 1]] : [])],
      t.saisis.map((p, i) => [echapper(p.nom), echapper(p.idUnique || '—'), echapper(p.telephone || '—'), echapper(p.saisiPar || '—'), nb(p.tickets), `${nb(p.tickets * t.prix)} $`, ...(gerer ? [actions(p, i)] : [])]),
      [pl(t.participants, 'participant'), '', '', '', nb(t.tickets), `${nb(t.tickets * t.prix)} $`, ...(gerer ? [''] : [])], 'Aucun participant pour le moment.');
    if (!t.tireeLe) note = 'Un employé ne peut pas participer à une tombola tout public : le site compare l’ID Unique saisi à ceux des fiches d’employés actives (le nom, pour une fiche qui n’a pas encore son vrai ID Unique) et demande une confirmation s’il correspond.';
  } else if (t.tireeLe) {
    table = tableau([['Employé'], ['Tickets', 1]], t.employes.map(e => [echapper(e.nom), nb(e.tickets)]),
      [pl(t.participants, 'participant'), nb(t.tickets)], 'Aucun participant.');
  } else {
    // chiffres de vente : envoyés seulement avec rh-voir, sinon la colonne n'existe pas
    const chiffres = t.employes[0]?.unites !== undefined, col = v => (chiffres ? [v] : []);
    table = tableau([['Employé'], ...col([t.palierRun ? 'Ventes de la semaine' : 'Facturé de la semaine']), ['Tickets', 1]],
      t.employes.map(e => [echapper(e.nom), ...col(chiffres && ventes(t, e)), nb(e.tickets)]),
      [pl(t.participants, 'participant'), ...col([t.palierRun ? `Palier : ${nb(t.palierRun)} ${echapper(t.unite)}` : '', t.palierFacture ? `Palier : ${nb(t.palierFacture)} $` : ''].filter(Boolean).join(' · ')), nb(t.tickets)],
      'Aucun employé actif pour le moment.');
    note = regle(t);
  }
  $t('tombola-contenu').innerHTML = gagnants + table + (note ? `<p class="champ-aide tombola-note">${echapper(note)}</p>` : '') + annules(t);
}

// tirages annulés : trace interne (la gestion seulement), le plus récent en tête
function annules(t) {
  if (!t.tiragesAnnules?.length) return '';
  return `<section class="tombola-annules" aria-labelledby="titre-annules"><h2 id="titre-annules">Tirages annulés</h2><ul>${t.tiragesAnnules.map(a => `<li>
      <p><strong>Tirée le ${jour(a.tireeLe)}, annulée le ${jour(a.annuleLe)}</strong> par ${echapper(a.par || '—')} · ${pl(a.participants, 'participant')}, ${pl(a.tickets, 'ticket')}</p>
      <p class="tombola-motif">Motif : ${echapper(a.motif)}</p>
      <ol>${a.gagnants.map((g, i) => `<li>${i ? `${i + 1}e` : '1er'} lot : <b>${echapper(g ?? 'personne')}</b></li>`).join('')}</ol></li>`).join('')}</ul></section>`;
}

async function charger() {
  try {
    if (ID_TOMBOLA) dessinerDetail(await socle.api(`/api/tombolas/${ID_TOMBOLA}`));
    else { LISTE = (await socle.api('/api/tombolas')).tombolas; dessinerListe(); }
  } catch (e) {
    gestion.message('zone-message', `Impossible de charger ${ID_TOMBOLA ? 'cette tombola' : 'les tombolas'} : ${String(e.message).replace(/[.]+$/, '')}. Rechargez la page.`);
  }
  $t('tombola-contenu').removeAttribute('aria-busy');
}

// ---- nouvelle tombola ----
const fermer = fond => fond.classList.add('cache');
document.querySelectorAll('.tiroir-fond').forEach(fond => fond.addEventListener('click', e => {
  if (e.target === fond || e.target.closest('[data-fermer]')) fermer(fond);
}));

function ligneLot() {
  const li = document.createElement('li');
  li.className = 'service-point tombola-lot ligne-triable champ';
  li.innerHTML = `<button type="button" class="service-point-poignee" aria-label="Déplacer ce lot (flèches haut et bas)">⠿</button>
    <span class="tombola-rang"></span>
    <input type="text" maxlength="60" autocomplete="off">
    <button type="button" class="actions-icone actions-icone--erreur" data-retirer aria-label="Retirer ce lot">${gestion.ico('trash')}</button>`;
  return li;
}
function majRangs() {
  [...$t('t-lots').children].forEach((li, i) => {
    const rang = i ? `${i + 1}e lot` : '1er lot';
    li.querySelector('.tombola-rang').textContent = rang;
    li.querySelector('input').setAttribute('aria-label', rang);
  });
  $t('t-lot-ajouter').disabled = $t('t-lots').children.length >= LOTS_MAX;
}
$t('t-lot-ajouter').addEventListener('click', () => { const li = ligneLot(); $t('t-lots').appendChild(li); majRangs(); li.querySelector('input').focus(); });
$t('t-lots').addEventListener('click', e => {
  if (!e.target.closest('[data-retirer]')) return;
  const li = e.target.closest('li'), voisine = li.nextElementSibling || li.previousElementSibling;
  li.remove();
  if (!$t('t-lots').children.length) $t('t-lots').appendChild(ligneLot());
  majRangs();
  (voisine?.querySelector('input') || $t('t-lots').querySelector('input')).focus();
});
// Sortable (44 Ko) ne sert qu'à l'ordre des lots : chargé à la première ouverture du tiroir, pas avec la page
let lotsTriables = null;
function activerOrdreLots() {
  lotsTriables ||= new Promise(resolve => {
    const s = document.createElement('script');
    s.src = '/gestion/vendor/Sortable.min.js';
    s.onload = () => { triable($t('t-lots'), { ligne: '.tombola-lot', poignee: '.service-point-poignee', surReordre: majRangs }); resolve(); };
    s.onerror = () => { lotsTriables = null; resolve(); };   // sans la bibliothèque, l'ordre reste celui de la saisie
    document.head.appendChild(s);
  });
}
champDateFr($t('t-date-public'));
champDateFr($t('t-date-employes'));

function majPour() {
  document.querySelectorAll('[data-publique]').forEach(b => {
    const actif = (b.dataset.publique === '1') === PUBLIQUE;
    b.classList.toggle('btn-or', actif); b.classList.toggle('btn-fantome', !actif); b.setAttribute('aria-pressed', String(actif));
  });
  document.querySelector('[data-pour="public"]').classList.toggle('cache', !PUBLIQUE);
  document.querySelector('[data-pour="employes"]').classList.toggle('cache', PUBLIQUE);
}
document.querySelectorAll('[data-publique]').forEach(b => b.addEventListener('click', () => { PUBLIQUE = b.dataset.publique === '1'; majPour(); }));

function majPaliers() {
  const quota = $t('t-quota').value, deux = quota === 'deux';
  document.querySelector('[data-palier="run"]').classList.toggle('cache', quota === 'facture');
  document.querySelector('[data-palier="facture"]').classList.toggle('cache', quota === 'run');
  document.querySelector('[for="t-palier-run"]').textContent = deux ? 'Palier de référence (run)' : 'Palier de référence';
  document.querySelector('[for="t-palier-facture"]').textContent = deux ? 'Palier de référence (factures)' : 'Palier de référence';
}
$t('t-quota').addEventListener('change', majPaliers);

// lundis proposés (heure de Paris) : la semaine en cours, les suivantes, puis la précédente pour tirer après coup
function semaines() {
  const aujourdhui = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  const lundi = ajouterJours(aujourdhui, -((new Date(`${aujourdhui}T00:00:00Z`).getUTCDay() + 6) % 7));
  return [-1, 0, 1, 2, 3, 4, 5].map(n => ajouterJours(lundi, 7 * n));
}
// tirage par défaut : le lundi qui suit la semaine, jamais dans le passé
const dateEmployes = () => {
  const aujourdhui = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  const lundi = ajouterJours($t('t-semaine').value, 7);
  $t('t-date-employes').value = lundi < aujourdhui ? aujourdhui : lundi;
};
$t('t-semaine').addEventListener('change', dateEmployes);

// tiroir vide (création), ou rempli avec la tombola ouverte (modification)
let MODIFIE = null;
async function ouvrirTombola(t) {
  let options;
  try { options = await socle.api('/api/tombolas/options'); }
  catch (e) { gestion.message('zone-message', `Impossible d’ouvrir le formulaire : ${e.message}`); return; }
  MODIFIE = t ?? null;
  activerOrdreLots();
  gestion.message('zone-message-nouvelle', '');
  $t('form-tombola').reset();
  $t('titre-nouvelle').textContent = t ? 'Modifier la tombola' : 'Nouvelle tombola';
  $t('t-valider').textContent = t ? 'Enregistrer' : 'Ajouter';
  $t('titre-pour-qui').closest('.champ').classList.toggle('cache', !!t);
  PUBLIQUE = t ? t.publique : true; majPour();
  // tirée : nom et libellés des lots seulement, autant de lots, dans le même ordre (chacun garde son gagnant)
  const tiree = !!t?.tireeLe;
  $t('t-aide-tiree').classList.toggle('cache', !tiree);
  $t('form-tombola').classList.toggle('tombola-form--tiree', tiree);
  if (tiree) document.querySelectorAll('[data-pour]').forEach(d => d.classList.add('cache'));
  document.querySelector('[data-publique="0"]').classList.toggle('cache', !options.employesPossible);
  $t('t-lots').replaceChildren(...(t ? t.lots : ['']).map(l => { const li = ligneLot(); li.querySelector('input').value = l; return li; })); majRangs();
  // de la semaine passée aux suivantes, la semaine en cours choisie (remplirSelect garde la valeur du select)
  const lundis = semaines(), semaine = t?.semaine ?? lundis[1];
  if (!lundis.includes(semaine)) lundis.unshift(semaine);
  $t('t-semaine').replaceChildren(new Option('', semaine));
  remplirSelect('t-semaine', lundis.map(s => ({ valeur: s, libelle: jour(s) })));
  $t('t-quota').replaceChildren(new Option('', !t?.palierFacture ? 'run' : t.palierRun ? 'deux' : 'facture'));
  remplirSelect('t-quota', [{ valeur: 'run', libelle: 'Run' }, ...(options.facturation ? [{ valeur: 'facture', libelle: 'Factures' }, { valeur: 'deux', libelle: 'Run et factures' }] : [])]);
  $t('t-quota').closest('.champ').classList.toggle('cache', !options.facturation);   // run seul : rien à choisir
  for (const [id, domaine, unite] of [['t-palier-run', 'run', options.unite], ['t-palier-facture', 'facture', '$']]) {
    const choisi = domaine === 'run' ? t?.palierRun : t?.palierFacture;
    const paliers = [...new Set([...options.paliers[domaine], ...(choisi ? [choisi] : [])])].sort((a, b) => a - b);
    $t(id).replaceChildren(...(choisi ? [new Option('', choisi)] : []));
    remplirSelect(id, paliers.map((s, i) => ({ valeur: s, libelle: `Palier ${i + 1} : ${nb(s)} ${unite}` })),
      paliers.length ? {} : { placeholder: 'Aucun palier : réglez-les dans Paie' });
  }
  majPaliers(); dateEmployes();
  if (t) {
    $t('t-nom').value = t.nom;
    $t(t.publique ? 't-date-public' : 't-date-employes').value = t.dateTirage;
    if (t.publique) { $t('t-prix').value = t.prix; $t('t-nombre').value = t.nbTickets ?? ''; $t('t-max').value = t.maxParPersonne ?? ''; }
  }
  $t('tiroir-nouvelle').classList.remove('cache');
  $t('t-nom').focus();
}
$t('bouton-nouvelle').addEventListener('click', () => ouvrirTombola());
$t('bouton-modifier').addEventListener('click', () => ouvrirTombola(TOMBOLA));
$t('bouton-supprimer').addEventListener('click', async () => {
  const t = TOMBOLA;
  const perdu = t.tireeLe ? 'Ses gagnants et la preuve du tirage sont effacés.' : t.publique && t.tickets ? `${pl(t.tickets, 'ticket')} déjà vendu${t.tickets > 1 ? 's' : ''} : la liste des participants est effacée.` : 'Elle disparaît du site.';
  if (!await gestion.confirmer(`« ${t.nom} » sera supprimée définitivement. ${perdu}`, 'Supprimer la tombola ?', 'Supprimer la tombola')) return;
  try { await socle.api(`/api/tombolas/${ID_TOMBOLA}`, { method: 'DELETE' }); location.href = 'tombola.html'; }
  catch (e) { gestion.message('zone-message', e.message); }
});

$t('form-tombola').addEventListener('submit', async e => {
  e.preventDefault();
  const bouton = e.submitter;
  // le prix suit pour les tickets déjà vendus : le montant de chaque participant change avec lui
  const t = MODIFIE, prix = $t('t-prix').value;
  if (t && t.publique && !t.tireeLe && t.tickets && prix !== '' && Number(prix) !== t.prix
    && !await gestion.confirmer(`${pl(t.tickets, 'ticket')} déjà vendu${t.tickets > 1 ? 's' : ''} à ${nb(t.prix)} $. Au nouveau prix, ${nb(Number(prix))} $, le montant de chaque participant change aussi : ${nb(t.tickets * Number(prix))} $ au total au lieu de ${nb(t.tickets * t.prix)} $.`,
      'Changer le prix du ticket ?', 'Changer le prix', { danger: false })) return;
  bouton.disabled = true;
  try {
    const corps = {
      nom: $t('t-nom').value, publique: PUBLIQUE, lots: [...$t('t-lots').querySelectorAll('input')].map(i => i.value),
      dateTirage: $t(PUBLIQUE ? 't-date-public' : 't-date-employes').value,
      ...(PUBLIQUE ? { prix: $t('t-prix').value, nbTickets: $t('t-nombre').value, maxParPersonne: $t('t-max').value }
        : { semaine: $t('t-semaine').value, quota: $t('t-quota').value, palierRun: $t('t-palier-run').value, palierFacture: $t('t-palier-facture').value }),
    };
    await socle.api(MODIFIE ? `/api/tombolas/${ID_TOMBOLA}` : '/api/tombolas', { method: MODIFIE ? 'PUT' : 'POST', body: corps });
    fermer($t('tiroir-nouvelle'));
    gestion.notifier(MODIFIE ? 'Tombola enregistrée' : 'Tombola ajoutée');
    await charger();
  } catch (err) { gestion.message('zone-message-nouvelle', err.message); $t('zone-message-nouvelle').scrollIntoView({ block: 'nearest' }); }
  bouton.disabled = false;
});

// ---- participants ----
let EDITE = null;   // le participant en cours de modification ; null : un ajout
function ressemblance(r) {
  $t('p-ressemblance').classList.toggle('cache', !r);
  $t('p-pied').classList.toggle('cache', !!r);
  if (!r) return;
  $t('p-ressemblance').dataset.par = r.par;
  $t('p-ressemblance-titre').textContent = r.par === 'id' ? 'Cet ID Unique est celui d’un employé' : 'Ce nom ressemble à celui d’un employé';
  $t('p-ressemblance-texte').textContent = `${r.par === 'id' ? `L’ID Unique ${$t('p-id').value.trim()} est celui de ${r.nom}, employé actif.`
    : `«\u00a0${$t('p-nom').value.trim()}\u00a0» ressemble à ${r.nom}, employé actif dont la fiche n’a pas encore son vrai ID Unique.`} Les employés ne peuvent pas participer à une tombola tout public.`;
}
const ticketsEtMontant = n => `${pl(n, 'ticket')}, ${nb(n * TOMBOLA.prix)} $`;
function bilan() {
  const v = $t('p-tickets').value.trim();
  $t('p-bilan-apres').textContent = `Après : ${/^\d+$/.test(v) && Number(v) >= 1 ? ticketsEtMontant(Number(v)) : '—'}`;
}
// ce que le champ des tickets accepte pour cette ligne : son TOTAL, dans le maximum par personne et les tickets restants
function aideTotal(p) {
  const t = TOMBOLA, restants = t.nbTickets ? t.nbTickets - t.tickets : null;
  const limite = Math.min(t.maxParPersonne || Infinity, restants === null ? Infinity : restants + p.tickets);
  const details = [t.maxParPersonne && `${t.maxParPersonne} au plus par personne`, restants !== null && `${pl(restants, 'ticket')} restant${restants > 1 ? 's' : ''}`].filter(Boolean);
  return `Son total, pas un ajout${Number.isFinite(limite) ? ` : de 1 à ${nb(limite)}` : ''}${details.length ? ` (${details.join(', ')})` : ''}. Pour lui retirer tous ses tickets, retirez-le de la liste.`;
}
// sans ligne : un nouveau participant (ses tickets s'ajoutent à sa ligne si son ID Unique y est déjà) ; avec : sa modification
function ouvrirParticipant(p) {
  EDITE = p ?? null;
  gestion.message('zone-message-participant', '');
  $t('form-participant').reset(); ressemblance(null);
  $t('titre-participant').textContent = p ? 'Modifier le participant' : 'Ajouter un participant';
  $t('p-valider').textContent = p ? 'Enregistrer' : 'Ajouter';
  $t('p-quand-meme').textContent = p ? 'Enregistrer quand même' : 'Ajouter quand même';
  $t('p-nom').value = p?.nom ?? ''; $t('p-id').value = p?.idUnique ?? ''; $t('p-tel').value = p?.telephone ?? ''; $t('p-tickets').value = p?.tickets ?? 1;
  for (const id of ['p-contexte', 'p-deja', 'p-bilan']) $t(id).classList.toggle('cache', !p);
  if (p) {
    $t('p-contexte').textContent = `Saisi par ${p.saisiPar || '—'}`;
    $t('p-deja').textContent = aideTotal(p);
    $t('p-bilan-avant').textContent = `Avant : ${ticketsEtMontant(p.tickets)}`;
    bilan();
  }
  $t('tiroir-participant').classList.remove('cache');
  $t(p ? 'p-tickets' : 'p-nom').focus();
}
$t('bouton-participant').addEventListener('click', () => ouvrirParticipant());
$t('tombola-contenu').addEventListener('click', async e => {
  const retrait = e.target.closest('[data-retirer-participant]');
  if (retrait) {
    const p = TOMBOLA.saisis[Number(retrait.dataset.retirerParticipant)];
    if (!await gestion.confirmer(`${p.nom} et ses ${pl(p.tickets, 'ticket')} seront retirés de la tombola.`, 'Retirer ce participant ?', 'Retirer le participant')) return;
    try { await socle.api(`/api/tombolas/${ID_TOMBOLA}/participants/${p.id}`, { method: 'DELETE' }); gestion.notifier('Participant retiré'); }
    catch (err) { gestion.message('zone-message', err.message); }
    await charger();
    return;
  }
  const b = e.target.closest('[data-modifier-participant]');
  if (b) ouvrirParticipant(TOMBOLA.saisis[Number(b.dataset.modifierParticipant)]);
});
for (const id of ['p-nom', 'p-id']) $t(id).addEventListener('input', () => ressemblance(null));
$t('p-tickets').addEventListener('input', () => { if (EDITE) bilan(); });
$t('p-corriger').addEventListener('click', () => {
  const champ = $t($t('p-ressemblance').dataset.par === 'id' ? 'p-id' : 'p-nom');
  ressemblance(null); champ.focus(); champ.select();
});
const simplifier = v => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
const boutonsAjout = occupe => document.querySelectorAll('#p-pied [type=submit], #p-quand-meme').forEach(b => { b.disabled = occupe; });
async function ajouter(confirmer) {
  gestion.message('zone-message-participant', '');
  boutonsAjout(true);
  const nom = $t('p-nom').value, idUnique = $t('p-id').value, champs = { nom, idUnique, telephone: $t('p-tel').value, tickets: $t('p-tickets').value, confirmer };
  // ajout : tickets que la page connaît à cette personne ; modification : la ligne telle qu'affichée. Le serveur refuse
  // si elle a changé entre-temps (saisie déjà passée, double envoi)
  const deja = TOMBOLA.saisis.find(p => (p.idUnique ? p.idUnique === idUnique.trim() : simplifier(p.nom) === simplifier(nom)))?.tickets ?? 0;
  const p = EDITE;
  try {
    const r = p
      ? await socle.api(`/api/tombolas/${ID_TOMBOLA}/participants/${p.id}`, { method: 'PUT', body: { ...champs, avant: { nom: p.nom, idUnique: p.idUnique, telephone: p.telephone, tickets: p.tickets } } })
      : await socle.api(`/api/tombolas/${ID_TOMBOLA}/participants`, { method: 'POST', body: { ...champs, deja } });
    boutonsAjout(false);
    if (r.ressemblance) { ressemblance(r.ressemblance); $t('p-corriger').focus(); return; }
    fermer($t('tiroir-participant'));
    gestion.notifier(p ? 'Participant modifié' : deja ? 'Tickets ajoutés' : 'Participant ajouté');
    await charger();
  } catch (e) {
    gestion.message('zone-message-participant', e.message);
    // coupure (status 0) : la saisie est peut-être passée ; on garde ce que la page savait pour que le serveur refuse un doublon
    if (e.status !== 0) {
      await charger();   // sinon la liste repart de ce que le site a réellement enregistré
      const ligne = p && TOMBOLA.saisis.find(x => x.id === p.id);
      if (ligne) { EDITE = ligne; $t('p-deja').textContent = aideTotal(ligne); $t('p-bilan-avant').textContent = `Avant : ${ticketsEtMontant(ligne.tickets)}`; }
    }
    boutonsAjout(false);
  }
}
$t('form-participant').addEventListener('submit', e => { e.preventDefault(); if ($t('p-ressemblance').classList.contains('cache')) ajouter(false); });
$t('p-quand-meme').addEventListener('click', () => ajouter(true));

// ---- tirage ----
$t('bouton-annuler-tirage').addEventListener('click', () => {
  const t = TOMBOLA;
  gestion.message('zone-message-annuler', '');
  $t('form-annuler').reset();
  // les gagnants qui vont être retirés, puis ce qui se passe ensuite (texte seulement : noms saisis)
  const ul = document.createElement('ul'), suite = document.createElement('p');
  ul.className = 'tombola-a-annuler';
  ul.replaceChildren(...t.lots.map((l, i) => { const li = document.createElement('li'); li.textContent = `${i ? `${i + 1}e` : '1er'} lot, ${l} : ${t.gagnants[i] ?? 'personne'}`; return li; }));
  suite.textContent = `La tombola repasse «\u00a0en cours\u00a0» : vous pourrez la modifier, puis la tirer de nouveau.${t.publique ? ' Les participants et leurs tickets restent.' : ' Les tickets des employés seront recomptés au prochain tirage.'}`;
  const titre = document.createElement('p'); titre.textContent = `Tirage du ${jour(t.tireeLe)} :`;
  $t('a-resume').replaceChildren(titre, ul, suite);
  $t('tiroir-annuler').classList.remove('cache');
  $t('a-motif').focus();
});
$t('form-annuler').addEventListener('submit', async e => {
  e.preventDefault();
  const bouton = e.submitter; bouton.disabled = true;
  try {
    await socle.api(`/api/tombolas/${ID_TOMBOLA}/tirage/annulation`, { method: 'POST', body: { motif: $t('a-motif').value, instantTirage: TOMBOLA.instantTirage } });
    fermer($t('tiroir-annuler'));
    gestion.notifier('Tirage annulé');
    await charger();
  } catch (err) { gestion.message('zone-message-annuler', err.message); }
  bouton.disabled = false;
});

$t('bouton-tirer').addEventListener('click', async () => {
  const t = TOMBOLA;
  if (!await gestion.confirmer(`${pl(t.tickets, 'ticket')}, ${pl(t.participants, 'participant')}. Tirage prévu le ${jour(t.dateTirage)}. Le tirage est définitif : aucun ticket ne pourra plus être ajouté.`,
    'Tirer au sort maintenant ?', 'Tirer au sort', { danger: false })) return;
  try {
    await socle.api(`/api/tombolas/${ID_TOMBOLA}/tirage`, { method: 'POST' });
    gestion.notifier('Tombola tirée');
  } catch (e) { gestion.message('zone-message', e.message); }
  await charger();
});

gestion.coque('tombola').then(moi => {
  PEUT_ORGANISER = socle.peut(moi, 'tombola');
  PEUT_ANNULER = socle.peut(moi, 'tombola-annuler');
  $t('bouton-nouvelle').classList.toggle('cache', !(PEUT_ORGANISER && !ID_TOMBOLA));
  if (ID_TOMBOLA) $t('tombola-h1').textContent = 'Tombola';
  charger();
});
