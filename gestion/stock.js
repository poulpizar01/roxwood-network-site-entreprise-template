/* GESTION — stock des coffres (permissions stock-voir, puis stock). Le serveur envoie, pour chaque objet et chaque coffre, le
   dernier inventaire et ce qui a bougé depuis ; un coffre que le compte ne voit pas n'arrive jamais ici (entreprise/stock.ts). */
const $ = id => document.getElementById(id), e = s => socle.esc(s), cel = (l, h, c = '') => `<span class="ligne-cellule ${c}" data-libelle="${l}">${h}</span>`;
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const parNom = (a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base', numeric: true });
const nb = n => String(n).replace('-', '−').replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const PARIS = { timeZone: 'Europe/Paris' }, annee = d => d.toLocaleDateString('fr-FR', { ...PARIS, year: 'numeric' });
const jour = iso => { const d = new Date(iso); return d.toLocaleDateString('fr-FR', { ...PARIS, day: '2-digit', month: '2-digit', ...(annee(d) !== annee(new Date()) && { year: 'numeric' }) }); };
const heure = iso => new Date(iso).toLocaleTimeString('fr-FR', { ...PARIS, hour: '2-digit', minute: '2-digit' });
const jourHeure = iso => `${jour(iso)} ${heure(iso)}`, le = iso => `${jour(iso)} à ${heure(iso)}`;
const SEUIL_OBJETS = 520;   // sous cette largeur, la liste des objets passe en cartes
const vide = t => `<p class="comptes-vide">${t}</p>`;

// ---- données : COFFRES (id, nom, grades, inventaireLe, alerte), OBJETS (id, nom, neuf, groupes, c : coffre → case) ----
let COFFRES = [], OBJETS = [], PARTIEL = false, moi = null, dernierTexte = '';
const coffreDe = id => COFFRES.find(c => c.id === +id), objetDe = id => OBJETS.find(o => o.id === +id);
const q = t => (!t || t.inv === null ? null : t.inv + t.dep - t.ret), aFaire = t => q(t) === null || q(t) < 0;
const connu = it => Object.values(it.c).some(t => !aFaire(t)), total = it => Object.values(it.c).reduce((s, t) => s + (aFaire(t) ? 0 : q(t)), 0);
const faireDans = (it, k) => aFaire(it.c[k]) || it.c[k].recompter, faireIt = it => Object.keys(it.c).some(k => faireDans(it, k));
const dansCoffre = c => OBJETS.filter(it => it.c[c.id]), faireC = c => dansCoffre(c).some(it => faireDans(it, c.id));
const hors = it => {
  const n = Object.values(it.c).filter(aFaire).length, douteux = Object.values(it.c).filter(t => !aFaire(t) && t.recompter).length;
  return !connu(it) ? '' : n ? `<small class="bloc">sans ${pluriel(n, 'coffre')} à inventorier</small>` : douteux ? `<small class="bloc">dont ${pluriel(douteux, 'coffre')} à inventorier</small>` : '';
};
const quiVoit = c => (!c.grades ? '' : c.grades.length ? `Réservé : ${c.grades.join(', ')}` : 'Réservé aux administrateurs');
const etat = it => (it.neuf ? '<span class="puce puce-or">Nouveau</span>' : faireIt(it) ? '<span class="puce puce-alerte">À inventorier</span>' : '<span class="puce puce-ok">À jour</span>');
const chev = `<span class="ligne-chevron">${gestion.fleche('droite')}</span>`, inconnue = '<span class="contrat-echeance--proche">Inconnue</span>';
const ACTIONS = { entree: 'Dépôt', sortie: 'Retrait', inventaire: 'Inventaire' };
const signe = h => `<span class="${h.sens === 'entree' ? 'plus' : h.sens === 'sortie' ? 'moins' : 'contrat-montant'}">${h.sens === 'entree' ? '+' : h.sens === 'sortie' ? '−' : ''}${nb(h.quantite)}</span>`;
const qui = h => h.personne || 'Nom effacé';

let C = '', fI = '';   // coffre affiché ('' : tous), filtre des objets
const mvt = it => Object.entries(it.c).reduce((m, [k, t]) => (t.dernier && (C === '' || k === C) && t.dernier > m ? t.dernier : m), '');
const valeurIt = it => (C === '' ? (connu(it) ? total(it) : -Infinity) : q(it.c[C]) ?? -Infinity), ecart = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
const T = {
  items: gestion.creerTri({ item: (a, b) => parNom(a.nom, b.nom), quantite: (a, b) => ecart(valeurIt(a), valeurIt(b)), mouvement: (a, b) => ecart(mvt(a), mvt(b)) }),
  histo: gestion.creerTri({}, { cle: 'date', sens: -1 }),   // trié par le serveur : seul l'état sert
  inv: gestion.creerTri({ item: (a, b) => parNom(a.nom, b.nom), site: (a, b) => ecart(q(a.c[coffreInv]) ?? -Infinity, q(b.c[coffreInv]) ?? -Infinity) }),
};
const entete = (tri, cols) => `<div class="liste-entete entete-tri">${cols.map(([c, l]) => (c ? T[tri].bouton(c, l) : `<span class="tri-fixe">${l}</span>`)).join('')}</div>`;

// ---- Niveaux ----
let tousCoffres = false; const COURT = 12;
function afficherCoffres() {
  const r = norm($('r-coffres').value), l = COFFRES.filter(c => norm(c.nom).includes(r)).sort((a, b) => parNom(a.nom, b.nom));
  // au-delà de douze, la suite se déplie ; un coffre à inventorier ou affiché reste toujours visible
  const vus = tousCoffres || r || l.length <= COURT + 2 ? l : l.filter((c, i) => i < COURT || faireC(c) || String(c.id) === C), reste = l.length - vus.length;
  const bouton = (id, nom, n, faire, reserve) => `<button type="button" class="coffre${id === C ? ' actif' : ''}" data-coffre="${id}" aria-pressed="${id === C}"><span class="coffre-nom"><span>${e(nom)}</span>${reserve ? `<span class="coffre-cadenas" title="${e(reserve)}">${gestion.ico('lock')}<span class="sr-seul">${e(reserve)}</span></span>` : ''}</span>${faire ? '<span class="coffre-alerte">À inventorier</span>' : ''}<span class="coffre-nb" aria-label="${pluriel(n, 'objet')}">${n}</span></button>`;
  $('l-coffres').innerHTML = (r ? '' : bouton('', 'Tous les coffres', OBJETS.length)) + vus.map(c => bouton(String(c.id), c.nom, dansCoffre(c).length, faireC(c), quiVoit(c))).join('') + (l.length || !r ? '' : vide('Aucun coffre ne porte ce nom.')) + (reste ? `<button type="button" class="coffres-suite" id="b-tous">Voir les ${reste} autres coffres</button>` : '');
}
const poserSelect = (id, v) => { $(id).value = v; $(id).dispatchEvent(new Event('change', { bubbles: true })); };
function choisirCoffre(id) { C = id; fI = ''; $('r-items').value = ''; if ($('f-stock').value !== id) return poserSelect('f-stock', id); afficherCoffres(); afficherObjets(); }

const bandeau = (titre, texte, bouton) => `<div class="contrat-bandeau contrat-bandeau--proche stock-bandeau">${gestion.ico('alerte')}<p><strong>${titre}</strong>${texte}</p>${bouton}</div>`;
const boutonInv = (coffre, libelle, objets) => `<button type="button" class="btn btn-or btn-petit" data-exige="stock" data-inv="${coffre}" data-objets="${objets.join(' ')}">${libelle}</button>`;
const aRecompter = c => dansCoffre(c).filter(it => it.c[c.id].recompter);
function bandeauManquant() {
  const l = COFFRES.filter(c => c.alerte).sort((a, b) => parNom(a.nom, b.nom));
  if (!l.length) return '';
  const compte = socle.peut(moi, 'stock'), c = l[0], objets = dansCoffre(c), reste = aRecompter(c), a = c.alerte;
  if (l.length > 1) return bandeau(`Mouvements manquants dans ${l.length} coffres`, `${e(l.slice(0, 5).map(x => `« ${x.nom} »`).join(', '))}${l.length > 5 ? ` et ${l.length - 5} autres` : ''}. Leurs quantités peuvent être fausses.${compte ? ' Comptez tous leurs objets, un coffre après l’autre.' : ''}`, boutonInv(c.id, `Inventorier « ${e(c.nom)} »`, reste.map(o => o.id)));
  const quoi = a.cause === 'incompris' ? `Un message du jeu, le ${le(a.a)}, n’a pas été compris.` : a.de === a.a ? `Un dépôt ou un retrait fait vers le ${le(a.a)} n’est pas arrivé.` : `Un dépôt ou un retrait fait entre le ${le(a.de)} et le ${le(a.a)} n’est pas arrivé.`;
  return bandeau(`${a.cause === 'incompris' ? 'Mouvement non compris' : 'Mouvement manquant'} dans « ${e(c.nom)} »`, `${quoi} ${reste.length < objets.length ? `Il reste ${pluriel(reste.length, 'objet')} à compter dans ce coffre.` : `Les quantités de ce coffre peuvent être fausses.${compte ? ' Comptez tous ses objets.' : ''}`}`, boutonInv(c.id, 'Inventorier ce coffre', reste.map(o => o.id)));
}
function bandeauNeufs() {
  const l = OBJETS.filter(it => it.neuf).sort((a, b) => parNom(a.nom, b.nom));
  if (!l.length || !socle.peut(moi, 'stock')) return '';   // rien à faire pour qui consulte seulement
  const coffres = new Set(l.map(it => it.neuf.coffre)), k = l[0].neuf.coffre, nom = e(coffreDe(k).nom);
  if (l.length === 1) return bandeau(`Nouvel objet : ${e(l[0].nom)}`, `Premier ${ACTIONS[l[0].neuf.sens].toLowerCase()} constaté dans « ${nom} ». Vérifiez son nom et sa quantité.`, boutonInv(k, 'Inventorier cet objet', [l[0].id]));
  const noms = `${e(l.slice(0, 3).map(it => it.nom).join(', '))}${l.length > 3 ? ` et ${pluriel(l.length - 3, 'autre')}` : ''}`;
  if (coffres.size === 1) return bandeau(`${l.length} nouveaux objets dans « ${nom} »`, `${noms}. Vérifiez leur nom et leur quantité.`, boutonInv(k, 'Inventorier ces objets', l.map(it => it.id)));
  return bandeau(`${l.length} nouveaux objets dans ${coffres.size} coffres`, `${noms}. Vérifiez leur nom et leur quantité.`, C === '' && fI === 'faire' ? '' : '<button type="button" class="btn btn-or btn-petit" data-voir-neufs>Voir ces objets</button>');
}
function afficherObjets() {
  const c = C, coffre = coffreDe(c), base = c === '' ? OBJETS : dansCoffre(coffre), faire = it => (c === '' ? faireIt(it) : faireDans(it, c));
  $('nouveau').innerHTML = bandeauManquant() + bandeauNeufs();
  $('c-titre').textContent = c === '' ? 'Tous les coffres' : coffre.nom;
  $('c-resume').textContent = !COFFRES.length ? '' : c === '' ? `${pluriel(OBJETS.length, 'objet')} dans ${pluriel(COFFRES.length, 'coffre')}` : `${pluriel(base.length, 'objet')}, ${coffre.inventaireLe ? `dernier inventaire le ${le(coffre.inventaireLe)}` : 'jamais inventorié'}`;
  const acces = c === '' ? (PARTIEL ? 'Certains coffres ne vous sont pas montrés : les quantités totales n’en tiennent pas compte.' : '') : quiVoit(coffre);
  $('c-acces').innerHTML = acces && gestion.ico('lock') + e(acces);
  $('c-actions').innerHTML = c === '' ? '' : '<button type="button" class="btn btn-fantome btn-petit" data-voir-histo>Voir l’historique</button>';
  $('filtres-items').innerHTML = [['', 'Tous', base.length], ['faire', 'À inventorier', base.filter(faire).length]].map(([v, l, n]) => `<button type="button" class="comptes-filtre${v === fI ? ' actif' : ''}" data-filtre="${v}" aria-pressed="${v === fI}">${l} <span>${n}</span></button>`).join('');
  const r = norm($('r-items').value), l = T.items.appliquer(base.filter(it => (!fI || faire(it)) && [it, ...it.groupes].some(x => norm(x.nom).includes(r))).sort((a, b) => !!b.neuf - !!a.neuf || parNom(a.nom, b.nom)));
  $('l-items').innerHTML = l.length ? entete('items', [['item', 'Objet'], ['quantite', c === '' ? 'Quantité totale' : 'Quantité'], ['mouvement', 'Dernier mouvement'], ['', '']]) + l.map(it => {
    const t = it.c[c], k = Object.keys(it.c), valeur = c === '' ? (connu(it) ? `<span class="qte">${nb(total(it))}</span>${hors(it)}` : inconnue) : q(t) === null ? inconnue : `<span class="qte${q(t) < 0 ? ' moins' : ''}">${nb(q(t))}</span>`;
    const ou = c !== '' ? (faire(it) ? '<small class="a-inventorier">À inventorier</small>' : '') : `<small>${k.length === 1 ? e(coffreDe(k[0]).nom) : `${k.length} coffres`}</small>`;
    return `<button type="button" class="ligne-liste" data-item="${it.id}"><span class="ligne-identite"><span class="ligne-nom"><strong><span>${e(it.nom)}</span>${it.neuf ? ' <span class="puce puce-or">Nouveau</span>' : ''}</strong>${ou}</span></span>${cel(c === '' ? 'Quantité totale' : 'Quantité', valeur, 'a-droite')}${cel('Dernier mouvement', mvt(it) ? jourHeure(mvt(it)) : 'Aucun')}${chev}</button>`;
  }).join('') : vide(!COFFRES.length ? `Aucun coffre pour l’instant. Un coffre apparaît ici après son premier dépôt ou retrait, une fois nommé dans ${socle.peut(moi, 'webhooks') ? '<a href="webhooks.html?coffres=1">Bot Discord</a>' : 'la page Bot Discord'}.` : fI && !r ? 'Rien à inventorier ici.' : r ? 'Aucun objet ne correspond à cette recherche.' : 'Aucun objet pour l’instant. Un objet apparaît à son premier dépôt ou retrait.');
}

// ---- Historique : filtré, trié et découpé par le serveur ----
const suite = (reste, quoi) => (reste > 0 ? `<button type="button" class="btn btn-fantome btn-petit suite" ${quoi}>Afficher la suite (${reste})</button>` : '');
const COLONNES_HISTO = [['date', 'Date'], ['action', 'Action'], ['objet', 'Objet'], ['quantite', 'Quantité'], ['coffre', 'Coffre'], ['employe', 'Employé']];
const serie = h => (h.serie ? `<small class="serie">n° ${e(h.serie)}</small>` : '');
const lireHisto = (filtres, saut) => socle.api(`/api/stock/historique?${new URLSearchParams({ ...filtres, saut })}`);
let H = { lignes: [], total: 0 }, tourHisto = 0;
async function chargerHisto(ajout = false) {
  const tour = ++tourHisto, tri = T.histo.etat;
  try {
    const r = await lireHisto({ action: $('f-action').value, coffre: $('f-coffre').value, q: $('r-histo').value.trim(), tri: tri?.cle ?? 'date', ordre: tri?.sens ?? -1 }, ajout ? H.lignes.length : 0);
    if (tour !== tourHisto) return;   // une demande plus récente est partie
    // un mouvement arrivé entre deux pages décale la suite : jamais deux fois la même ligne
    const vus = new Set(ajout ? H.lignes.map(h => h.id) : []);
    H = { lignes: [...(ajout ? H.lignes : []), ...r.lignes.filter(h => !vus.has(h.id))], total: r.total };
    afficherHisto();
  } catch (err) { if (tour === tourHisto) gestion.message('zone-message', `L’historique ne s’est pas chargé : ${err.message}`); }
}
function afficherHisto() {
  $('l-histo').innerHTML = H.lignes.length ? entete('histo', COLONNES_HISTO) + H.lignes.map(h => `<div class="ligne-liste">${cel('Date', jourHeure(h.date))}${cel('Action', ACTIONS[h.sens])}<span class="ligne-identite"><span class="ligne-nom"><strong>${e(h.objet)}</strong>${serie(h)}</span></span>${cel('Quantité', signe(h), 'a-droite')}${cel('Coffre', e(h.coffre))}${cel('Employé', e(qui(h)))}</div>`).join('')
    : vide($('f-action').value || $('f-coffre').value || $('r-histo').value ? 'Aucune ligne ne correspond à ces filtres.' : 'Aucun dépôt ni retrait pour l’instant.');
  $('histo-suite').innerHTML = suite(H.total - H.lignes.length, 'data-suite');
}

// ---- fiche d'un objet : les quantités, et les mouvements qui les expliquent ----
const depuis = t => `${nb(t.dep)} déposé${t.dep > 1 ? 's' : ''}, ${nb(t.ret)} retiré${t.ret > 1 ? 's' : ''}`;
const explique = t => (t.inv === null ? `Jamais inventorié. Depuis le premier mouvement : ${depuis(t)}` : `Inventaire du ${jour(t.invLe)} : ${nb(t.inv)}. Depuis : ${depuis(t)}`);
const ligneDetail = (nom, t) => `<div class="ligne-liste"><span class="ligne-nom"><strong>${e(nom)}</strong><small>${explique(t)}</small>${q(t) !== null && q(t) < 0 ? '<small class="moins">Quantité négative : un mouvement manque, refaites l’inventaire.</small>' : ''}${t.recompter ? '<small class="moins">Un mouvement de ce coffre n’est pas arrivé : quantité à vérifier.</small>' : ''}</span><span class="qte">${q(t) === null ? inconnue : nb(q(t))}</span></div>`;
let ouvreur = null, fiche = null;
function ouvrirFiche(id) { ouvreur = document.activeElement; fiche = { id, onglet: 'quantites', histo: null }; dessinerFiche(); $('tiroir').classList.remove('cache'); $('t-fermer').focus(); }
function dessinerFiche() {
  const it = objetDe(fiche.id), quantites = fiche.onglet === 'quantites';
  $('t-titre').textContent = it.nom; $('t-sous').innerHTML = etat(it); $('t-premier').textContent = 'Par coffre';
  document.querySelectorAll('[data-fiche]').forEach(b => { b.classList.toggle('actif', b.dataset.fiche === fiche.onglet); b.setAttribute('aria-selected', b.dataset.fiche === fiche.onglet); });
  $('t-pied').classList.toggle('cache', !quantites || !socle.peut(moi, 'stock'));
  $('t-pied').innerHTML = '<button type="button" class="btn btn-or" id="b-nom">Enregistrer le nom</button>';
  if (!quantites) return dessinerFicheHisto();
  const l = Object.keys(it.c).sort((a, b) => (b === C) - (a === C) || (q(it.c[b]) ?? Infinity) - (q(it.c[a]) ?? Infinity) || 0);
  const autres = OBJETS.filter(o => o.id !== it.id).sort((a, b) => parNom(a.nom, b.nom));
  $('t-corps').innerHTML = `<div class="detail-total"><span>Quantité totale</span><span><span class="qte">${connu(it) ? nb(total(it)) : inconnue}</span>${hors(it)}</span></div><div class="liste-lignes liste-detail">${l.map(k => ligneDetail(coffreDe(k).nom, it.c[k])).join('')}</div>
    <div data-exige="stock"><div class="champ" style="margin-top:20px"><label for="t-nom">Nom affiché</label><input id="t-nom" type="text" maxlength="60" autocomplete="off" value="${e(it.nom)}"></div>
    <div class="groupes"><div class="champ" style="margin:0"><label for="t-groupe">Le même objet, écrit autrement</label><div class="groupe-choix"><select id="t-groupe"></select><button type="button" class="btn btn-fantome btn-petit" id="b-grouper">Regrouper</button></div></div>
    ${it.groupes.map(g => `<div class="groupe-ligne"><span>${e(g.nom)}</span><button type="button" class="btn btn-fantome btn-petit" data-separer="${g.id}">Séparer</button></div>`).join('')}</div></div>`;
  remplirSelect('t-groupe', autres.map(o => ({ valeur: o.id, libelle: o.nom })), { placeholder: 'Choisir un objet', rechercher: autres.length > 8 });
  $('t-corps').scrollTop = 0;
}
function dessinerFicheHisto() {
  const h = fiche.histo;
  $('t-corps').innerHTML = !h ? vide('Chargement…') : h.lignes.length ? `<div class="liste-lignes liste-detail">${h.lignes.map(x => `<div class="ligne-liste"><span class="ligne-nom"><strong>${ACTIONS[x.sens]}, ${e(x.coffre)}</strong><small>${jourHeure(x.date)}, par ${e(qui(x))}</small>${serie(x)}</span><span class="qte">${signe(x)}</span></div>`).join('')}</div>${suite(h.total - h.lignes.length, 'data-fiche-suite')}` : vide('Aucun dépôt ni retrait pour l’instant.');
  if (!h) chargerFicheHisto();
}
async function chargerFicheHisto() {
  const f = fiche, avant = f.histo?.lignes ?? [], haut = $('t-corps').scrollTop;
  try {
    const r = await lireHisto({ objet: f.id }, avant.length), vus = new Set(avant.map(h => h.id));
    if (fiche !== f || f.onglet !== 'histo') return;
    f.histo = { lignes: [...avant, ...r.lignes.filter(h => !vus.has(h.id))], total: r.total }; dessinerFicheHisto(); $('t-corps').scrollTop = haut;
  } catch (err) { if (fiche === f) $('t-corps').innerHTML = vide(`L’historique ne s’est pas chargé : ${e(err.message)}`); }
}
const fermer = () => { $('tiroir').classList.add('cache'); fiche = null; if (ouvreur?.isConnected) ouvreur.focus(); else $('l-items').querySelector('button')?.focus(); };
const ouverte = () => fiche && !$('tiroir').classList.contains('cache');
// geste de la fiche : un seul à la fois, puis données relues
let occupe = false;
async function agir(f, succes) {
  if (occupe) return false; occupe = true;
  try { await f(); oublierSaisie($('tiroir')); await charger(); gestion.notifier(succes); return true; }
  catch (err) { gestion.notifier(err.message, 'erreur'); return false; }
  finally { occupe = false; }
}

// ---- inventaire ----
// cible : un seul objet (« Inventorier cet objet ») ; complet : objets à compter déjà dans la liste (mouvement manquant, nouveaux objets).
// La saisie garde son heure : un dépôt fait après elle, même avant l'enregistrement, s'ajoute au comptage.
let cible = null, ajouts = [], coffreInv = '', complet = false, saisie = {}, noms = {}, cleInv = '', ouvertLe = 0, envoi = false;
const enInventaire = () => !$('vue-inventaire').classList.contains('cache');
const TEXTE_LIBRE = ['Nouvel inventaire', 'Choisissez le coffre, puis ajoutez chaque objet que vous comptez.'];
function titreInv(t, s) { $('inv-titre').textContent = t; $('inv-sous').textContent = s; }
function viderInv() { saisie = {}; noms = {}; ajouts = []; ouvertLe = Date.now(); cleInv = `${Date.now()}-${Math.random().toString(36).slice(2, 14)}`; $('message-inv').textContent = ''; }
function ouvrirInventaire(coffre, objets = []) {
  viderInv(); coffreInv = String(coffre ?? ''); const c = coffreDe(coffreInv), nom = c && c.nom;
  cible = objets.length === 1 && objetDe(objets[0])?.neuf ? objets[0] : null; complet = !cible && objets.length > 0;
  if (complet) ajouts = objets.filter(objetDe).sort((a, b) => parNom(objetDe(b).nom, objetDe(a).nom));
  $('vue-listes').classList.add('cache'); $('vue-inventaire').classList.remove('cache');
  if (cible) titreInv(`Inventorier ${objetDe(cible).nom}`, `Vérifiez son nom et saisissez la quantité présente dans « ${nom} ».`);
  else if (complet) titreInv(`Inventorier ${nom}`, `Saisissez la quantité présente de chaque objet de la liste dans « ${nom} », 0 s’il n’y en a plus.`);
  else titreInv(...TEXTE_LIBRE);
  document.querySelectorAll('.inv-choix').forEach(x => x.classList.toggle('cache', !!cible));
  poserSelect('inv-coffre', coffreInv); afficherInv(); signalerComptage();
  (cible || complet ? $('l-inv').querySelector('[data-saisie]') : $('b-retour'))?.focus(); scrollTo(0, 0);
}
const abandonner = async () => !(cible || complet ? Object.keys(saisie).length : ajouts.length) || gestion.confirmer('Ce que vous avez saisi n’est pas enregistré.', 'Abandonner cet inventaire ?', 'Abandonner l’inventaire', { danger: false });
// la liste libre part toujours vide ; le dernier objet ajouté se place en tête, sous le champ
const objetsInv = () => (cible ? [objetDe(cible)] : ajouts.map(objetDe).reverse()).filter(Boolean);
function diff(it) {
  const s = saisie[it.id], a = q(it.c[coffreInv]);
  if (!s) return '<small>Pas encore saisi</small>';
  if (a === null) return 'Premier inventaire';
  const d = s.n - a; return d ? `<span class="${d > 0 ? 'plus' : 'moins'}">${d > 0 ? '+' : ''}${nb(d)}</span>` : 'Aucune';
}
const surSite = it => (q(it.c[coffreInv]) === null ? inconnue : nb(q(it.c[coffreInv])));
function afficherInv() {
  const l = T.inv.appliquer(objetsInv());
  if (!cible) {
    const libres = OBJETS.filter(it => !ajouts.includes(it.id)).sort((a, b) => parNom(a.nom, b.nom));
    $('zone-ajout').classList.toggle('cache', coffreInv === ''); $('inv-ajout').value = '';
    remplirSelect('inv-ajout', libres.map(it => ({ valeur: it.id, libelle: it.nom })), { placeholder: libres.length ? 'Choisir un objet du stock' : 'Tout le stock est déjà dans la liste', rechercher: libres.length > 8 });
    if (!l.length) { $('l-inv').innerHTML = vide(coffreInv === '' ? 'Choisissez d’abord le coffre à inventorier.' : 'La liste est vide. Ajoutez un premier objet pour saisir sa quantité.'); return compter(); }
  }
  $('l-inv').innerHTML = entete('inv', [['item', 'Objet'], ['site', 'Quantité sur le site'], ['', 'Quantité réelle'], ['', 'Différence'], ['', '']]) + l.map(it => `<div class="ligne-liste"><span class="ligne-identite"><span class="ligne-nom">${it.neuf ? `<input class="qte-champ nom-champ" type="text" autocomplete="off" maxlength="60" data-nom="${it.id}" aria-label="Nom du nouvel objet" value="${e(noms[it.id] ?? it.nom)}"><small>Nouvel objet : vérifiez son nom</small>` : `<strong>${e(it.nom)}</strong>`}</span></span>${cel('Quantité sur le site', `<span id="s-${it.id}">${surSite(it)}</span>`, 'a-droite')}${cel('Quantité réelle', `<input class="qte-champ" type="text" inputmode="numeric" autocomplete="off" data-saisie="${it.id}" aria-label="Quantité réelle de ${e(it.nom)}" value="${saisie[it.id]?.n ?? ''}">`)}<span class="ligne-cellule a-droite" data-libelle="Différence"><span id="d-${it.id}">${diff(it)}</span></span>${cible ? '' : `<button type="button" class="actions-icone actions-icone--erreur ligne-actions" data-retirer="${it.id}" aria-label="Retirer ${e(it.nom)} de la liste">${gestion.ico('trash')}</button>`}</div>`).join('');
  compter();
}
function compter() {
  const l = objetsInv(), n = l.filter(it => saisie[it.id]).length, t = l.length, reste = !cible && coffreInv !== '' ? dansCoffre(coffreDe(coffreInv)).filter(it => !ajouts.includes(it.id)).length : 0;
  $('inv-compte').textContent = cible ? 'Les autres objets du coffre ne changent pas.' : !t ? '' : n < t ? 'Saisissez la quantité de chaque objet de la liste.' : reste ? `${reste} autre${reste > 1 ? 's' : ''} objet${reste > 1 ? 's' : ''} de ce coffre ${reste > 1 ? 'ne sont' : 'n’est'} pas dans la liste et ne ${reste > 1 ? 'changeront' : 'changera'} pas.` : 'Tous les objets de ce coffre sont dans la liste.';
  $('b-valider').disabled = envoi || !t || n < t; $('b-valider').parentNode.classList.toggle('cache', !t);
}
const retour = () => { $('vue-inventaire').classList.add('cache'); $('vue-listes').classList.remove('cache'); tout(); $('b-inventaire').focus(); };
// quelqu'un d'autre compte le même coffre : prévenir tout de suite, pas seulement à l'enregistrement
async function signalerComptage() {
  const c = coffreInv;
  if (!enInventaire() || c === '') { $('inv-autres').textContent = ''; return; }
  try {
    const { autres } = await socle.api(`/api/stock/coffres/${c}/comptage`, { method: 'POST' });
    const texte = autres.length ? `${autres.join(', ')} ${autres.length > 1 ? 'comptent' : 'compte'} aussi ce coffre en ce moment.` : '';
    if (c === coffreInv && $('inv-autres').textContent !== texte) $('inv-autres').textContent = texte;   // inchangé : un lecteur d'écran ne le relit pas chaque minute
  } catch { /* simple avertissement : l'enregistrement contrôle de toute façon */ }
}
async function enregistrerInventaire(confirme = false) {
  if (envoi) return; envoi = true; compter();
  const c = coffreDe(coffreInv), l = objetsInv(), maintenant = Date.now();
  try {
    for (const it of l) { const n = noms[it.id]?.trim(); if (n && n !== it.nom) { await socle.api(`/api/stock/objets/${it.id}`, { method: 'PUT', body: { nom: n } }); it.nom = n; } }
    const { concurrents } = await socle.api('/api/stock/inventaires', { method: 'POST', body: { cle: cleInv, coffre: c.id, confirme, ouvertIlYa: maintenant - ouvertLe, lignes: l.map(it => ({ objet: it.id, quantite: saisie[it.id].n, ilYa: maintenant - saisie[it.id].t })) } });
    if (concurrents.length) {
      const texte = concurrents.slice(0, 5).map(x => `${x.objet} : ${nb(x.quantite)}, par ${x.personne || 'une autre personne'} à ${heure(x.date)}`).join(' ; ') + (concurrents.length > 5 ? ` ; et ${concurrents.length - 5} autres` : '');
      envoi = false;
      if (await gestion.confirmer(`Un autre inventaire a été enregistré pendant votre comptage. ${texte}. Le comptage le plus récent fait foi.`, 'Déjà compté entre-temps', 'Enregistrer mon inventaire', { danger: false })) return enregistrerInventaire(true);
      return;
    }
    await charger(); retour(); gestion.notifier(`Inventaire enregistré : ${pluriel(l.length, 'objet')} dans « ${c.nom} ».`);
  } catch (err) { gestion.message('message-inv', `L’inventaire n’est pas enregistré : ${err.message}`); }
  finally { envoi = false; if (enInventaire()) compter(); }
}

// ---- chargement ----
const tout = () => { afficherObjets(); afficherCoffres(); };
// redessiner sans faire perdre sa place à qui se sert du clavier
function garderFocus(f) {
  const a = document.activeElement, cle = ['item', 'coffre', 'tri', 'filtre'].find(x => a?.dataset?.[x] !== undefined), zone = a?.closest('[id]:not(button)');
  f();
  if (cle && !a.isConnected) document.querySelector(`#${zone.id} [data-${cle}="${a.dataset[cle]}"]`)?.focus();
}
let tourEtat = 0;
async function charger() {
  const tour = ++tourEtat, r = await socle.api('/api/stock'), texte = JSON.stringify(r);
  if (tour !== tourEtat || texte === dernierTexte) return;
  dernierTexte = texte; PARTIEL = r.partiel; COFFRES = r.coffres;
  OBJETS = r.objets.map(({ coffres, ...o }) => ({ ...o, c: Object.fromEntries(coffres.map(({ id, ...t }) => [id, t])) }));
  if (C !== '' && !coffreDe(C)) C = '';
  const opt = [...COFFRES].sort((a, b) => parNom(a.nom, b.nom)).map(c => ({ valeur: c.id, libelle: c.nom })), rechercher = opt.length > 8;
  $('f-stock').value = C;
  for (const [id, placeholder] of [['f-stock', 'Tous les coffres'], ['f-coffre', 'Tous les coffres'], ['inv-coffre', 'Choisir un coffre']]) if (id !== 'inv-coffre' || !enInventaire()) remplirSelect(id, opt, { placeholder, rechercher });
  $('b-inventaire').disabled = !COFFRES.length;
  if (enInventaire()) { for (const it of objetsInv()) if ($(`s-${it.id}`)) { $(`s-${it.id}`).innerHTML = surSite(it); $(`d-${it.id}`).innerHTML = diff(it); } compter(); }
  else garderFocus(tout);
  // premier affichage, ou retour après un premier chargement en échec
  if ($('stock-contenu').classList.contains('cache')) {
    $('stock-attente')?.remove(); $('stock-contenu').classList.remove('cache');
    // mesurée masquée, la liste se croit étroite : corrigé tout de suite, l'observateur arrive une image trop tard
    $('l-items').classList.toggle('liste-lignes--etroite', $('l-items').clientWidth < SEUIL_OBJETS);
  }
  // fiche ouverte sans saisie en cours : elle suit ; l'objet a pu être regroupé ailleurs entre-temps
  if (ouverte()) { if (!objetDe(fiche.id)) fermer(); else if (!$('tiroir').hasAttribute('data-saisie')) { fiche.histo = null; dessinerFiche(); } }
}
async function rafraichir() {
  if (document.hidden) return;
  try { await charger(); $('zone-message').textContent = ''; } catch { /* coupure passagère : l'affichage reste, prochain essai dans une minute */ }
  if (!$('p-histo').classList.contains('cache') && H.lignes.length <= 40) chargerHisto();
  signalerComptage();
}

document.addEventListener('click', async ev => {
  const b = ev.target.closest('button'); if (ev.target.id === 'tiroir') return fermer(); if (!b) return;
  const liste = b.dataset.tri && { 'l-items': ['items', afficherObjets], 'l-histo': ['histo', chargerHisto], 'l-inv': ['inv', afficherInv] }[b.closest('.liste-lignes').id];
  if (liste) { const z = b.closest('.liste-lignes'), cle = b.dataset.tri; T[liste[0]].cycler(cle); await liste[1](); z.querySelector(`[data-tri="${cle}"]`)?.focus(); }
  else if (b.id === 'b-tous') { tousCoffres = true; afficherCoffres(); $('l-coffres').children[COURT + 1]?.focus(); }
  else if (b.hasAttribute('data-voir-histo')) { poserSelect('f-coffre', C); $('o-histo').click(); $('o-histo').focus(); }
  else if (b.hasAttribute('data-voir-neufs')) { choisirCoffre(''); fI = 'faire'; afficherObjets(); $('l-items').querySelector('[data-item]')?.focus(); }
  else if (b.dataset.coffre !== undefined) { choisirCoffre(b.dataset.coffre); document.querySelector(`[data-coffre="${C}"]`)?.focus(); }
  else if (b.dataset.fiche) { fiche.onglet = b.dataset.fiche; dessinerFiche(); }
  else if (b.hasAttribute('data-fiche-suite')) chargerFicheHisto();
  else if (b.hasAttribute('data-suite')) chargerHisto(true);
  else if (b.dataset.onglet) {
    document.querySelectorAll('[data-onglet]').forEach(x => { x.classList.toggle('actif', x === b); x.setAttribute('aria-selected', x === b); });
    for (const n of ['stock', 'histo']) $('p-' + n).classList.toggle('cache', n !== b.dataset.onglet);
    if (b.dataset.onglet === 'histo') chargerHisto();
  } else if (b.dataset.inv !== undefined) ouvrirInventaire(b.dataset.inv, b.dataset.objets.split(' ').filter(Boolean).map(Number));
  else if (b.dataset.filtre !== undefined) { fI = b.dataset.filtre; afficherObjets(); document.querySelector(`#filtres-items [data-filtre="${fI}"]`).focus(); }
  else if (b.dataset.item) ouvrirFiche(+b.dataset.item);
  else if (b.id === 't-fermer') fermer();
  else if (b.id === 'b-inventaire') ouvrirInventaire(C);
  else if (b.id === 'b-retour') { if (await abandonner()) retour(); }
  else if (b.dataset.retirer) { const i = +b.dataset.retirer; ajouts = ajouts.filter(x => x !== i); delete saisie[i]; delete noms[i]; afficherInv(); ($('zone-ajout').querySelector('button') || $('inv-ajout')).focus(); }
  else if (b.id === 'b-nom') enregistrerNom();
  else if (b.id === 'b-grouper') {
    const a = objetDe(fiche.id), autre = objetDe($('t-groupe').value);
    if (!autre) return gestion.notifier('Choisissez d’abord l’objet à regrouper.', 'info');
    if (await gestion.confirmer(`Les quantités de « ${autre.nom} » s’ajouteront à celles de « ${a.nom} », et seul « ${a.nom} » restera affiché. Vous pourrez les séparer à tout moment.`, 'Regrouper ces deux objets ?', 'Regrouper', { danger: false })) agir(() => socle.api(`/api/stock/objets/${a.id}/groupe`, { method: 'POST', body: { avec: autre.id } }), 'Objets regroupés.');
  } else if (b.dataset.separer) agir(() => socle.api(`/api/stock/objets/${b.dataset.separer}/groupe`, { method: 'DELETE' }), 'Objets séparés.');
  else if (b.id === 'b-valider') enregistrerInventaire();
});
const enregistrerNom = async () => { const nom = $('t-nom').value.trim(); if (!nom) return $('t-nom').focus(); if (await agir(() => socle.api(`/api/stock/objets/${fiche.id}`, { method: 'PUT', body: { nom } }), 'Nom enregistré.')) fermer(); };
document.addEventListener('keydown', ev => {
  if (ev.key !== 'Enter') return;
  if (ev.target.id === 't-nom') { ev.preventDefault(); enregistrerNom(); }
  // Entrée passe à la quantité suivante, comme on compte un coffre
  if (ev.target.dataset.saisie) { ev.preventDefault(); const l = [...$('l-inv').querySelectorAll('[data-saisie]')], x = l[l.indexOf(ev.target) + 1]; (x || (cible || complet ? $('b-valider') : $('zone-ajout').querySelector('button')))?.focus(); }
});
$('r-items').addEventListener('input', afficherObjets); $('r-coffres').addEventListener('input', afficherCoffres);
let attente = 0; $('r-histo').addEventListener('input', () => { clearTimeout(attente); attente = setTimeout(chargerHisto, 250); });
$('f-stock').addEventListener('change', () => { if ($('f-stock').value !== C) choisirCoffre($('f-stock').value); else tout(); });
for (const i of ['f-action', 'f-coffre']) $(i).addEventListener('change', () => { if (!$('p-histo').classList.contains('cache')) chargerHisto(); });
$('l-inv').addEventListener('input', ev => {
  const t = ev.target, i = t.dataset.saisie; if (t.dataset.nom) noms[t.dataset.nom] = t.value; if (i === undefined) return;
  t.value = t.value.replace(/\D/g, '').slice(0, 12); if (t.value === '') delete saisie[i]; else saisie[i] = { n: +t.value, t: Date.now() };
  $('d-' + i).innerHTML = diff(objetDe(i)); compter();
});
$('inv-coffre').addEventListener('change', async () => {
  const v = $('inv-coffre').value; if (v === coffreInv) return;
  if (!await abandonner()) return poserSelect('inv-coffre', coffreInv);
  coffreInv = v; viderInv(); if (complet) { complet = false; titreInv(...TEXTE_LIBRE); } afficherInv(); signalerComptage();
});
$('inv-ajout').addEventListener('change', () => { const v = $('inv-ajout').value; if (v === '') return; ajouts.push(+v); afficherInv(); $('l-inv').querySelector(`[data-saisie="${v}"]`).focus(); });
remplirSelect('f-action', Object.entries(ACTIONS).map(([valeur, libelle]) => ({ valeur, libelle })), { placeholder: 'Toutes les actions' });
$('b-retour').insertAdjacentHTML('afterbegin', gestion.fleche('gauche'));
for (const [i, s] of [['l-items', SEUIL_OBJETS], ['l-histo', 820], ['l-inv', 640]]) gestion.listeEnCartes($(i), s);
// sans la place pour deux colonnes, la liste des coffres devient une liste déroulante
new ResizeObserver(([x]) => $('stock-vue').classList.toggle('stock-vue--etroite', x.contentRect.width < 780)).observe($('p-stock').parentNode);

gestion.coque('stock').then(async m => {
  moi = m;
  try { await charger(); } catch (err) { $('stock-attente')?.remove(); gestion.message('zone-message', `Le stock ne s’est pas chargé : ${err.message}. Rechargez la page ; si le problème continue, prévenez la personne qui s’occupe du site.`); }
  setInterval(rafraichir, 60_000);
  document.addEventListener('visibilitychange', rafraichir);
});
