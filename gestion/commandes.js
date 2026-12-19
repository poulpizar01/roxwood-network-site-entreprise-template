/* GESTION — commandes de la boutique (module « boutique »). Colonnes En cours (glisser une carte change son statut),
   Historique, Réglages (origine bot ou site, livraison). Une carte ouvre la fiche (tiroir). Droits revérifiés par le
   serveur (entreprise/routes/boutique.ts) : l'interface ne fait que suivre. */
{
  const $ = s => document.querySelector(s);
  const ETAPES = ['recue', 'preparation', 'prete', 'terminee'];
  const LIBELLE = { recue: 'Reçue', preparation: 'En préparation', prete: 'Prête', terminee: 'Terminée', annulee: 'Annulée' };
  const COLONNES = { recue: 'Reçues', preparation: 'En préparation', prete: 'Prêtes', terminee: 'Terminées' };
  // toutes les colonnes vers toutes les autres : un glissé de travers se corrige en glissant de nouveau
  const TRANSITIONS = Object.fromEntries(ETAPES.map(s => [s, ETAPES.filter(x => x !== s)]));
  const PUCE = { recue: 'puce-bleue', preparation: 'puce-alerte', prete: 'puce-ok', terminee: 'puce-masquee', annulee: 'puce-off' };
  const PAYEES = ['PAYEE', 'PAID'];
  const UN_JOUR = 86_400_000;
  let C = [], R = null, CATALOGUE = [], EMETTEURS = [], COMMISSION = 0, CLIENTS = [], MOI = null, courante = null, ouvreur = null;
  let neuf = null;   // « Nouvelle commande » en cours de saisie
  let MODE_CHOISI = 'site';

  const dollars = n => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} $`;
  // poids figé sur chaque ligne (grammes par unité) ; null : aucune ligne n'en a (commande d'avant le poids, ou articles sans poids)
  const kg = g => `${(g / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 3 })}\u00a0kg`;
  const poidsCommande = lignes => {
    if (!lignes.some(l => l.poidsGrammes > 0)) return null;
    return { total: lignes.reduce((t, l) => t + (l.poidsGrammes > 0 ? l.poidsGrammes * l.quantite : 0), 0), sans: lignes.filter(l => !(l.poidsGrammes > 0)).map(l => l.nom) };
  };
  const paris = (iso, o) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', ...o });
  const heure = iso => paris(iso, { hour: '2-digit', minute: '2-digit' });
  const quand = iso => (paris(iso, { dateStyle: 'short' }) === paris(Date.now(), { dateStyle: 'short' }) ? 'Aujourd’hui' : paris(iso, { day: '2-digit', month: '2-digit' })) + `, ${heure(iso)}`;
  const peut = cle => !!MOI && socle.peut(MOI, cle);
  const enCours = c => ['recue', 'preparation', 'prete'].includes(c.statut) || (c.statut === 'terminee' && Date.now() - new Date(c.termineeLe || c.creeLe) < UN_JOUR);
  // sans la facturation (ou commande payée sur sa fiche), le paiement et le remboursement sont portés par la commande
  const etatFacture = c => !c.facture ? (c.payeeLe ? 'Payée' : null) : c.facture.statutPaiement === 'ANNULEE' ? 'Annulée' : PAYEES.includes(c.facture.statutPaiement) ? 'Payée' : 'À régler';
  const etatAvoir = c => c.avoir ? (c.avoir.statutPaiement === 'A_REMBOURSER' ? 'À rembourser' : 'Remboursé')
    : c.statut === 'annulee' && c.payeeLe ? (c.rembourseeLe ? 'Remboursé' : 'À rembourser') : null;
  const puce = s => `<span class="puce ${PUCE[s]}">${LIBELLE[s]}</span>`;
  const puceFacture = f => !R.facturation ? (f === 'Annulée' ? '' : `<span class="puce ${f === 'Payée' ? 'puce-ok' : 'puce-alerte'}">${f === 'Payée' ? 'Payée' : 'À régler'}</span>`)
    : f ? `<span class="puce ${{ 'Payée': 'puce-ok', 'Annulée': 'puce-off' }[f] || 'puce-alerte'}">Facture ${f.toLowerCase()}</span>` : '<span class="puce puce-alerte">Non facturée</span>';
  const annuleePar = c => (c.annuleePar === 'client' ? 'par le client' : `par ${c.annuleePar || 'l’équipe'}`);
  const resume = c => { const l = c.lignes.map(x => `${x.quantite} × ${x.nom}`); return l.slice(0, 2).join(', ') + (l.length > 2 ? `, +${l.length - 2}` : ''); };
  const nFac = c => `<span class="nowrap">${echapper(c.facture?.numeroFacture || '')}</span>`;
  const salonNom = c => `#client-${c.pseudoDiscord}`;
  const sansDiscord = c => !c.pseudoDiscord;
  const discord = c => (sansDiscord(c) ? 'Sans Discord' : `@${c.pseudoDiscord}`);
  const saisie = c => c.origine !== 'en_ligne';
  const PUCE_SAISIE = '<span class="puce puce-masquee">Saisie par l’équipe</span>';

  // une commande « nouvelle » (liseré) tant que ce compte ne l'a pas ouverte ; gardé dans le navigateur, sans enjeu
  const cleVues = () => `gestion.commandesVues.${MOI?.id}`;
  const vues = () => { try { return new Set(JSON.parse(localStorage.getItem(cleVues()) || '[]')); } catch { return new Set(); } };
  const marquerVue = id => { try { localStorage.setItem(cleVues(), JSON.stringify([...vues(), id].slice(-300))); } catch { /* stockage plein ou interdit */ } };

  async function charger() {
    try {
      const r = await socle.api('/api/commandes');
      C = r.commandes; R = r.reglages; CATALOGUE = r.catalogue || []; EMETTEURS = r.emetteurs || []; COMMISSION = r.commission || 0;
      rendre(); appliquerMode();
    } catch (e) { gestion.message('zone-message-commandes', `Impossible de charger les commandes : ${String(e.message).replace(/[.]+$/, "")}. Rechargez la page ; si le problème continue, prévenez la personne qui s’occupe du site.`); }
    // onglets et colonnes montrés en même temps que les bandeaux, qui les pousseraient sinon
    document.querySelectorAll('#contenu > .reserve-cachee').forEach(n => n.classList.remove('reserve-cachee'));
  }
  // message au client non parti : l'action est faite, mais l'équipe doit le savoir
  const annoncer = (succes, r, annuler) => gestion.notifier(r?.avertissement ? `${succes} ${r.avertissement}` : succes, r?.avertissement ? 'erreur' : 'succes', annuler);
  // chaque action : appel, puis rechargement ; une erreur du serveur (409 : quelqu'un d'autre a agi) recharge aussi
  async function agir(appel, succes, annuler) {
    try { const r = await appel(); await charger(); if (succes) annoncer(succes, r, annuler); return true; }
    catch (e) { gestion.notifier(e.message, 'erreur'); await charger(); return false; }
  }

  // ---- colonnes « En cours » ----
  const carte = (c, vu) => `<button type="button" class="carte-statut candidature-carte cm-carte${c.statut === 'recue' && !vu.has(c.id) ? ' cm-carte--nouvelle' : ''}" data-ouvrir="${c.id}" data-id="${c.id}" aria-label="Ouvrir la commande ${c.numero} de ${echapper(c.nom)}">
      <span class="cm-carte-haut"><b>n° ${c.numero}</b><span>${quand(c.creeLe)}</span></span>
      <span class="cm-carte-nom">${echapper(c.nom)}</span>
      <span class="cm-carte-articles">${echapper(resume(c))}</span>
      <span class="cm-carte-bas"><span class="cm-total">${dollars(c.total)}</span>${saisie(c) ? PUCE_SAISIE : ''}${c.facture || c.payeeLe || ['prete', 'terminee'].includes(c.statut) ? puceFacture(etatFacture(c)) : ''}</span>
    </button>`;
  function colonnes() {
    const q = $('#recherche').value.trim().toLowerCase();
    const liste = C.filter(c => enCours(c) && (!q || (c.numero + c.nom + (c.pseudoDiscord || '')).toLowerCase().includes(q)));
    const vu = vues();
    $('#commandes-colonnes').innerHTML = ETAPES.map(s => {
      const l = liste.filter(c => c.statut === s);
      return `<div class="colonne-statut"><div class="colonne-statut-titre">${COLONNES[s]}<span class="compte-colonne">${l.length}</span></div>
        <div class="colonne-statut-cartes" data-statut="${s}">${l.length ? l.map(c => carte(c, vu)).join('') : `<p class="colonne-statut-vide">${s === 'terminee' ? 'Les commandes terminées y restent un jour, puis passent dans l’Historique.' : 'Aucune.'}</p>`}</div></div>`;
    }).join('');
    $('#nb-cours').textContent = C.filter(c => enCours(c) && c.statut !== 'terminee').length || '';
    if (peut('commandes')) glisserColonnes('#commandes-colonnes', { carte: '.cm-carte', transitions: TRANSITIONS, surDepot: (item, _de, vers) => changer(C.find(c => c.id === Number(item.dataset.id)), vers) });
  }

  function historique() {
    const q = $('#recherche-histo').value.trim().toLowerCase();
    const l = C.filter(c => !enCours(c) && (!q || (c.numero + c.nom + (c.pseudoDiscord || '')).toLowerCase().includes(q)));
    $('#histo').innerHTML = l.length ? l.map(c => `<li data-ouvrir="${c.id}" tabindex="0">
      <b>n° ${c.numero}</b><small>${quand(c.creeLe)}</small><span>${echapper(c.nom)}</span><span class="cm-total">${dollars(c.total)}</span>
      <span class="cm-puces">${saisie(c) ? PUCE_SAISIE : ''}${c.statut === 'annulee' ? `<span class="puce puce-off">Annulée ${echapper(annuleePar(c))}</span>` : puce(c.statut)}${etatAvoir(c) === 'À rembourser' ? '<span class="puce puce-alerte">À rembourser</span>' : etatAvoir(c) === 'Remboursé' ? '<span class="puce puce-ok">Remboursée</span>' : c.statut === 'terminee' || etatFacture(c) === 'Annulée' ? puceFacture(etatFacture(c)) : ''}</span></li>`).join('')
      : `<li class="comptes-vide">${C.some(c => !enCours(c)) ? 'Aucune commande ne correspond à cette recherche.' : 'Aucune commande terminée ou annulée pour le moment.'}</li>`;
    // rappel en tête des onglets : un remboursement en attente ne doit pas se perdre dans l'historique
    const dus = C.filter(c => etatAvoir(c) === 'À rembourser');
    $('#rappel-remboursements').innerHTML = dus.length ? `<p><b>${dus.length === 1 ? 'Un remboursement à faire' : `${dus.length} remboursements à faire`}</b> : commandes annulées qui étaient payées.</p>
      <span class="cm-rappel-liens">${dus.map(c => `<button type="button" class="btn btn-fantome" data-ouvrir="${c.id}">n° ${c.numero} · ${echapper(c.nom)} · ${dollars(c.total)}</button>`).join('')}</span>` : '';
    $('#rappel-remboursements').classList.toggle('cache', !dus.length);
  }

  // ---- fiche ----
  // la réduction est gardée en montant : son pourcentage se retrouve depuis le sous-total
  const pourcentReduction = c => Math.round(c.reduction / c.sousTotal * 100);
  function fiche(c) {
    const agir = peut('commandes');
    $('#t-titre').textContent = `Commande n° ${c.numero}`;
    $('#t-sous-titre').textContent = `${c.nom}${c.idUnique ? ` (ID ${c.idUnique})` : ''} · ${discord(c)} · ${saisie(c) ? 'Saisie par l’équipe · ' : ''}${quand(c.creeLe)}`;
    $('#t-pied').classList.add('cache');
    const i = ETAPES.indexOf(c.statut);
    const statut = c.statut === 'annulee'
      ? `<div class="cm-annulee"><p><b>Annulée ${echapper(annuleePar(c))}</b> · ${quand(c.annuleeLe)}.${c.motif ? ` ${sansDiscord(c) ? 'Motif' : 'Motif montré au client'} : ${echapper(c.motif)}` : c.annuleePar === 'client' ? ' Le client l’a annulée depuis « Mes commandes ».' : ''}</p>${agir ? '<button type="button" class="btn btn-fantome" data-statut="recue">Rétablir la commande</button>' : ''}</div>`
      : `<div class="cm-etapes" role="group" aria-label="Statut de la commande">${ETAPES.map((s, k) => `<button type="button" class="${k < i ? 'fait' : ''}" aria-pressed="${k === i}" data-statut="${s}"${agir ? '' : ' disabled'}><i></i>${LIBELLE[s]}</button>`).join('')}</div>
         ${agir ? '<div class="cm-statut-aide"><span>Cliquez une étape pour y mettre la commande, en avant comme en arrière.</span><button type="button" class="cm-lien-rouge" data-annuler>Annuler la commande</button></div>' : ''}`;
    const modifiable = agir && ['recue', 'preparation', 'prete'].includes(c.statut) && etatFacture(c) !== 'Payée';
    const figee = agir && ['recue', 'preparation', 'prete'].includes(c.statut) && etatFacture(c) === 'Payée'
      ? `<p class="champ-aide" style="margin:8px 0 0">${c.facture ? 'Facture payée : la commande ne se modifie plus. Pour changer un article, annulez-la (un avoir rembourse le client)' : 'Commande payée : elle ne se modifie plus. Pour changer un article, annulez-la puis remboursez le client'} : le client pourra en passer une nouvelle.</p>` : '';
    const poids = poidsCommande(c.lignes), colPoids = v => (poids ? `<td class="n cm-poids">${v}</td>` : '');
    const lignes = c.lignes.map(l => `<tr><td class="q">${l.quantite} ×</td><td>${echapper(l.nom)}</td>${colPoids(l.poidsGrammes > 0 ? kg(l.poidsGrammes * l.quantite) : '—')}<td class="n">${dollars(l.prix * l.quantite)}</td></tr>`).join('');
    const sansPoids = poids?.sans.length ? `<p class="champ-aide cm-poids-aide">${poids.sans.length > 1 ? `${poids.sans.length} articles sans poids` : '1 article sans poids'} (${echapper(poids.sans.join(', '))}) : le poids total est incomplet.</p>` : '';
    const facturer = agir;   // « Traiter les commandes » suffit : la facture reprend ce que la commande a figé
    const refaire = !R.facturation || c.statut === 'annulee' || !facturer || etatAvoir(c) === 'À rembourser' ? '' : '<button type="button" class="btn btn-or" data-facturer>Facturer de nouveau</button>';
    const voir = (id, texte) => peut('factures-voir') ? `<a class="btn btn-fantome" href="/gestion/facturation.html?facture=${id}">${texte}</a>` : '';
    const f = etatFacture(c), av = etatAvoir(c), nAv = `<span class="nowrap">${echapper(c.avoir?.numeroFacture || '')}</span>`;
    const facture = av === 'À rembourser'
      ? `<div class="cm-encadre cm-encadre--alerte"><p><b>À rembourser : ${dollars(c.total)}</b>${c.avoir ? `La facture ${nFac(c)} était payée ; l’avoir ${nAv} l’annule.` : 'La commande était payée.'} Rendez la somme au client en jeu, puis confirmez : il le verra dans « Mes commandes ».</p>
          <span class="cm-encadre-actions">${c.avoir ? voir(c.avoir.id, 'Voir l’avoir') : ''}${agir ? '<button type="button" class="btn btn-or" data-rembourser>Marquer remboursée</button>' : ''}</span></div>${refaire}`
      : av === 'Remboursé'
      ? `<div class="cm-encadre"><p><b>Remboursée · ${dollars(c.total)}</b>Le ${quand(c.avoir?.rembourseLe ?? c.rembourseeLe).replace('Aujourd’hui', 'aujourd’hui')}${rembourseur(c)}.${c.avoir ? ` La facture ${nFac(c)} est annulée par l’avoir ${nAv}.</p>${voir(c.avoir.id, 'Voir l’avoir')}` : '</p>'}</div>${refaire}`
      : !R.facturation
      ? `<div class="cm-encadre"><p><b>${f === 'Payée' ? 'Payée' : c.statut === 'annulee' ? 'Non payée' : 'À régler'} · ${dollars(c.total)}</b>${c.statut === 'annulee' ? 'Rien à rembourser.' : f === 'Payée' ? 'Le client l’a réglée.' : 'À encaisser à la réception.'}</p>${!agir || c.statut === 'annulee' ? '' : `<button type="button" class="btn ${f === 'Payée' ? 'btn-fantome' : 'btn-or'}" data-paiement="${f !== 'Payée'}">${f === 'Payée' ? 'Marquer non payée' : 'Marquer payée'}</button>`}</div>`
      : f === 'Annulée'
      ? `<div class="cm-encadre"><p><b>${nFac(c)} · annulée</b>Elle n’était pas réglée : rien à rembourser.</p>${refaire}</div>`
      : f
      ? `<div class="cm-encadre"><p><b>${nFac(c)} · ${f.toLowerCase()}</b>${sansDiscord(c) ? 'Le client n’a pas de Discord : remettez-la-lui en jeu.' : c.salon ? 'Envoyée dans le salon du client.' : 'Le client n’a pas de salon : elle ne lui a pas été envoyée.'}</p>${voir(c.facture.id, 'Voir la facture')}</div>`
      : `<div class="cm-encadre"><p><b>Pas encore facturée</b>${c.origine === 'devis'
          ? `La facture reprend les articles${c.reduction ? ' et la réduction' : ''} du devis. ${sansDiscord(c) ? 'Le client n’a pas de Discord : remettez-la-lui en jeu.' : 'Elle part dans le salon du client.'}`
          : sansDiscord(c) ? 'La facture reprend les articles. Le client n’a pas de Discord : remettez-la-lui en jeu (vue imprimable dans Facturation).' : 'La facture reprend les articles et part dans le salon du client.'}</p>${c.statut === 'annulee' || !facturer ? '' : '<button type="button" class="btn btn-or" data-facturer>Facturer</button>'}</div>`;
    const salon = c.salon ? echapper(salonNom(c)) : 'Aucun salon';
    const sansSalon = c.salon || sansDiscord(c) ? '' : `<div class="cm-encadre cm-sans-salon"><p>Le salon n’a pas pu s’ouvrir : le bot n’était pas relié, ou la catégorie n’est pas réglée (Paramètres → Discord).${agir ? ' Créez-le, ou indiquez ci-dessous celui à utiliser.' : ''}</p>${agir ? '<button type="button" class="btn btn-fantome" data-salon>Créer le salon</button>' : ''}</div>`;
    // le salon est celui du client (partagé avec ses demandes) : le changer ici vaut pour toutes ses commandes
    const saisieSalon = agir && !sansDiscord(c) ? `<div class="champ cm-salon-saisie"><label for="t-salon">Identifiant du salon Discord</label>
        <div class="cm-note"><input id="t-salon" inputmode="numeric" autocomplete="off" maxlength="22" placeholder="Ex. 1234567890123456789" value="${echapper(c.salon || '')}" aria-describedby="t-salon-aide"><button type="button" class="btn btn-fantome" disabled id="t-salon-ok">Enregistrer</button></div>
        <p class="champ-aide" id="t-salon-aide">Le salon du client, partagé avec ses demandes. Dans Discord (mode développeur) : clic droit sur le salon → « Copier l’identifiant ».</p></div>` : '';
    const enEdition = modifiable && brouillon?.id === c.id;
    const articles = enEdition ? edition(c)
      : `<div class="cm-bloc-titre"><h3>Articles</h3>${modifiable ? '<button type="button" class="btn btn-fantome btn-petit" data-modifier>Modifier</button>' : ''}</div><table class="cm-table" data-tableau-fixe><tbody>${lignes}${c.reduction ? `<tr><td class="q"></td><td>Réduction ${pourcentReduction(c)}\u00a0%</td>${colPoids('')}<td class="n">−${dollars(c.reduction)}</td></tr>` : ''}${c.reception === 'livraison' ? `<tr><td class="q"></td><td>Livraison</td>${colPoids('')}<td class="n">${c.livraison ? dollars(c.livraison) : 'offerte'}</td></tr>` : ''}<tr><td></td><td>Total</td>${colPoids(poids ? `${kg(poids.total)}${poids.sans.length ? ' au moins' : ''}` : '')}<td class="n">${dollars(c.total)}</td></tr></tbody></table>${sansPoids}${figee}`;
    $('#t-corps').innerHTML = `
      <section class="cm-bloc"><h3>Statut</h3>${statut}</section>
      ${c.devis ? `<section class="cm-bloc"><h3>Origine</h3><div class="cm-encadre cm-origine-devis"><p><b>Devis ${echapper(c.devis.numero || `n° ${c.devis.id}`)}</b>Prix${c.reduction ? ' et réduction repris' : ' repris'} du devis, tels qu’acceptés.</p>${peut('devis-voir') ? `<a class="btn btn-fantome" href="/gestion/facturation.html?facture=${Number(c.devis.id)}">Voir le devis</a>` : ''}</div></section>` : ''}
      <section class="cm-bloc${enEdition ? ' cm-bloc--edition' : ''}" aria-label="Articles">${articles}</section>
      <section class="cm-bloc"><h3>${R.facturation ? 'Facture' : 'Paiement'}</h3>${facture}</section>
      <section class="cm-bloc"><h3>Réception</h3><dl class="cm-def">${c.idUnique ? `<dt>ID Unique</dt><dd>${echapper(c.idUnique)}</dd>` : ''}<dt>Mode</dt><dd>${c.reception === 'livraison' ? 'Livraison' : 'Retrait sur place'}</dd>
        ${c.precision ? `<dt>Précision</dt><dd>${echapper(c.precision)}</dd>` : ''}${sansDiscord(c) ? '<dt>Client</dt><dd>Sans compte Discord : ni « Mes commandes », ni message. Prévenez-le en jeu.</dd>' : `<dt>Salon</dt><dd>${salon}</dd>`}</dl>${sansSalon}${saisieSalon}</section>
      <section class="cm-bloc"><h3>Notes internes</h3><div class="cm-note"><textarea id="t-note" rows="1" aria-label="Notes internes" placeholder="Visibles de l’équipe seulement" maxlength="2000"${agir ? '' : ' readonly'}>${echapper(c.notes || '')}</textarea>${agir ? '<button type="button" class="btn btn-fantome" disabled id="t-note-ok">Enregistrer</button>' : ''}</div></section>
      <section class="cm-bloc"><details class="cm-details"><summary>Historique de la commande</summary><ul class="cm-journal">
        ${(c.journal || []).map(e => `<li><time title="${echapper(quand(e.le))}">${heure(e.le)}</time><span>${echapper(e.texte)}</span></li>`).join('')}</ul></details></section>`;
  }
  // « par X » : lu dans le journal (le serveur y consigne qui a confirmé le remboursement)
  function rembourseur(c) {
    const e = [...(c.journal || [])].reverse().find(x => x.texte.startsWith('Remboursement confirmé par '));
    return e ? `, par ${echapper(e.texte.slice('Remboursement confirmé par '.length))}` : '';
  }

  function ouvrir(id) {
    courante = C.find(c => c.id === id);
    if (!courante) return;
    neuf = null;
    if (brouillon?.id !== id) brouillon = null;   // une modification laissée en cours ne suit pas sur une autre commande
    ouvreur = document.activeElement;
    marquerVue(id);
    redessiner();
    $('#tiroir').classList.remove('cache');
    $('#t-corps').scrollTop = 0;
    $('#tiroir [data-fermer]').focus();
  }
  function fermer() {
    courante = null; brouillon = null; neuf = null;
    $('#t-pied').classList.add('cache');
    $('#tiroir').classList.add('cache');
    colonnes();
    // les listes ont été redessinées : la carte d'origine se retrouve par son numéro (visible : elle a pu changer d'onglet)
    const num = ouvreur?.dataset?.ouvrir;
    const retour = ouvreur?.isConnected ? ouvreur : num && [...document.querySelectorAll(`[data-ouvrir="${num}"]`)].find(el => el.offsetParent);
    // fiche ouverte par son lien (?commande=) : pas d'élément d'origine, le focus revient en tête de page plutôt que de rester dans le tiroir caché
    if (retour && retour !== document.body) retour.focus(); else $('#recherche').focus();
  }
  function rendre() {
    colonnes(); historique();
    if (courante && !$('#tiroir').classList.contains('cache')) {
      courante = C.find(c => c.id === courante.id);
      if (courante) gestion.conserverSaisies('t-corps', () => redessiner()); else fermer();
    }
  }

  // ---- confirmation avec, au besoin, un champ (gestion.confirmer n'affiche que du texte) ----
  let confirmation = null;
  function confirmer(titre, corps, libelle, danger, suite, non) {
    const avant = document.activeElement;
    $('#confirmer-cm-titre').textContent = titre;
    $('#confirmer-cm-corps').innerHTML = corps;
    const oui = $('#modale-commande [data-oui]');
    oui.textContent = libelle; oui.className = `btn ${danger ? 'btn-danger' : 'btn-or'}`;
    confirmation = { suite, non, avant };
    $('#modale-commande').classList.remove('cache');
    ($('#modale-commande input') || oui).focus();
  }
  function finConfirmation(ok) {
    const c = confirmation; if (!c) return;
    const valeur = $('#modale-commande input')?.value.trim() ?? '';
    confirmation = null;
    $('#modale-commande').classList.add('cache');
    if (c.avant?.isConnected) c.avant.focus();
    ok ? c.suite(valeur) : c.non?.();
  }
  $('#modale-commande [data-oui]').addEventListener('click', () => finConfirmation(true));
  $('#modale-commande [data-non]').addEventListener('click', () => finConfirmation(false));
  $('#modale-commande').addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finConfirmation(false); }    if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); finConfirmation(true); }
  });

  // ---- actions ----
  function changer(c, statut) {
    const avant = c.statut;
    if (avant === statut) return;
    agir(() => socle.api(`/api/commandes/${c.id}/statut`, { method: 'POST', body: { statut } }),
      `Commande ${c.numero} : ${statut === 'recue' && avant === 'annulee' ? 'rétablie' : LIBELLE[statut].toLowerCase()}.`,
      avant === 'annulee' ? undefined
        : () => agir(() => socle.api(`/api/commandes/${c.id}/statut`, { method: 'POST', body: { statut: avant } }), `Commande ${c.numero} : revenue à « ${LIBELLE[avant].toLowerCase()} ».`));
  }
  // la commission se calcule sur les articles, réduction déduite, hors livraison (commission.ts)
  const aideCommission = (c, avec) => {
    const base = Math.max(0, c.sousTotal - (c.reduction || 0));
    return avec ? `Commission de ${COMMISSION.toLocaleString('fr-FR')}\u00a0% sur ${dollars(base)} d’articles : <b>${dollars(Math.round(base * Math.round(COMMISSION * 10) / 1000))}</b>, figée sur la facture et versée sur sa fiche de paie. Modifiable ensuite dans Facturation, comme pour une facture saisie à la main.`
      : 'Sans émetteur, aucune commission n’est versée. Il se choisit aussi ensuite, dans Facturation.';
  };
  function facturer(c) {
    const choix = R.facturation && COMMISSION > 0;
    const propose = EMETTEURS.some(e => e.id === c.emetteurPropose) ? c.emetteurPropose : null;
    const suite = sansDiscord(c) ? 'Le client n’a pas de Discord : remettez-la-lui en jeu.' : null;
    const texte = `Une facture de ${dollars(c.total)} est créée avec les articles de la commande${c.reception === 'livraison' ? ' et la livraison' : ''}${suite ? `. ${suite}` : `, puis envoyée dans le salon ${echapper(salonNom(c))}.`}`;
    confirmer(`Facturer la commande n° ${c.numero} ?`, `<p style="margin:0${choix ? ' 0 14px' : ''}">${texte}</p>${choix ? '<div class="champ" style="margin:0"><label for="cf-emetteur">Émetteur</label><select id="cf-emetteur"></select><p class="champ-aide" id="cf-aide"></p></div>' : ''}`,
      sansDiscord(c) ? 'Facturer' : 'Facturer et envoyer', false, async () => {
        const emetteurId = choix && $('#cf-emetteur').value ? Number($('#cf-emetteur').value) : null;
        try {
          const r = await socle.api(`/api/commandes/${c.id}/facturer`, { method: 'POST', body: { emetteurId } });
          await charger();
          gestion.notifier(r.envoyee ? `Commande ${c.numero} facturée, facture envoyée sur Discord.` : r.sansDiscord ? `Commande ${c.numero} facturée.` : `Commande ${c.numero} facturée. La facture n’a pas pu partir sur Discord : envoyez-la depuis Facturation.`, r.envoyee || r.sansDiscord ? 'succes' : 'erreur');
        } catch (e) { gestion.notifier(e.message, 'erreur'); await charger(); }
      });
    if (!choix) return;
    remplirSelect('cf-emetteur', [...(propose ? [] : [{ valeur: '', libelle: 'Aucun : pas de commission' }]),
      ...EMETTEURS.slice().sort((a, b) => (b.id === propose) - (a.id === propose)).map(e => ({ valeur: e.id, libelle: e.id === propose ? `${e.nom} (a saisi la commande)` : e.nom })),
      ...(propose ? [{ valeur: '', libelle: 'Aucun : pas de commission' }] : [])], { rechercher: EMETTEURS.length > 8 });
    $('#cf-emetteur').value = propose ? String(propose) : '';
    const maj = () => { $('#cf-aide').innerHTML = aideCommission(c, !!$('#cf-emetteur').value); };
    $('#cf-emetteur').addEventListener('change', maj);
    $('#cf-emetteur').dispatchEvent(new Event('change', { bubbles: true }));
  }
  const annuler = c => {
    const f = etatFacture(c);
    confirmer(`Annuler la commande n° ${c.numero} ?`, `${f === 'Payée' && !c.facture ? `<p style="margin:0 0 12px">La commande est <b>payée</b> : elle reste « à rembourser » jusqu’à ce que vous confirmiez avoir rendu ${dollars(c.total)} au client.</p>` : f === 'Payée' ? `<p style="margin:0 0 12px">La facture ${nFac(c)} est <b>payée</b> : un avoir de ${dollars(c.total)} l’annule, et la commande reste « à rembourser » jusqu’à ce que vous confirmiez avoir rendu la somme au client.</p>` : f === 'À régler' ? `<p style="margin:0 0 12px">La facture ${nFac(c)}, pas encore réglée, est annulée : rien à rembourser.</p>` : ''}<div class="champ" style="margin:0"><label for="motif">${sansDiscord(c) ? 'Motif' : 'Motif, montré au client'} <small>facultatif</small></label><input id="motif" maxlength="200" placeholder="Ex. article plus disponible"></div>`,
      'Annuler la commande', true, motif => agir(() => socle.api(`/api/commandes/${c.id}/annuler`, { method: 'POST', body: { motif } }), `Commande ${c.numero} annulée.`));
  };
  const rembourser = c => confirmer(`Marquer la commande n° ${c.numero} remboursée ?`, `<p style="margin:0">Confirmez que ${dollars(c.total)} ont été rendus à ${echapper(c.nom)} en jeu. ${sansDiscord(c) ? 'La commande passe « Remboursée ».' : `Le client voit « Remboursée » dans « Mes commandes »${c.avoir ? ' et sur l’avoir' : ''}.`}</p>`, 'Marquer remboursée', false,
    () => agir(() => socle.api(`/api/commandes/${c.id}/rembourser`, { method: 'POST' }), `Commande ${c.numero} : remboursement confirmé.`,
      () => agir(() => socle.api(`/api/commandes/${c.id}/rembourser`, { method: 'DELETE' }), `Commande ${c.numero} : de nouveau à rembourser.`)));
  const payer = (c, payee) => {
    const envoyer = p => agir(() => socle.api(`/api/commandes/${c.id}/paiement`, { method: 'PUT', body: { payee: p } }), `Commande ${c.numero} : ${p ? 'marquée payée' : 'marquée non payée'}.`, p === payee ? () => envoyer(!p) : undefined);
    envoyer(payee);
  };
  const noter = c => agir(() => socle.api(`/api/commandes/${c.id}`, { method: 'PATCH', body: { notes: $('#t-note').value } }), 'Notes enregistrées.');
  const creerSalon = c => agir(() => socle.api(`/api/commandes/${c.id}/salon`, { method: 'POST' }), 'Salon créé.');
  const definirSalon = c => agir(() => socle.api(`/api/commandes/${c.id}/salon`, { method: 'PUT', body: { salonId: $('#t-salon').value.trim() } }), 'Salon du client enregistré.');

  // ---- lignes d'articles, communes à « Modifier » et à « Nouvelle commande » : brouillon local, envoyé en une fois ----
  let brouillon = null;   // { id, lignes, reception, frais, erreur } : modification d'une commande
  const saisieActive = () => (courante ? brouillon : neuf);
  const poidsSaisi = g => (g > 0 ? String(g / 1000).replace('.', ',') : '');
  // ligne libre (articleId négatif, ou absent tant qu'elle n'est pas enregistrée) : tout se saisit
  const estLibre = l => l.libre || l.articleId < 0;
  const prixLigne = l => (estLibre(l) ? Math.max(0, Math.round(Number(l.prix)) || 0) : l.prix);
  const grammes = l => {
    if (!estLibre(l)) return l.poidsGrammes > 0 ? l.poidsGrammes : null;
    const v = String(l.poids ?? '').trim();
    if (!v) return null;
    const g = Math.round(Number(v.replace(',', '.')) * 1000);
    return g > 0 ? g : NaN;
  };
  const totalLigne = l => prixLigne(l) * (l.quantite || 0);
  const lignePropre = l => ({ ...l, nom: l.nom || 'Ligne libre', prix: prixLigne(l), quantite: l.quantite || 0, poidsGrammes: grammes(l) || null });
  const corbeille = (k, nom, seule) => `<button type="button" class="cm-ed-retirer" data-retirer="${k}" aria-label="Retirer ${echapper(nom || 'la ligne libre')}"${seule ? ' disabled' : ''}><svg class="ico" aria-hidden="true"><use href="#ico-trash"></use></svg></button>`;
  function lignesSaisies(lignes, seule) {
    return lignes.map((l, k) => estLibre(l) ? `<li class="nc-libre">
        <div class="nc-l-nom"><label for="nc-l-nom-${k}">Ligne libre <span class="puce puce-masquee">hors catalogue</span></label><input id="nc-l-nom-${k}" value="${echapper(l.nom)}" maxlength="200" data-k="${k}" data-champ="nom"></div>
        <div class="nc-l-prix"><label for="nc-l-prix-${k}">Prix unitaire</label><div class="champ-dollar"><input id="nc-l-prix-${k}" type="number" min="0" step="1" inputmode="numeric" value="${echapper(String(l.prix))}" data-k="${k}" data-champ="prix"></div></div>
        <div class="nc-l-poids"><label for="nc-l-poids-${k}">Poids <small>facultatif</small></label><div class="champ-kg"><input id="nc-l-poids-${k}" type="text" inputmode="decimal" value="${echapper(l.poids ?? '')}" data-k="${k}" data-champ="poids"></div></div>
        <div class="nc-l-qte"><label for="nc-l-qte-${k}">Quantité</label><input id="nc-l-qte-${k}" type="number" min="1" max="9999" step="1" inputmode="numeric" value="${l.quantite || ''}" data-quantite="${k}"></div>
        <span class="cm-ed-total" data-total="${k}">${dollars(totalLigne(l))}</span>${corbeille(k, l.nom, seule)}</li>`
      : `<li><span class="cm-ed-nom">${echapper(l.nom)}<small>${dollars(l.prix)} l’unité · ${l.poidsGrammes > 0 ? kg(l.poidsGrammes) : 'poids inconnu'}</small></span>
        <input type="number" min="1" max="9999" step="1" inputmode="numeric" value="${l.quantite || ''}" data-quantite="${k}" aria-label="Quantité de ${echapper(l.nom)}">
        <span class="cm-ed-total" data-total="${k}">${dollars(totalLigne(l))}</span>${corbeille(k, l.nom, seule)}</li>`).join('');
  }
  const ajoutsHtml = () => `<div class="nc-ajouts"><div class="champ"><label for="ed-ajout">Ajouter un article du catalogue</label><select id="ed-ajout"></select></div>
      <button type="button" class="btn btn-fantome" data-libre><svg class="ico" aria-hidden="true"><use href="#ico-plus"></use></svg>Ligne libre</button></div>`;
  // tout le catalogue, indisponibles compris (marqués) ; les articles déjà dans la saisie ne sont pas reproposés
  function remplirAjout() {
    const b = saisieActive();
    if (!b || !$('#ed-ajout')) return;
    const pris = new Set(b.lignes.map(l => l.articleId)), libres = CATALOGUE.filter(a => !pris.has(a.id));
    remplirSelect('ed-ajout', libres.map(a => ({ valeur: a.id, libelle: `${a.nom} · ${dollars(a.prix)} · ${a.poidsGrammes > 0 ? kg(a.poidsGrammes) : 'poids inconnu'}${a.disponible === false ? ' · indisponible' : ''}` })), { placeholder: libres.length ? 'Choisir un article' : 'Tout le catalogue est déjà dans la commande', rechercher: libres.length > 8 });
  }
  // contrôle avant l'envoi (le serveur revérifie tout) ; renvoie le premier problème
  function verifierLignes(lignes) {
    if (!lignes.length) return 'Ajoutez au moins un article.';
    for (const l of lignes) {
      const nom = l.nom.trim();
      if (estLibre(l) && !nom) return 'Donnez un nom à chaque ligne libre.';
      if (estLibre(l) && (String(l.prix).trim() === '' || !Number.isInteger(Number(l.prix)) || Number(l.prix) < 0)) return `Prix de « ${nom} » : un nombre entier positif.`;
      if (estLibre(l) && Number.isNaN(grammes(l))) return `Poids de « ${nom} » : un poids en kg (ex. 2,5), ou rien.`;
      if (!Number.isInteger(l.quantite) || l.quantite < 1 || l.quantite > 9999) return `Quantité de « ${nom} » : de 1 à 9 999.`;
    }
    return '';
  }
  const lignesEnvoyees = lignes => lignes.map(l => !estLibre(l) ? { articleId: l.articleId, quantite: l.quantite }
    : { ...(l.articleId < 0 ? { articleId: l.articleId } : { libre: true }), nom: l.nom.trim(), prix: Number(l.prix), poidsGrammes: grammes(l), quantite: l.quantite });

  // ---- modifier une commande, dans la fiche (PUT /contenu) ----
  function edition(c) {
    const b = brouillon, seule = b.lignes.length === 1;
    const aide = 'Un article du catalogue garde le prix et le poids enregistrés ; seule sa quantité change. Une ligne libre se modifie en entier : nom, prix, poids, quantité. Une facture non réglée suit ; une facture payée bloque la modification.';
    return `<div class="cm-bloc-titre"><h3>Articles</h3><span class="puce puce-bleue">Modification</span></div>
      <ul class="cm-edition">${lignesSaisies(b.lignes, seule)}
        ${seule ? '<li class="cm-ed-note">Une commande garde au moins un article : pour tout retirer, annulez-la.</li>' : ''}</ul>
      ${ajoutsHtml()}
      <div class="cm-edition-livraison" style="margin-top:16px">
        <div class="champ cm-edition-reception"><span class="label-champ" id="ed-reception-titre">Réception</span>
          <div class="segment-mode" role="radiogroup" aria-labelledby="ed-reception-titre">${[['retrait', 'Retrait sur place'], ['livraison', 'Livraison']].map(([v, t]) => `<button type="button" class="segment-mode-bouton${b.reception === v ? ' actif' : ''}" role="radio" aria-checked="${b.reception === v}" data-reception="${v}">${t}</button>`).join('')}</div></div>
        ${b.reception === 'livraison' ? `<div class="champ"><label for="ed-frais">Frais de livraison</label><div class="champ-dollar"><input id="ed-frais" type="number" min="0" step="1" inputmode="numeric" value="${echapper(String(b.frais))}"></div></div>` : ''}
      </div>
      <p class="cm-edition-total"><span>Nouveau total</span><b id="ed-total">${dollars(totalBrouillon())}</b></p>
      <p class="champ-aide">${aide}${sansDiscord(c) ? '' : ' Le client est prévenu sur Discord.'}</p>
      <p class="cm-ed-erreur" role="alert" id="ed-erreur"${b.erreur ? '' : ' hidden'}>${echapper(b.erreur || '')}</p>
      <div class="cm-ed-actions"><button type="button" class="btn btn-or" data-ed-enregistrer>Enregistrer</button><button type="button" class="btn btn-fantome" data-ed-abandon>Annuler les modifications</button></div>`;
  }
  const totalBrouillon = () => brouillon.lignes.reduce((t, l) => t + totalLigne(l), 0) - (courante?.sousTotal ? Math.round(brouillon.lignes.reduce((t, l) => t + totalLigne(l), 0) * (courante.reduction || 0) / courante.sousTotal) : 0) + (brouillon.reception === 'livraison' ? Math.max(0, Math.round(Number(brouillon.frais)) || 0) : 0);
  // redessine la fiche ou le formulaire en gardant le défilement, puis habille la liste d'ajout (composant commun)
  function redessiner(focus) {
    const haut = $('#t-corps').scrollTop;
    if (courante) fiche(courante); else formulaire();
    $('#t-corps').scrollTop = haut;
    remplirAjout();
    if (focus) $('#t-corps').querySelector(focus)?.focus();
  }
  function commencerEdition(c) {
    brouillon = { id: c.id, lignes: c.lignes.map(l => ({ ...l, poids: poidsSaisi(l.poidsGrammes) })), reception: c.reception, frais: c.reception === 'livraison' ? c.livraison : (R?.fraisLivraison ?? 0), erreur: '' };
    redessiner('[data-quantite]');
  }
  function finirEdition() { brouillon = null; redessiner('[data-modifier]'); }
  async function enregistrerEdition() {
    const b = brouillon, c = courante;
    const frais = Number(b.frais);
    b.erreur = verifierLignes(b.lignes) || (b.reception === 'livraison' && (!Number.isInteger(frais) || frais < 0) ? 'Frais de livraison : un nombre entier, 0 pour l’offrir.' : '');
    if (b.erreur) return redessiner('#ed-erreur');
    try {
      const r = await socle.api(`/api/commandes/${c.id}/contenu`, { method: 'PUT', body: { lignes: lignesEnvoyees(b.lignes), reception: b.reception, livraison: b.reception === 'livraison' ? frais : 0 } });
      brouillon = null;
      $('#tiroir').removeAttribute('data-saisie');
      await charger();
      annoncer(`Commande ${c.numero} modifiée.${etatFacture(c) === 'À régler' ? ' Facture mise à jour.' : ''}`, r);
      $('#t-corps [data-modifier]')?.focus();
    } catch (err) { b.erreur = err.message; redessiner('#ed-erreur'); }
  }

  // ---- « Nouvelle commande » : saisie par l'équipe (POST /api/commandes) ----
  const nouvelleCle = () => (crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), o => o.toString(16).padStart(2, '0')).join(''));
  async function nouvelle() {
    ouvreur = document.activeElement;
    courante = null; brouillon = null;
    neuf = { cle: nouvelleCle(), mode: 'discord', saisirId: false, ref: '', idDiscord: '', verifie: null, nom: '', idUnique: '', lignes: [], reception: 'retrait', precision: '', notes: '' };
    $('#t-titre').textContent = 'Nouvelle commande';
    $('#t-sous-titre').textContent = `Saisie par ${MOI.nom || MOI.pseudo}`;
    $('#t-pied').classList.remove('cache');
    erreurNeuve('');
    $('#tiroir').removeAttribute('data-saisie');
    redessiner();
    $('#tiroir').classList.remove('cache');
    $('#t-corps').scrollTop = 0;
    $('#tiroir [data-fermer]').focus();
    try {
      CLIENTS = (await socle.api('/api/commandes/clients')).clients;
      if (neuf && !courante) redessiner();
    } catch (e) { erreurNeuve(e.message); }
  }
  const erreurNeuve = texte => { $('#nc-erreur').textContent = texte; $('#nc-erreur').hidden = !texte; };
  const clientChoisi = () => (neuf.saisirId ? neuf.verifie : CLIENTS.find(x => x.ref === neuf.ref));
  const champTexte = (id, libelle, cle, max, extra = '') => `<div class="champ"><label for="${id}">${libelle}</label><input id="${id}" maxlength="${max}" data-neuf="${cle}" value="${echapper(neuf[cle])}"${extra}></div>`;
  const fraisNeufs = () => {
    const sousTotal = neuf.lignes.reduce((t, l) => t + totalLigne(l), 0);
    const offerte = R.livraisonOfferteDes !== null && sousTotal >= R.livraisonOfferteDes;
    return { sousTotal, livraison: neuf.reception === 'livraison' && !offerte ? R.fraisLivraison : 0 };
  };
  function recapitulatif() {
    if (!neuf.lignes.length) return '<p class="champ-aide" style="margin:0">Ajoutez un article pour voir le total.</p>';
    const lignes = neuf.lignes.map(lignePropre), poids = poidsCommande(lignes), col = v => (poids ? `<td class="n cm-poids">${v}</td>` : '');
    const { sousTotal, livraison } = fraisNeufs();
    return `<table class="cm-table" data-tableau-fixe><tbody>${lignes.map(l => `<tr><td class="q">${l.quantite} ×</td><td>${echapper(l.nom)}</td>${col(l.poidsGrammes ? kg(l.poidsGrammes * l.quantite) : '—')}<td class="n">${dollars(l.prix * l.quantite)}</td></tr>`).join('')}
      ${neuf.reception === 'livraison' ? `<tr><td class="q"></td><td>Livraison</td>${col('')}<td class="n">${livraison ? dollars(livraison) : 'offerte'}</td></tr>` : ''}
      <tr><td></td><td>Total</td>${col(poids ? `${kg(poids.total)}${poids.sans.length ? ' au moins' : ''}` : '')}<td class="n">${dollars(sousTotal + livraison)}</td></tr></tbody></table>
      ${poids?.sans.length ? `<p class="champ-aide cm-poids-aide">${poids.sans.length > 1 ? `${poids.sans.length} articles sans poids` : '1 article sans poids'} (${echapper(poids.sans.join(', '))}) : le poids total est incomplet.</p>` : ''}`;
  }
  function blocClient() {
    const disc = neuf.mode === 'discord';
    const segment = `<div class="segment-mode" role="radiogroup" aria-label="Client" style="margin:0 0 16px">${[['discord', 'Compte Discord'], ['nom', 'Nom seul']].map(([v, t]) => `<button type="button" class="segment-mode-bouton${neuf.mode === v ? ' actif' : ''}" role="radio" aria-checked="${neuf.mode === v}" data-client="${v}">${t}</button>`).join('')}</div>`;
    const nomId = (libelle, attente) => `<div class="nc-duo">${champTexte('nc-nom', libelle, 'nom', 80, attente)}${champTexte('nc-id', 'ID Unique <small>facultatif</small>', 'idUnique', 40)}</div>`;
    if (!disc) return `${segment}${nomId('Nom du client', '')}
      <div class="cm-encadre" style="margin:0"><p><b>Suivie dans la gestion seulement</b>Pas de « Mes commandes » ni de message Discord : prévenez le client en jeu. La facture se remet en main propre.</p></div>`;
    const choisi = clientChoisi();
    const qui = choisi ? `@${echapper(choisi.pseudo)}` : 'ce client';
    let choix;
    if (!neuf.saisirId) {
      choix = `<div class="champ"><label for="nc-client">Client</label><select id="nc-client"></select>
          <p class="champ-aide">Les clients qui ont déjà commandé ou envoyé une demande. Tapez son nom ou son pseudo.</p></div>
        <button type="button" class="nc-lien" data-saisir-id><svg class="ico" aria-hidden="true"><use href="#ico-plus"></use></svg>Nouveau client : saisir son identifiant Discord</button>`;
    } else {
      const connu = neuf.verifie && CLIENTS.some(x => x.pseudo === neuf.verifie.pseudo);
      choix = `<div class="champ cm-salon-saisie" style="margin-top:0"><label for="nc-idd">Identifiant Discord du client</label>
          <div class="cm-note"><input id="nc-idd" inputmode="numeric" autocomplete="off" maxlength="22" data-neuf="idDiscord" value="${echapper(neuf.idDiscord)}"><button type="button" class="btn btn-fantome" data-verifier>Vérifier</button></div>
          <p class="champ-aide">Dans Discord (mode développeur) : clic droit sur le client → « Copier l’identifiant ».</p></div>
        ${neuf.verifie ? `<div class="nc-client"><span class="nc-avatar">${echapper(neuf.verifie.pseudo.slice(0, 2).toUpperCase())}</span><p><b>@${echapper(neuf.verifie.pseudo)}</b>Membre du serveur Discord · ${connu ? 'déjà client' : 'aucune commande ni demande jusqu’ici'}</p><button type="button" class="btn btn-fantome btn-petit" data-liste>Choisir dans la liste</button></div>`
          : '<button type="button" class="nc-lien" data-liste>Choisir dans la liste</button>'}`;
    }
    const aide = neuf.saisirId
      ? `La commande apparaîtra dans « Mes commandes » de ${qui}. Son salon Discord est ouvert à l’enregistrement, comme pour une commande passée en ligne.`
      : `La commande apparaîtra dans « Mes commandes » de ${qui}, qui reçoit un message dans son salon Discord à l’enregistrement et à chaque étape.`;
    return `${segment}${choix}${nomId('Nom du personnage', ' placeholder="Nom du personnage en jeu"')}<p class="champ-aide" style="margin:-6px 0 0">${aide}</p>`;
  }
  function formulaire() {
    const livraison = neuf.reception === 'livraison';
    $('#t-corps').innerHTML = `
      <section class="cm-bloc"><h3>Client</h3>${blocClient()}</section>
      <section class="cm-bloc" aria-label="Articles"><h3>Articles</h3>
        <ul class="cm-edition">${lignesSaisies(neuf.lignes, false)}</ul>${ajoutsHtml()}
        <p class="champ-aide" style="margin:8px 0 0">Tout le catalogue, au prix et au poids du catalogue ; une ligne libre pour le reste (nom, prix et poids saisis). De 1 à 9 999 unités par ligne.</p>
      </section>
      <section class="cm-bloc"><h3>Réception</h3>
        <div class="segment-mode" role="radiogroup" aria-label="Réception" style="margin:0 0 14px">${[['retrait', 'Retrait sur place'], ['livraison', 'Livraison']].map(([v, t]) => `<button type="button" class="segment-mode-bouton${neuf.reception === v ? ' actif' : ''}" role="radio" aria-checked="${neuf.reception === v}" data-reception="${v}">${t}</button>`).join('')}</div>
        <div class="champ" style="margin:0"><label for="nc-precision">Précision <small>facultatif</small></label><input id="nc-precision" maxlength="500" data-neuf="precision" placeholder="Ex. adresse de livraison, heure de passage" value="${echapper(neuf.precision)}">
          <p class="champ-aide">${livraison ? (R.fraisLivraison ? `Frais réglés dans « Réglages des commandes » : ${dollars(R.fraisLivraison)}${R.livraisonOfferteDes !== null ? `, offerte dès ${dollars(R.livraisonOfferteDes)} d’articles` : ''}.` : 'Livraison offerte (Réglages des commandes).') : 'Retrait sur place : toujours gratuit.'}</p></div>
      </section>
      <section class="cm-bloc"><h3>Notes internes <small style="text-transform:none;letter-spacing:0;font-weight:400">facultatif</small></h3>
        <div class="cm-note"><textarea id="nc-notes" rows="1" maxlength="2000" aria-label="Notes internes" data-neuf="notes" placeholder="Visibles de l’équipe seulement">${echapper(neuf.notes)}</textarea></div></section>
      <section class="cm-bloc"><h3>Récapitulatif</h3><div id="nc-recap">${recapitulatif()}</div></section>`;
    if (neuf.mode === 'discord' && !neuf.saisirId) {
      remplirSelect('nc-client', CLIENTS.map(x => ({ valeur: x.ref, libelle: `${x.nom} · @${x.pseudo}` })), { placeholder: CLIENTS.length ? 'Choisir un client' : 'Aucun client connu pour le moment', rechercher: true });
      $('#nc-client').value = neuf.ref;
      $('#nc-client').dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  async function verifier() {
    erreurNeuve('');
    try {
      const r = await socle.api('/api/commandes/clients/verifier', { method: 'POST', body: { discordId: neuf.idDiscord.trim() } });
      neuf.verifie = { discordId: neuf.idDiscord.trim(), pseudo: r.pseudo };
      redessiner('#nc-nom');
    } catch (e) { neuf.verifie = null; redessiner('#nc-idd'); erreurNeuve(e.message); }
  }
  async function creer() {
    const n = neuf, bouton = $('[data-creer]');
    if (bouton.disabled) return;
    const disc = n.mode === 'discord';
    const probleme = disc && n.saisirId && n.verifie?.discordId !== n.idDiscord.trim() ? 'Vérifiez l’identifiant Discord du client, ou choisissez-le dans la liste.'
      : disc && !n.saisirId && !n.ref ? 'Choisissez le client dans la liste, ou saisissez son identifiant Discord.'
      : !n.nom.trim() ? (disc ? 'Indiquez le nom du personnage.' : 'Indiquez le nom du client.')
      : verifierLignes(n.lignes);
    erreurNeuve(probleme);
    if (probleme) return;
    bouton.disabled = true;
    try {
      const r = await socle.api('/api/commandes', { method: 'POST', body: {
        cle: n.cle, client: n.mode, ...(disc ? (n.saisirId ? { discordId: n.verifie.discordId } : { ref: n.ref }) : {}),
        nom: n.nom, idUnique: n.idUnique, reception: n.reception, precision: n.precision, notes: n.notes, lignes: lignesEnvoyees(n.lignes),
      } });
      neuf = null;
      $('#tiroir').removeAttribute('data-saisie');
      await charger();
      // la fiche prend la place du formulaire
      const c = C.find(x => x.id === r.id);
      if (c) { const origine = ouvreur; ouvrir(c.id); ouvreur = origine; gestion.notifier(`Commande n° ${c.numero} enregistrée.`); }
      else fermer();
    } catch (e) { erreurNeuve(e.message); }
    finally { bouton.disabled = false; }
  }

  $('#t-corps').addEventListener('input', e => {
    const b = saisieActive();
    if (!b) return;
    const t = e.target, d = t.dataset;
    if (d.quantite) b.lignes[Number(d.quantite)].quantite = Math.round(Number(t.value)) || 0;
    else if (d.champ) b.lignes[Number(d.k)][d.champ] = t.value;
    else if (d.neuf) { b[d.neuf] = t.value; if (d.neuf === 'idDiscord' && b.verifie) b.verifie = null; return; }
    else if (t.id === 'ed-frais') b.frais = t.value;
    else return;
    const k = d.quantite ?? d.k;
    if (k !== undefined) $(`[data-total="${k}"]`).textContent = dollars(totalLigne(b.lignes[Number(k)]));
    if (courante) $('#ed-total').textContent = dollars(totalBrouillon()); else $('#nc-recap').innerHTML = recapitulatif();
  });
  $('#t-corps').addEventListener('change', e => {
    if (e.target.id === 'nc-client' && neuf && e.target.value && e.target.value !== neuf.ref) {
      const x = CLIENTS.find(c => c.ref === e.target.value);
      neuf.ref = x.ref; neuf.nom = x.nom; neuf.idUnique = x.idUnique;   // repris de sa dernière commande, modifiables
      return redessiner('#nc-nom');
    }
    const b = saisieActive();
    if (e.target.id !== 'ed-ajout' || !b || !e.target.value) return;
    const a = CATALOGUE.find(x => x.id === Number(e.target.value));
    if (!a) return;
    b.lignes.push({ articleId: a.id, nom: a.nom, prix: a.prix, poidsGrammes: a.poidsGrammes, quantite: 1 });
    redessiner(`[data-quantite="${b.lignes.length - 1}"]`);
  });

  // ---- ouverture de la boutique ----
  function ouverture() {
    const bot = R.mode === 'bot';
    $('#ouverte').checked = R.ouverte;
    $('#interrupteur-ouverte').classList.toggle('reserve-cachee', bot);   // en mode bot, la boutique du site est fermée d'office (place gardée : rien ne saute à l'arrivée)
    $('#bandeau-bot').classList.toggle('cache', !bot);
    $('#nouvelle-commande').classList.toggle('cache', bot);
    $('#nouvelle-commande').classList.remove('reserve-cachee');
    $('#bandeau-fermee').classList.toggle('cache', bot || R.ouverte);
    $('#message-fermee').textContent = R.message || 'La boutique est fermée pour le moment.';
  }
  async function definirOuverture(ouverte, message = '') {
    try {
      R = (await socle.api('/api/commandes/ouverture', { method: 'PUT', body: { ouverte, message } })).reglages;
      ouverture();
      gestion.notifier(ouverte ? 'Commandes ouvertes : les clients peuvent de nouveau commander.' : 'Boutique fermée : plus personne ne peut commander.');
    } catch (e) { ouverture(); gestion.notifier(e.message, 'erreur'); }
  }
  // fermer la boutique : une confirmation qui demande, au même endroit, le message montré aux clients
  $('#ouverte').addEventListener('change', e => {
    if (e.target.checked) { definirOuverture(true); return; }
    confirmer('Fermer la boutique ?', `<p style="margin:0 0 14px">Le catalogue reste visible, mais plus personne ne peut commander. Les commandes en cours ne changent pas.</p>
      <div class="champ" style="margin:0"><label for="motif-fermeture">Message montré aux clients <small>facultatif</small></label><input id="motif-fermeture" maxlength="200" placeholder="Ex. les commandes reprennent lundi"></div>`,
      'Fermer la boutique', true, message => definirOuverture(false, message), () => { e.target.checked = true; });
  });

  // ---- réglages : R.mode enregistré, MODE_CHOISI à l'écran tant qu'on n'a pas enregistré ----
  function afficherMode() {
    document.querySelectorAll('[data-mode]').forEach(b => { const actif = b.dataset.mode === MODE_CHOISI; b.classList.toggle('actif', actif); b.setAttribute('aria-checked', String(actif)); b.tabIndex = actif ? 0 : -1; });
    $('#cm-reglages-bot').classList.toggle('cache', MODE_CHOISI !== 'bot');
    $('#cm-reglages-site').classList.toggle('cache', MODE_CHOISI !== 'site');
    $('#cm-reglages-etat').textContent = MODE_CHOISI === R.mode ? `Enregistré : ${R.mode === 'bot' ? 'le bot Discord' : 'le site'}.` : 'Changement pas encore enregistré.';
  }
  function appliquerMode() {
    if (!R) return;
    ouverture();
    $('#cm-origine').classList.toggle('cache', !R.facturation);   // les commandes du bot arrivent en factures : sans facturation, rien à choisir
    $('#aide-colonnes').textContent = peut('commandes') ? 'Glissez une carte pour changer sa colonne, ou ouvrez-la.' : 'Ouvrez une carte pour voir la commande.';
    afficherMode();
  }
  function remplirReglages() {
    MODE_CHOISI = R.mode;
    $('#frais-livraison').value = R.fraisLivraison;
    $('#livraison-offerte').value = R.livraisonOfferteDes ?? '';
    afficherMode();
  }
  async function enregistrerReglages() {
    const corps = { mode: MODE_CHOISI, fraisLivraison: $('#frais-livraison').value === '' ? 0 : Number($('#frais-livraison').value), livraisonOfferteDes: $('#livraison-offerte').value === '' ? null : Number($('#livraison-offerte').value) };
    const envoyer = async () => {
      try {
        R = (await socle.api('/api/commandes/reglages', { method: 'PUT', body: corps })).reglages;
        remplirReglages(); appliquerMode();
        gestion.notifier('Réglages des commandes enregistrés ✓');
      } catch (e) { gestion.notifier(e.message, 'erreur'); }
    };
    if (MODE_CHOISI === R.mode) return envoyer();
    const nb = C.filter(c => enCours(c) && c.statut !== 'terminee').length;
    const versBot = MODE_CHOISI === 'bot';
    confirmer(versBot ? 'Passer les commandes sur le bot Discord ?' : 'Repasser les commandes sur le site ?',
      versBot ? `<p style="margin:0">La boutique du site et « Mes commandes » se ferment aux clients. ${nb ? `${nb === 1 ? 'La commande en cours reste' : `Les ${nb} commandes en cours restent`} ici jusqu’à ce qu’elles soient terminées ; les` : 'Les'} nouvelles arrivent du bot, en factures dans Facturation.</p>`
        : '<p style="margin:0">La boutique du site rouvre aux clients, et les commandes reçues du bot ne créent plus de facture. Celles déjà reçues restent dans Facturation.</p>',
      versBot ? 'Passer sur le bot' : 'Passer sur le site', false, envoyer);
  }
  // groupe radio : une seule tabulation, les flèches changent le choix
  $('[role="radiogroup"]').addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault(); MODE_CHOISI = MODE_CHOISI === 'bot' ? 'site' : 'bot'; afficherMode(); $(`[data-mode="${MODE_CHOISI}"]`).focus();
  });

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-mode],[data-enregistrer-reglages],#t-corps [data-statut],[data-ouvrir],[data-fermer],[data-facturer],[data-annuler],[data-onglet],[data-rouvrir],[data-rembourser],[data-paiement],[data-salon],[data-modifier],[data-retirer],[data-reception],[data-ed-enregistrer],[data-ed-abandon],#t-note-ok,#t-salon-ok,#nouvelle-commande,[data-creer],[data-libre],[data-client],[data-saisir-id],[data-liste],[data-verifier]');
    if (!t) { if (e.target.id === 'tiroir') fermer(); return; }
    const d = t.dataset;
    if (d.mode) { MODE_CHOISI = d.mode; afficherMode(); }
    else if ('enregistrerReglages' in d) enregistrerReglages();
    else if (t.id === 'nouvelle-commande') nouvelle();
    else if ('creer' in d) creer();
    else if ('libre' in d && saisieActive()) { const b = saisieActive(); b.lignes.push({ libre: true, nom: '', prix: '', poids: '', quantite: 1 }); redessiner(`#nc-l-nom-${b.lignes.length - 1}`); }
    else if (d.client && neuf) { neuf.mode = d.client; erreurNeuve(''); redessiner(`[data-client="${d.client}"]`); }
    else if (('saisirId' in d || 'liste' in d) && neuf) { neuf.saisirId = 'saisirId' in d; neuf.verifie = null; neuf.ref = ''; redessiner(neuf.saisirId ? '#nc-idd' : '#nc-client'); }
    else if ('verifier' in d && neuf) verifier();
    else if (d.statut && courante) changer(courante, d.statut);
    else if (d.ouvrir) ouvrir(Number(d.ouvrir));
    else if ('fermer' in d) fermer();
    else if ('rouvrir' in d) definirOuverture(true);
    else if ('facturer' in d) facturer(courante);
    else if ('annuler' in d) annuler(courante);
    else if ('rembourser' in d) rembourser(courante);
    else if (d.paiement) payer(courante, d.paiement === 'true');
    else if ('salon' in d) creerSalon(courante);
    else if ('modifier' in d) commencerEdition(courante);
    else if (d.retirer && saisieActive()) { saisieActive().lignes.splice(Number(d.retirer), 1); redessiner('[data-quantite]'); }
    else if (d.reception && saisieActive()) { saisieActive().reception = d.reception; redessiner(`[data-reception="${d.reception}"]`); }
    else if ('edEnregistrer' in d) enregistrerEdition();
    else if ('edAbandon' in d) finirEdition();
    else if (t.id === 't-salon-ok') definirSalon(courante);
    else if (t.id === 't-note-ok') noter(courante);
    else if (d.onglet) {
      document.querySelectorAll('[data-onglet]').forEach(o => { o.classList.toggle('actif', o === t); o.setAttribute('aria-selected', String(o === t)); });
      document.querySelectorAll('[data-panneau]').forEach(p => p.classList.toggle('cache', p.dataset.panneau !== d.onglet));
      if (d.onglet === 'reglages') remplirReglages();
    }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('li[data-ouvrir]')) ouvrir(Number(e.target.dataset.ouvrir)); });
  document.addEventListener('input', e => {
    if (e.target.id === 't-note' && $('#t-note-ok')) $('#t-note-ok').disabled = e.target.value === (courante?.notes || '');
    if (e.target.id === 't-salon') $('#t-salon-ok').disabled = !e.target.value.trim() || e.target.value.trim() === (courante?.salon || '');
  });
  $('#recherche').addEventListener('input', colonnes);
  $('#recherche-histo').addEventListener('input', historique);

  gestion.coque('commandes').then(async moi => {
    MOI = moi;
    await charger();
    if (location.hash === '#reglages' && peut('commandes-parametrer')) $('[data-onglet="reglages"]').click();
    const id = Number(new URLSearchParams(location.search).get('commande'));
    if (id) ouvrir(id);
  });
}
