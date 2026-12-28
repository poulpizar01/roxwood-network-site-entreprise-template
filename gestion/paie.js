/* GESTION — Paie (permission « paie ») : paliers de prime COMMUNS à tous les grades (run, facture) et leur affichage sur la
   vitrine, salaire de base, taux horaire et quota de chaque grade (fiche en tiroir, comme la page Grades), et un
   simulateur (chiffres saisis à la main, ou vraies données d'un employé sur une semaine).
   Serveur : server/src/entreprise/routes/paie.ts. */

const $ = id => document.getElementById(id);
const formaterNombre = n => Math.round(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
const formaterArgent = n => `${formaterNombre(n)}\u00a0$`;
const carteChiffre = (libelle, valeur, accent) => `<div class="compta-chiffre${accent ? ' accent' : ''}">
  <span class="compta-chiffre-libelle">${libelle}</span><strong>${valeur}</strong></div>`;

// ---- semaine (données réelles) : lundi (AAAA-MM-JJ, calendrier Paris) de la semaine en cours par défaut, navigation
// vers le passé seulement (même recette que Quota et Factures, quota.js/facturation.js) ; numéro ISO affiché en plus
// de la plage de dates, comme demandé pour ce champ précis. ----
const jourParisISO = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d);
function lundiDe(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
function decalerSemaine(iso, sens) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7 * sens);
  return d.toISOString().slice(0, 10);
}
function numeroSemaineISO(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));   // jeudi de la semaine ISO
  const debutAnnee = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - debutAnnee) / 86400000 + 1) / 7);
}
function formaterPlageSemaine(iso) {
  const debut = new Date(`${iso}T00:00:00Z`);
  const fin = new Date(debut); fin.setUTCDate(fin.getUTCDate() + 6);
  const memeMois = debut.getUTCMonth() === fin.getUTCMonth() && debut.getUTCFullYear() === fin.getUTCFullYear();
  const debutTexte = socle.premier(debut.toLocaleDateString('fr-FR', memeMois ? { day: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' }));
  const finTexte = socle.premier(fin.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  return `${debutTexte} – ${finTexte}`;
}
const SIM_SEMAINE_COURANTE = lundiDe(jourParisISO(new Date()));
let SIM_SEMAINE = SIM_SEMAINE_COURANTE;

let MOI, GRADES_ORDRE = [], PAIE_GRADES = [], EMPLOYES_SIM = [], EDITION = null, MODE_SIM = 'manuel', OUVREUR = null;
// paliers communs ({ run, facture }), seuils qui servent de quota ({ domaine: { seuil: [grades] } }), unité vendue (« cartons »),
// prix moyen constaté, affichage vitrine, grade d'arrivée : tout vient de GET /api/paie/grades
let PALIERS = { run: [], facture: [] }, UTILISES = { run: {}, facture: {} }, PRIX_MOYEN = null, PRIMES_VITRINE = true, GRADE_ARRIVEE = null, PEUT_PALIERS = false;
const unites = n => `${formaterNombre(n)} unités`;
const avecModule = nom => !MOI.modules || MOI.modules.includes(nom);
// rang d'un grade (0 = sommet) ; même règle que le serveur (socle/droits.ts) et que la page Grades
const rang = cle => { const i = GRADES_ORDRE.findIndex(g => g.cle === cle); return i < 0 ? GRADES_ORDRE.length : i; };
const gerable = cle => MOI.proprietaire || (!!MOI.grade && rang(cle) > rang(MOI.grade.cle));
// modifiable : la permission « paie » et un grade sous le sien ; sinon la fenêtre de ce grade s'ouvre en lecture seule
const modifiable = cle => socle.peut(MOI, 'paie') && gerable(cle);

// ---------------------------------------------------------------------------
// sous-onglets Paliers / Grades / Simulateur
// ---------------------------------------------------------------------------
document.querySelectorAll('[data-paie-onglet]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-paie-onglet]').forEach(b => { b.classList.toggle('actif', b === btn); b.setAttribute('aria-selected', String(b === btn)); });
    const nom = btn.dataset.paieOnglet;
    for (const n of ['paliers', 'grades', 'simulateur']) $(`paie-panneau-${n}`).classList.toggle('cache', nom !== n);
  });
});

const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const couleurDe = cle => GRADES_ORDRE.find(g => g.cle === cle)?.couleur || '#8a93b8';

// ---------------------------------------------------------------------------
// Paliers : deux listes communes (run, facture), un seul Enregistrer ; un palier qui sert de quota ne se retire pas
// ---------------------------------------------------------------------------
function lirePaliers(domaine) {
  return Array.from($(`paie-paliers-${domaine}`).querySelectorAll('.palier-ligne')).map(ligne => ({
    seuil: Math.round(Number(ligne.querySelector('.palier-seuil').value)) || 0,
    prime: Math.round(Number(ligne.querySelector('.palier-prime').value)) || 0,
  }));
}

const gradesDuSeuil = (domaine, seuil) => UTILISES[domaine][seuil] || [];

function ajouterLignePalier(domaine, seuil = 0, prime = 0, existant = false) {
  const ligne = $('paie-palier-modele').content.firstElementChild.cloneNode(true);
  ligne.querySelector('.palier-seuil').value = seuil;
  ligne.querySelector('.palier-prime').value = prime;
  if (existant) ligne.dataset.origine = String(seuil);   // le seuil enregistré : c'est lui que les quotas des grades désignent
  const grades = existant ? gradesDuSeuil(domaine, seuil) : [];
  const utilise = ligne.querySelector('.palier-utilise');
  utilise.innerHTML = grades.length ? `<span class="grades-tag accent">Quota : ${grades.map(echapper).join(', ')}</span>` : '<span class="palier-utilise-vide" aria-label="Pas utilisé comme quota">—</span>';
  utilise.classList.toggle('palier-utilise--vide', !grades.length);   // le CSS cible cette classe (pas de :has(), inconnu du navigateur du jeu)
  if (!PEUT_PALIERS) { ligne.querySelectorAll('input').forEach(i => { i.disabled = true; }); ligne.querySelector('.facture-article-retirer').classList.add('cache'); }
  $(`paie-paliers-${domaine}`).appendChild(ligne);
  if (!existant) ligne.querySelector('.palier-seuil').focus();
}

function afficherPaliers() {
  for (const d of ['run', 'facture']) {
    $(`paie-paliers-${d}`).innerHTML = '';
    PALIERS[d].forEach(p => ajouterLignePalier(d, p.seuil, p.prime, true));
    majVidePaliers(d);
  }
  $('paie-primes-vitrine').checked = PRIMES_VITRINE;
  // paliers communs à tous les grades : seul un administrateur les modifie, les autres les consultent
  $('paie-primes-vitrine').disabled = !PEUT_PALIERS;
  $('paie-paliers-lecture').classList.toggle('cache', PEUT_PALIERS);
  document.querySelectorAll('[data-ajouter-palier], #enregistrer-paliers').forEach(b => b.classList.toggle('cache', !PEUT_PALIERS));
  majVitrine();
}
function majVidePaliers(d) {
  const vide = !$(`paie-paliers-${d}`).children.length;
  $(`paie-vide-${d}`).classList.toggle('cache', !vide);
  $(`paie-paliers-${d}`).previousElementSibling.classList.toggle('cache', vide);   // en-tête des colonnes
}

// « Sur la vitrine » : trois chiffres et l'aperçu de ce que verront les candidats (vivant : suit la saisie avant l'enregistrement)
function majVitrine() {
  const primes = lirePaliers('run').filter(p => p.prime > 0).sort((a, b) => a.seuil - b.seuil);
  const total = lirePaliers('run').length;
  const arrivee = PAIE_GRADES.find(g => g.cle === GRADE_ARRIVEE);
  $('paie-vitrine-chiffres').innerHTML = [
    carteChiffre(`Prix moyen par unité`, PRIX_MOYEN ? formaterArgent(PRIX_MOYEN) : 'Aucune vente récente'),
    carteChiffre('Quota à l’arrivée', arrivee ? (arrivee.quotaRun ? echapper(unites(arrivee.quotaRun)) : 'Aucun quota') : 'Non réglé'),
    carteChiffre('Paliers montrés', `${primes.length} sur ${total}`),
  ].join('');
  const zone = $('paie-vitrine-apercu');
  if (!$('paie-primes-vitrine').checked || !primes.length) {
    zone.innerHTML = `<p class="palier-apercu-vide">${!$('paie-primes-vitrine').checked ? 'Les primes ne sont pas affichées sur la vitrine.' : 'Aucun palier de run ne verse de prime : rien à afficher.'}</p>`;
    return;
  }
  gestion.apercuVitrine(zone, `<main><section class="section" id="recrutement"><div class="wrap">${primesHtml({ paliers: primes, quotaArrivee: arrivee?.quotaRun || 0, prixMoyen: PRIX_MOYEN })}</div></section></main>`,
    { titre: 'Aperçu des primes sur la vitrine', suivre: true, css: 'html,body{height:auto;min-height:0}body{display:block;overflow:hidden}main,#recrutement{display:block;margin:0;padding:0;background:none}#recrutement .wrap{display:block;width:auto;max-width:none;margin:0;padding:28px}main .primes{margin:0}' });
}

// Même balisage que primesHtml de server/src/entreprise/vitrine.ts : test/paie.test.ts échoue si les deux divergent.
const nombre = n => Number(n).toLocaleString('fr-FR'), dollars = n => `${nombre(Math.round(n))}\u00a0$`;
function primesHtml(p) {
  // --r : part du chemin parcouru (la hauteur d'une marche, le remplissage d'une jauge), du premier palier au dernier
  const n = p.paliers.length, haut = p.paliers[n - 1], dansLaListe = p.paliers.some(l => l.seuil === p.quotaArrivee);
  const cartes = p.paliers.map((l, i) => `<li class="primes__palier" style="--r:${((i + 1) / n).toFixed(3)}"><b>+\u00a0${dollars(l.prime)}</b><span>dès ${nombre(l.seuil)}\u00a0unités vendues</span>${p.prixMoyen ? `<small>≈\u00a0${dollars(l.seuil * p.prixMoyen)} de ventes</small>` : ''}${l.seuil === p.quotaArrivee ? '<em>Votre quota à l’arrivée</em>' : ''}</li>`).join('');
  const arrivee = p.quotaArrivee && !dansLaListe ? ` À l’arrivée, le quota est de ${nombre(p.quotaArrivee)}\u00a0unités par semaine, sans prime.` : '';
  const seul = haut && n > 1 ? `Seul le palier le plus haut atteint compte\u00a0: à ${nombre(haut.seuil)}\u00a0unités, la prime est de ${dollars(haut.prime)}.` : '';
  // « plus la prime monte » n'est vrai qu'avec au moins deux paliers, aux primes toutes croissantes
  const monte = n > 1 && p.paliers.every((l, i) => !i || l.prime > p.paliers[i - 1].prime);
  const regle = monte ? 'Plus vous vendez dans la semaine, plus la prime monte.' : 'La prime dépend du palier atteint dans la semaine.';
  const moyenne = p.prixMoyen ? `Une unité se vend ${dollars(p.prixMoyen)} en moyenne.` : '';
  return `<div class="primes" id="primes-vitrine"><div class="primes__tete"><h3>Primes de la semaine</h3><p class="primes__intro">${regle} Elle s’ajoute à ce que rapportent les ventes.${arrivee}</p></div><ul class="primes__paliers${n > 8 ? ' primes__paliers--nombreux' : ''}">${cartes}</ul>${seul || moyenne ? `<p class="primes__note">${[seul, moyenne].filter(Boolean).join(' ')}</p>` : ''}</div>`;
}

document.querySelectorAll('[data-ajouter-palier]').forEach(btn => btn.addEventListener('click', () => {
  ajouterLignePalier(btn.dataset.ajouterPalier);
  majVidePaliers(btn.dataset.ajouterPalier);
  majVitrine();
}));
$('paie-panneau-paliers').addEventListener('click', ev => {
  const bouton = ev.target.closest('.facture-article-retirer');
  if (!bouton) return;
  const ligne = bouton.closest('.palier-ligne');
  const domaine = ligne.parentElement.id.replace('paie-paliers-', '');
  const grades = ligne.dataset.origine ? gradesDuSeuil(domaine, Number(ligne.dataset.origine)) : [];
  if (grades.length) {
    gestion.message('zone-message-paliers', `Le palier ${formaterNombre(Number(ligne.dataset.origine))} sert de quota à ${grades.join(', ')} : choisissez-${grades.length > 1 ? 'leur' : 'lui'} un autre palier (onglet Grades) avant de le retirer.`);
    return;
  }
  gestion.message('zone-message-paliers', '');
  ligne.remove();
  majVidePaliers(domaine);
  majVitrine();
});
$('paie-panneau-paliers').addEventListener('input', majVitrine);

$('enregistrer-paliers').addEventListener('click', async () => {
  gestion.message('zone-message-paliers', '');
  try {
    await socle.api('/api/paie/paliers', { method: 'PUT', body: { run: lirePaliers('run'), facture: lirePaliers('facture'), primesVitrine: $('paie-primes-vitrine').checked,
      primeRecrutement: $('paie-recrutement').classList.contains('cache') ? undefined : $('paie-recrutement-montant').value } });
    gestion.notifier('Primes enregistrées ✓');
    await chargerPaieGrades();
  } catch (e) { gestion.message('zone-message-paliers', e.message); }
});

// ---------------------------------------------------------------------------
// Grades : une ligne par grade (même liste que la page Grades), fiche en tiroir au clic (salaire, taux horaire, quotas)
// ---------------------------------------------------------------------------
function afficherGrades() {
  $('liste-paie-grades').innerHTML = PAIE_GRADES.length ? PAIE_GRADES.map(g => {
    const peut = modifiable(g.cle);
    const tagSalaire = g.salaireActif
      ? `<span class="grades-tag accent">${formaterArgent(g.salaireFixe)} / semaine</span>`
      : `<span class="grades-tag">Pas de salaire de base</span>`;
    const tagHoraire = g.tauxHoraire > 0 ? `<span class="grades-tag accent" data-module="dot">${formaterArgent(g.tauxHoraire)} / heure</span>` : '';
    const tagRun = g.quotaRun ? `<span class="grades-tag accent">Quota : ${echapper(unites(g.quotaRun))}</span>` : `<span class="grades-tag">Pas de quota de run</span>`;
    const tagFacture = g.quotaFacture ? `<span class="grades-tag accent" data-module="facturation">Quota : ${formaterArgent(g.quotaFacture)} facturés</span>` : '';
    return `<li class="grades-ligne ligne-triable${peut ? '' : ' verrouille'}" data-cle="${echapper(g.cle)}">
      <button type="button" class="grades-principal" data-ouvrir-paie>
        <span class="grades-info">
          <span class="pastille-grade" style="background:${echapper(couleurDe(g.cle))}"></span>
          <span class="grades-nom">${echapper(g.libelle)}</span>
          <span class="grades-tags">${tagSalaire}${tagHoraire}${tagRun}${tagFacture}</span>
        </span>
        <span class="grades-suite" aria-hidden="true">${peut || !socle.peut(MOI, 'paie') ? fleche('suivant') : 'Au-dessus de vous : lecture seule'}</span>
      </button>
    </li>`;
  }).join('') : '<li class="grades-vide">Aucun grade pour le moment.</li>';
  document.querySelectorAll('[data-ouvrir-paie]').forEach(btn => btn.addEventListener('click', () => { OUVREUR = btn; ouvrirTiroirPaie(btn.closest('[data-cle]').dataset.cle); }));
}

function remplirQuota(domaine, courant) {
  const select = $(`paie-quota-${domaine}`);
  const libelleSeuil = p => domaine === 'facture' ? formaterArgent(p.seuil) : unites(p.seuil);
  remplirSelect(select, [
    { valeur: 0, libelle: 'Aucun quota' },
    ...PALIERS[domaine].map(p => ({
      valeur: p.seuil,
      libelle: `${libelleSeuil(p)} · ${p.prime > 0 ? `+${formaterArgent(p.prime)}` : 'sans prime'}`,
    })),
  ]);
  select.value = String(courant ?? 0);
  if (select.selectedIndex < 0) select.value = '0';
}

function ouvrirTiroirPaie(cle) {
  const g = PAIE_GRADES.find(x => x.cle === cle);
  if (!g) return;
  EDITION = cle;
  $('paie-pastille-titre').style.background = couleurDe(cle);
  $('paie-titre-texte').textContent = `Paie — ${g.libelle}`;
  $('paie-salaire-actif').checked = g.salaireActif;
  $('paie-salaire-fixe').value = g.salaireFixe ?? 0;
  $('paie-taux-horaire').value = g.tauxHoraire ?? 0;
  remplirQuota('run', g.quotaRun);
  remplirQuota('facture', g.quotaFacture);
  // La lecture seule bloque les champs et retire le pied d'enregistrement.
  const lecture = !modifiable(cle);
  $('formulaire-paie-grade').querySelectorAll('input, select').forEach(el => { el.disabled = lecture || (el.id === 'paie-salaire-fixe' && !g.salaireActif); });
  $('aide-quota-run').textContent = PALIERS.run.length ? 'Le palier que ce grade doit atteindre chaque semaine, choisi dans l’onglet Primes.' : 'Aucun palier de run n’est encore réglé : ajoutez-en dans l’onglet Primes.';
  $('aide-quota-facture').textContent = PALIERS.facture.length ? 'Le palier de factures à atteindre chaque semaine. Seules les factures constatées en jeu comptent, créditées à qui les a enregistrées.' : 'Aucun palier de factures n’est encore réglé : ajoutez-en dans l’onglet Primes.';
  if (!lecture) { $('paie-quota-run').disabled = !PALIERS.run.length; $('paie-quota-facture').disabled = !PALIERS.facture.length; }
  const noteLecture = $('paie-lecture-seule');
  noteLecture.classList.toggle('cache', !lecture);
  if (lecture) noteLecture.textContent = socle.peut(MOI, 'paie')
    ? 'Lecture seule. Vous ne pouvez modifier que les grades sous le vôtre.'
    : 'Lecture seule.';
  $('paie-pied').classList.toggle('cache', lecture);
  gestion.message('zone-message-modale-paie', '');
  const tiroir = $('tiroir-paie-grade');
  tiroir.classList.remove('cache');
  tiroir.querySelector('.tiroir-corps').scrollTop = 0;
  $('fermer-tiroir-paie').focus();
}
function fermerTiroirPaie() {
  fermerSelectOuvert();
  $('tiroir-paie-grade').classList.add('cache');
  if (OUVREUR?.isConnected) OUVREUR.focus();
}
$('paie-salaire-actif').addEventListener('change', () => { $('paie-salaire-fixe').disabled = !$('paie-salaire-actif').checked; });
$('fermer-tiroir-paie').addEventListener('click', fermerTiroirPaie);
$('tiroir-paie-grade').addEventListener('click', ev => { if (ev.target.id === 'tiroir-paie-grade') fermerTiroirPaie(); });

$('formulaire-paie-grade').addEventListener('submit', async ev => {
  ev.preventDefault();
  gestion.message('zone-message-modale-paie', '');
  const base = `/api/paie/grades/${encodeURIComponent(EDITION)}`;
  try {
    await Promise.all([
      socle.api(`${base}/salaire`, { method: 'PUT', body: { salaireActif: $('paie-salaire-actif').checked, salaireFixe: Number($('paie-salaire-fixe').value) || 0 } }),
      socle.api(`${base}/taux-horaire`, { method: 'PUT', body: { tauxHoraire: Number($('paie-taux-horaire').value) || 0 } }),
      socle.api(`${base}/quota/run`, { method: 'PUT', body: { quota: Number($('paie-quota-run').value) || 0 } }),
      socle.api(`${base}/quota/facture`, { method: 'PUT', body: { quota: Number($('paie-quota-facture').value) || 0 } }),
    ]);
    fermerTiroirPaie();
    gestion.notifier('Paie enregistrée ✓');
    await chargerPaieGrades();
  } catch (e) { gestion.message('zone-message-modale-paie', e.message); }
});

// ---------------------------------------------------------------------------
// Simulateur : chiffres saisis à la main, ou vraies données d'un employé (run/facture) sur une semaine
// ---------------------------------------------------------------------------
document.querySelectorAll('[data-simulateur-mode]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-simulateur-mode]').forEach(b => { b.classList.toggle('actif', b === btn); b.setAttribute('aria-pressed', String(b === btn)); });
    MODE_SIM = btn.dataset.simulateurMode;
    $('simulateur-groupe-manuel').classList.toggle('cache', MODE_SIM !== 'manuel');
    $('simulateur-groupe-reel').classList.toggle('cache', MODE_SIM !== 'reel');
    $('simulateur-resultat').classList.add('cache');
    $('bouton-copier-simulateur').classList.add('cache');
    $('simulateur-vide').classList.remove('cache');
  });
});
// sélecteur de semaine (données réelles) : numéro ISO + plage de dates, navigation vers le passé seulement (une
// semaine future n'existe pas encore à simuler ; le serveur ramènerait de toute façon à la semaine en cours)
function majNavSemaineSimulateur() {
  const courante = SIM_SEMAINE === SIM_SEMAINE_COURANTE;
  $('simulateur-semaine-numero').innerHTML = `Semaine ${numeroSemaineISO(SIM_SEMAINE)}${courante ? ' <span class="semaine-actuelle-tag">· actuelle</span>' : ''}`;
  $('simulateur-semaine-plage').textContent = formaterPlageSemaine(SIM_SEMAINE);
  $('simulateur-semaine-aujourdhui').setAttribute('aria-label', courante ? 'Semaine actuelle' : `${formaterPlageSemaine(SIM_SEMAINE)} : revenir à cette semaine`);
  $('simulateur-semaine-suivante').disabled = courante;
}
function allerSemaineSimulateur(iso) {
  SIM_SEMAINE = iso > SIM_SEMAINE_COURANTE ? SIM_SEMAINE_COURANTE : iso;
  majNavSemaineSimulateur();
}
$('simulateur-semaine-precedente').addEventListener('click', () => allerSemaineSimulateur(decalerSemaine(SIM_SEMAINE, -1)));
$('simulateur-semaine-suivante').addEventListener('click', () => allerSemaineSimulateur(decalerSemaine(SIM_SEMAINE, 1)));
$('simulateur-semaine-aujourdhui').addEventListener('click', () => allerSemaineSimulateur(SIM_SEMAINE_COURANTE));
majNavSemaineSimulateur();

function formaterJourFr(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

// échelle d'un domaine (run ou facture) : repères des paliers réglés, allumés en or dès que la valeur les atteint ;
// rien si aucun palier n'est réglé pour ce grade (une échelle vide n'apprendrait rien)
function echelle(titre, valeur, unite, paliers) {
  if (!paliers.length) return '';
  const echelleMax = Math.max(valeur, ...paliers.map(p => p.seuil)) * 1.12 || 1;
  const pct = v => Math.min(100, (v / echelleMax) * 100);
  const valeurTexte = unite === '$' ? formaterArgent(valeur) : echapper(unites(valeur));
  return `<div class="palier-echelle">
    <div class="palier-echelle-entete"><span>${echapper(titre)}</span><strong>${valeurTexte}</strong></div>
    <div class="palier-echelle-piste"><div class="palier-echelle-remplie" style="width:${pct(valeur)}%"></div></div>
    <div class="palier-echelle-reperes">${paliers.map(p => `<span class="palier-echelle-repere${valeur >= p.seuil ? ' atteint' : ''}" style="left:${pct(p.seuil)}%"></span>`).join('')}</div>
    <div class="palier-echelle-etiquettes">${paliers.map(p => `<span class="palier-echelle-etiquette${valeur >= p.seuil ? ' atteint' : ''}" style="left:${pct(p.seuil)}%"><strong>+${formaterArgent(p.prime)}</strong>${unite === '$' ? formaterArgent(p.seuil) : formaterNombre(p.seuil)}</span>`).join('')}</div>
  </div>`;
}

let DERNIER_RESULTAT = null;

$('formulaire-simulateur').addEventListener('submit', async ev => {
  ev.preventDefault();
  gestion.message('zone-message-simulateur', '');
  try {
    const params = new URLSearchParams();
    if (MODE_SIM === 'reel') {
      const employeId = $('simulateur-employe').value;
      if (!employeId) throw new Error('Choisissez un employé.');
      params.set('employeId', employeId);
      params.set('semaine', SIM_SEMAINE);
    } else {
      if (!$('simulateur-grade').value) throw new Error('Choisissez un grade.');
      params.set('grade', $('simulateur-grade').value);
      params.set('runs', Number($('simulateur-runs').value) || 0);
      params.set('factures', Number($('simulateur-factures').value) || 0);
    }
    const r = await socle.api(`/api/paie/simuler?${params.toString()}`);
    DERNIER_RESULTAT = r;
    $('simulateur-vide').classList.add('cache');
    $('simulateur-resultat').classList.remove('cache');
    $('bouton-copier-simulateur').classList.remove('cache');
    // primes agrégées (run + facture) en un seul chiffre : le détail des deux domaines reste visible dans les échelles
    $('simulateur-chiffres').innerHTML = [
      carteChiffre('Salaire de base', formaterArgent(r.salaireBase)),
      carteChiffre('Primes', formaterArgent(r.primeRun + r.primeFacture)),
      // données réelles : la paie à l'heure de la semaine s'ajoute, comme dans la déclaration DOT (le total égale la fiche de paie)
      ...(r.source === 'reel' && avecModule('dot') ? [carteChiffre(`Paie à l’heure (${Math.floor(r.minutesService / 60)} h ${String(r.minutesService % 60).padStart(2, '0')})`, formaterArgent(r.paieHoraire))] : []),
      carteChiffre('Total', formaterArgent(r.total), true),
    ].join('');
    $('simulateur-echelles').innerHTML = echelle('Run', r.runs, 'u', r.paliers.run) + echelle('Factures', r.factures, '$', r.paliers.facture);
    const base = `${r.gradeLibelle} — ${unites(r.runs)} de run${avecModule('facturation') ? `, ${formaterArgent(r.factures)} facturés` : ''}`;
    $('simulateur-detail').textContent = r.source === 'reel'
      ? `${base}, semaine du ${formaterJourFr(r.debutSemaine)} (données réelles${avecModule('dot') ? ', heures de service comprises' : ''}).`
      : `${base} (données fictives).`;
  } catch (e) { gestion.message('zone-message-simulateur', e.message); }
});

// copie seulement le salaire de base et les primes (nombres bruts, pas « 900 $ »), séparés par une tabulation : collés
// dans Google Sheets, chacun tombe dans sa propre cellule, l'un à côté de l'autre — jamais les deux dans la même
$('bouton-copier-simulateur').addEventListener('click', async () => {
  const r = DERNIER_RESULTAT;
  if (!r) return;
  const ok = await copierTexte([r.salaireBase, r.primeRun + r.primeFacture].join('\t'));
  gestion.notifier(ok ? 'Paie copiée ✓ (prête à coller dans un tableur)' : 'Copie impossible : sélectionnez le texte à la main puis Ctrl+C.', ok ? 'succes' : 'erreur');
});

// ---------------------------------------------------------------------------
async function chargerPaieGrades() {
  const r = await socle.api('/api/paie/grades');
  PAIE_GRADES = r.grades; PALIERS = r.paliers; UTILISES = r.utilises; PRIX_MOYEN = r.prixMoyen; PRIMES_VITRINE = r.primesVitrine; GRADE_ARRIVEE = r.gradeArrivee; PEUT_PALIERS = !!r.peutModifierPaliers;
  afficherPaliers();
  afficherGrades();
  // sans le module DOT, rien n'est payé : la carte n'existe pas
  $('paie-recrutement').classList.toggle('cache', r.primeRecrutement === null);
  $('paie-recrutement-montant').value = r.primeRecrutement ?? 0;
  $('paie-recrutement-montant').readOnly = !PEUT_PALIERS;
  $('simulateur-grade').innerHTML = PAIE_GRADES.map(g => `<option value="${echapper(g.cle)}">${echapper(g.libelle)}</option>`).join('');
  ameliorerSelect($('simulateur-grade'), couleurDe);
}

async function charger() {
  try {
    const [grades, employes] = await Promise.all([socle.api('/api/grades'), socle.api('/api/paie/employes')]);
    GRADES_ORDRE = grades;
    EMPLOYES_SIM = employes.employes;
    $('simulateur-employe').innerHTML = '<option value="">— Choisir —</option>' + EMPLOYES_SIM.map(e => `<option value="${e.id}">${echapper(e.nomComplet)}</option>`).join('');
    ameliorerSelect($('simulateur-employe'), null, null, true);
    await chargerPaieGrades();
  } catch (e) { gestion.message('zone-message-paie', e.message); }
  finally { $('paie-panneau-paliers').classList.remove('reserve-cachee'); }   // montré d'un bloc : les paliers ne poussent pas la suite
}

gestion.coque('paie').then(m => { MOI = m; return charger(); }).catch(e => gestion.message('zone-message-paie', e.message));
