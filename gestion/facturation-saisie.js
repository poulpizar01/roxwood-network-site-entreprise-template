/* GESTION — saisie d'une facture ou d'un devis (tiroir de la page Facturation) : client (liste des clients connus, nom seul ou
   compte Discord), un seul champ de recherche pour les articles, lignes compactes, validité d'un devis en un clic, total au pied.
   Chargé avant facturation.js, dont il lit FACTURE_COURANTE, CREATION et CATALOGUE. Serveur : entreprise/routes/compta.ts. */

let ND_CLIENT = null;       // { nom, pseudo, ref?, discordId?, garde? } ; null : pas encore choisi
let ND_CONNUS = [];         // clients connus : commandes, demandes, devis et factures saisis
let ND_VALIDITE = "0";      // "0" sans limite, "7", "15", "30" jours, ou "autre" (date choisie)
let ND_DETAIL = false;      // n° et date d'un devis affichés (« modifier »)
let ND_DEVIS = false;
const ND_MONTANT_MAX = 99999999;   // prix unitaire et livraison ; même plafond côté serveur (routes/compta.ts, MONTANT_MAX)

const ndModifie = () => nd("modale-facture-form").setAttribute("data-saisie", "");
const ndKg = grammes => (grammes / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 3 });
// poids saisi en kg -> grammes ; null : vide ; NaN : illisible
function ndGrammes(texte) {
  const t = texte.trim();
  if (!t) return null;
  if (!/^\d*(?:[,.]\d{1,3})?$/.test(t)) return NaN;
  const g = Math.round(Number(t.replace(",", ".")) * 1000);
  return g > 0 && g <= 1_000_000_000 ? g : NaN;
}

// ---- client (champ commun : client-saisie.js) ----
// la liste coûte (commandes, demandes, documents) : lue quand un client est à choisir, gardée le temps de la page
let ND_LECTURE = null;
const ndLireConnus = () => ND_LECTURE ||= socle.api("/api/compta/clients").then(r => { ND_CONNUS = r.clients; }).catch(() => { ND_LECTURE = null; });
const ndOublierConnus = () => { ND_LECTURE = null; };   // un client Discord vient d'être enregistré
function ndChoisirClient(client) {
  ND_CLIENT = client;
  ndModifie();
  dessinerClient();
  if (!FACTURE_COURANTE) dessinerPiedFacture(null, true, false);   // « demander l'accord » n'a de sens qu'avec un compte Discord
  else majSaisie();
  nd(client ? "nd-article" : "nd-client-recherche").focus();   // le bouton ou la proposition choisie disparaît avec le redessin
}
function dessinerClient() {
  const c = ND_CLIENT, demande = CREATION.demande;
  if (!c) ndLireConnus();
  const salon = !!(c && (c.pseudo || c.ref || c.discordId)) || !!demande || !!FACTURE_COURANTE?.salonDiscord;
  champClient(nd("nd-client"), {
    client: c, connus: () => ND_CONNUS, changer: ndChoisirClient, verifier: "/api/compta/clients/verifier",
    sousTitre: c && !c.pseudo && demande ? `Demande de ${demande.nom}` : "",
    meta: salon ? (ND_DEVIS ? "L’accord sera demandé dans son salon Discord." : "La facture pourra lui être envoyée dans son salon Discord.") : ND_DEVIS ? "Sans compte Discord : remettez-lui le devis en jeu." : "Sans compte Discord : remettez-lui la facture en jeu.",
  });
}

// ---- articles ----
// la description libre grandit avec son texte (field-sizing n'existe pas dans le navigateur du jeu) ; l'observateur couvre
// l'affichage du tiroir et les changements de largeur
function ndHauteur(t) {
  t.style.height = "auto";
  t.style.height = `${t.scrollHeight + t.offsetHeight - t.clientHeight}px`;
}
const ND_LARGEURS = new WeakMap();
const ND_HAUTEURS = new ResizeObserver(entrees => entrees.forEach(({ target }) => {
  if (ND_LARGEURS.get(target) === target.offsetWidth) return;
  ND_LARGEURS.set(target, target.offsetWidth);
  requestAnimationFrame(() => ndHauteur(target));
}));
// un champ numérique ne retient pas son min/max à la frappe : borné ici, sinon l'aperçu affiche des montants que le serveur refuse
function ndBorner(champ) {
  if (champ.value === "") return;
  const n = Number(champ.value);
  if (champ.max !== "" && n > Number(champ.max)) champ.value = champ.max;
  else if (champ.min !== "" && n < Number(champ.min)) champ.value = champ.min;
}
function ndLigne(a) {
  const li = document.createElement("li");
  li.className = "nd-ligne";
  const cat = CATALOGUE.find(c => c.id === a.articleId);
  if (a.articleId) li.dataset.article = a.articleId;
  const prix = a.unitPrice === null ? "" : Number(a.unitPrice) || 0;   // null : prix à saisir, jamais 0 $ d’office
  const origine = !a.articleId ? "ligne libre" : cat && cat.prix !== Number(prix) ? `${formaterArgentStats(cat.prix)} au catalogue` : "catalogue";
  const nom = a.name || "";
  li.innerHTML = `<span class="nd-nom">${a.articleId ? `<b>${echapper(nom)}</b>` : `<textarea class="nd-libre" rows="1" maxlength="200" autocomplete="off" placeholder="Description" aria-label="Description de l’article">${echapper(nom)}</textarea>`}<small>${origine}</small></span>
    <label><i>Quantité</i><input type="number" class="nd-qte" min="1" max="9999" step="1" value="${a.quantity > 0 ? Number(a.quantity) : 1}" aria-label="Quantité"></label>
    <label><i>Prix unitaire</i><span class="champ-dollar"><input type="number" class="nd-prix" min="0" max="${ND_MONTANT_MAX}" step="1" value="${prix}" aria-label="Prix unitaire"></span></label>
    ${ND_DEVIS ? `<label><i>Poids</i><span class="champ-kg"><input type="text" inputmode="decimal" class="nd-poids" maxlength="14" autocomplete="off" value="${a.weightGrams > 0 ? String(a.weightGrams / 1000).replace(".", ",") : ""}" placeholder="—" aria-label="Poids en kilos"></span></label>` : ""}
    <button type="button" class="nd-retirer" aria-label="Retirer ${echapper(nom) || "cet article"}">${ndIco("trash")}</button>`;
  const libre = li.querySelector("textarea.nd-libre");
  if (libre) ND_HAUTEURS.observe(libre);
  return li;
}
function ndRemplirLignes(articles) {
  const ul = nd("nd-lignes");
  ul.innerHTML = "";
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
  const ligne = b.closest(".nd-ligne"), voisine = ligne.nextElementSibling || ligne.previousElementSibling;
  ligne.remove();
  ndModifie(); majSaisie();
  // le focus ne se perd pas avec le bouton retiré ; la recherche (dont la liste s'ouvre au focus) seulement s'il ne reste aucune ligne
  (voisine?.querySelector(".nd-retirer") || nd("nd-article")).focus({ preventScroll: true });
});
nd("nd-lignes").addEventListener("input", e => {
  if (e.target.matches('input[type="number"]')) ndBorner(e.target);
  if (e.target.matches("textarea.nd-libre")) {
    if (/[\r\n]/.test(e.target.value)) e.target.value = e.target.value.replace(/[\r\n]+/g, " ");
    ndHauteur(e.target);
  }
  majSaisie();
});
// Entrée dans une ligne : retour à la recherche (jamais l'envoi du formulaire)
nd("facture-saisie").addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.matches("#nd-lignes input, #nd-lignes textarea, .nd-supplement input")) { e.preventDefault(); nd("nd-article").focus(); }
});

const ndArticles = () => [...document.querySelectorAll("#nd-lignes .nd-ligne")].map(li => ({
  name: (li.querySelector(".nd-libre")?.value ?? li.querySelector(".nd-nom b")?.textContent ?? "").trim(),
  quantity: Math.round(Number(li.querySelector(".nd-qte").value)),
  unitPrice: li.querySelector(".nd-prix").value === "" ? null : Math.round(Number(li.querySelector(".nd-prix").value)) || 0,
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
["facture-livraison", "facture-reduction"].forEach(id => nd(id).addEventListener("input", () => { ndBorner(nd(id)); majSaisie(); }));

// ---- validité, n° et dates ----
function ndPlusJours(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function ndValidite() {
  const autre = ND_VALIDITE === "autre", detail = !ND_DEVIS || ND_DETAIL;
  nd("nd-validite").classList.toggle("cache", !ND_DEVIS);
  document.querySelectorAll("[data-nd-jours]").forEach(b => cocherRadio(b, b.dataset.ndJours === ND_VALIDITE));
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
  // demande partie d'une annonce : son nom et son prix, en ligne libre
  ndRemplirLignes(source?.details?.articles ?? (demande?.article && [{ name: demande.article.nom, unitPrice: demande.article.prix, quantity: 1 }]));
  ndValidite();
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
    // ce refus n'écrit pas par gestion.message : la saisie mise de côté à l'envoi est remise sous protection ici
    if (nd("modale-facture-form").hasAttribute("data-saisie-envoyee")) ndModifie();
    return null;
  }
  // identifiant Discord tapé sans « Vérifier et choisir » : ni ignoré en silence, ni remplacé par le texte de la recherche
  const idSaisi = !ND_CLIENT && nd("nd-nouveau-id")?.value.trim();
  if (idSaisi) return refuser("Cliquez « Vérifier et choisir » pour l’identifiant Discord, ou effacez-le.", nd("nd-nouveau-id"));
  const saisi = nd("nd-client-recherche")?.value.trim();
  const client = ND_CLIENT || (saisi ? { nom: saisi, pseudo: null } : null);
  if (!client) return refuser("Indiquez le client : choisissez-le dans la liste ou tapez son nom.", nd("nd-client-recherche"));
  const articles = ndArticles().filter(a => a.quantity > 0);
  const sansPrix = [...document.querySelectorAll("#nd-lignes .nd-ligne")].find(li => li.querySelector(".nd-qte").value > 0 && li.querySelector(".nd-prix").value === "");
  if (sansPrix) return refuser("Indiquez le prix de chaque ligne (0 si c’est offert), ou retirez la ligne.", sansPrix.querySelector(".nd-prix"));
  if (articles.some(a => Number.isNaN(a.weightGrams))) return refuser("Indiquez les poids en kg, au gramme près (par exemple 0,75), ou laissez la case vide.");
  const maxLignes = ND_DEVIS ? 50 : 100;   // mêmes plafonds que le serveur (routes/compta.ts)
  if (articles.length > maxLignes) return refuser(`${maxLignes} lignes au plus par ${ND_DEVIS ? "devis" : "facture"} : regroupez des articles.`, nd("nd-article"));
  if (!articles.length && !(Number(nd("facture-livraison").value) > 0)) return refuser("Ajoutez au moins un article avec le champ de recherche.", nd("nd-article"));
  if (ND_DEVIS && ND_VALIDITE === "autre" && !nd("facture-echeance").value) return refuser("Choisissez la date de fin de validité, au format jj/mm/aaaa.", nd("facture-echeance"));
  const echeance = !ND_DEVIS || ND_VALIDITE === "autre" ? nd("facture-echeance").value : ND_VALIDITE === "0" ? "" : ndPlusJours(date, Number(ND_VALIDITE));
  return {
    dateFacture: date, dateEcheance: echeance, numeroFacture: nd("facture-numero").value.trim(), clientNom: client.nom,
    ...(client.garde ? {} : { client: client.ref ? { ref: client.ref } : client.discordId ? { discordId: client.discordId } : null }),
    articles, livraison: nd("facture-livraison").value, reductionPourcentage: nd("facture-reduction").value,
  };
}
