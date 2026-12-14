/* GESTION — onglet Contrat de la fiche employé (rh.html) : contrats et avenants, éditeur champs + document, lecture,
   question du grade après signature. Droits revérifiés par le serveur (entreprise/routes/contrats-travail.ts). */
'use strict';
window.contratsTravail = (() => {
  const $ = id => document.getElementById(id);
  const doc = window.contratDocument;
  const esc = t => socle.esc(t ?? '');
  let FICHE = null;    // id de la fiche affichée
  let ETAT = null;     // réponse de GET /api/rh/employes/:id/contrats
  let ENVOI = null;    // résultat du dernier envoi, affiché au-dessus des cartes
  let ED = null;       // éditeur ouvert : { modele, id, valeurs, actif, vue, piece }
  let REMPLACEE = 0;   // change l'adresse de la pièce après un remplacement

  const panneau = () => $('employe-panneau-contrat');
  const modeleDe = type => ETAT.modeles.find(m => m.type === type);
  const jourCourt = d => new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
  const nomDe = d => (d.type === 'contrat' ? 'le contrat' : `l’avenant n° ${d.numero}`);
  const urlPage = m => n => `/api/rh/contrats/pages/${m.images ?? m.type}/${n}`;
  const modeleFige = d => d.modele ?? modeleDe(d.type);   // envoyé ou signé : la description gardée avec le document
  const adressePiece = id => `${id ? `/api/rh/contrats/${id}/piece` : `/api/rh/employes/${FICHE}/contrats/piece`}?v=${REMPLACEE}`;
  const grades = d => ({ ...Object.fromEntries(ETAT.grades.map(g => [g.cle, g.libelle])), ...(d?.grades || {}) });

  // ---------- onglet ----------
  async function charger(id, forcer) {
    if (FICHE === id && ETAT && !forcer) return;
    if (FICHE !== id) ENVOI = null;
    FICHE = id; ETAT = null;
    panneau().innerHTML = '<p class="champ-aide">Chargement…</p>';
    try {
      const r = await socle.api(`/api/rh/employes/${id}/contrats`);
      if (FICHE !== id) return;
      ETAT = r;
      dessiner();
      if (r.gradeAProposer) demanderGrade();
    } catch (e) { if (FICHE === id) panneau().innerHTML = `<p class="champ-aide">${esc(e.message)}</p>`; }
  }
  const oublier = () => { FICHE = null; ETAT = null; ENVOI = null; };

  function etiquette(d) {
    if (d.statut === 'signe') return `<span class="puce puce-ok">Signé le ${jourCourt(d.signeLe)}</span>`;
    if (d.statut === 'brouillon') return '<span class="puce puce-masquee">Brouillon</span>';
    if (!d.envoye) return '<span class="puce puce-off">Pas encore envoyé</span>';
    if (new Date(d.expireLe) < new Date()) return '<span class="puce puce-off">Lien expiré</span>';
    return `<span class="puce puce-or">À signer avant le ${jourCourt(d.expireLe)}</span>`;
  }
  function carte(d) {
    const m = modeleFige(d), attente = d.statut !== 'signe';
    const b = (action, libelle, classe = 'btn-fantome') => `<button type="button" class="btn btn-petit ${classe}" data-contrat="${action}" data-id="${d.id}">${libelle}</button>`;
    return `<div class="contrat-carte${attente ? ' en-attente' : ''}">
      <div class="contrat-carte-tete"><strong>${esc(d.titre)}</strong>${etiquette(d)}</div>
      ${m ? `<p>${doc.resume(m, d.valeurs, grades(d))}</p>` : ''}
      <div class="contrat-carte-actions">${m ? b('voir', 'Voir') : ''}${attente && ETAT.ecriture ? `${m ? b('modifier', 'Modifier') : ''}
        ${d.statut === 'attente' ? b('renvoyer', 'Renvoyer le lien', d.envoye ? 'btn-fantome' : 'btn-or') : ''}${b('supprimer', 'Supprimer', 'btn-danger')}` : ''}</div>
    </div>`;
  }
  function avis() {
    if (!ENVOI) return '';
    const { titre, envoi } = ENVOI;
    if (envoi.erreur) return `<div class="contrat-avis erreur" role="alert"><strong>${esc(titre)} enregistré, mais le message n’a pas été envoyé</strong><p>${esc(envoi.erreur)}</p></div>`;
    return `<div class="contrat-avis" role="status"><strong>${esc(titre)} envoyé à ${esc(ETAT.nom)}</strong><p>Le lien est parti sur Discord, ${envoi.ou === 'ticket' ? 'dans son ticket' : 'en message privé'}.</p></div>`;
  }
  const vide = (titre, texte, bouton) => `<div class="etat-vide"><svg class="ico" aria-hidden="true"><use href="#ico-doc"></use></svg><strong>${titre}</strong><p>${texte}</p>${bouton}</div>`;
  function dessiner() {
    const p = panneau();
    if (!ETAT.installe) {
      p.innerHTML = vide('Aucun document de contrat sur ce site', 'Les contrats et les avenants se créent à partir des documents de votre entreprise. Ils ne sont pas encore installés.',
        '<button type="button" class="btn btn-fantome" data-contrat="aide">Comment les installer</button>');
      return;
    }
    const attente = ETAT.documents.find(d => d.statut !== 'signe');
    const nouveau = ETAT.nouveau;
    const boutonNouveau = nouveau ? `<button type="button" class="btn btn-or" data-contrat="nouveau">${nouveau.type === 'contrat' ? 'Nouveau contrat' : 'Nouvel avenant'}</button>` : '';
    if (!ETAT.documents.length) {
      const manque = nouveau ? doc.champsDe(modeleDe(nouveau.type)).filter(c => c.saisie !== 'piece' && doc.tient(c.si, nouveau.valeurs) && !nouveau.valeurs[c.cle]).map(c => c.aCompleter || c.libelle.toLowerCase()) : [];
      p.innerHTML = vide('Aucun contrat de travail', nouveau
        ? `Le contrat reprend les informations de la fiche.${manque.length ? ` Il vous restera à compléter ${esc(manque.join(', '))}.` : ''}`
        : 'Aucun contrat n’a encore été préparé pour cette fiche.', boutonNouveau);
      return;
    }
    const avecAvenant = ETAT.modeles.some(m => m.type === 'avenant');
    p.innerHTML = `${avis()}<div class="contrat-liste">${ETAT.documents.map(carte).join('')}</div>
      ${attente && ETAT.ecriture && avecAvenant ? `<p class="contrat-info"><svg class="ico" aria-hidden="true"><use href="#ico-info"></use></svg><span>Un seul document à la fois : vous pourrez créer un nouvel avenant quand ${nomDe(attente)} sera signé ou supprimé.</span></p>` : ''}
      ${boutonNouveau}`;
  }
  async function recharger() {
    const envoi = ENVOI;
    await charger(FICHE, true);
    ENVOI = envoi;
    if (ETAT) dessiner();
  }

  // ---------- question du grade ----------
  function demanderGrade() {
    const p = ETAT.gradeAProposer, d = ETAT.documents.find(x => x.id === p.id), g = grades(d), m = modeleDe(d.type);
    const nouveau = g[p.grade], actuel = g[ETAT.grade] || ETAT.grade;
    const avant = d.type === 'avenant' ? d.valeurs.fAct : ETAT.grade;
    $('contrat-grade-titre').textContent = `Appliquer le nouveau poste au grade de ${ETAT.nom} ?`;
    $('contrat-grade-texte').textContent = d.type === 'avenant' && m
      ? `L’avenant n° ${d.numero} passe la fonction de « ${(g[avant] || actuel).toLocaleLowerCase('fr')} » à « ${nouveau.toLocaleLowerCase('fr')} ». Le grade de la fiche change aussi, ainsi que les droits qui y sont liés.`
      : `Le contrat signé donne le poste « ${nouveau.toLocaleLowerCase('fr')} ». Le grade de la fiche change aussi, ainsi que les droits qui y sont liés.`;
    $('contrat-grade-actuel').textContent = actuel;
    $('contrat-grade-nouveau').textContent = nouveau;
    $('modale-contrat-grade').dataset.id = p.id;
    gestion.message('zone-message-contrat-grade', '');
    $('modale-contrat-grade').classList.remove('cache');
  }
  const fermerGrade = () => $('modale-contrat-grade').classList.add('cache');
  async function deciderGrade(appliquer) {
    try {
      await socle.api(`/api/rh/contrats/${$('modale-contrat-grade').dataset.id}/grade`, { method: 'POST', body: { appliquer } });
      fermerGrade();
      gestion.notifier(appliquer ? 'Grade appliqué ✓' : 'Grade actuel gardé ✓');
      await recharger();
      if (appliquer) document.dispatchEvent(new CustomEvent('fiche-modifiee', { detail: FICHE }));
    } catch (e) { gestion.message('zone-message-contrat-grade', e.message); }
  }

  // ---------- éditeur et lecture ----------
  const fenetre = () => $('modale-contrat');
  let ouvreur = null;
  function ouvrir(titre, html) {
    if (fenetre().classList.contains('cache')) ouvreur = document.activeElement;
    fenetre().innerHTML = `<div class="contrat-fenetre" role="dialog" aria-modal="true" aria-labelledby="contrat-titre">
      <div class="contrat-tete"><div><h2 id="contrat-titre">${esc(titre)}</h2><p>${esc(ETAT.nom)}</p></div>
        <button type="button" aria-label="Fermer" data-ed="fermer"><svg class="ico" aria-hidden="true"><use href="#ico-fermer"></use></svg></button></div>
      ${html}</div>`;
    fenetre().classList.remove('cache');
    fenetre().querySelector('[data-ed="fermer"]').focus();
  }
  function fermer() {
    fenetre().classList.add('cache');
    fenetre().innerHTML = '';
    ED = null;
    if (ouvreur?.isConnected) ouvreur.focus();
  }

  function lire(d) {
    const m = modeleFige(d);
    ouvrir(d.titre, '<div class="contrat-corps"><div class="contrat-pages" tabindex="0" role="region" aria-label="Document"></div></div>');
    const vue = doc.creer(fenetre().querySelector('.contrat-pages'), m, { urlPage: urlPage(m), urlPiece: adressePiece(d.id) });
    vue.rendre(d.valeurs, grades(d));
    if (d.statut === 'signe') socle.api(`/api/rh/contrats/${d.id}/vu`, { method: 'POST', body: {} }).catch(() => {});
  }

  // la section des signatures est commune à tous les documents : le mécanisme les gère
  const SIGNATURES = { titre: 'Signatures', champs: [
    { cle: 'sigE', libelle: 'Signature de l’employeur', saisie: 'texte', cursive: true },
    { cle: 'modeSig', libelle: 'Signature de l’employé', saisie: 'choix', options: [['discord', 'Envoyer un lien à signer'], ['main', 'Écrire son nom ici']],
      aides: { discord: 'Le lien part sur Discord quand vous cliquez sur « Envoyer pour signature ». L’employé relit le document et le signe lui-même.', main: 'Vous écrivez sa signature à sa place : aucun message ne part sur Discord.' } },
    { cle: 'sig', libelle: 'Nom de l’employé', saisie: 'texte', cursive: true, si: { champ: 'modeSig', vaut: 'main' } },
    { cle: 'fait', libelle: 'Fait le', saisie: 'date' },
  ] };
  const sections = m => [...m.sections, SIGNATURES];
  const tousChamps = m => sections(m).flatMap(s => s.champs.flat());

  function champHtml(c) {
    if (Array.isArray(c)) return `<div class="contrat-duo">${c.map(champHtml).join('')}</div>`;
    const id = `ed-${c.cle}`;
    if (c.saisie === 'piece') return `<div class="contrat-piece" data-ch="${c.cle}"></div>`;
    if (c.saisie === 'choix') return `<div data-ch="${c.cle}"><span class="libelle" id="${id}-l">${esc(c.libelle)}</span>
      <div class="contrat-segment" role="group" aria-labelledby="${id}-l">${c.options.map(o => `<button type="button" data-ed="choix" data-cle="${c.cle}" data-valeur="${esc(o[0])}">${esc(o[1])}</button>`).join('')}</div>
      ${c.aides ? `<p class="champ-aide" data-aide="${c.cle}"></p>` : ''}</div>`;
    if (c.saisie === 'grade') return `<div class="champ" data-ch="${c.cle}"><label for="${id}">${esc(c.libelle)}</label><select id="${id}" data-cle="${c.cle}">
      <option value="">Choisir un grade</option>${ETAT.grades.map(g => `<option value="${esc(g.cle)}">${esc(g.libelle)}</option>`).join('')}</select></div>`;
    return `<div class="champ" data-ch="${c.cle}"><label for="${id}">${esc(c.libelle)}</label>
      <input type="${c.saisie === 'date' ? 'date' : 'text'}" id="${id}" data-cle="${c.cle}" maxlength="100" autocomplete="off" ${c.saisie === 'nombre' ? 'inputmode="numeric"' : ''}></div>`;
  }

  function editer(document_) {
    const source = document_ || ETAT.nouveau, m = modeleDe(source.type);
    const titre = !document_ ? (source.type === 'contrat' ? 'Nouveau contrat de travail' : 'Nouvel avenant') : `Modifier ${nomDe(document_)}`;
    oublierFichier();
    ED = { modele: m, id: document_?.id ?? null, valeurs: { ...source.valeurs }, grades: grades(document_), actif: '', envoi: false };
    for (const c of tousChamps(m)) if (c.saisie !== 'piece') ED.valeurs[c.cle] ??= c.saisie === 'choix' ? c.options[0][0] : '';
    ouvrir(titre, `<div class="contrat-vue"><div class="contrat-segment" role="group" aria-label="Affichage">
        <button type="button" data-ed="vue" data-valeur="" aria-pressed="true">Champs</button><button type="button" data-ed="vue" data-valeur="document" aria-pressed="false">Document</button></div></div>
      <div id="zone-message-contrat" role="status"></div>
      <div class="contrat-corps">
        <div class="contrat-champs" tabindex="0" role="region" aria-label="Champs">${sections(m).map(s => `<fieldset><legend>${esc(s.titre)}</legend>${s.aide ? `<p class="champ-aide">${esc(s.aide)}</p>` : ''}${s.champs.map(champHtml).join('')}</fieldset>`).join('')}</div>
        <div class="contrat-pages" tabindex="0" role="region" aria-label="Document"></div>
      </div>
      <div class="contrat-pied"><p aria-live="polite"></p><button type="button" class="btn btn-fantome" data-ed="brouillon">Enregistrer le brouillon</button><button type="button" class="btn btn-or" data-ed="finir"></button></div>`);
    const f = fenetre();
    for (const el of f.querySelectorAll('[data-cle]:not(button)')) {
      if (el.type === 'date') champDateFr(el);
      el.value = ED.valeurs[el.dataset.cle] || '';
      if (el.tagName === 'SELECT') ameliorerSelect(el);
      const cursive = tousChamps(m).find(c => c.cle === el.dataset.cle)?.cursive;
      const police = m.zones.find(z => z.signature && z.police)?.police;
      if (cursive && police) el.style.fontFamily = `"${police}", cursive`;
    }
    ED.vue = doc.creer(f.querySelector('.contrat-pages'), m, {
      urlPage: urlPage(m), edition: true,
      libelles: Object.fromEntries(tousChamps(m).map(c => [c.cle, c.libelle])),
      surZone: z => montrer(z.champs.find(c => manquants().includes(c)) || z.champs[0]),
    });
    dessinerPiece();
    rendre();
  }

  const photo = () => tousChamps(ED.modele).find(c => c.saisie === 'piece');
  // l'image choisie reste dans la page tant que le document n'est pas enregistré
  function oublierFichier() {
    if (ED?.apercu) URL.revokeObjectURL(ED.apercu);
    if (ED) ED.fichier = ED.apercu = null;
  }
  const pieceAffichee = () => ED.apercu || (ETAT.piece ? adressePiece() : '');
  function dessinerPiece() {
    const c = photo();
    if (!c) return;
    const bloc = fenetre().querySelector(`[data-ch="${c.cle}"]`);
    const bouton = ETAT.gererPiece ? `<button type="button" class="btn btn-petit btn-fantome" data-ed="piece">${pieceAffichee() ? 'Remplacer' : 'Ajouter'}</button>
      ${ED.fichier ? '<button type="button" class="btn btn-petit btn-danger" data-ed="piece-annuler">Annuler</button>' : ''}
      <input type="file" class="cache" accept="image/png,image/jpeg,image/webp" aria-label="Choisir l’image de la pièce d’identité">` : '';
    bloc.tabIndex = -1;
    const enJeu = ETAT.gererPiece ? '<p class="champ-aide seulement-en-jeu">Si le choix de fichier ne s’ouvre pas en jeu, ajoutez la pièce depuis le site, dans un navigateur.</p>' : '';
    bloc.innerHTML = pieceAffichee()
      ? `<img src="${pieceAffichee()}" alt="Pièce d’identité"><div><p>${ED.fichier ? 'Elle ira sur la fiche à l’enregistrement.' : 'Celle de la fiche.'}</p>${bouton}${enJeu}</div>`
      : `<div><p>Aucune pièce d’identité sur la fiche.</p>${bouton}${enJeu}</div>`;
  }
  function choisirPiece(fichier) {
    if (!fichier) return;
    gestion.message('zone-message-contrat', '');
    if (!/^image\/(png|jpeg|webp)$/.test(fichier.type) || fichier.size > 10 * 1024 * 1024) {
      gestion.message('zone-message-contrat', 'Choisissez une image PNG, JPG ou WebP de 10 Mo au plus.');
      return;
    }
    oublierFichier();
    ED.fichier = fichier;
    ED.apercu = URL.createObjectURL(fichier);
    fenetre().setAttribute('data-saisie', '');
    dessinerPiece(); rendre();
  }

  function manquants() {
    const v = ED.valeurs;
    const liste = tousChamps(ED.modele).filter(c => c.saisie !== 'piece' && doc.tient(c.si, v) && !String(v[c.cle] || '').trim()).map(c => c.cle);
    if (photo() && !pieceAffichee()) liste.unshift(photo().cle);
    return liste;
  }
  function rendre() {
    const f = fenetre(), v = ED.valeurs, m = manquants(), champs = tousChamps(ED.modele);
    for (const c of champs) {
      const bloc = f.querySelector(`[data-ch="${c.cle}"]`);
      if (c.si) bloc.classList.toggle('cache', !doc.tient(c.si, v));
      if (c.libelleSi) bloc.querySelector('label').textContent = doc.tient(c.libelleSi.si, v) ? c.libelleSi.libelle : c.libelle;
      if (c.aides) bloc.querySelector('[data-aide]').textContent = c.aides[v[c.cle]] || '';
    }
    for (const b of f.querySelectorAll('[data-ed="choix"]')) b.setAttribute('aria-pressed', String(v[b.dataset.cle] === b.dataset.valeur));
    for (const el of f.querySelectorAll('[data-cle]:not(button)')) el.classList.toggle('invalide', m.includes(el.dataset.cle));
    ED.vue.rendre(v, ED.grades, { manquants: m, actif: ED.actif, piece: pieceAffichee() });
    const main = v.modeSig === 'main', message = f.querySelector('.contrat-pied p');
    f.querySelector('[data-ed="finir"]').textContent = main ? 'Enregistrer le document signé' : 'Envoyer pour signature';
    message.classList.toggle('reste', !!m.length);
    const libelle = cle => (cle === photo()?.cle ? 'pièce d’identité' : champs.find(c => c.cle === cle).libelle.toLowerCase());
    message.textContent = m.length ? `Reste à remplir : ${m.map(libelle).join(', ')}.` : main ? 'Une fois enregistré, le document signé ne se modifie plus.' : `${ETAT.nom} recevra le lien de signature sur Discord.`;
  }
  function voirVue(nom) {
    fenetre().querySelector('.contrat-fenetre').classList.toggle('voir-document', nom === 'document');
    for (const b of fenetre().querySelectorAll('[data-ed="vue"]')) b.setAttribute('aria-pressed', String(b.dataset.valeur === nom));
    rendre();
  }
  function montrer(cle) {
    voirVue('');
    const bloc = fenetre().querySelector(`[data-ch="${cle}"]`);
    const cible = bloc && !bloc.classList.contains('cache') ? bloc.querySelector('.d8-select-enveloppe button, input, select, button') || bloc : fenetre().querySelector('[data-cle="modeSig"]');
    ED.actif = cle;
    cible?.focus();
    rendre();
  }

  async function enregistrer(action) {
    if (ED.envoi) return;
    const m = manquants();
    if (action !== 'brouillon') {
      if (m.length) { montrer(m[0]); return; }
      if (action === 'signer' && !await gestion.confirmer('Le document signé ne se modifiera plus.', 'Enregistrer le document signé ?', 'Enregistrer le document signé', { danger: false })) return;
    }
    ED.envoi = true;
    const boutons = fenetre().querySelectorAll('.contrat-pied button');
    boutons.forEach(b => { b.disabled = true; });
    gestion.message('zone-message-contrat', '');
    const editeur = ED;
    try {
      let corps = { action, valeurs: ED.valeurs };
      const avecPiece = !!ED.fichier;
      if (avecPiece) {
        const formulaire = new FormData();
        formulaire.append('donnees', JSON.stringify(corps));
        formulaire.append('image', ED.fichier);
        corps = formulaire;
      }
      const r = ED.id
        ? await socle.api(`/api/rh/contrats/${ED.id}`, { method: 'PUT', body: corps })
        : await socle.api(`/api/rh/employes/${FICHE}/contrats`, { method: 'POST', body: corps });
      fenetre().removeAttribute('data-saisie');
      oublierFichier();
      fermer();
      if (avecPiece) { ETAT.piece = true; REMPLACEE++; document.dispatchEvent(new CustomEvent('fiche-modifiee', { detail: FICHE })); }
      ENVOI = r.envoi && !r.envoi.aConfirmer ? { titre: r.titre, envoi: r.envoi } : null;
      if (!r.envoi) gestion.notifier(action === 'signer' ? 'Document signé enregistré ✓' : 'Brouillon enregistré ✓');
      await recharger();
      if (r.envoi?.aConfirmer) await apresAccord(r.id, r.titre, r.envoi);
      if (action === 'signer' && ETAT?.gradeAProposer) demanderGrade();
    } catch (e) {
      if (ED !== editeur) return;
      ED.envoi = false;
      boutons.forEach(b => { b.disabled = false; });
      gestion.message('zone-message-contrat', e.message);
    }
  }

  // ---------- actions des cartes ----------
  // Ticket aussi ouvert à une autre personne : rien n'est parti, le document est enregistré. Le serveur revérifie à l'envoi.
  async function apresAccord(id, titre, envoi) {
    while (envoi.aConfirmer) {
      const { texte, pour, confirme } = envoi.aConfirmer;
      const accord = gestion.confirmer(texte, 'Envoyer dans ce ticket\u00a0?', 'Envoyer dans ce ticket', { danger: false });
      document.querySelector('[role=alertdialog] [data-oui]').style.flexBasis = 'auto';   // libellé long : il passe à la ligne au lieu d’être coupé
      if (!await accord) {
        envoi = { erreur: `Rien n’a été envoyé à ${pour} sur Discord. « Renvoyer le lien » reposera la question.` };
        break;
      }
      try { envoi = (await socle.api(`/api/rh/contrats/${id}/renvoyer`, { method: 'POST', body: { confirme } })).envoi; }
      catch (e) { envoi = { erreur: e.message }; }
    }
    ENVOI = { titre, envoi };
    await recharger();
  }
  async function renvoyer(d) {
    try {
      const r = await socle.api(`/api/rh/contrats/${d.id}/renvoyer`, { method: 'POST', body: {} });
      await apresAccord(d.id, r.titre, r.envoi);
    } catch (e) { gestion.notifier(e.message, 'erreur'); }
  }
  async function supprimer(d) {
    const lien = d.statut === 'attente' ? ' Le lien envoyé ne fonctionnera plus.' : '';
    if (!await gestion.confirmer(`Ce document non signé sera effacé.${lien}`, `Supprimer ${nomDe(d)} ?`, 'Supprimer le document')) return;
    try {
      await socle.api(`/api/rh/contrats/${d.id}`, { method: 'DELETE' });
      ENVOI = null;
      gestion.notifier('Document supprimé ✓');
      await recharger();
    } catch (e) { gestion.notifier(e.message, 'erreur'); }
  }

  // ---------- écouteurs (une fois) ----------
  function brancher() {
    panneau().addEventListener('click', e => {
      const b = e.target.closest('[data-contrat]');
      if (!b) return;
      const action = b.dataset.contrat, d = ETAT.documents?.find(x => x.id === Number(b.dataset.id));
      if (action === 'aide') gestion.ouvrirAide('rh', 'contrats-travail');
      else if (action === 'nouveau') editer(null);
      else if (action === 'voir') lire(d);
      else if (action === 'modifier') editer(d);
      else if (action === 'renvoyer') renvoyer(d);
      else if (action === 'supprimer') supprimer(d);
    });
    const f = fenetre();
    f.addEventListener('click', e => {
      const b = e.target.closest('[data-ed]');
      if (e.target === f || b?.dataset.ed === 'fermer') { fermer(); return; }
      if (!b || !ED) return;
      const { ed, cle, valeur } = b.dataset;
      if (ed === 'choix') {
        ED.valeurs[cle] = valeur;
        if (cle === 'modeSig') {
          ED.valeurs.sig = valeur === 'main' ? ED.valeurs.nom || ETAT.nom : '';
          const sig = f.querySelector('[data-cle="sig"]:not(button)');
          if (sig) sig.value = ED.valeurs.sig;
        }
        ED.actif = cle === 'modeSig' ? 'sig' : cle;
        f.setAttribute('data-saisie', '');
        rendre(); ED.vue.aller(ED.actif);
      } else if (ed === 'vue') voirVue(valeur);
      else if (ed === 'piece') f.querySelector('input[type="file"]').click();
      else if (ed === 'piece-annuler') { oublierFichier(); dessinerPiece(); rendre(); f.querySelector('[data-ed="piece"]')?.focus(); }
      else if (ed === 'brouillon') enregistrer('brouillon');
      else if (ed === 'finir') enregistrer(ED.valeurs.modeSig === 'main' ? 'signer' : 'envoyer');
    });
    const saisie = e => {
      if (e.target.type === 'file') { if (e.type === 'change') choisirPiece(e.target.files[0]); return; }
      const cle = e.target.dataset?.cle;
      if (!cle || !ED) return;
      ED.valeurs[cle] = e.target.value;
      ED.actif = cle;
      f.setAttribute('data-saisie', '');
      rendre();
    };
    for (const type of ['input', 'change', 'date-choisie']) f.addEventListener(type, saisie);
    f.addEventListener('focusin', e => {
      const cle = e.target.closest?.('[data-ch]')?.dataset.ch;
      if (!cle || !ED || e.target.closest('.contrat-pages')) return;
      ED.actif = cle; rendre(); ED.vue.aller(cle);
    });
    $('modale-contrat-grade').addEventListener('click', e => {
      if (e.target.closest('#contrat-grade-annuler, #fermer-contrat-grade')) fermerGrade();
      else if (e.target.closest('#contrat-grade-garder')) deciderGrade(false);
      else if (e.target.closest('#contrat-grade-appliquer')) deciderGrade(true);
    });
  }
  brancher();
  return { charger, oublier };
})();
