/* VITRINE (module « demandes ») — fenêtre d'envoi d'une demande, ouverte par tout bouton [data-ouvrir-demande="contact|devis|annonce"]. Depuis une annonce
   (« Nous contacter »), la fenêtre cite l'annonce : numéro, titre et photo lus sur le bouton.
   Envoyer exige une connexion Discord (vérification légère du socle, /api/discord/…) : sans elle, la fenêtre propose de se
   connecter ; au retour de Discord (?discord=ok&demande=<type>), elle se rouvre d'elle-même sur le formulaire. Un devis choisit
   un service de la vitrine (module « vitrine ») ; sans eux, le service se saisit en texte. Tout texte arrive par textContent. */
(() => {
  const ouvrants = document.querySelectorAll('[data-ouvrir-demande]');
  if (!ouvrants.length) return;
  const el = (tag, classe, texte) => { const n = document.createElement(tag); if (classe) n.className = classe; if (texte !== undefined) n.textContent = texte; return n; };
  const champ = (id, libelle, controle, facultatif) => {
    const d = el('div', 'champ'); const l = el('label', '', libelle); l.htmlFor = id;
    if (facultatif) l.append(' ', el('small', '', 'facultatif'));
    controle.id = id; d.append(l, controle); return d;
  };
  const croix = () => { const b = el('button', 'fenetre-depot__fermer'); b.type = 'button'; b.setAttribute('aria-label', 'Fermer');   // croix dessinée, jamais le caractère ✕
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'; return b; };
  const saisie = (type = 'text', max = 200, auto) => { const i = el('input'); i.type = type; i.maxLength = max; if (auto) i.autocomplete = auto; return i; };

  const params = new URLSearchParams(location.search);
  const typeRetour = ['devis', 'contact', 'annonce'].includes(params.get('demande')) ? params.get('demande') : null, retour = typeRetour ? params.get('discord') : null, serviceRetour = params.get('service');   // le marqueur « demande » distingue ce retour de celui des avis
  if (retour) {   // l'adresse redevient propre ; la fenêtre se rouvre plus bas
    params.delete('discord'); params.delete('demande'); params.delete('service');
    history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : '') + location.hash);
  }

  const dialogue = el('dialog', 'fiche-service fenetre-depot fenetre-demande');
  dialogue.setAttribute('aria-labelledby', 'demande-titre');
  const titre = el('h3'); titre.id = 'demande-titre';
  const fermerX = croix(); const tete = el('div', 'fenetre-depot__tete'); tete.append(titre, fermerX);

  // étape 1 : connexion Discord
  const bloc = el('div', 'fenetre-depot__etape'); const blocCorps = el('div', 'fenetre-depot__corps avis-bloc avis-bloc--connexion'); const blocPied = el('div', 'fenetre-depot__pied');
  const lien = el('a', 'btn btn--accent', 'Se connecter avec Discord');
  lien.setAttribute('data-hors-jeu', '');
  const erreurDiscord = el('p', 'avis-etat', 'La connexion avec Discord a échoué. Réessayez.'); erreurDiscord.setAttribute('role', 'alert'); erreurDiscord.hidden = retour !== 'erreur';
  blocPied.append(lien); bloc.append(blocCorps, blocPied);
  blocCorps.append(el('p', '', 'Pour nous écrire, connectez-vous avec Discord : nous gardons votre identifiant et votre pseudo Discord avec votre demande, et l’équipe vous répond dans un salon dédié. Ils ne sont jamais affichés publiquement.'), el('p', 'champ-aide seulement-en-jeu', 'La connexion Discord ne fonctionne pas dans l’ordinateur du jeu : ouvrez ce site dans un navigateur pour l’envoyer.'), erreurDiscord);

  // étape 2 : formulaire
  const form = el('form', 'fenetre-depot__etape'); form.noValidate = true; form.hidden = true;
  const formCorps = el('div', 'fenetre-depot__corps avis-form'); const formPied = el('div', 'fenetre-depot__pied');
  const qui = el('p', 'avis-etat'); const pseudo = el('strong');
  const changer = el('button', 'lien', 'Se déconnecter'); changer.type = 'button';
  qui.append('Connecté en tant que ', pseudo, '. ', changer);
  const citee = el('div', 'an-citee'), citeePhoto = el('img'), citeeTitre = el('strong'), citeePrix = el('span'), citeeTexte = el('div');
  citeePhoto.alt = ''; citeeTexte.append(citeeTitre, citeePrix); citee.append(citeePhoto, citeeTexte);
  const nom = saisie('text', 100, 'name'); nom.required = true;
  const entreprise = saisie('text', 100, 'organization');
  const blocDevis = el('div', 'avis-form'); blocDevis.hidden = true;
  const dateSouhaitee = saisie('text', 10);   // champDateFr (champs-date.js) en fait un champ jj/mm/aaaa avec calendrier ; .value reste AAAA-MM-JJ
  const budget = saisie('text', 60);
  const zoneService = el('div', 'champ');   // select si la vitrine a des services, sinon texte libre
  let service = saisie('text', 120);
  const message = el('textarea'); message.maxLength = 2000; message.rows = 5; message.required = true;
  const erreur = el('p', 'avis-etat'); erreur.setAttribute('role', 'alert'); erreur.hidden = true;
  const envoyer = el('button', 'btn btn--accent', 'Envoyer ma demande'); envoyer.type = 'submit';
  formPied.append(envoyer);
  const libelleService = el('label', '', 'Service souhaité'); libelleService.htmlFor = 'dm-service'; service.id = 'dm-service';
  zoneService.append(libelleService, service);
  blocDevis.append(zoneService, champ('dm-date', 'Date souhaitée', dateSouhaitee, true), champ('dm-budget', 'Budget', budget, true));
  if (typeof champDateFr === 'function') champDateFr(dateSouhaitee);
  const blocEntreprise = champ('dm-entreprise', 'Entreprise', entreprise, true);
  formCorps.append(citee, qui, champ('dm-nom', 'Nom', nom), blocEntreprise, blocDevis, champ('dm-message', 'Votre message', message), erreur);
  form.append(formCorps, formPied);

  // étape 3 : merci
  const merci = el('div', 'fenetre-depot__etape'); merci.hidden = true; const merciCorps = el('div', 'fenetre-depot__corps avis-bloc');
  const msgMerci = el('p', '', 'Merci ! Votre demande est enregistrée : l’équipe vous répond sur Discord.'); msgMerci.setAttribute('role', 'status'); msgMerci.tabIndex = -1;   // reçoit le focus à l'envoi : la croix reste la sortie
  merciCorps.append(msgMerci); merci.append(merciCorps);

  dialogue.append(tete, bloc, form, merci);
  document.body.append(dialogue);

  // services de la vitrine : un select quand il y en a (module « vitrine » allumé), sinon le champ texte reste
  let servicesCharges = false;
  async function chargerServices() {
    if (servicesCharges) return;
    servicesCharges = true;
    try {
      const { services } = await (await fetch('/api/services/public')).json();
      if (!services?.length) return;
      const s = el('select');
      s.append(new Option('Je ne sais pas encore', ''), ...services.map(x => new Option(x.nom, x.nom)));
      s.id = 'dm-service'; service.replaceWith(s); service = s;
      if (typeof ameliorerSelect === 'function') ameliorerSelect(s);
    } catch { /* module « vitrine » éteint : le champ texte suffit */ }
  }

  let type = 'contact', declencheur = null, annonce = '';
  const afficher = discord => {
    bloc.hidden = !!discord || !merci.hidden; form.hidden = !discord || !merci.hidden;
    if (discord) { pseudo.textContent = discord.pseudo; if (!nom.value) nom.value = discord.pseudo; }
  };
  // prestation : service déjà choisi (fiche d'un service, vitrine.js) ; il suit l'aller-retour par Discord
  async function ouvrir(depuis, t, prestation) {
    declencheur = depuis || declencheur; type = ['devis', 'annonce'].includes(t) ? t : 'contact';
    titre.textContent = { devis: 'Demander un devis', annonce: 'Nous contacter', contact: 'Nous écrire' }[type];
    const source = type === 'annonce' ? document.querySelector('[data-ouvrir-demande="annonce"]') : null;
    annonce = source?.dataset.annonce || ''; citee.hidden = !source; blocEntreprise.hidden = !!source;
    message.placeholder = source ? 'Une question, une offre…' : '';
    if (source) {
      citeeTitre.textContent = source.dataset.titre; citeePhoto.hidden = !source.dataset.photo;
      if (source.dataset.photo) citeePhoto.src = source.dataset.photo;
      citeePrix.textContent = [...document.querySelectorAll('.an-cote .an-prix dd')].map(x => x.textContent).join(' ou ');
    }
    blocDevis.hidden = type !== 'devis';
    // l'id de la page suit quel que soit le type : « Demander un devis » depuis une annonce y revient
    const id = annonce || new URLSearchParams(location.search).get('id');
    // ' ( ) ! * encodés aussi : l'adresse de retour du serveur les refuse tels quels
    const encoder = v => encodeURIComponent(v).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16)}`);
    lien.href = `/api/discord/connecter?next=${encodeURIComponent(`${location.pathname}?demande=${type}${id ? `&id=${encoder(id)}` : ''}${prestation ? `&service=${encoder(prestation)}` : ''}`)}`;
    merci.hidden = true; erreur.hidden = true;
    if (type === 'devis') { await chargerServices(); if (prestation) service.value = prestation; }
    try { afficher((await (await fetch('/api/discord/moi', { credentials: 'same-origin' })).json()).discord); } catch { afficher(null); }
    if (!dialogue.open) dialogue.showModal();
    (form.hidden ? lien : nom).focus();
  }
  ouvrants.forEach(b => b.addEventListener('click', e => { if (b.tagName === 'A') e.preventDefault(); ouvrir(b, b.dataset.ouvrirDemande, b.dataset.prestation); }));   // lien du menu : la fenêtre s'ouvre sans quitter la page
  const bouton = retour && document.querySelector(`[data-ouvrir-demande="${typeRetour}"]`);
  if (retour && (bouton || typeRetour !== 'annonce')) ouvrir(bouton || ouvrants[0], typeRetour, serviceRetour);   // annonce réservée entre-temps : plus de bouton, rien à rouvrir
  dialogue.addEventListener('click', e => { if (e.target === dialogue) dialogue.close(); });   // clic sur le fond
  dialogue.addEventListener('close', () => declencheur?.focus());
  dialogue.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); dialogue.close(); } });   // preventDefault : sinon le SDK du jeu ferme aussi la tablette (guide FBFA, B5)
  fermerX.addEventListener('click', () => dialogue.close());
  changer.addEventListener('click', async () => {
    await fetch('/api/discord/oublier', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    afficher(null); lien.focus();   // la fenêtre revient à la connexion (en dev, reconnecter reconnecte aussitôt)
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    erreur.hidden = true;
    const dire = (t, cible) => { erreur.textContent = t; erreur.hidden = false; cible ? cible.focus() : erreur.scrollIntoView({ block: 'nearest' }); };
    if (!nom.value.trim()) return dire('Indiquez votre nom.', nom);
    if (!message.value.trim()) return dire('Écrivez votre message avant de l’envoyer.', message);
    envoyer.disabled = true;
    try {
      const r = await fetch('/api/demandes', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        type, annonceId: annonce ? Number(annonce) : undefined, nom: nom.value.trim(), entrepriseNom: entreprise.value.trim(), prestation: service.value.trim(), dateSouhaitee: dateSouhaitee.value.trim(), budget: budget.value.trim(), message: message.value.trim() }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'L’envoi a échoué. Réessayez dans un instant.');
      form.hidden = true; merci.hidden = false; message.value = ''; msgMerci.focus();
    } catch (err) { dire(err.message); }
    finally { envoyer.disabled = false; }
  });
})();
