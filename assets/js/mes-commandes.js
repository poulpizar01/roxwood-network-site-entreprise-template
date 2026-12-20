/* VITRINE (module « boutique ») — espace client « Mes commandes » : commandes en cours (frise), commandes passées,
   factures et avoirs du compte Discord vérifié. Le serveur ne renvoie que ce qui appartient à cette identité
   (/api/boutique/moi). Tout texte venu du serveur passe par socle.esc. */
(() => {
  const $ = s => document.querySelector(s);
  const esc = socle.esc;
  const ETAPES = ['recue', 'preparation', 'prete', 'terminee'];
  const LIBELLE = { recue: 'Reçue', preparation: 'En préparation', prete: 'Prête', terminee: 'Terminée', annulee: 'Annulée' };
  const PASTILLE = { recue: 'recue', preparation: 'prep', prete: 'prete', terminee: 'fin', annulee: 'annulee' };
  const PAYEES = ['PAYEE', 'PAID'];
  let D = null, identite = null, annonce = null, aAnnuler = null;

  const dollars = n => `${n < 0 ? '−' : ''}${Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} $`;
  const fleche = sens => `<svg class="fleche" viewBox="0 0 24 24" aria-hidden="true"><path d="${{ sortie: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5', bas: 'M6 9l6 6 6-6' }[sens]}"/></svg>`;
  const coche = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const paris = (iso, o) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', ...o });
  const jour = iso => paris(iso, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const heure = iso => paris(iso, { hour: '2-digit', minute: '2-digit' });
  const aujourdhui = iso => jour(iso) === jour(Date.now());
  const num = n => `<span class="nowrap">${esc(n)}</span>`;   // numéro de facture ou d'avoir, jamais coupé
  const reception = c => (c.reception === 'livraison' ? 'Livraison' : 'Retrait sur place');
  const pastilleStatut = s => `<span class="pastille pastille--${PASTILLE[s]}">${LIBELLE[s]}</span>`;
  const FACT = {
    payee: ['payee', 'Facture payée'], aregler: ['aregler', 'Facture à régler'], annulee: ['fin', 'Facture annulée'],
    'annulee-avoir': ['fin', 'Annulée par un avoir'], arembourser: ['aregler', 'Remboursement à venir'], rembourse: ['payee', 'Remboursée'],
    paye: ['payee', 'Payée'], du: ['aregler', 'À régler'],
  };
  const pastilleFacture = f => (f ? `<span class="pastille pastille--${FACT[f][0]}">${FACT[f][1]}</span>` : '');
  // état de l'argent d'une commande : facture et, s'il y en a un, avoir
  const etatCommande = c => (c.avoir ? (PAYEES.includes(c.avoir.statut) ? 'rembourse' : 'arembourser')
    // sans la facturation (ou commande payée sur sa fiche), l'état de l'argent est porté par la commande
    : c.statut === 'annulee' && c.payeeLe ? (c.rembourseeLe ? 'rembourse' : 'arembourser')
    : c.payeeLe ? 'paye' : !c.facture ? (D.facturation || c.statut === 'annulee' ? null : 'du') : c.facture.statut === 'ANNULEE' ? 'annulee' : PAYEES.includes(c.facture.statut) ? 'payee' : 'aregler');
  const etatFacture = f => (f.avoirDeId ? (PAYEES.includes(f.statut) ? 'rembourse' : 'arembourser')
    : f.statut === 'ANNULEE' ? (f.avoirId ? 'annulee-avoir' : 'annulee') : PAYEES.includes(f.statut) ? 'payee' : 'aregler');
  const suiteArgent = c => ({
    annulee: ' La facture, pas encore réglée, est annulée : rien à payer.',
    arembourser: ` Vous aviez payé ${dollars(c.total)} : l’équipe vous les rend en jeu.`,
    rembourse: ` ${dollars(c.total)} vous ont été remboursés le ${jour(c.avoir?.rembourseLe ?? c.rembourseeLe)}.`,
  })[etatCommande(c)] || '';
  const nbArticles = c => c.lignes.reduce((a, l) => a + l.quantite, 0);
  const articlesTexte = n => `${n} article${n > 1 ? 's' : ''}`;
  // heure d'une étape : le serveur ne renvoie que des étapes datées, sans nom d'employé
  const quandEtape = (c, s) => (s === 'recue' ? c.creeLe : [...c.etapes].reverse().find(e => e.etape === s)?.le || null);
  const retablieLe = c => [...c.etapes].reverse().find(e => e.etape === 'retablie')?.le || null;

  const tete = () => `<div class="mc__tete"><div><p class="surtitre">Espace client</p><h1>Mes commandes</h1></div>${identite ? `<div class="identite" style="margin:0"><span class="avatar" aria-hidden="true">${esc(identite.pseudo.charAt(0).toUpperCase())}</span><p>Connecté avec Discord<small>${esc(identite.pseudo)}</small></p><button type="button" class="lien" data-deconnecter>Se déconnecter</button></div>` : ''}</div>`;
  const boutonSalon = () => (D.salon ? `<a class="btn btn--ligne" href="${esc(D.salon)}" data-hors-jeu data-nouvel-onglet rel="noopener">Ouvrir mon salon Discord ${fleche('sortie')}</a>` : '');

  function encours(c) {
    const i = ETAPES.indexOf(c.statut), r = retablieLe(c), etat = etatCommande(c);
    const messages = [];
    if (r) messages.push(`<div class="message-equipe"><small>Message de l’équipe · ${heure(r)}</small><p>Votre commande est rétablie : l’équipe la reprend. Rien à refaire de votre côté.</p></div>`);
    return `<article class="commande-encours" aria-labelledby="c${c.id}">
      <div class="commande-encours__tete"><h3 id="c${c.id}">Commande n° ${esc(c.numero)}</h3>${pastilleStatut(c.statut)}${pastilleFacture(etat)}
        <p style="flex-basis:100%">Passée ${aujourdhui(c.creeLe) ? 'aujourd’hui' : `le ${jour(c.creeLe)}`} à ${heure(c.creeLe)}${r ? ` · rétablie à ${heure(r)}` : ''} · ${articlesTexte(nbArticles(c))} · ${dollars(c.total)}</p></div>
      <ol class="frise" aria-label="Avancement de la commande">${ETAPES.map((s, k) => { const q = k <= i ? quandEtape(c, s) : null; return `<li class="${k < i ? 'fait' : k === i ? 'encours' : ''}"${k === i ? ' aria-current="step"' : ''}><span class="frise__point">${k < i ? coche : ''}</span>${LIBELLE[s]}${q ? `<time>${heure(q)}</time>` : ''}</li>`; }).join('')}</ol>
      ${messages.join('')}
      <div class="commande-encours__corps">
        <div><h4>Articles</h4><ul class="recap" style="margin:0">${c.lignes.map(l => `<li><span>${l.quantite} × ${esc(l.nom)}</span><span class="prix">${dollars(l.prix * l.quantite)}</span></li>`).join('')}${c.reduction ? `<li><span>Réduction</span><span class="prix">−${dollars(c.reduction)}</span></li>` : ''}${c.reception === 'livraison' || c.livraison > 0 ? `<li><span>Livraison</span><span class="prix">${c.livraison ? dollars(c.livraison) : 'offerte'}</span></li>` : ''}<li><span>Total</span><span class="prix">${dollars(c.total)}</span></li></ul></div>
        <div><h4>Réception</h4><dl><dt>Mode</dt><dd>${reception(c)}</dd><dt>Personnage</dt><dd>${esc(c.nom)}</dd></dl>
          <h4 style="margin-top:18px">${D.facturation || c.facture ? 'Facture' : 'Paiement'}</h4><p style="margin:0;font-size:15px">${c.facture ? `n° ${num(c.facture.numero)}, ${etat === 'payee' ? 'payée' : 'à régler à la réception'}. Aussi déposée dans votre salon Discord.` : D.facturation ? 'Elle arrive dans votre salon quand l’équipe valide la commande.' : etat === 'paye' ? 'Payée.' : 'À régler à la réception, en jeu.'}</p></div>
      </div>
      <div class="commande-encours__actions">
        ${c.facture ? `<button type="button" class="btn btn--accent" data-facture="${c.facture.id}">Voir la facture</button>` : ''}
        ${boutonSalon()}
        <button type="button" class="btn btn--ligne"${c.statut === 'recue' ? ` data-annuler="${c.id}"` : ' disabled'}>Annuler la commande</button>
      </div>
      <p class="champ-aide" style="padding:0 24px 20px">Une commande s’annule ici tant que l’équipe ne l’a pas prise en charge ; ensuite, écrivez-lui dans votre salon.</p>
    </article>`;
  }

  function historique(liste) {
    return `<h2>Commandes passées</h2><ul class="historique">${liste.map(c => {
      const etat = etatCommande(c);
      return `<li><details><summary>
        <span><b>Commande n° ${esc(c.numero)}</b><small>${jour(c.creeLe)}</small></span>
        <small>${articlesTexte(nbArticles(c))} · ${reception(c)}</small>
        <span class="prix">${dollars(c.total)}</span>
        <span>${pastilleStatut(c.statut)} ${pastilleFacture(etat === 'annulee' ? null : etat)}</span>
        ${fleche('bas')}
        ${c.statut === 'annulee' ? `<p class="historique__motif"><b>${c.annuleeParClient ? 'Annulée par vous' : 'Annulée par l’équipe'}</b> ${aujourdhui(c.annuleeLe) ? 'aujourd’hui' : `le ${jour(c.annuleeLe)}`}${c.motif ? ` · ${esc(c.motif)}` : ''}${suiteArgent(c)}</p>` : ''}</summary>
        <div class="historique__detail">
          <ul>${c.lignes.map(l => `<li><span>${l.quantite} × ${esc(l.nom)}</span><span class="prix" style="font-size:15px">${dollars(l.prix * l.quantite)}</span></li>`).join('')}${c.reduction ? `<li><span>Réduction</span><span class="prix" style="font-size:15px">−${dollars(c.reduction)}</span></li>` : ''}${c.reception === 'livraison' || c.livraison > 0 ? `<li><span>Livraison</span><span class="prix" style="font-size:15px">${c.livraison ? dollars(c.livraison) : 'offerte'}</span></li>` : ''}</ul>
          <div class="boutons">${c.facture ? `<button type="button" class="btn btn--ligne btn--petit" data-facture="${c.facture.id}">Voir la facture</button>` : ''}${c.avoir ? `<button type="button" class="btn btn--ligne btn--petit" data-facture="${c.avoir.id}">Voir l’avoir</button>` : ''}<a class="btn btn--accent btn--petit" href="/boutique.html">Commander à nouveau</a></div>
        </div></details></li>`;
    }).join('')}</ul>`;
  }

  const commandeDe = f => D.commandes.find(c => c.id === Number(f.details?.commandeId));
  function factures() {
    if (!D.factures.length) return '';
    return `<h2 id="mes-factures">Mes factures</h2><ul class="factures">${D.factures.map(f => {
      const avoir = !!f.avoirDeId, c = commandeDe(f);
      return `<li>
        <span><b>${avoir ? 'Avoir' : 'Facture'} ${num(f.numero)}</b><small>${jour(f.date)} · ${avoir ? `rembourse la facture ${num(f.avoirDe || '')}` : `commande n° ${esc(c?.numero || '—')}`}</small></span>
        <span class="prix" style="font-size:17px">${dollars(f.total)}</span>
        ${pastilleFacture(etatFacture(f))}
        <button type="button" class="btn btn--ligne btn--petit" data-facture="${f.id}" aria-label="Voir ${avoir ? 'l’avoir' : 'la facture'} ${esc(f.numero)}">Voir</button></li>`;
    }).join('')}</ul>`;
  }

  function facture(id) {
    const f = D.factures.find(x => x.id === Number(id));
    if (!f) return;
    const avoir = !!f.avoirDeId, etat = etatFacture(f), c = commandeDe(f), d = f.details || {};
    const lignes = Array.isArray(d.articles) ? d.articles : [];
    const signe = n => (avoir ? -Math.abs(n) : n);
    $('#facture-titre').textContent = `${avoir ? 'Avoir' : 'Facture'} ${f.numero}`;
    const lien = (fid, texte, petit = true) => `<button type="button" class="btn btn--ligne${petit ? ' btn--petit' : ''}" data-facture="${fid}">${texte}</button>`;
    const etatHtml = avoir
      ? (etat === 'rembourse' ? `<p><b>Remboursé</b> le ${jour(f.majLe)}, en jeu, par l’équipe.</p>${pastilleFacture('rembourse')}`
        : `<p><b>À rembourser</b> : l’équipe vous rend ${dollars(Math.abs(f.total))} en jeu. Rien reçu ? Écrivez-lui dans votre salon Discord.</p>${pastilleFacture('arembourser')}`)
      : etat === 'annulee-avoir' ? `<p><b>Payée</b>, puis <b>annulée</b> avec la commande : l’avoir ${num(f.avoir)} la rembourse.</p>${lien(f.avoirId, 'Voir l’avoir')}`
      : etat === 'annulee' ? `<p><b>Annulée</b> avec la commande. Elle n’était pas réglée : rien à payer.</p>${pastilleFacture('annulee')}`
      : etat === 'payee' ? `<p><b>Payée</b> le ${jour(f.majLe)}.</p>${pastilleFacture('payee')}`
      : `<p><b>À régler à la réception</b>, en jeu, auprès de l’équipe.</p>${pastilleFacture('aregler')}`;
    $('#facture-corps').innerHTML = `<article class="facture-doc">
      <div class="facture-doc__tete"><div class="facture-doc__marque"><img src="/assets/logo-mini.png" alt="">${esc(socle.nomSite)}</div>
        <div class="facture-doc__numero"><b>${avoir ? 'Avoir' : 'Facture'} ${num(f.numero)}</b><span>du ${jour(f.date)} · ${avoir ? `annule la facture ${num(f.avoirDe || '')}` : `commande n° ${esc(c?.numero || '—')}`}</span></div></div>
      <div class="facture-doc__parties"><div><small>Client</small>${esc(c?.nom || '')}<br><span style="color:#5d6068">Discord : ${esc(identite?.pseudo || '')}</span></div>
        <div><small>${avoir ? 'Commande annulée' : 'Réception'}</small>${avoir ? `n° ${esc(c?.numero || '—')}` : d.reception === 'livraison' ? 'Livraison' : 'Retrait sur place'}</div></div>
      <table><thead><tr><th>Article</th><th class="n">Qté</th><th class="n">Prix</th><th class="n">Total</th></tr></thead>
        <tbody>${lignes.map(l => `<tr><td><span class="q-mobile">${Number(l.quantity)} × </span>${esc(l.name)}</td><td class="n">${Number(l.quantity)}</td><td class="n">${dollars(signe(l.unitPrice))}</td><td class="n">${dollars(signe(l.unitPrice * l.quantity))}</td></tr>`).join('')}${f.reduction ? `<tr><td>Réduction</td><td class="n"></td><td class="n"></td><td class="n">${dollars(-f.reduction)}</td></tr>` : ''}${d.reception === 'livraison' || f.livraison ? `<tr><td>Livraison</td><td class="n"></td><td class="n"></td><td class="n">${f.livraison ? dollars(f.livraison) : 'offerte'}</td></tr>` : ''}</tbody>
        <tfoot><tr><td colspan="3" class="total-libelle">${avoir ? 'Total remboursé' : 'Total'}</td><td class="n">${dollars(f.total)}</td></tr></tfoot></table>
      <div class="facture-doc__etat">${etatHtml}</div>
    </article>`;
    // la confirmation de lecture ne concerne qu'une facture à régler ou réglée, jamais un avoir ni une facture annulée
    $('#facture-pied').innerHTML = avoir ? lien(f.avoirDeId, `Voir la facture ${esc(f.avoirDe || '')}`, false)
      : etat.startsWith('annulee') ? ''
      : f.lue ? '<p class="champ-aide" style="margin:0 auto 0 0;align-self:center">Lecture confirmée.</p>'
      : `<button type="button" class="btn btn--ligne" data-lue="${f.id}">Confirmer la lecture</button>`;
    $('#facture-pied').hidden = !$('#facture-pied').innerHTML;
    // déjà ouverte (avoir → facture) : le bouton cliqué vient d'être redessiné, le focus revient en tête de la fenêtre
    if (!$('#fenetre-facture').open) $('#fenetre-facture').showModal(); else $('#fenetre-facture [data-fermer]').focus();
  }

  function rendre() {
    const contenu = $('#contenu');
    contenu.removeAttribute('aria-busy');
    if (!identite) {
      const lien = `/api/discord/connecter?next=${encodeURIComponent('/mes-commandes.html')}`;
      contenu.innerHTML = `${tete()}<div class="connexion-requise"><h2 style="margin:0 0 8px;font-size:24px">Retrouvez vos commandes</h2>
        <p>Connectez-vous avec le compte Discord qui a passé la commande : vous verrez où elle en est et vos factures.</p>
        <a class="btn btn--grand bouton-discord" data-hors-jeu href="${esc(lien)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>Se connecter avec Discord</a>
        <p class="champ-aide seulement-en-jeu">La connexion Discord ne fonctionne pas dans l’ordinateur du jeu : ouvrez ce site dans un navigateur.</p></div>`;
      return;
    }
    const enCours = D.commandes.filter(c => ['recue', 'preparation', 'prete'].includes(c.statut));
    const passees = D.commandes.filter(c => !enCours.includes(c));
    const bandeau = annonce ? `<div class="mc-annonce" role="status" tabindex="-1"><p><b>Commande n° ${esc(annonce)} annulée.</b> L’équipe en est prévenue dans votre salon Discord.</p><a class="btn btn--accent btn--petit" href="/boutique.html">Commander à nouveau</a></div>` : '';
    contenu.innerHTML = tete() + (!D.commandes.length
      ? '<div class="mc-vide"><p>Vous n’avez encore passé aucune commande avec ce compte Discord.</p><a class="btn btn--accent" href="/boutique.html">Voir la boutique</a></div>'
      : bandeau + (enCours.length ? `<h2>En cours</h2>${enCours.map(encours).join('')}` : '') + (passees.length ? historique(passees) : '') + factures());
  }

  async function charger() {
    try { identite = (await socle.api('/api/discord/moi')).discord; } catch { identite = null; }
    if (identite) {
      try { D = await socle.api('/api/boutique/moi'); }
      catch (e) { if (e.status === 401) identite = null; else { $('#contenu').innerHTML = `${tete()}<div class="mc-vide"><p>Vos commandes n’ont pas pu être chargées. Rechargez la page dans un instant.</p></div>`; return; } }
    }
    rendre();
  }

  document.addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    const d = t.dataset;
    if ('deconnecter' in d) { await socle.api('/api/discord/oublier', { method: 'POST' }).catch(() => {}); identite = null; annonce = null; rendre(); }
    else if (d.annuler) {
      aAnnuler = D.commandes.find(c => c.id === Number(d.annuler));
      $('#annuler-titre').textContent = `Annuler la commande n° ${aAnnuler.numero} ?`;
      $('#annuler-erreur').hidden = true;
      $('#fenetre-annuler').showModal();
    } else if ('confirmerAnnulation' in d) {
      t.disabled = true;
      try {
        await socle.api(`/api/boutique/moi/commandes/${aAnnuler.id}/annuler`, { method: 'POST' });
        $('#fenetre-annuler').close();
        annonce = aAnnuler.numero;
        await charger();
        $('.mc-annonce')?.focus();
      } catch (err) { $('#annuler-erreur').textContent = err.message; $('#annuler-erreur').hidden = false; await charger(); }
      finally { t.disabled = false; }
    } else if (d.facture) facture(d.facture);
    else if (d.lue) {
      try { await socle.api(`/api/boutique/moi/factures/${d.lue}/lue`, { method: 'POST' }); D.factures.find(f => f.id === Number(d.lue)).lue = true; facture(d.lue); }
      catch (err) { $('#facture-pied').insertAdjacentHTML('afterbegin', `<p class="avis-etat" role="alert" style="margin:0 auto 0 0">${esc(err.message)}</p>`); }
    } else if ('fermer' in d) t.closest('dialog').close();
  });
  // Échap : preventDefault, sinon le SDK du jeu ferme aussi la tablette (guide FBFA, B5) ; clic sur le fond : fermer
  document.querySelectorAll('dialog').forEach(dlg => {
    // focus rendu à l'élément ouvrant à la fermeture ; rendre() redessine les boutons, d'où le repli par leur data-*
    const ouvrir = dlg.showModal.bind(dlg);
    dlg.showModal = () => {
      const o = document.activeElement, [cle, val] = Object.entries(o?.dataset || {})[0] || [];
      dlg._origine = { o, sel: o?.id ? `#${o.id}` : cle ? `[data-${cle.replace(/[A-Z]/g, m => '-' + m.toLowerCase())}="${val}"]` : null };
      ouvrir();
    };
    dlg.addEventListener('close', () => {
      const { o, sel } = dlg._origine || {};
      (o?.isConnected ? o : sel && document.querySelector(sel))?.focus();
    });
    dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); dlg.close(); } });
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  });

  // retour de Discord : ?discord=ok|erreur ; l'adresse redevient propre
  if (new URLSearchParams(location.search).has('discord')) history.replaceState(null, '', location.pathname);
  charger();
})();
