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
  let C = [], R = null, CATALOGUE = [], MOI = null, courante = null, ouvreur = null;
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

  // une commande « nouvelle » (liseré) tant que ce compte ne l'a pas ouverte ; gardé dans le navigateur, sans enjeu
  const cleVues = () => `gestion.commandesVues.${MOI?.id}`;
  const vues = () => { try { return new Set(JSON.parse(localStorage.getItem(cleVues()) || '[]')); } catch { return new Set(); } };
  const marquerVue = id => { try { localStorage.setItem(cleVues(), JSON.stringify([...vues(), id].slice(-300))); } catch { /* stockage plein ou interdit */ } };

  async function charger() {
    try {
      const r = await socle.api('/api/commandes');
      C = r.commandes; R = r.reglages; CATALOGUE = r.catalogue || [];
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
      <span class="cm-carte-bas"><span class="cm-total">${dollars(c.total)}</span>${c.facture || c.payeeLe || ['prete', 'terminee'].includes(c.statut) ? puceFacture(etatFacture(c)) : ''}</span>
    </button>`;
  function colonnes() {
    const q = $('#recherche').value.trim().toLowerCase();
    const liste = C.filter(c => enCours(c) && (!q || (c.numero + c.nom + c.pseudoDiscord).toLowerCase().includes(q)));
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
    const l = C.filter(c => !enCours(c) && (!q || (c.numero + c.nom + c.pseudoDiscord).toLowerCase().includes(q)));
    $('#histo').innerHTML = l.length ? l.map(c => `<li data-ouvrir="${c.id}" tabindex="0">
      <b>n° ${c.numero}</b><small>${quand(c.creeLe)}</small><span>${echapper(c.nom)}</span><span class="cm-total">${dollars(c.total)}</span>
      <span class="cm-puces">${c.statut === 'annulee' ? `<span class="puce puce-off">Annulée ${echapper(annuleePar(c))}</span>` : puce(c.statut)}${etatAvoir(c) === 'À rembourser' ? '<span class="puce puce-alerte">À rembourser</span>' : etatAvoir(c) === 'Remboursé' ? '<span class="puce puce-ok">Remboursée</span>' : c.statut === 'terminee' || etatFacture(c) === 'Annulée' ? puceFacture(etatFacture(c)) : ''}</span></li>`).join('')
      : `<li class="comptes-vide">${C.some(c => !enCours(c)) ? 'Aucune commande ne correspond à cette recherche.' : 'Aucune commande terminée ou annulée pour le moment.'}</li>`;
    // rappel en tête des onglets : un remboursement en attente ne doit pas se perdre dans l'historique
    const dus = C.filter(c => etatAvoir(c) === 'À rembourser');
    $('#rappel-remboursements').innerHTML = dus.length ? `<p><b>${dus.length === 1 ? 'Un remboursement à faire' : `${dus.length} remboursements à faire`}</b> : commandes annulées qui étaient payées.</p>
      <span class="cm-rappel-liens">${dus.map(c => `<button type="button" class="btn btn-fantome" data-ouvrir="${c.id}">n° ${c.numero} · ${echapper(c.nom)} · ${dollars(c.total)}</button>`).join('')}</span>` : '';
    $('#rappel-remboursements').classList.toggle('cache', !dus.length);
  }

  // ---- fiche ----
  function fiche(c) {
    const agir = peut('commandes');
    $('#t-titre').textContent = `Commande n° ${c.numero}`;
    $('#t-sous-titre').textContent = `${c.nom}${c.idUnique ? ` (ID ${c.idUnique})` : ''} · @${c.pseudoDiscord} · ${quand(c.creeLe)}`;
    const i = ETAPES.indexOf(c.statut);
    const statut = c.statut === 'annulee'
      ? `<div class="cm-annulee"><p><b>Annulée ${echapper(annuleePar(c))}</b> · ${quand(c.annuleeLe)}.${c.motif ? ` Motif montré au client : ${echapper(c.motif)}` : c.annuleePar === 'client' ? ' Le client l’a annulée depuis « Mes commandes ».' : ''}</p>${agir ? '<button type="button" class="btn btn-fantome" data-statut="recue">Rétablir la commande</button>' : ''}</div>`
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
      ? `<div class="cm-encadre"><p><b>${nFac(c)} · ${f.toLowerCase()}</b>${c.salon ? 'Envoyée dans le salon du client.' : 'Le client n’a pas de salon : elle ne lui a pas été envoyée.'}</p>${voir(c.facture.id, 'Voir la facture')}</div>`
      : `<div class="cm-encadre"><p><b>Pas encore facturée</b>La facture reprend les articles et part dans le salon du client.</p>${c.statut === 'annulee' || !facturer ? '' : '<button type="button" class="btn btn-or" data-facturer>Facturer</button>'}</div>`;
    const salon = c.salon ? echapper(salonNom(c)) : 'Aucun salon';
    const sansSalon = c.salon ? '' : `<div class="cm-encadre cm-sans-salon"><p>Le salon n’a pas pu s’ouvrir : le bot n’était pas relié, ou la catégorie n’est pas réglée (Paramètres → Discord).${agir ? ' Créez-le, ou indiquez ci-dessous celui à utiliser.' : ''}</p>${agir ? '<button type="button" class="btn btn-fantome" data-salon>Créer le salon</button>' : ''}</div>`;
    // le salon est celui du client (partagé avec ses demandes) : le changer ici vaut pour toutes ses commandes
    const saisieSalon = agir ? `<div class="champ cm-salon-saisie"><label for="t-salon">Identifiant du salon Discord</label>
        <div class="cm-note"><input id="t-salon" inputmode="numeric" autocomplete="off" maxlength="22" placeholder="Ex. 1234567890123456789" value="${echapper(c.salon || '')}" aria-describedby="t-salon-aide"><button type="button" class="btn btn-fantome" disabled id="t-salon-ok">Enregistrer</button></div>
        <p class="champ-aide" id="t-salon-aide">Le salon du client, partagé avec ses demandes. Dans Discord (mode développeur) : clic droit sur le salon → « Copier l’identifiant ».</p></div>` : '';
    const enEdition = modifiable && brouillon?.id === c.id;
    const articles = enEdition ? edition(c)
      : `<div class="cm-bloc-titre"><h3>Articles</h3>${modifiable ? '<button type="button" class="btn btn-fantome btn-petit" data-modifier>Modifier</button>' : ''}</div><table class="cm-table" data-tableau-fixe><tbody>${lignes}${c.reception === 'livraison' ? `<tr><td class="q"></td><td>Livraison</td>${colPoids('')}<td class="n">${c.livraison ? dollars(c.livraison) : 'offerte'}</td></tr>` : ''}<tr><td></td><td>Total</td>${colPoids(poids ? `${kg(poids.total)}${poids.sans.length ? ' au moins' : ''}` : '')}<td class="n">${dollars(c.total)}</td></tr></tbody></table>${sansPoids}${figee}`;
    $('#t-corps').innerHTML = `
      <section class="cm-bloc"><h3>Statut</h3>${statut}</section>
      <section class="cm-bloc${enEdition ? ' cm-bloc--edition' : ''}" aria-label="Articles">${articles}</section>
      <section class="cm-bloc"><h3>${R.facturation ? 'Facture' : 'Paiement'}</h3>${facture}</section>
      <section class="cm-bloc"><h3>Réception</h3><dl class="cm-def">${c.idUnique ? `<dt>ID Unique</dt><dd>${echapper(c.idUnique)}</dd>` : ''}<dt>Mode</dt><dd>${c.reception === 'livraison' ? 'Livraison' : 'Retrait sur place'}</dd>
        ${c.precision ? `<dt>Précision</dt><dd>${echapper(c.precision)}</dd>` : ''}<dt>Salon</dt><dd>${salon}</dd></dl>${sansSalon}${saisieSalon}</section>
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
    if (brouillon?.id !== id) brouillon = null;   // une modification laissée en cours ne suit pas sur une autre commande
    ouvreur = document.activeElement;
    marquerVue(id);
    redessiner();
    $('#tiroir').classList.remove('cache');
    $('#t-corps').scrollTop = 0;
    $('#tiroir [data-fermer]').focus();
  }
  function fermer() {
    courante = null; brouillon = null;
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
  const facturer = c => confirmer(`Facturer la commande n° ${c.numero} ?`, `<p style="margin:0">Une facture de ${dollars(c.total)} est créée avec les articles de la commande${c.reception === 'livraison' ? ' et la livraison' : ''}, puis envoyée dans le salon ${echapper(salonNom(c))}.</p>`, 'Facturer et envoyer', false, async () => {
    try {
      const r = await socle.api(`/api/commandes/${c.id}/facturer`, { method: 'POST' });
      await charger();
      gestion.notifier(r.envoyee ? `Commande ${c.numero} facturée, facture envoyée sur Discord.` : `Commande ${c.numero} facturée. La facture n’a pas pu partir sur Discord : envoyez-la depuis Facturation.`, r.envoyee ? 'succes' : 'erreur');
    } catch (e) { gestion.notifier(e.message, 'erreur'); await charger(); }
  });
  const annuler = c => {
    const f = etatFacture(c);
    confirmer(`Annuler la commande n° ${c.numero} ?`, `${f === 'Payée' && !c.facture ? `<p style="margin:0 0 12px">La commande est <b>payée</b> : elle reste « à rembourser » jusqu’à ce que vous confirmiez avoir rendu ${dollars(c.total)} au client.</p>` : f === 'Payée' ? `<p style="margin:0 0 12px">La facture ${nFac(c)} est <b>payée</b> : un avoir de ${dollars(c.total)} l’annule, et la commande reste « à rembourser » jusqu’à ce que vous confirmiez avoir rendu la somme au client.</p>` : f === 'À régler' ? `<p style="margin:0 0 12px">La facture ${nFac(c)}, pas encore réglée, est annulée : rien à rembourser.</p>` : ''}<div class="champ" style="margin:0"><label for="motif">Motif, montré au client <small>facultatif</small></label><input id="motif" maxlength="200" placeholder="Ex. article plus disponible"></div>`,
      'Annuler la commande', true, motif => agir(() => socle.api(`/api/commandes/${c.id}/annuler`, { method: 'POST', body: { motif } }), `Commande ${c.numero} annulée.`));
  };
  const rembourser = c => confirmer(`Marquer la commande n° ${c.numero} remboursée ?`, `<p style="margin:0">Confirmez que ${dollars(c.total)} ont été rendus à ${echapper(c.nom)} en jeu. Le client voit « Remboursée » dans « Mes commandes »${c.avoir ? ' et sur l’avoir' : ''}.</p>`, 'Marquer remboursée', false,
    () => agir(() => socle.api(`/api/commandes/${c.id}/rembourser`, { method: 'POST' }), `Commande ${c.numero} : remboursement confirmé.`,
      () => agir(() => socle.api(`/api/commandes/${c.id}/rembourser`, { method: 'DELETE' }), `Commande ${c.numero} : de nouveau à rembourser.`)));
  const payer = (c, payee) => {
    const envoyer = p => agir(() => socle.api(`/api/commandes/${c.id}/paiement`, { method: 'PUT', body: { payee: p } }), `Commande ${c.numero} : ${p ? 'marquée payée' : 'marquée non payée'}.`, p === payee ? () => envoyer(!p) : undefined);
    envoyer(payee);
  };
  const noter = c => agir(() => socle.api(`/api/commandes/${c.id}`, { method: 'PATCH', body: { notes: $('#t-note').value } }), 'Notes enregistrées.');
  const creerSalon = c => agir(() => socle.api(`/api/commandes/${c.id}/salon`, { method: 'POST' }), 'Salon créé.');
  const definirSalon = c => agir(() => socle.api(`/api/commandes/${c.id}/salon`, { method: 'PUT', body: { salonId: $('#t-salon').value.trim() } }), 'Salon du client enregistré.');

  // ---- modifier le contenu, dans le tiroir : brouillon local, envoyé en une fois (PUT /contenu) ----
  let brouillon = null;   // { id, lignes, reception, frais, erreur }
  function edition(c) {
    const b = brouillon, seule = b.lignes.length === 1;
    const aide = etatFacture(c) === 'À régler'
      ? `La facture ${nFac(c)} suit : articles et montant mis à jour. Si le client avait confirmé sa lecture, il devra la confirmer de nouveau.`
      : 'Une ligne déjà commandée garde son prix ; un article ajouté prend celui du catalogue.';
    return `<div class="cm-bloc-titre"><h3>Articles</h3><span class="puce puce-bleue">Modification</span></div>
      <ul class="cm-edition">${b.lignes.map((l, k) => `<li><span class="cm-ed-nom">${echapper(l.nom)}<small>${dollars(l.prix)} l’unité</small></span>
        <input type="number" min="1" max="99" step="1" inputmode="numeric" value="${l.quantite}" data-quantite="${k}" aria-label="Quantité de ${echapper(l.nom)}">
        <span class="cm-ed-total" data-total="${k}">${dollars(l.prix * l.quantite)}</span>
        <button type="button" class="cm-ed-retirer" data-retirer="${k}" aria-label="Retirer ${echapper(l.nom)}"${seule ? ' disabled' : ''}><svg class="ico" aria-hidden="true"><use href="#ico-trash"></use></svg></button></li>`).join('')}
        ${seule ? '<li class="cm-ed-note">Une commande garde au moins un article : pour tout retirer, annulez-la.</li>' : ''}</ul>
      <div class="champ"><label for="ed-ajout">Ajouter un article</label><select id="ed-ajout"></select></div>
      <div class="cm-edition-livraison">
        <div class="champ cm-edition-reception"><span class="label-champ" id="ed-reception-titre">Réception</span>
          <div class="segment-mode" role="radiogroup" aria-labelledby="ed-reception-titre">${[['retrait', 'Retrait sur place'], ['livraison', 'Livraison']].map(([v, t]) => `<button type="button" class="segment-mode-bouton${b.reception === v ? ' actif' : ''}" role="radio" aria-checked="${b.reception === v}" data-reception="${v}">${t}</button>`).join('')}</div></div>
        ${b.reception === 'livraison' ? `<div class="champ"><label for="ed-frais">Frais de livraison</label><div class="champ-dollar"><input id="ed-frais" type="number" min="0" step="1" inputmode="numeric" value="${echapper(String(b.frais))}"></div></div>` : ''}
      </div>
      <p class="cm-edition-total"><span>Nouveau total</span><b id="ed-total">${dollars(totalBrouillon())}</b></p>
      <p class="champ-aide">${aide} Le client est prévenu sur Discord.</p>
      <p class="cm-ed-erreur" role="alert" id="ed-erreur"${b.erreur ? '' : ' hidden'}>${echapper(b.erreur || '')}</p>
      <div class="cm-ed-actions"><button type="button" class="btn btn-or" data-ed-enregistrer>Enregistrer</button><button type="button" class="btn btn-fantome" data-ed-abandon>Annuler les modifications</button></div>`;
  }
  const totalBrouillon = () => brouillon.lignes.reduce((t, l) => t + l.prix * (l.quantite || 0), 0) + (brouillon.reception === 'livraison' ? Math.max(0, Math.round(Number(brouillon.frais)) || 0) : 0);
  // redessine la fiche en gardant le défilement, puis habille la liste d'ajout (composant commun)
  function redessiner(focus) {
    const haut = $('#t-corps').scrollTop;
    fiche(courante);
    $('#t-corps').scrollTop = haut;
    if (brouillon && $('#ed-ajout')) {
      const pris = new Set(brouillon.lignes.map(l => l.articleId)), libres = CATALOGUE.filter(a => !pris.has(a.id));
      remplirSelect('ed-ajout', libres.map(a => ({ valeur: a.id, libelle: `${a.nom} · ${dollars(a.prix)}` })), { placeholder: libres.length ? 'Choisir un article' : 'Tout le catalogue est déjà dans la commande', rechercher: libres.length > 8 });
    }
    if (focus) $('#t-corps').querySelector(focus)?.focus();
  }
  function commencerEdition(c) {
    brouillon = { id: c.id, lignes: c.lignes.map(l => ({ ...l })), reception: c.reception, frais: c.reception === 'livraison' ? c.livraison : (R?.fraisLivraison ?? 0), erreur: '' };
    redessiner('[data-quantite]');
  }
  function finirEdition() { brouillon = null; redessiner('[data-modifier]'); }
  async function enregistrerEdition() {
    const b = brouillon, c = courante;
    const mauvaise = b.lignes.find(l => !Number.isInteger(l.quantite) || l.quantite < 1 || l.quantite > 99);
    const frais = Number(b.frais);
    b.erreur = mauvaise ? `Quantité de « ${mauvaise.nom} » : de 1 à 99.` : b.reception === 'livraison' && (!Number.isInteger(frais) || frais < 0) ? 'Frais de livraison : un nombre entier, 0 pour l’offrir.' : '';
    if (b.erreur) return redessiner('#ed-erreur');
    try {
      const r = await socle.api(`/api/commandes/${c.id}/contenu`, { method: 'PUT', body: { lignes: b.lignes.map(l => ({ articleId: l.articleId, quantite: l.quantite })), reception: b.reception, livraison: b.reception === 'livraison' ? frais : 0 } });
      brouillon = null;
      await charger();
      annoncer(`Commande ${c.numero} modifiée.${etatFacture(c) === 'À régler' ? ' Facture mise à jour.' : ''}`, r);
      $('#t-corps [data-modifier]')?.focus();
    } catch (err) { b.erreur = err.message; redessiner('#ed-erreur'); }
  }
  $('#t-corps').addEventListener('input', e => {
    if (!brouillon) return;
    if (e.target.dataset.quantite) {
      const l = brouillon.lignes[Number(e.target.dataset.quantite)];
      l.quantite = Math.round(Number(e.target.value)) || 0;
      $(`[data-total="${e.target.dataset.quantite}"]`).textContent = dollars(l.prix * l.quantite);
    } else if (e.target.id === 'ed-frais') brouillon.frais = e.target.value;
    else return;
    $('#ed-total').textContent = dollars(totalBrouillon());
  });
  $('#t-corps').addEventListener('change', e => {
    if (e.target.id !== 'ed-ajout' || !brouillon || !e.target.value) return;
    const a = CATALOGUE.find(x => x.id === Number(e.target.value));
    if (!a) return;
    brouillon.lignes.push({ articleId: a.id, nom: a.nom, prix: a.prix, quantite: 1 });
    redessiner(`[data-quantite="${brouillon.lignes.length - 1}"]`);
  });

  // ---- ouverture de la boutique ----
  function ouverture() {
    const bot = R.mode === 'bot';
    $('#ouverte').checked = R.ouverte;
    $('#interrupteur-ouverte').classList.toggle('reserve-cachee', bot);   // en mode bot, la boutique du site est fermée d'office (place gardée : rien ne saute à l'arrivée)
    $('#bandeau-bot').classList.toggle('cache', !bot);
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
    const t = e.target.closest('[data-mode],[data-enregistrer-reglages],#t-corps [data-statut],[data-ouvrir],[data-fermer],[data-facturer],[data-annuler],[data-onglet],[data-rouvrir],[data-rembourser],[data-paiement],[data-salon],[data-modifier],[data-retirer],[data-reception],[data-ed-enregistrer],[data-ed-abandon],#t-note-ok,#t-salon-ok');
    if (!t) { if (e.target.id === 'tiroir') fermer(); return; }
    const d = t.dataset;
    if (d.mode) { MODE_CHOISI = d.mode; afficherMode(); }
    else if ('enregistrerReglages' in d) enregistrerReglages();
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
    else if (d.retirer && brouillon) { brouillon.lignes.splice(Number(d.retirer), 1); redessiner('[data-quantite]'); }
    else if (d.reception && brouillon) { brouillon.reception = d.reception; redessiner(`[data-reception="${d.reception}"]`); }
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
