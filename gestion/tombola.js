/* GESTION — Tombola : la liste, ou avec ?id= la page d'une tombola (participants, tickets, tirage). Droits revérifiés par le
   serveur (entreprise/routes/tombola.ts) : l'interface ne fait que masquer ce qui serait refusé. */
const $t = id => document.getElementById(id);
const ID_TOMBOLA = Number(new URLSearchParams(location.search).get('id')) || null;
const LOTS_MAX = 10;
let PEUT_ORGANISER = false, TOMBOLA = null, PUBLIQUE = true, LISTE = [], FILTRE = '';
$t('tombola-filtres').classList.toggle('cache', !!ID_TOMBOLA);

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
  $t('bouton-participant').classList.toggle('cache', !(PEUT_ORGANISER && t.publique && !t.tireeLe));
  $t('bouton-tirer').classList.toggle('cache', !(PEUT_ORGANISER && !t.tireeLe));

  const gagnants = t.tireeLe ? `<div class="tombola-gagnants"><strong>Tirée le ${jour(t.tireeLe)}</strong><ol>${t.lots.map((l, i) => `<li><span>${i ? `${i + 1}e` : '1er'} lot : ${echapper(l)}</span><b>${echapper(t.gagnants[i] ?? 'personne')}</b></li>`).join('')}</ol></div>` : '';
  let table, note = '';
  if (t.publique) {
    const vente = PEUT_ORGANISER && !t.tireeLe && (!t.nbTickets || t.tickets < t.nbTickets);
    const encore = (p, i) => (t.maxParPersonne && p.tickets >= t.maxParPersonne ? '<span class="champ-aide">Maximum atteint</span>'
      : `<button type="button" class="btn btn-petit btn-fantome" data-encore="${i}" aria-label="Ajouter des tickets à ${echapper(p.nom)}">${gestion.ico('plus')} Tickets</button>`);
    table = tableau([['Participant'], ['ID Unique'], ['Téléphone'], ['Saisi par'], ['Tickets', 1], ['Montant', 1], ...(vente ? [['', 1]] : [])],
      t.saisis.map((p, i) => [echapper(p.nom), echapper(p.idUnique || '—'), echapper(p.telephone || '—'), echapper(p.saisiPar || '—'), nb(p.tickets), `${nb(p.tickets * t.prix)} $`, ...(vente ? [encore(p, i)] : [])]),
      [pl(t.participants, 'participant'), '', '', '', nb(t.tickets), `${nb(t.tickets * t.prix)} $`, ...(vente ? [''] : [])], 'Aucun participant pour le moment.');
    if (!t.tireeLe) note = 'Un employé ne peut pas participer à une tombola tout public : le site compare le nom saisi aux fiches des employés et demande une confirmation en cas de ressemblance.';
  } else if (t.tireeLe) {
    table = tableau([['Employé'], ['Tickets', 1]], t.employes.map(e => [echapper(e.nom), nb(e.tickets)]),
      [pl(t.participants, 'participant'), nb(t.tickets)], 'Aucun participant.');
  } else {
    table = tableau([['Employé'], [t.palierRun ? 'Ventes de la semaine' : 'Facturé de la semaine'], ['Tickets', 1]],
      t.employes.map(e => [echapper(e.nom), ventes(t, e), nb(e.tickets)]),
      [pl(t.participants, 'participant'), [t.palierRun ? `Palier : ${nb(t.palierRun)} ${echapper(t.unite)}` : '', t.palierFacture ? `Palier : ${nb(t.palierFacture)} $` : ''].filter(Boolean).join(' · '), nb(t.tickets)],
      'Aucun employé actif pour le moment.');
    note = regle(t);
  }
  $t('tombola-contenu').innerHTML = gagnants + table + (note ? `<p class="champ-aide tombola-note">${echapper(note)}</p>` : '');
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
triable($t('t-lots'), { ligne: '.tombola-lot', poignee: '.service-point-poignee', surReordre: majRangs });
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

$t('bouton-nouvelle').addEventListener('click', async () => {
  let options;
  try { options = await socle.api('/api/tombolas/options'); }
  catch (e) { gestion.message('zone-message', `Impossible d’ouvrir le formulaire : ${e.message}`); return; }
  gestion.message('zone-message-nouvelle', '');
  $t('form-tombola').reset();
  PUBLIQUE = true; majPour();
  document.querySelector('[data-publique="0"]').classList.toggle('cache', !options.employesPossible);
  $t('t-lots').replaceChildren(ligneLot()); majRangs();
  // de la semaine passée aux suivantes, la semaine en cours choisie (remplirSelect garde la valeur du select)
  $t('t-semaine').replaceChildren(new Option('', semaines()[1]));
  remplirSelect('t-semaine', semaines().map(s => ({ valeur: s, libelle: jour(s) })));
  remplirSelect('t-quota', [{ valeur: 'run', libelle: 'Run' }, ...(options.facturation ? [{ valeur: 'facture', libelle: 'Factures' }, { valeur: 'deux', libelle: 'Run et factures' }] : [])]);
  $t('t-quota').closest('.champ').classList.toggle('cache', !options.facturation);   // run seul : rien à choisir
  for (const [id, domaine, unite] of [['t-palier-run', 'run', options.unite], ['t-palier-facture', 'facture', '$']]) {
    const paliers = options.paliers[domaine];
    remplirSelect(id, paliers.map((s, i) => ({ valeur: s, libelle: `Palier ${i + 1} : ${nb(s)} ${unite}` })),
      paliers.length ? {} : { placeholder: 'Aucun palier : réglez-les dans Paie' });
  }
  majPaliers(); dateEmployes();
  $t('tiroir-nouvelle').classList.remove('cache');
});

$t('form-tombola').addEventListener('submit', async e => {
  e.preventDefault();
  const bouton = e.submitter; bouton.disabled = true;
  try {
    const corps = {
      nom: $t('t-nom').value, publique: PUBLIQUE, lots: [...$t('t-lots').querySelectorAll('input')].map(i => i.value),
      dateTirage: $t(PUBLIQUE ? 't-date-public' : 't-date-employes').value,
      ...(PUBLIQUE ? { prix: $t('t-prix').value, nbTickets: $t('t-nombre').value, maxParPersonne: $t('t-max').value }
        : { semaine: $t('t-semaine').value, quota: $t('t-quota').value, palierRun: $t('t-palier-run').value, palierFacture: $t('t-palier-facture').value }),
    };
    await socle.api('/api/tombolas', { method: 'POST', body: corps });
    fermer($t('tiroir-nouvelle'));
    gestion.notifier('Tombola ajoutée');
    await charger();
  } catch (err) { gestion.message('zone-message-nouvelle', err.message); $t('zone-message-nouvelle').scrollIntoView({ block: 'nearest' }); }
  bouton.disabled = false;
});

// ---- participants ----
function ressemblance(nom) {
  $t('p-ressemblance').classList.toggle('cache', !nom);
  $t('p-pied').classList.toggle('cache', !!nom);
  if (nom) $t('p-ressemblance-texte').textContent = `« ${nom} » correspond à une fiche d’employé active. Les employés ne peuvent pas participer à une tombola tout public.`;
}
// nouveau participant, ou (avec sa ligne) des tickets de plus pour quelqu'un qui en a déjà
function ouvrirParticipant(p) {
  gestion.message('zone-message-participant', '');
  $t('form-participant').reset(); ressemblance(null);
  $t('titre-participant').textContent = p ? 'Ajouter des tickets' : 'Ajouter un participant';
  $t('p-nom').value = p?.nom ?? ''; $t('p-id').value = p?.idUnique ?? ''; $t('p-tel').value = p?.telephone ?? '';
  $t('p-nom').readOnly = !!p; $t('p-id').readOnly = !!p?.idUnique;
  const max = TOMBOLA?.maxParPersonne;
  $t('p-deja').classList.toggle('cache', !p);
  if (p) $t('p-deja').textContent = `Déjà ${pl(p.tickets, 'ticket')}${max ? ` : ${max - p.tickets} de plus au maximum` : ''}.`;
  $t('tiroir-participant').classList.remove('cache');
  $t(!p ? 'p-nom' : !p.idUnique ? 'p-id' : 'p-tickets').focus();
}
$t('bouton-participant').addEventListener('click', () => ouvrirParticipant());
$t('tombola-contenu').addEventListener('click', e => {
  const b = e.target.closest('[data-encore]');
  if (b) ouvrirParticipant(TOMBOLA.saisis[Number(b.dataset.encore)]);
});
for (const id of ['p-nom', 'p-id']) $t(id).addEventListener('input', () => ressemblance(null));
$t('p-modifier').addEventListener('click', () => { ressemblance(null); $t('p-nom').focus(); $t('p-nom').select(); });
async function ajouter(confirmer) {
  gestion.message('zone-message-participant', '');
  try {
    const r = await socle.api(`/api/tombolas/${ID_TOMBOLA}/participants`, { method: 'POST', body: { nom: $t('p-nom').value, idUnique: $t('p-id').value, telephone: $t('p-tel').value, tickets: $t('p-tickets').value, confirmer } });
    if (r.ressemblance) { ressemblance(r.ressemblance); $t('p-modifier').focus(); return; }
    fermer($t('tiroir-participant'));
    gestion.notifier($t('p-nom').readOnly ? 'Tickets ajoutés' : 'Participant ajouté');
    await charger();
  } catch (e) { gestion.message('zone-message-participant', e.message); }
}
$t('form-participant').addEventListener('submit', e => { e.preventDefault(); if ($t('p-ressemblance').classList.contains('cache')) ajouter(false); });
$t('p-quand-meme').addEventListener('click', () => ajouter(true));

// ---- tirage ----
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
  $t('bouton-nouvelle').classList.toggle('cache', !(PEUT_ORGANISER && !ID_TOMBOLA));
  if (ID_TOMBOLA) $t('tombola-h1').textContent = 'Tombola';
  charger();
});
