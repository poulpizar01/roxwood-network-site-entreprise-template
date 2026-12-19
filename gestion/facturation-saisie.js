/* GESTION — saisie d'une facture ou d'un devis (tiroir de la page Facturation) : client (liste des clients connus, nom seul ou
   compte Discord), un seul champ de recherche pour les articles, lignes compactes, validité d'un devis en un clic, total au pied.
   Chargé avant facturation.js, dont il lit FACTURE_COURANTE, CREATION et CATALOGUE. Serveur : entreprise/routes/compta.ts. */

let ND_CLIENT = null;       // { nom, pseudo, ref?, discordId?, garde? } ; null : pas encore choisi
let ND_CONNUS = [];         // clients connus : commandes, demandes, devis et factures saisis
let ND_VALIDITE = "0";      // "0" sans limite, "7", "15", "30" jours, ou "autre" (date choisie)
let ND_DETAIL = false;      // n° et date d'un devis affichés (« modifier »)
let ND_DEVIS = false;

const nd = id => document.getElementById(id);
const ndIco = nom => `<svg class="ico" aria-hidden="true"><use href="#ico-${nom}"></use></svg>`;
const ndModifie = () => nd("modale-facture-form").setAttribute("data-saisie", "");
const ndSansAccents = t => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const ndKg = grammes => (grammes / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 3 });
// poids saisi en kg -> grammes ; null : vide ; NaN : illisible
function ndGrammes(texte) {
  const t = texte.trim();
  if (!t) return null;
  if (!/^\d*(?:[,.]\d{1,3})?$/.test(t)) return NaN;
  const g = Math.round(Number(t.replace(",", ".")) * 1000);
  return g > 0 && g <= 1_000_000_000 ? g : NaN;
}

// liste proposée sous un champ de recherche : flèches, Entrée, Échap ; `options(texte)` -> [{ html, classe?, choisir }]
function ndListe(input, ul, options) {
  let entrees = [], actif = 0;
  const ouvrir = oui => { ul.classList.toggle("cache", !oui); input.setAttribute("aria-expanded", String(oui)); if (!oui) input.removeAttribute("aria-activedescendant"); };
  const marquer = () => ul.querySelectorAll("li").forEach((li, i) => {
    li.classList.toggle("actif", i === actif); li.setAttribute("aria-selected", String(i === actif));
    if (i === actif) { input.setAttribute("aria-activedescendant", li.id); li.scrollIntoView({ block: "nearest" }); }
  });
  const dessiner = () => {
    entrees = options(input.value.trim()); actif = 0;
    ul.innerHTML = entrees.map((e, i) => `<li role="option" id="${ul.id}-${i}" class="${e.classe || ""}" data-i="${i}">${e.html}</li>`).join("");
    ouvrir(!!entrees.length); marquer();
  };
  input.addEventListener("input", dessiner);
  input.addEventListener("focus", dessiner);
  input.addEventListener("click", () => { if (ul.classList.contains("cache")) dessiner(); });
  input.addEventListener("blur", () => ouvrir(false));
  input.addEventListener("keydown", e => {
    const ouverte = !ul.classList.contains("cache");
    if (e.key === "Enter") { e.preventDefault(); if (ouverte && entrees[actif]) { ouvrir(false); entrees[actif].choisir(); } }
    else if (e.key === "Escape" && ouverte) { e.preventDefault(); e.stopPropagation(); ouvrir(false); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!ouverte) return dessiner();
      actif = (actif + (e.key === "ArrowDown" ? 1 : -1) + entrees.length) % entrees.length; marquer();
    }
  });
  ul.addEventListener("mousedown", e => e.preventDefault());   // le champ garde le focus
  ul.addEventListener("click", e => { const li = e.target.closest("[data-i]"); if (li) { ouvrir(false); entrees[Number(li.dataset.i)].choisir(); } });
}

// ---- client ----
function ndChoisirClient(client) {
  ND_CLIENT = client;
  ndModifie();
  dessinerClient();
  if (!FACTURE_COURANTE) dessinerPiedFacture(null, true, false);   // « demander l'accord » n'a de sens qu'avec un compte Discord
  else majSaisie();
}
function dessinerClient() {
  const zone = nd("nd-client"), c = ND_CLIENT, demande = CREATION.demande;
  if (c) {
    const relie = !!(c.pseudo || c.ref || c.discordId);
    const salon = relie || !!demande || !!FACTURE_COURANTE?.salonDiscord;
    zone.innerHTML = `<div class="nd-client"><span class="nd-avatar" aria-hidden="true">${echapper(initiales(c.nom || "?"))}</span>
      <p><b>${echapper(c.nom) || "Client inconnu"}</b>${c.pseudo ? `@${echapper(c.pseudo)}` : demande ? `Demande de ${echapper(demande.nom)}` : "Sans compte Discord"}</p>
      <button type="button" class="btn btn-fantome btn-petit" data-nd-changer>Changer</button></div>
      <p class="nd-meta">${salon ? (ND_DEVIS ? "L’accord sera demandé dans son salon Discord." : "La facture pourra lui être envoyée dans son salon Discord.") : ND_DEVIS ? "Sans compte Discord : remettez-lui le devis en jeu." : "Sans compte Discord : remettez-lui la facture en jeu."}</p>`;
    return;
  }
  zone.innerHTML = `<div class="nd-recherche">${ndIco("search")}
      <input type="text" id="nd-client-recherche" role="combobox" aria-expanded="false" aria-controls="nd-client-liste" aria-autocomplete="list" autocomplete="off" maxlength="200" placeholder="Nom du client ou pseudo Discord" aria-label="Client">
      <ul class="nd-liste cache" id="nd-client-liste" role="listbox" aria-label="Clients proposés"></ul></div>
    <div class="nd-nouveau cache" id="nd-nouveau">
      <div class="champ"><label for="nd-nouveau-id">Identifiant Discord</label><input type="text" id="nd-nouveau-id" inputmode="numeric" maxlength="22" autocomplete="off" placeholder="ex. 123456789012345678"></div>
      <div class="champ"><label for="nd-nouveau-nom">Nom sur le document <small>facultatif</small></label><input type="text" id="nd-nouveau-nom" maxlength="200" autocomplete="off"></div>
      <p class="champ-erreur cache" id="nd-nouveau-erreur" role="alert"></p>
      <button type="button" class="btn btn-fantome btn-petit" data-nd-verifier>Vérifier et choisir</button>
    </div>`;
  ndListe(nd("nd-client-recherche"), nd("nd-client-liste"), texte => {
    const q = ndSansAccents(texte);
    const trouves = ND_CONNUS.filter(k => !q || ndSansAccents(`${k.nom} ${k.pseudo}`).includes(q)).slice(0, 6).map(k => ({
      html: `<span>${echapper(k.nom || k.pseudo)}</span><small>@${echapper(k.pseudo)}</small>`,
      choisir: () => ndChoisirClient({ nom: k.nom || k.pseudo, pseudo: k.pseudo, ref: k.ref }),
    }));
    if (texte) trouves.push({ classe: "libre", html: `${ndIco("plus")} Utiliser « ${echapper(texte)} » sans compte Discord`, choisir: () => ndChoisirClient({ nom: texte, pseudo: null }) });
    trouves.push({ classe: "libre", html: `${ndIco("plus")} Nouveau client Discord`, choisir: () => {
      nd("nd-nouveau").classList.remove("cache");
      nd("nd-nouveau-nom").value = texte;
      nd("nd-nouveau-id").focus();
    } });
    return trouves;
  });
}
async function ndVerifierClient() {
  const erreur = nd("nd-nouveau-erreur"), id = nd("nd-nouveau-id").value.trim();
  erreur.classList.add("cache");
  try {
    const { pseudo } = await socle.api("/api/compta/clients/verifier", { method: "POST", body: { discordId: id } });
    ndChoisirClient({ nom: nd("nd-nouveau-nom").value.trim() || pseudo, pseudo, discordId: id });
  } catch (e) { erreur.textContent = e.message; erreur.classList.remove("cache"); }
}
nd("nd-client").addEventListener("click", e => {
  if (e.target.closest("[data-nd-changer]")) { ND_CLIENT = null; ndModifie(); dessinerClient(); if (!FACTURE_COURANTE) dessinerPiedFacture(null, true, false); nd("nd-client-recherche").focus(); }
  if (e.target.closest("[data-nd-verifier]")) ndVerifierClient();
});
nd("nd-client").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.closest("#nd-nouveau") && e.target.tagName === "INPUT") { e.preventDefault(); ndVerifierClient(); } });

// ---- articles ----
function ndLigne(a) {
  const li = document.createElement("li");
  li.className = "nd-ligne";
  const cat = CATALOGUE.find(c => c.id === a.articleId);
  if (a.articleId) li.dataset.article = a.articleId;
  const prix = Number(a.unitPrice) || 0;
  const origine = !a.articleId ? "ligne libre" : cat && cat.prix !== prix ? `${formaterArgentStats(cat.prix)} au catalogue` : "catalogue";
  const nom = a.name || "";
  li.innerHTML = `<span class="nd-nom">${a.articleId ? `<b>${echapper(nom)}</b>` : `<input type="text" class="nd-libre" maxlength="200" autocomplete="off" value="${echapper(nom)}" placeholder="Description" aria-label="Description de l’article">`}<small>${origine}</small></span>
    <label><i>Quantité</i><input type="number" class="nd-qte" min="1" max="9999" step="1" value="${a.quantity > 0 ? Number(a.quantity) : 1}" aria-label="Quantité"></label>
    <label><i>Prix unitaire</i><span class="champ-dollar"><input type="number" class="nd-prix" min="0" step="1" value="${prix}" aria-label="Prix unitaire"></span></label>
    ${ND_DEVIS ? `<label><i>Poids</i><span class="champ-kg"><input type="text" inputmode="decimal" class="nd-poids" maxlength="14" autocomplete="off" value="${a.weightGrams > 0 ? String(a.weightGrams / 1000).replace(".", ",") : ""}" placeholder="—" aria-label="Poids en kilos"></span></label>` : ""}
    <button type="button" class="nd-retirer" aria-label="Retirer ${echapper(nom) || "cet article"}">${ndIco("trash")}</button>`;
  return li;
}
function ndRemplirLignes(articles) {
  const ul = nd("nd-lignes");
  ul.innerHTML = `<li class="nd-tete" aria-hidden="true"><span>Article</span><span>Qté</span><span>Prix</span>${ND_DEVIS ? "<span>Poids</span>" : ""}<span></span></li>`;
  ul.classList.toggle("nd-lignes--sans-poids", !ND_DEVIS);
  (Array.isArray(articles) ? articles : []).forEach(a => ul.appendChild(ndLigne(a)));
}
function ndAjouter(a) {
  const li = ndLigne(a);
  nd("nd-lignes").appendChild(li);
  nd("nd-article").value = "";
  ndModifie();
  majSaisie();
  const qte = li.querySelector(".nd-qte");
  qte.focus(); qte.select();
}
ndListe(nd("nd-article"), nd("nd-article-liste"), texte => {
  const q = ndSansAccents(texte);
  const trouves = CATALOGUE.filter(a => !q || ndSansAccents(a.nom).includes(q)).slice(0, 8).map(a => ({
    html: `<span>${echapper(a.nom)}</span><small>${formaterArgentStats(a.prix)} · ${a.poidsGrammes > 0 ? `${ndKg(a.poidsGrammes)}\u00a0kg` : "prestation"}</small>`,
    choisir: () => ndAjouter({ articleId: a.id, name: a.nom, unitPrice: a.prix, weightGrams: a.poidsGrammes, quantity: 1 }),
  }));
  if (texte) trouves.push({ classe: "libre", html: `${ndIco("plus")} Ajouter « ${echapper(texte)} » comme ligne libre`, choisir: () => ndAjouter({ name: texte, unitPrice: 0, quantity: 1 }) });
  return trouves;
});
nd("nd-lignes").addEventListener("click", e => {
  const b = e.target.closest(".nd-retirer");
  if (!b) return;
  b.closest(".nd-ligne").remove();
  ndModifie(); majSaisie();
  nd("nd-article").focus({ preventScroll: true });
});
nd("nd-lignes").addEventListener("input", () => majSaisie());
// Entrée dans une ligne : retour à la recherche (jamais l'envoi du formulaire)
nd("facture-saisie").addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.matches("#nd-lignes input, .nd-supplement input")) { e.preventDefault(); nd("nd-article").focus(); }
});

const ndArticles = () => [...document.querySelectorAll("#nd-lignes .nd-ligne")].map(li => ({
  name: (li.querySelector(".nd-libre")?.value ?? li.querySelector(".nd-nom b")?.textContent ?? "").trim(),
  quantity: Math.round(Number(li.querySelector(".nd-qte").value)),
  unitPrice: Math.round(Number(li.querySelector(".nd-prix").value)) || 0,
  ...(li.dataset.article ? { articleId: Number(li.dataset.article) } : {}),
  ...(ND_DEVIS ? { weightGrams: ndGrammes(li.querySelector(".nd-poids").value) } : {}),
}));
const articlesFactureValides = () => ndArticles().filter(a => Number.isInteger(a.quantity) && a.quantity > 0);

// ---- livraison et réduction : repliées tant qu'on n'en a pas ----
function ndSupplement(sorte, visible) {
  nd(`nd-bloc-${sorte}`).classList.toggle("cache", !visible);
  document.querySelector(`[data-nd-avec="${sorte}"]`).classList.toggle("cache", visible);
}
document.querySelector(".nd-ajouts").addEventListener("click", e => {
  const b = e.target.closest("[data-nd-avec]");
  if (!b) return;
  ndSupplement(b.dataset.ndAvec, true);
  const champ = nd(`facture-${b.dataset.ndAvec}`);
  champ.focus(); champ.select();
});
document.querySelectorAll("[data-nd-sans]").forEach(b => b.addEventListener("click", () => {
  nd(`facture-${b.dataset.ndSans}`).value = 0;
  ndSupplement(b.dataset.ndSans, false);
  ndModifie(); majSaisie();
}));
["facture-livraison", "facture-reduction"].forEach(id => nd(id).addEventListener("input", () => majSaisie()));

// ---- validité, n° et dates ----
function ndPlusJours(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function ndValidite() {
  const autre = ND_VALIDITE === "autre", detail = !ND_DEVIS || ND_DETAIL;
  nd("nd-validite").classList.toggle("cache", !ND_DEVIS);
  document.querySelectorAll("[data-nd-jours]").forEach(b => { const actif = b.dataset.ndJours === ND_VALIDITE; b.classList.toggle("actif", actif); b.setAttribute("aria-checked", String(actif)); });
  nd("nd-champ-date").classList.toggle("cache", !detail);
  nd("nd-champ-numero").classList.toggle("cache", !detail);
  nd("nd-champ-echeance").classList.toggle("cache", ND_DEVIS && !autre);
  nd("nd-dates").classList.toggle("cache", !detail && !autre);
  const meta = nd("nd-meta"), date = nd("facture-date").value;
  meta.classList.toggle("cache", !ND_DEVIS);
  if (!ND_DEVIS) return;
  const fin = autre ? "" : ND_VALIDITE === "0" ? "Sans date limite." : date ? `Jusqu’au ${formaterJourFr(ndPlusJours(date, Number(ND_VALIDITE)))}.` : "";
  meta.innerHTML = `${fin}${detail ? "" : ` Numéro attribué à l’enregistrement, daté du jour · <button type="button" class="nd-lien" data-nd-detail>modifier</button>`}`;
}
nd("nd-validite").addEventListener("click", e => {
  const b = e.target.closest("[data-nd-jours]");
  if (!b) return;
  ND_VALIDITE = b.dataset.ndJours;
  ndModifie(); ndValidite();
  if (ND_VALIDITE === "autre") nd("facture-echeance").focus();
});
nd("nd-meta").addEventListener("click", e => { if (e.target.closest("[data-nd-detail]")) { ND_DETAIL = true; ndValidite(); nd("facture-date").focus(); } });
nd("facture-date").addEventListener("date-choisie", () => ndValidite());
nd("facture-date").addEventListener("change", () => ndValidite());

// ---- total ----
function majSaisie() {
  const articles = articlesFactureValides();
  const sousTotal = articles.reduce((s, a) => s + a.quantity * a.unitPrice, 0);
  const livraison = Math.round(Number(nd("facture-livraison").value)) || 0, pc = Number(nd("facture-reduction").value) || 0;
  const reduction = Math.round(sousTotal * pc / 100);
  nd("nd-reduction-montant").textContent = reduction ? `−${formaterArgentStats(reduction)}` : "";
  const total = nd("nd-total-montant");
  if (total) {
    total.textContent = formaterArgentStats(sousTotal + livraison - reduction);
    const pesees = articles.filter(a => a.weightGrams > 0), poids = pesees.reduce((s, a) => s + a.weightGrams * a.quantity, 0);
    nd("nd-total-detail").textContent = [`${articles.length} article${articles.length > 1 ? "s" : ""}`,
      poids ? `${ndKg(poids)}\u00a0kg${pesees.length < articles.length ? " au moins" : ""}` : "",
      reduction ? "réduction comprise" : "", livraison ? "livraison comprise" : ""].filter(Boolean).join(" · ");
  }
  dessinerCommission();
}

// ---- ouverture et envoi ----
function ouvrirSaisie(f, creation) {
  const modele = creation.modele, source = f || modele, demande = creation.demande;
  ND_DEVIS = f ? estDevis(f) : creation.nature === "devis";
  ND_DETAIL = !!f;
  ND_VALIDITE = f?.dateEcheance ? "autre" : "0";
  ND_CLIENT = f ? { nom: f.clientNom, pseudo: f.clientDiscord, garde: true }
    : modele ? { nom: modele.clientNom, pseudo: modele.clientDiscord, ref: modele.clientDiscord ? `f${modele.id}` : undefined }
    : demande ? { nom: demande.entrepriseNom || demande.nom, pseudo: null } : null;
  nd("nd-t-fin").textContent = ND_DEVIS ? "Validité" : "Facture";
  nd("nd-champ-date").querySelector("label").textContent = ND_DEVIS ? "Date du devis" : "Date de la facture";
  nd("nd-champ-echeance").querySelector("label").innerHTML = ND_DEVIS ? "Valable jusqu’au" : "Date d’échéance <small>facultatif</small>";
  nd("nd-champ-numero").querySelector("label").innerHTML = `N° de ${ND_DEVIS ? "devis" : "facture"} <small>facultatif</small>`;
  nd("facture-numero").value = f?.numeroFacture || "";
  nd("facture-date").value = jourParisISOFacture(f ? new Date(f.dateFacture) : new Date());
  nd("facture-echeance").value = f?.dateEcheance ? f.dateEcheance.slice(0, 10) : "";
  nd("facture-livraison").value = source?.livraison || 0;
  // la réduction est gardée en montant : son pourcentage se retrouve depuis le sous-total
  nd("facture-reduction").value = source?.sousTotal ? Math.round(source.reduction / source.sousTotal * 100) : 0;
  ndSupplement("livraison", Number(nd("facture-livraison").value) > 0);
  ndSupplement("reduction", Number(nd("facture-reduction").value) > 0);
  nd("nd-article").value = "";
  dessinerClient();
  ndRemplirLignes(source?.details?.articles);
  ndValidite();
  socle.api("/api/compta/clients").then(r => { ND_CONNUS = r.clients; }).catch(() => { ND_CONNUS = []; });
}
const accordDirect = () => !!(ND_CLIENT?.ref || ND_CLIENT?.discordId || CREATION.demande);

// corps envoyé au serveur ; null : il manque quelque chose (dit à l'écran)
function corpsSaisie() {
  const refuser = (texte, champ) => { gestion.message("zone-message-modale-facture", texte); champ?.focus(); return null; };
  const date = nd("facture-date").value;
  if (!date) {
    ND_DETAIL = true; ndValidite();
    nd("erreur-facture-date").classList.remove("cache");
    nd("facture-date").focus();
    return null;
  }
  const saisi = nd("nd-client-recherche")?.value.trim();
  const client = ND_CLIENT || (saisi ? { nom: saisi, pseudo: null } : null);
  if (!client) return refuser("Indiquez le client : choisissez-le dans la liste ou tapez son nom.", nd("nd-client-recherche"));
  const articles = ndArticles().filter(a => a.quantity > 0);
  if (articles.some(a => Number.isNaN(a.weightGrams))) return refuser("Indiquez les poids en kg, au gramme près (par exemple 0,75), ou laissez la case vide.");
  if (!articles.length && !(Number(nd("facture-livraison").value) > 0)) return refuser("Ajoutez au moins un article avec le champ de recherche.", nd("nd-article"));
  if (ND_DEVIS && ND_VALIDITE === "autre" && !nd("facture-echeance").value) return refuser("Choisissez la date de fin de validité, au format jj/mm/aaaa.", nd("facture-echeance"));
  const echeance = !ND_DEVIS || ND_VALIDITE === "autre" ? nd("facture-echeance").value : ND_VALIDITE === "0" ? "" : ndPlusJours(date, Number(ND_VALIDITE));
  return {
    dateFacture: date, dateEcheance: echeance, numeroFacture: nd("facture-numero").value.trim(), clientNom: client.nom,
    ...(client.garde ? {} : { client: client.ref ? { ref: client.ref } : client.discordId ? { discordId: client.discordId } : null }),
    articles, livraison: nd("facture-livraison").value, reductionPourcentage: nd("facture-reduction").value,
  };
}
