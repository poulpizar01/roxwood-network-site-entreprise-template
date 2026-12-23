/* GESTION — Factures (permission « factures ») : toutes les factures (reçues du bot ou saisies à la main), quelle
   que soit leur provenance, avec le détail d'origine et un aperçu à l'écran, prêt à être capturé. Serveur :
   server/src/entreprise/routes/compta.ts (/api/compta/factures). */

// montant arrondi au dollar, espace entre les milliers, sans « HT »
function formaterArgentStats(valeur) {
  const n = Math.round(Number(valeur) || 0);
  return `${n < 0 ? '-' : ''}${Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} $`;
}
function formaterDateAdmin(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return echapper(iso || '');
  // un jour saisi sans heure est enregistré à minuit UTC : à l'heure de Paris, il s'afficherait « 01:00 » (« 02:00 » l'été)
  const sansHeure = d.getTime() % 86400000 === 0;
  return d.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', ...(sansHeure ? {} : { timeStyle: 'short' }) });
}
// RIB tout en chiffres : groupé par trois, comme un montant (20042 -> 20 042) ; sinon tel que saisi
const formaterRib = rib => /^\d+$/.test(rib) ? rib.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0") : rib;
// AAAA-MM-JJ -> jj/mm/aaaa (même correspondance que champDateFr, assets/js/champs-date.js)
function formaterJourFr(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  // un instant se lit à Paris : tronquer son ISO UTC donnerait la veille d'un paiement reçu juste après minuit
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
}

// ---- tri des colonnes du tableau des factures ----
const TRI_FACTURES = gestion.tableauTriable("factures-liste", {
  date: (a, b) => new Date(a.dateFacture) - new Date(b.dateFacture),
  source: (a, b) => libelleProvenance(a).localeCompare(libelleProvenance(b), "fr", { sensitivity: "base" }),
  client: (a, b) => (a.clientNom || "").localeCompare(b.clientNom || "", "fr", { sensitivity: "base" }),
  numero: (a, b) => (a.numeroFacture || "").localeCompare(b.numeroFacture || "", "fr", { numeric: true }),
  total: (a, b) => a.total - b.total,
  statut: (a, b) => codeStatut(a).localeCompare(codeStatut(b), "fr", { sensitivity: "base" }),
}, () => afficherFactures(), { cle: "date", sens: -1 });


// Résultat d'une copie : notification en bas de l'écran.
function signalerCopie(_bouton, reussie, texte) {
  if (!reussie) { gestion.notifier("Copie impossible : sélectionnez le tableau à la main puis Ctrl+C.", "erreur"); return; }
  gestion.notifier(texte);
}

// Une carte de chiffre clé : libellé, montant, précision ; « accent » pour celui qui compte le plus.
const carteChiffre = (libelle, valeur, precision, accent) => `<div class="compta-chiffre${accent ? " accent" : ""}">
  <span class="compta-chiffre-libelle">${libelle}</span><strong>${valeur}</strong>${precision ? `<small>${precision}</small>` : ""}</div>`;

// ---------------------------------------------------------------------------
// Factures — consultation (toutes provenances, détail de la source), saisie manuelle, téléchargement.
// Serveur : /api/compta/factures.
// ---------------------------------------------------------------------------

let FACTURE_COURANTE = null;
let SANS_COMMANDE = "module";      // « module » / « bot » : un devis ne peut pas devenir une commande
let FACTURES_TOUTES = null;   // celles de la semaine affichée (le serveur filtre sur la date, rechargées à chaque changement de semaine) ; provenance, statut et recherche filtrent côté client
let FACTURES_SOURCE = "";
let FACTURES_STATUT = "";
let FACTURES_ONGLET = "factures";   // « factures » ou « devis » : même liste, mêmes composants (voir ONGLETS_FACTURES)
let MOI = null;                     // compte connecté (lien vers la demande d'origine : seulement avec le droit de la voir)
const peutFacturation = cle => !!MOI && socle.peut(MOI, cle);

// ---- semaine affichée : même recette que Run (pilule, flèches, raccourci clavier T, lundi AAAA-MM-JJ calendrier
// Paris), à une différence près : navigation libre dans les deux sens (une facture peut être antérieure, ou son
// échéance postérieure à aujourd'hui) — pas de blocage vers le futur comme classementRuns le fait côté serveur. ----
const jourParisISOFacture = d => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
function lundiDeFacture(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
function decalerSemaineFacture(iso, sens) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7 * sens);
  return d.toISOString().slice(0, 10);
}
const FACTURES_SEMAINE_COURANTE = lundiDeFacture(jourParisISOFacture(new Date()));
let FACTURES_SEMAINE = FACTURES_SEMAINE_COURANTE;

function majNavSemaineFactures() {
  const courante = FACTURES_SEMAINE === FACTURES_SEMAINE_COURANTE;
  const debut = new Date(`${FACTURES_SEMAINE}T00:00:00Z`);
  const fin = new Date(debut); fin.setUTCDate(fin.getUTCDate() + 6);
  const options = { day: "numeric", month: "short", timeZone: "UTC" };
  const bouton = document.getElementById("factures-semaine-aujourdhui");
  bouton.textContent = courante ? "Cette semaine" : `Sem. du ${debut.toLocaleDateString("fr-FR", options)}`;
  bouton.classList.toggle("sur-semaine-courante", courante);
  bouton.setAttribute("aria-label", courante ? "Cette semaine" : `${bouton.textContent} : revenir à cette semaine`);
  bouton.title = courante ? "Raccourci : touche T" : "Revenir à cette semaine (touche T)";
}
function allerSemaineFacture(iso) {
  FACTURES_SEMAINE = iso;
  majNavSemaineFactures();
  chargerFactures();
}
document.getElementById("factures-semaine-aujourdhui").addEventListener("click", () => allerSemaineFacture(FACTURES_SEMAINE_COURANTE));
document.getElementById("factures-semaine-precedente").addEventListener("click", () => allerSemaineFacture(decalerSemaineFacture(FACTURES_SEMAINE, -1)));
document.getElementById("factures-semaine-suivante").addEventListener("click", () => allerSemaineFacture(decalerSemaineFacture(FACTURES_SEMAINE, 1)));
// raccourci clavier « T » (même logique que Run et l'agenda) : revient à la semaine en cours, sauf champ de saisie ou fenêtre ouverte
document.addEventListener("keydown", e => {
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1 || e.key.toLowerCase() !== "t") return;
  if (e.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector(".modale-fond:not(.cache), [role=alertdialog]")) return;
  const bouton = document.getElementById("factures-semaine-aujourdhui");
  bouton.click();
  bouton.classList.remove("raccourci");
  void bouton.offsetWidth;
  bouton.classList.add("raccourci");
});
majNavSemaineFactures();

// devis : une facture marquée « devis » (nature), établie pour une demande ou saisie à la main ; il ne compte nulle part dans l'argent
// tant qu'il n'est pas devenu facture (server/src/entreprise/facture.ts)
const estDevis = f => f?.nature === "devis";
const numeroDocument = f => f.numeroFacture || `n° ${f.id}`;
const libelleProvenance = f => estDevis(f) ? (f.demandeNom ? `Demande de ${f.demandeNom}` : "Saisie manuelle") : labelSourceFacture(f.source);
function labelSourceFacture(s) {
  return s === "order" ? "Commande Discord" : s === "monitoring" ? "Facture en jeu" : s === "manuel" ? "Saisie manuelle" : s === "boutique" ? "Boutique" : s;
}
// statut de paiement : correspondance exacte, confirmée côté bot (enum PaymentStatus, prisma/schema.prisma du bot —
// UNPAID/PAID, fermé, toute nouvelle valeur exigerait une migration du bot) + les codes de la saisie manuelle.
// Une valeur hors de cette liste (bot modifié sans mise à jour ici) s'affiche telle quelle plutôt que d'être mal classée.
const STATUTS_PAIEMENT = {
  UNPAID: ["Non payée", "puce-off"], PAID: ["Payée", "puce-ok"],
  PAYEE: ["Payée", "puce-ok"], EN_ATTENTE: ["En attente", "puce-or"], ANNULEE: ["Annulée", "puce-off"],
  // avoir d'une commande de la boutique annulée après paiement : la somme reste à rendre au client (page Commandes)
  A_REMBOURSER: ["À rembourser", "puce-alerte"],
  // devis : en attente d'accord (statut EN_ATTENTE), refusé, ou expiré (EN_ATTENTE passé sa date de validité)
  DEVIS_EN_ATTENTE: ["En attente d’accord", "puce-or"], COMMANDE: ["Commandé", "puce-ok"], REFUSE: ["Refusé", "puce-off"], EXPIRE: ["Expiré", "puce-off"],
};
const codeStatut = f => estDevis(f) ? (f.expire ? "EXPIRE" : f.statutPaiement === "EN_ATTENTE" ? "DEVIS_EN_ATTENTE" : f.statutPaiement) : f.statutPaiement;
function badgeStatutFacture(statut) {
  if (!statut) return "—";
  const [libelle, classe] = STATUTS_PAIEMENT[statut] || [statut, ""];
  return `<span class="puce ${classe}">${echapper(libelle)}</span>`;
}
// même badge, mais pour l'aperçu de facture (rendreDocumentFacture) : le point de .puce vient d'un ::before sur un
// conteneur inline-flex, qu'html2canvas (copie en image) place au-dessus du texte au lieu de devant — repris ici en
// éléments réels (span) dans un conteneur inline simple, sans flex, pour copier à l'identique de l'affichage.
function badgeStatutDoc(statut) {
  if (!statut) return "—";
  const [libelle, classe] = STATUTS_PAIEMENT[statut] || [statut, ""];
  // le point en caractère (•), dans le même texte que le libellé, pas un élément séparé positionné à côté : un
  // positionnement en pixels (essayé avant) se décale selon l'échelle d'affichage (devicePixelRatio) une fois
  // rendu par html2canvas — un seul passage de texte, par nature, suit la même échelle que lui-même.
  return `<span class="facture-doc-statut ${classe}">• ${echapper(libelle)}</span>`;
}
// catégorie générique d'un statut (paye/attente/annulee), pour filtrer ensemble les valeurs du bot et celles de la
// saisie manuelle — un statut hors de la liste n'entre dans aucune catégorie (ne répond à aucun filtre)
// (correspondance explicite, pas d'après la couleur du badge : « Non payée » du bot est rouge mais reste à encaisser)
const CATEGORIES_STATUT = { PAID: "paye", PAYEE: "paye", UNPAID: "attente", EN_ATTENTE: "attente", A_REMBOURSER: "attente", ANNULEE: "annulee" };
function categorieStatutFacture(statut) {
  return Object.prototype.hasOwnProperty.call(CATEGORIES_STATUT, statut) ? CATEGORIES_STATUT[statut] : "";
}

async function chargerFactures() {
  gestion.message("zone-message-factures", "");
  try {
    const semaine = FACTURES_SEMAINE;
    const r = await socle.api(`/api/compta/factures?semaine=${semaine}`);
    if (semaine !== FACTURES_SEMAINE) return;   // une autre semaine a été demandée entre-temps : sa réponse fait foi
    FACTURES_TOUTES = r.factures;
    RIB_DEFAUT = r.ribParDefaut || "";
    COMMISSION_TAUX = r.commission || 0;
    SANS_COMMANDE = r.sansCommande;
    afficherFactures();
    // plafond du serveur atteint : la liste est coupée, jamais sans le dire
    if (r.tronque) gestion.message("zone-message-factures", "Cette semaine compte plus de 300 documents : seuls les 300 plus récents s’affichent.");
  } catch (e) {
    gestion.message("zone-message-factures", `Impossible de charger les factures : ${String(e.message).replace(/[.]+$/, "")}. Rechargez la page ; si le problème continue, prévenez la personne qui s’occupe du site.`);
  }
}

// filtre statut : même pastille de couleur que la puce affichée dans le tableau (categorieStatutFacture -> puce-*),
// pour reconnaître d'un coup d'œil ce que chaque option du menu va montrer
const LIBELLES_STATUT_FILTRE = { "": "Tous les statuts", attente: "En attente", paye: "Payée", annulee: "Annulée" };
const COULEURS_STATUT_FILTRE = { "": "var(--text-faint)", attente: "var(--accent-dark)", paye: "var(--ok)", annulee: "var(--erreur)" };
// filtre provenance : même geste que le statut (select, pas des pilules — design-critique du 2026-10-21, trop de
// place prise pour un seul choix actif à la fois)
const LIBELLES_SOURCE_FILTRE = { "": "Toutes les provenances", order: "Commande Discord", monitoring: "Facture en jeu", manuel: "Saisie manuelle", boutique: "Boutique" };
const LIBELLES_STATUT_DEVIS = { "": "Tous les statuts", attente: "En attente d’accord", refuse: "Refusé", expire: "Expiré", commande: "Commandé" };
const COULEURS_STATUT_DEVIS = { "": "var(--text-faint)", attente: "var(--accent-dark)", refuse: "var(--erreur)", expire: "var(--erreur)", commande: "var(--ok)" };
const CATEGORIES_STATUT_DEVIS = { DEVIS_EN_ATTENTE: "attente", REFUSE: "refuse", EXPIRE: "expire", COMMANDE: "commande" };

// onglets « Factures » et « Devis » : une seule liste, un seul tiroir ; chacun garde ses filtres, ses chiffres et ses libellés
const ONGLETS_FACTURES = {
  factures: {
    nature: "facture", recherche: "Client ou n° de facture", vide: "Aucune facture ne correspond à ce filtre.",
    sources: ["", "order", "monitoring", "manuel"], libellesSource: LIBELLES_SOURCE_FILTRE, source: f => f.source,
    statuts: LIBELLES_STATUT_FILTRE, couleurs: COULEURS_STATUT_FILTRE, categorie: f => categorieStatutFacture(f.statutPaiement),
  },
  devis: {
    nature: "devis", recherche: "Client ou n° de devis", vide: "Aucun devis ne correspond à ce filtre.",
    // un devis n'a pas de provenance à filtrer : colonne et filtre absents (sa demande d'origine se lit dans sa fiche)
    sansProvenance: true, sources: [""], libellesSource: { "": "Toutes les provenances" }, source: () => "",
    statuts: LIBELLES_STATUT_DEVIS, couleurs: COULEURS_STATUT_DEVIS, categorie: f => CATEGORIES_STATUT_DEVIS[codeStatut(f)] || "",
  },
};
const ongletFactures = () => ONGLETS_FACTURES[FACTURES_ONGLET];
const documentsOnglet = () => (FACTURES_TOUTES || []).filter(f => (f.nature || "facture") === ongletFactures().nature);
// filtres de l'onglet affiché (choix remis à zéro à chaque changement d'onglet)
function peuplerFiltres() {
  const o = ongletFactures();
  FACTURES_SOURCE = ""; FACTURES_STATUT = "";
  document.getElementById("factures-filtre-source").value = "";
  document.getElementById("factures-filtre-statut").value = "";
  remplirSelect("factures-filtre-source", o.sources.map(v => ({ valeur: v, libelle: o.libellesSource[v] })));
  remplirSelect("factures-filtre-statut", Object.keys(o.statuts).map(v => ({ valeur: v, libelle: o.statuts[v] })), { pastille: v => o.couleurs[v] });
  document.getElementById("factures-recherche").placeholder = o.recherche;
  const filtreSource = document.getElementById("factures-filtre-source");
  (filtreSource.closest(".d8-select-enveloppe") || filtreSource).classList.toggle("cache", !!o.sansProvenance);
}

// provenance, statut (deux <select>), recherche (client ou n°) et semaine affichée (FACTURES_SEMAINE, toujours
// renseignée — comme Run) appliqués ensemble, sur les données déjà chargées
function facturesFiltrees() {
  const o = ongletFactures();
  const recherche = document.getElementById("factures-recherche").value.trim().toLowerCase();
  const finSemaine = decalerSemaineFacture(FACTURES_SEMAINE, 1);
  return TRI_FACTURES.appliquer(documentsOnglet().filter(f =>
    (!FACTURES_SOURCE || o.source(f) === FACTURES_SOURCE) &&
    (!FACTURES_STATUT || o.categorie(f) === FACTURES_STATUT) &&
    (!recherche || f.clientNom.toLowerCase().includes(recherche) || f.numeroFacture.toLowerCase().includes(recherche)) &&
    // la semaine se lit en jours de Paris, comme côté serveur (des bornes UTC rangeraient une facture de 0 h 30 dans la veille)
    (jourParisISOFacture(new Date(f.dateFacture)) >= FACTURES_SEMAINE && jourParisISOFacture(new Date(f.dateFacture)) < finSemaine)
  ));
}

// chiffres clés des devis de la vue actuelle : ce qui attend une réponse, et ce qui n'aboutira pas
function chiffresDevis(lignes) {
  const attente = lignes.filter(f => codeStatut(f) === "DEVIS_EN_ATTENTE");
  return [
    carteChiffre("En attente d’accord", formaterArgentStats(attente.reduce((s, f) => s + f.total, 0)),
      attente.length ? `${attente.length} devis ${attente.length > 1 ? "envoyés" : "envoyé"}, en attente de réponse` : "Aucun devis en attente de réponse", true),
    carteChiffre("Refusés ou expirés", String(lignes.filter(f => ["REFUSE", "EXPIRE"].includes(codeStatut(f))).length), ""),
  ];
}

function afficherFactures() {
  const o = ongletFactures(), toutes = documentsOnglet();
  document.querySelectorAll("#factures-filtre-source option").forEach(opt => {
    const n = opt.value ? toutes.filter(f => o.source(f) === opt.value).length : toutes.length;
    opt.textContent = `${o.libellesSource[opt.value]} (${n})`;
  });
  document.querySelectorAll("#factures-filtre-statut option").forEach(opt => {
    const n = opt.value ? toutes.filter(f => o.categorie(f) === opt.value).length : toutes.length;
    opt.textContent = `${o.statuts[opt.value]} (${n})`;
  });
  // réinitialiser : visible seulement si un filtre (hors semaine, qui n'en est pas un) est actif
  document.getElementById("factures-filtres-reinitialiser").classList.toggle("cache",
    !FACTURES_SOURCE && !FACTURES_STATUT && !document.getElementById("factures-recherche").value.trim());
  const lignes = facturesFiltrees();
  const vide = document.getElementById("factures-vide"), resultat = document.getElementById("factures-resultat");
  // chiffres clés de la vue actuelle (provenance + statut + recherche) : le montant total facturé pèse plus que le
  // nombre de lignes, mis en avant (carteChiffre(..., accent=true))
  document.getElementById("factures-chiffres").innerHTML = (FACTURES_ONGLET === "devis" ? chiffresDevis(lignes) : [
    carteChiffre("Total facturé", formaterArgentStats(lignes.reduce((s, f) => s + f.total, 0)), FACTURES_SOURCE ? labelSourceFacture(FACTURES_SOURCE) : "Toutes provenances", true),
    carteChiffre("Factures", String(lignes.length), ""),
  ]).join("");
  if (!lignes.length) {
    document.getElementById("factures-vide-texte").textContent = !toutes.length && FACTURES_ONGLET === "devis" ? "Aucun devis pour le moment. « Nouveau devis » en crée un, ou « Établir un devis » depuis une demande." : o.vide;
    vide.classList.remove("cache"); resultat.classList.add("cache"); return;
  }
  vide.classList.add("cache"); resultat.classList.remove("cache");
  // une ligne par facture (composant .liste-lignes) : le nom du client ouvre le tiroir, le menu « ⋯ » porte les actions
  // secondaires ; en carte (place mesurée trop étroite), chaque cellule est précédée de son libellé
  const entete = `<div class="liste-entete entete-tri">${TRI_FACTURES.bouton("client", "Client")}${TRI_FACTURES.bouton("date", "Date")}${o.sansProvenance ? "" : TRI_FACTURES.bouton("source", "Provenance")}<span class="liste-entete-droite">${TRI_FACTURES.bouton("total", "Total")}</span>${TRI_FACTURES.bouton("statut", "Statut")}<span></span></div>`;
  document.getElementById("factures-liste").classList.toggle("liste-factures--sans-provenance", !!o.sansProvenance);
  document.getElementById("factures-liste").innerHTML = entete + lignes.map(f => `<button type="button" class="ligne-liste${f.statutPaiement === "ANNULEE" ? " ligne-liste--terminee" : ""}" data-facture-voir="${f.id}" aria-label="Ouvrir ${estDevis(f) ? "le devis" : "la facture"} de ${echapper(f.clientNom) || "client inconnu"}">
      <span class="ligne-identite">
        <span class="admin-avatar" aria-hidden="true">${echapper(initiales(f.clientNom || "?"))}</span>
        <span class="ligne-nom"><strong>${echapper(f.clientNom) || "Client inconnu"}</strong>${f.avoirDeId ? '<span class="puce puce-off">Avoir</span>' : ""}</span>
      </span>
      <span class="ligne-cellule" data-libelle="Date">${echapper(formaterDateAdmin(f.dateFacture))}</span>
      ${o.sansProvenance ? "" : `<span class="ligne-cellule" data-libelle="Provenance">${echapper(libelleProvenance(f))}</span>`}
      <span class="ligne-cellule ligne-cellule--montant" data-libelle="Total"><span>${formaterArgentStats(f.total)}</span></span>
      <span class="ligne-cellule" data-libelle="Statut"><span>${badgeStatutFacture(codeStatut(f))}</span></span>
      <span class="ligne-chevron" aria-hidden="true">${fleche("droite")}</span>
    </button>`).join("");
  gestion.listeEnCartes(document.getElementById("factures-liste"), 780, true);
}
// Statut d'une facture saisie à la main : les trois valeurs possibles, dans chacune le libellé et l'icône de
// l'action qui y mène depuis une autre (ex. depuis « payée », l'action vers « en attente » est « Marquer en
// attente ») ; confirmation seulement pour ce qui défait un état normalement final (annuler, revenir en arrière).
const STATUTS_FACTURE_MANUELLE = {
  EN_ATTENTE: { libelle: "Marquer en attente", icone: "sync",
    confirmation: { texte: "Cette facture sera marquée en attente de paiement.", titre: "Remettre cette facture en attente ?", bouton: "Remettre en attente" } },
  PAYEE: { libelle: "Marquer payée", icone: "coins", confirmation: null },
  ANNULEE: { libelle: "Marquer annulée", icone: "fermer",
    confirmation: { texte: "Cette facture sera marquée annulée.", titre: "Annuler cette facture ?", bouton: "Annuler la facture", danger: true } },
};
// Actions d'une facture : dans le pied du tiroir, pas sur la ligne (la ligne n'a qu'une action, l'ouvrir). Le changement
// de statut propose les deux autres valeurs que la valeur actuelle (on peut revenir en arrière), sauf une fois qu'un
// avoir a été émis pour une facture payée (son statut ne peut plus changer, routes/compta.ts) ; Créer un avoir
// n'apparaît que si l'action a un sens pour cette facture.
function actionsFacture(f) {
  if (estDevis(f)) return actionsDevis(f);
  // un avoir n'est pas modifiable : il reprend tels quels les montants qu'il annule (server/src/entreprise/routes/compta.ts)
  const editable = f.source === "manuel" && !f.avoirDeId;
  const items = [];
  // facture de la boutique : payée ou en attente ici ; elle ne s'annule qu'avec sa commande (page Commandes)
  if (f.source === "boutique" && !f.avoirDeId && f.statutPaiement !== "ANNULEE") {
    const cible = f.statutPaiement === "PAYEE" ? "EN_ATTENTE" : "PAYEE", a = STATUTS_FACTURE_MANUELLE[cible];
    items.push(`<button type="button" class="btn btn-fantome" data-exige="factures" data-facture-statut="${f.id}" data-statut-cible="${cible}">${gestion.ico(a.icone)} ${a.libelle}</button>`);
    if (f.details?.commandeId) items.push(`<a class="btn btn-fantome" href="commandes.html?commande=${Number(f.details.commandeId)}">${gestion.ico("list")} Voir la commande</a>`);
  }
  if (editable && !(f.statutPaiement === "PAYEE" && f.avoirEmis)) {
    for (const statut of ["EN_ATTENTE", "PAYEE", "ANNULEE"]) {
      if (statut === f.statutPaiement) continue;
      const a = STATUTS_FACTURE_MANUELLE[statut];
      items.push(`<button type="button" class="btn btn-fantome" data-exige="factures" data-facture-statut="${f.id}" data-statut-cible="${statut}">${gestion.ico(a.icone)} ${a.libelle}</button>`);
    }
  }
  // règlement en plusieurs fois : une facture encore due (ni payée, ni annulée, ni un avoir, ni déjà annulée par un avoir)
  if (f.planPaiementId) items.push(`<a class="btn btn-fantome" href="echeanciers.html?id=${f.planPaiementId}">${gestion.ico("coins")} Voir le règlement en plusieurs fois</a>`);
  else if (!["PAID", "PAYEE", "ANNULEE", "A_REMBOURSER"].includes(f.statutPaiement) && !f.avoirDeId && !f.avoirEmis && f.source !== "boutique") {
    items.push(`<button type="button" class="btn btn-fantome" data-exige="factures" data-facture-plusieurs-fois="${f.id}">${gestion.ico("coins")} Payer en plusieurs fois</button>`);
  }
  // salon du contrat ou du client : envoi direct ; sinon son identifiant est demandé (jamais mémorisé)
  if (f.signable && !f.signature?.signeeLe && f.statutPaiement !== "ANNULEE") items.push(`<button type="button" class="btn btn-fantome" data-exige="factures" data-facture-signature="${f.id}">${gestion.ico("pencil")} ${f.signature?.lienEnvoye ? "Renvoyer le lien de confirmation" : "Envoyer le lien de confirmation"}</button>`);
  if (f.statutPaiement !== "ANNULEE") items.push(`<button type="button" class="btn btn-fantome" data-exige="factures" data-facture-discord="${f.id}">${gestion.ico("sync")} Envoyer sur Discord</button>`);
  if (["PAID", "PAYEE"].includes(f.statutPaiement) && !f.avoirDeId && !f.avoirEmis && f.source !== "boutique") {   // boutique : l’avoir naît de l’annulation de la commande
    items.push(`<button type="button" class="btn btn-fantome" data-exige="factures" data-facture-avoir="${f.id}">${gestion.ico("receipt")} Créer un avoir</button>`);
  }
  return items;
}
// Actions d'un devis : l'envoyer, demander l'accord du client (lien à jeton, même page que la confirmation de lecture), le transformer
// en facture à la main (accord donné à l'oral ou en jeu), le marquer refusé — ou le remettre en attente d'accord s'il l'est.
// Un devis expiré ne reçoit plus de demande d'accord (f.signable, serveur) : on change sa date de validité d'abord.
function actionsDevis(f) {
  if (f.statutPaiement === "COMMANDE") return [];   // figé : la suite se gère dans la commande
  const items = [`<button type="button" class="btn btn-fantome" data-exige="devis" data-facture-discord="${f.id}">${gestion.ico("sync")} Envoyer sur Discord</button>`];
  if (f.signable) items.push(`<button type="button" class="btn btn-fantome" data-exige="devis" data-facture-signature="${f.id}">${gestion.ico("check")} Demander l’accord du client</button>`);
  if (f.statutPaiement === "EN_ATTENTE") {
    // transformer crée une facture : il faut aussi « Gérer les factures » (le serveur l'exige)
    if (peutFacturation("factures")) items.push(`<button type="button" class="btn btn-fantome" data-exige="devis" data-devis-transformer="${f.id}">${gestion.ico("receipt")} Transformer en facture</button>`);
    if (!SANS_COMMANDE && peutFacturation("commandes")) items.push(`<button type="button" class="btn btn-fantome" data-exige="devis" data-devis-commander="${f.id}">${gestion.ico("list")} Transformer en commande</button>`);
    items.push(`<button type="button" class="btn btn-fantome" data-exige="devis" data-devis-refuser="${f.id}">${gestion.ico("fermer")} Marquer refusé</button>`);
  } else items.push(`<button type="button" class="btn btn-fantome" data-exige="devis" data-devis-remettre="${f.id}">${gestion.ico("sync")} Remettre en attente d’accord</button>`);
  items.push(`<button type="button" class="btn btn-fantome" data-exige="devis" data-devis-dupliquer="${f.id}">${gestion.ico("sheet")} Dupliquer</button>`);
  return items;
}
// pied du tiroir : total de la saisie, puis Aperçu et actions, puis Supprimer et Enregistrer (pas d'Annuler : le ✕ ferme,
// avec confirmation si saisie). À la création d'un devis dont on connaît le salon, l'accord se demande d'un seul geste.
function dessinerPiedFacture(f, editable, emetteurSeul) {
  const actions = [], fin = [];
  const gestes = f ? actionsFacture(f) : [];
  if (f) actions.push(`<button type="button" class="btn btn-fantome" data-pied-apercu>${gestion.ico("sheet")} Aperçu</button>`, gestes.length ? gestion.actionsPied(gestes) : "");
  const devis = f ? estDevis(f) : CREATION.nature === "devis";
  const droit = devis ? "devis" : "factures";   // un devis relève de « devis »
  if (f && f.source === "manuel" && f.statutPaiement !== "COMMANDE") fin.push(`<button type="button" class="btn btn-danger" data-exige="${droit}" data-pied-supprimer>${gestion.ico("trash")} Supprimer</button>`);
  if (f && (editable || emetteurSeul)) fin.push(`<button type="submit" class="btn btn-or" data-exige="${droit}" id="bouton-facture-enregistrer">Enregistrer</button>`);
  let html = editable ? `<div class="nd-total"><span id="nd-total-detail"></span><b id="nd-total-montant"></b></div>` : "";
  if (!f) html += devis && accordDirect()
    ? `<div class="nd-boutons"><button type="submit" class="btn btn-or" data-exige="devis" data-accord>Créer et demander l’accord</button><button type="submit" class="btn btn-fantome" data-exige="devis">Créer seulement</button></div>`
    : `<div class="nd-boutons"><button type="submit" class="btn btn-or" data-exige="${droit}">${devis ? "Créer le devis" : "Ajouter la facture"}</button></div>`;
  if (actions.length) html += `<div class="tiroir-pied-actions">${actions.join("")}</div>`;
  if (fin.length) html += `<div class="tiroir-pied-fin">${fin.join("")}</div>`;
  document.getElementById("facture-pied").innerHTML = html;
  if (editable) majSaisie();
}
document.getElementById("factures-liste").addEventListener("click", ev => {
  const bouton = ev.target.closest("[data-facture-voir]");
  if (bouton) ouvrirFactureForm(Number(bouton.dataset.factureVoir));
});
document.getElementById("facture-pied").addEventListener("click", ev => {
  const bouton = ev.target.closest("button");
  if (!bouton) return;
  if (bouton.dataset.piedApercu !== undefined) return ouvrirApercuFacture(FACTURES_TOUTES.find(f => f.id === FACTURE_COURANTE?.id) || FACTURE_COURANTE);
  if (bouton.dataset.piedSupprimer !== undefined) return supprimerFactureCourante();
  if (bouton.dataset.factureStatut) {
    const cible = bouton.dataset.statutCible, a = STATUTS_FACTURE_MANUELLE[cible];
    return actionFactureLigne(Number(bouton.dataset.factureStatut), "statut", { libelle: a.libelle, confirmation: a.confirmation, corps: { statut: cible } });
  }
  if (bouton.dataset.factureDiscord) { envoyerFactureDiscord(Number(bouton.dataset.factureDiscord)); return; }
  if (bouton.dataset.factureSignature) {
    const id = Number(bouton.dataset.factureSignature), doc = FACTURES_TOUTES.find(x => x.id === id) || FACTURE_COURANTE;
    if (estDevis(doc)) { demanderAccordDevis(doc); return; }
    actionFactureLigne(id, "signature", { libelle: "Lien de confirmation envoyé", confirmation: { texte: "Un lien personnel, valable 7 jours, est envoyé dans le salon Discord du contrat. Le client s’y connecte avec Discord pour confirmer qu’il a relu la facture ; un nouveau lien remplace l’ancien.", titre: "Envoyer le lien de confirmation ?", bouton: "Envoyer le lien" } });
    return;
  }
  if (bouton.dataset.devisTransformer) {
    return actionFactureLigne(Number(bouton.dataset.devisTransformer), "transformer", { libelle: "Devis transformé en facture", confirmation: { texte: "Le client n’a pas donné son accord en ligne : la fiche devient une facture « en attente », datée d’aujourd’hui, et compte dans le chiffre d’affaires. Le lien d’accord envoyé, s’il y en a un, ne sert plus.", titre: "Transformer ce devis en facture ?", bouton: "Transformer en facture" } });
  }
  if (bouton.dataset.devisCommander) { transformerEnCommande(FACTURES_TOUTES.find(x => x.id === Number(bouton.dataset.devisCommander)) || FACTURE_COURANTE); return; }
  if (bouton.dataset.devisDupliquer) { ouvrirFactureForm(null, { nature: "devis", demande: null, modele: FACTURE_COURANTE }); return; }
  if (bouton.dataset.devisRefuser) {
    return actionFactureLigne(Number(bouton.dataset.devisRefuser), "refuser", { libelle: "Devis marqué refusé", confirmation: { texte: "Le devis reste dans la liste, « Refusé », et le lien d’accord envoyé ne sert plus. Vous pourrez le remettre en attente d’accord.", titre: "Marquer ce devis refusé ?", bouton: "Marquer refusé" } });
  }
  if (bouton.dataset.devisRemettre) return actionFactureLigne(Number(bouton.dataset.devisRemettre), "remettre", { libelle: "Devis remis en attente d’accord", confirmation: null });
  if (bouton.dataset.facturePlusieursFois) { location.href = `echeanciers.html?nouveauPaiement=${bouton.dataset.facturePlusieursFois}`; return; }
  if (bouton.dataset.factureAvoir) {
    actionFactureLigne(Number(bouton.dataset.factureAvoir), "avoir",
      { libelle: "Avoir créé", confirmation: { texte: "Une facture d'avoir sera créée (montants négatifs), liée à celle-ci. Si elle a été saisie à la main, elle passera elle-même à « annulée ».", titre: "Créer un avoir pour cette facture ?", bouton: "Créer l'avoir" } });
  }
});
// Identifiant d'un salon Discord (snowflake) : même forme que côté serveur (ID_DISCORD, socle/discord.ts).
const SALON_ID_VALIDE = /^\d{15,22}$/;

// Fenêtre dédiée (pas gestion.confirmer, qui n'a pas de champ de saisie) : demande l'identifiant du salon où envoyer une
// envoi sans salon utilisable. Même recette que gestion.confirmer (focus piégé, Échap annule, focus rendu à l'origine).
function demanderSalonDiscord({ titre, texte }) {
  return new Promise(resolve => {
    const avant = document.activeElement;
    const fond = document.createElement("div");
    fond.className = "modale-fond modale-compacte";
    fond.innerHTML = `<div class="modale modale-compacte" style="max-width:420px;" role="dialog" aria-modal="true" aria-labelledby="salon-discord-titre">
      <div class="modale-entete"><h2 class="modale-titre" id="salon-discord-titre">${echapper(titre)}</h2></div>
      <p>${echapper(texte)}</p>
      <div class="champ" style="margin:14px 0;">
        <label for="salon-discord-id">Identifiant du salon</label>
        <input type="text" id="salon-discord-id" inputmode="numeric" autocomplete="off" placeholder="ex. 123456789012345678">
        <p class="champ-erreur cache" id="salon-discord-erreur"></p>
      </div>
      <div style="display:flex;gap:12px;flex-wrap:wrap;">
        <button type="button" class="btn btn-danger" style="flex:1;" data-non>Annuler</button>
        <button type="button" class="btn btn-or" style="flex:1;" data-oui>Envoyer</button>
      </div></div>`;
    const champ = fond.querySelector("#salon-discord-id");
    const erreur = fond.querySelector("#salon-discord-erreur");
    const boutons = [...fond.querySelectorAll("button")];
    const fin = valeur => { document.removeEventListener("keydown", clavier, true); fond.remove(); verrouillerDefilement(false); avant?.focus?.(); resolve(valeur); };
    const valider = () => {
      const v = champ.value.trim();
      if (!SALON_ID_VALIDE.test(v)) { erreur.textContent = "Identifiant invalide : uniquement des chiffres (celui du salon Discord)."; erreur.classList.remove("cache"); champ.focus(); return; }
      fin(v);
    };
    const clavier = e => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); fin(null); }
      else if (e.key === "Tab") {
        e.preventDefault();
        const items = [champ, ...boutons], i = items.indexOf(document.activeElement);
        items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
      }
    };
    fond.querySelector("[data-oui]").addEventListener("click", valider);
    fond.querySelector("[data-non]").addEventListener("click", () => fin(null));
    champ.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); valider(); } });
    fond.addEventListener("click", e => { if (e.target === fond) fin(null); });
    document.addEventListener("keydown", clavier, true);
    document.body.append(fond);
    verrouillerDefilement(true);
    champ.focus();
  });
}

// Envoi sur Discord : le serveur trouve le salon (contrat, demande, client, rouvert au besoin) ; il ne le demande que s'il
// n'en a aucun d'utilisable (actionFactureLigne)
function envoyerFactureDiscord(id) {
  const f = FACTURES_TOUTES.find(x => x.id === id) || (FACTURE_COURANTE?.id === id ? FACTURE_COURANTE : null);
  actionFactureLigne(id, "discord", { libelle: estDevis(f) ? "Devis envoyé sur Discord" : "Facture envoyée sur Discord", confirmation: null });
}
// Demander l'accord du client : un lien personnel, dans le salon de la demande ou du client
function demanderAccordDevis(f, { sansConfirmer = false } = {}) {
  const validite = f.dateEcheance ? `jusqu’au ${formaterJourFr(f.dateEcheance)}` : "7 jours";
  return actionFactureLigne(f.id, "signature", { libelle: "Demande d’accord envoyée",
    confirmation: sansConfirmer ? null : { texte: `Un lien personnel, valable ${validite}, est envoyé dans le salon Discord du client. Il y relit le devis, se connecte avec Discord, puis donne son accord ou le refuse ; un nouveau lien remplace l’ancien.`, titre: "Demander l’accord du client ?", bouton: "Envoyer le lien" } });
}

// changer de statut / créer un avoir, depuis le pied de la fiche ouverte : recharge la liste et redessine la fiche
async function actionFactureLigne(id, route, { libelle, confirmation, corps }) {
  if (confirmation && !(await gestion.confirmer(confirmation.texte, confirmation.titre, confirmation.bouton, { danger: !!confirmation.danger }))) return;
  try {
    await socle.api(`/api/compta/factures/${id}/${route}`, { method: "POST", body: corps });
    gestion.notifier(`${libelle} ✓`);
    await chargerFactures();
    if (FACTURE_COURANTE?.id === id) await ouvrirFactureForm(id);
  } catch (e) {
    // aucun salon utilisable : son identifiant est demandé (jamais mémorisé), puis l'envoi repart
    if (e.data?.salonRequis) {
      const salonId = await demanderSalonDiscord({ titre: route === "signature" ? "Demander l’accord du client" : "Envoyer sur Discord", texte: e.message });
      if (salonId) await actionFactureLigne(id, route, { libelle, corps: { salonId } });
      return;
    }
    gestion.message("zone-message-modale-facture", "Action impossible : " + e.message);
  }
}

peuplerFiltres();
document.getElementById("factures-filtre-source").addEventListener("change", e => {
  FACTURES_SOURCE = e.target.value;
  afficherFactures();
});
// ?statut=attente (lien « À traiter » de l'Accueil) : filtre posé d'entrée ; une valeur inconnue est ignorée
const STATUT_DEMANDE = new URLSearchParams(location.search).get("statut");
if (STATUT_DEMANDE && Object.prototype.hasOwnProperty.call(LIBELLES_STATUT_FILTRE, STATUT_DEMANDE)) {
  document.getElementById("factures-filtre-statut").value = FACTURES_STATUT = STATUT_DEMANDE;
}
document.getElementById("factures-filtre-statut").addEventListener("change", e => {
  FACTURES_STATUT = e.target.value;
  afficherFactures();
});
document.getElementById("factures-recherche").addEventListener("input", afficherFactures);
document.getElementById("factures-filtres-reinitialiser").addEventListener("click", () => {
  // dispatchEvent("change") et pas seulement .value= : ameliorerSelect garde sa propre pastille de couleur (statut)
  // synchronisée par un écouteur « change », pas par la lecture directe de .value ; le listener « change » de chaque
  // select met lui-même FACTURES_SOURCE/FACTURES_STATUT à jour et réaffiche la liste
  ["factures-filtre-source", "factures-filtre-statut"].forEach(id => {
    const select = document.getElementById(id);
    select.value = "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  document.getElementById("factures-recherche").value = "";
  afficherFactures();
});

// table d'articles, partagée entre une commande Discord et une saisie manuelle (même forme : name/quantity/unitPrice)
function tableArticlesFacture(articles) {
  if (!Array.isArray(articles) || !articles.length) return "";
  return `<table class="table-admin"><thead><tr><th>Article</th><th style="text-align:right;">Qté</th><th style="text-align:right;">Prix unitaire</th></tr></thead><tbody>${
    articles.map(a => `<tr><td>${echapper(a.name)}</td><td style="text-align:right;">${a.quantity}</td><td style="text-align:right;">${formaterArgentStats(a.unitPrice)}</td></tr>`).join("")
  }</tbody></table>`;
}
// phrase « source » du détail : ce que le bot a réellement envoyé, propre à chaque événement (docs/webhooks.md) —
// ne répète pas labelSourceFacture (déjà affiché en badge dans l'en-tête). Ticket et statut logistique de la
// commande (order.updated) ne sont pas affichés : le statut de paiement l'est déjà ailleurs (badge), le ticket n'est
// pas utile à la Direction. Métier du joueur (monitoring.invoice, jobId) non plus : c'est l'identifiant de
// l'entreprise elle-même, pas une information propre à cette facture.
function detailSourceFacture(f) {
  const d = f.details || {};
  if (f.source === "order") return d.confirmed ? "Confirmée" : "";
  if (f.source === "boutique") return d.commandeId ? `Commande n° ${String(Number(d.commandeId)).padStart(4, "0")} de la boutique` : "Boutique";
  if (f.source === "monitoring") return `${echapper(d.playerName) || "Joueur inconnu"}${d.description ? ` · « ${echapper(d.description)} »` : ""}`;
  return `Saisie à la main${f.saisiePar ? ` par ${echapper(f.saisiePar)}` : ""}`;
}
// Aperçu à l'écran, jamais un fichier téléchargé ni l'impression du navigateur : print() gèle le navigateur embarqué
// de l'ordinateur en jeu et obligerait le joueur à fermer FiveM (docs/design.md §10). La personne capture l'écran
// elle-même (outil habituel de son système) ; « Plein écran » (gestion.js, pleinEcran) aide à cadrer la capture.
function rendreDocumentFacture(f) {
  const d = f.details || {};
  const articles = Array.isArray(d.articles) ? d.articles : [];
  // une facture en jeu (monitoring) n'a pas de sous-total/livraison/réduction détaillés, seulement un total
  const detail = f.source !== "monitoring";
  const note = detailSourceFacture(f);
  return `<div class="facture-doc">
    <header class="facture-doc-entete">
      <div class="facture-doc-marque"><img src="/assets/logo-mini.png" alt="" class="facture-doc-logo"><strong>${echapper(socle.nomSite)}</strong></div>
      <div class="facture-doc-ref">
        <span class="facture-doc-ref-libelle">${estDevis(f) ? "Devis" : "Facture"}</span>
        <strong>${echapper(f.numeroFacture) || `N° ${f.id}`}</strong>
        <span class="facture-doc-date">${echapper(formaterDateAdmin(f.dateFacture))}${f.dateEcheance ? ` · ${estDevis(f) ? "valable jusqu’au" : "échéance"} ${echapper(formaterDateAdmin(f.dateEcheance))}` : ""}</span>
      </div>
    </header>
    <div class="facture-doc-bandeau" aria-hidden="true"></div>
    <div class="facture-doc-infos">
      <div><span class="facture-doc-petit">Client</span><strong>${echapper(f.clientNom) || "Client inconnu"}</strong></div>
      <div><span class="facture-doc-petit">Statut</span>${badgeStatutDoc(codeStatut(f))}</div>
    </div>
    ${articles.length ? `<table class="facture-doc-table"><thead><tr><th>Article</th><th>Qté</th><th>Prix unitaire</th><th>Montant</th></tr></thead><tbody>${
      articles.map(a => `<tr><td>${echapper(a.name)}</td><td>${echapper(a.quantity)}</td><td>${formaterArgentStats(a.unitPrice)}</td><td>${formaterArgentStats(a.quantity * a.unitPrice)}</td></tr>`).join("")
    }</tbody></table>` : ""}
    <div class="facture-doc-totaux">
      ${detail ? `<div><span>Sous-total</span><span>${formaterArgentStats(f.sousTotal)}</span></div>
      <div><span>Livraison</span><span>${formaterArgentStats(f.livraison)}</span></div>
      ${f.reduction ? `<div><span>Réduction</span><span>${formaterArgentStats(-f.reduction)}</span></div>` : ""}` : ""}
      <div class="facture-doc-total"><span>Total</span><span>${formaterArgentStats(f.total)}</span></div>
    </div>
    ${f.rib && !estDevis(f) ? `<div class="facture-doc-rib"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 2 7.5V9h20V7.5zM4 10.5h3V18H4zM8.7 10.5h2.6V18H8.7zM12.7 10.5h2.6V18h-2.6zM17 10.5h3V18h-3zM2.5 19.5h19V22h-19z"/></svg><span>RIB : <strong>${echapper(formaterRib(f.rib))}</strong></span></div>` : ""}
    ${note ? `<p class="facture-doc-note">${note}</p>` : ""}
  </div>`;
}
function ouvrirApercuFacture(f) {
  if (!f) return;
  document.getElementById("titre-modale-apercu-facture").textContent = `${estDevis(f) ? "Devis" : "Facture"} ${numeroDocument(f)}`;
  document.getElementById("apercu-facture-corps").innerHTML = rendreDocumentFacture(f);
  document.getElementById("modale-apercu-facture").classList.remove("cache");
  document.getElementById("fermer-modale-apercu-facture").focus();
}
function fermerApercuFacture() { document.getElementById("modale-apercu-facture").classList.add("cache"); }
pleinEcran(document.getElementById("bouton-apercu-plein-ecran"), document.getElementById("apercu-facture-boite"));
document.getElementById("fermer-modale-apercu-facture").addEventListener("click", fermerApercuFacture);
document.getElementById("modale-apercu-facture").addEventListener("click", ev => { if (ev.target.id === "modale-apercu-facture") fermerApercuFacture(); });

// Copie de l'aperçu en image (presse-papiers), un seul rendu déclenché par le clic — jamais généré à l'avance ni en
// boucle. Un canvas obtenu d'un SVG <foreignObject> (sans bibliothèque) est rendu « entaché » par Chrome dès qu'il
// contient du HTML, même de même origine sans rien d'externe (vérifié) : toBlob() le refuse toujours. html2canvas
// (gestion/vendor/, ~45 Ko compressé) contourne ça en dessinant lui-même sur le canvas (texte, formes, images), sans
// jamais passer par un <foreignObject> ; chargé seulement au premier clic, jamais au chargement de la page.
let html2canvasPromise = null;
function chargerHtml2Canvas() {
  if (!html2canvasPromise) html2canvasPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/gestion/vendor/html2canvas.min.js";
    s.onload = () => resolve(window.html2canvas);
    s.onerror = () => reject(new Error("bibliothèque de capture introuvable"));
    document.head.appendChild(s);
  });
  return html2canvasPromise;
}
// Badge de statut dessiné à la main sur un canvas (fond en pilule + texte), puis collé comme une image figée dans
// le clone qu'html2canvas capture plus bas : ses propres essais (point en ::before, en élément séparé, en caractère
// dans le texte) donnaient tous un résultat correct à l'écran mais décalé une fois rendu par html2canvas. Une image
// déjà prête n'a plus aucune mise en page à refaire, seulement des pixels à recopier tels quels.
function imageBadgeStatut(noeudBadge) {
  const cs = getComputedStyle(noeudBadge);
  const dpr = Math.min(devicePixelRatio || 1, 2) * 2;   // texte minuscule : une marge de netteté en plus
  const w = noeudBadge.offsetWidth, h = noeudBadge.offsetHeight;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(w * dpr); canvas.height = Math.ceil(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.fillStyle = cs.backgroundColor;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(0, 0, w, h, h / 2);
  else { const r = h / 2; ctx.moveTo(r, 0); ctx.arcTo(w, 0, w, h, r); ctx.arcTo(w, h, 0, h, r); ctx.arcTo(0, h, 0, 0, r); ctx.arcTo(0, 0, w, 0, r); }
  ctx.fill();
  ctx.fillStyle = cs.color;
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  if ("letterSpacing" in ctx) ctx.letterSpacing = cs.letterSpacing;
  // le canvas ne respecte pas text-transform tout seul : majuscules imposées à la main si la règle CSS les demande
  const texte = cs.textTransform === "uppercase" ? noeudBadge.textContent.trim().toUpperCase() : noeudBadge.textContent.trim();
  ctx.fillText(texte, w / 2, h / 2 + 1);
  return { url: canvas.toDataURL("image/png"), w, h };
}
// Bloc RIB dessiné sur un canvas, comme le badge : html2canvas descend son texte par rapport au cadre et à l'icône.
function imageBlocRib(noeud) {
  const cs = getComputedStyle(noeud), svg = noeud.querySelector("svg"), span = noeud.querySelector("span"), fort = noeud.querySelector("strong");
  const dpr = Math.min(devicePixelRatio || 1, 2) * 2;
  const w = noeud.offsetWidth, h = noeud.offsetHeight;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(w * dpr); canvas.height = Math.ceil(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const bord = parseFloat(cs.borderTopWidth) || 0;
  ctx.strokeStyle = cs.borderTopColor; ctx.lineWidth = bord;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(bord / 2, bord / 2, w - bord, h - bord, parseFloat(cs.borderTopLeftRadius) || 0); else ctx.rect(bord / 2, bord / 2, w - bord, h - bord);
  ctx.stroke();
  const r = noeud.getBoundingClientRect(), rs = svg.getBoundingClientRect();
  ctx.save();
  ctx.translate(rs.left - r.left, rs.top - r.top); ctx.scale(rs.width / 24, rs.height / 24);
  ctx.fillStyle = getComputedStyle(svg).fill;
  ctx.fill(new Path2D(svg.querySelector("path").getAttribute("d")));
  ctx.restore();
  const ss = getComputedStyle(span), sf = getComputedStyle(fort), x = span.getBoundingClientRect().left - r.left;
  const intro = "RIB : ";
  ctx.textBaseline = "middle"; ctx.fillStyle = ss.color;
  ctx.font = `${ss.fontWeight} ${ss.fontSize} ${ss.fontFamily}`;
  ctx.fillText(intro, x, h / 2 + 1);
  const largeur = ctx.measureText(intro).width;
  ctx.font = `${sf.fontWeight} ${sf.fontSize} ${sf.fontFamily}`;
  ctx.fillText(fort.textContent, x + largeur, h / 2 + 1);
  return { url: canvas.toDataURL("image/png"), w, h };
}
async function imageDepuisApercu(noeud) {
  const html2canvas = await chargerHtml2Canvas();
  const dpr = Math.min(devicePixelRatio || 1, 2);   // net sans générer une image inutilement lourde
  if (document.fonts?.ready) await document.fonts.ready;   // métriques de police correctes avant de dessiner le badge
  const badgeNoeud = noeud.querySelector(".facture-doc-statut");
  const badge = badgeNoeud ? imageBadgeStatut(badgeNoeud) : null;
  const ribNoeud = noeud.querySelector(".facture-doc-rib");
  const rib = ribNoeud ? imageBlocRib(ribNoeud) : null;
  const canvas = await html2canvas(noeud, {
    scale: dpr, backgroundColor: getComputedStyle(noeud).backgroundColor,
    onclone: doc => {
      const rb = rib && doc.querySelector(".facture-doc-rib");
      if (rb) {
        const note = rb.nextElementSibling;   // la règle « .facture-doc-rib + .facture-doc-note » ne voit plus l'image
        if (note?.classList.contains("facture-doc-note")) Object.assign(note.style, { borderTop: "0", paddingTop: "0", marginTop: "22px" });
        rb.outerHTML = `<img src="${rib.url}" alt="RIB" style="width:${rib.w}px;height:${rib.h}px;display:block;margin-top:26px;">`;
      }
      // l'ombre portée (plusieurs couches floutées, var(--shadow)) rend comme un bloc gris plein : html2canvas ne
      // sait pas flouter un box-shadow. Retirée sur le clone qu'il capture, jamais sur l'aperçu affiché à l'écran.
      const carte = doc.querySelector(".facture-doc");
      if (carte) carte.style.boxShadow = "none";
      const b = badge && doc.querySelector(".facture-doc-statut");
      if (b) b.outerHTML = `<img src="${badge.url}" alt="${echapper(b.textContent.trim())}" style="width:${badge.w}px;height:${badge.h}px;display:inline-block;">`;
    },
  });
  return await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("export de l'image impossible")), "image/png"));
}
// bouton affiché seulement si le navigateur sait copier une image (pas l'ancien navigateur embarqué de l'ordinateur
// en jeu) : « Plein écran » + capture manuelle restent la solution de repli, déjà en place.
// Dans le cadre du jeu, la permission « clipboard-write » n'est pas donnée : le bouton reste caché (capture d'écran).
if (window.ClipboardItem && navigator.clipboard?.write && (document.permissionsPolicy || document.featurePolicy)?.allowsFeature("clipboard-write") !== false) document.getElementById("bouton-apercu-copier").classList.remove("cache");
document.getElementById("bouton-apercu-copier").addEventListener("click", async (ev) => {
  const bouton = ev.currentTarget;
  bouton.disabled = true;
  try {
    const blob = await imageDepuisApercu(document.querySelector("#apercu-facture-corps .facture-doc"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    gestion.notifier("Image copiée dans le presse-papiers ✓");
  } catch (e) {
    gestion.notifier("Impossible de copier l'image : " + (e?.message || "erreur inconnue"), "erreur");
  } finally {
    bouton.disabled = false;
  }
});

async function supprimerFactureCourante() {
  const f = FACTURE_COURANTE;
  if (!f) return;
  const ok = estDevis(f)
    ? await gestion.confirmer("Ce devis sera définitivement supprimé.", "Supprimer ce devis ?", "Supprimer le devis")
    : await gestion.confirmer("Cette facture saisie à la main sera définitivement supprimée.", "Supprimer cette facture ?", "Supprimer la facture");
  if (!ok) return;
  try {
    await socle.api(`/api/compta/factures/${f.id}`, { method: "DELETE" });
    fermerModaleFactureForm();
    chargerFactures();
  } catch (e) {
    gestion.message("zone-message-factures", `Impossible de supprimer ${estDevis(f) ? "ce devis" : "cette facture"} : ` + e.message);
  }
}

// récapitulatif d'une facture reçue du bot (montants non modifiables) : valeurs du serveur, jamais recalculées côté
// client ; la ventilation (sous-total/livraison/réduction) n'a de sens que pour une commande Discord — un paiement
// constaté en jeu (monitoring) n'a ni livraison ni réduction, sous-total = total
function remplirRecapitulatifLecture(f) {
  const detail = f.source !== "monitoring";
  document.getElementById("facture-apercu-articles-ligne").classList.toggle("cache", !detail);
  document.getElementById("facture-apercu-livraison-ligne").classList.toggle("cache", !detail);
  document.getElementById("facture-apercu-reduction-ligne").classList.toggle("cache", !detail || !f.reduction);
  document.getElementById("facture-apercu-articles").textContent = formaterArgentStats(f.sousTotal);
  document.getElementById("facture-apercu-livraison").textContent = formaterArgentStats(f.livraison);
  document.getElementById("facture-apercu-reduction-libelle").textContent = "Réduction";
  document.getElementById("facture-apercu-reduction").textContent = formaterArgentStats(-f.reduction);
  document.getElementById("facture-total-apercu").textContent = formaterArgentStats(f.total);
}

// ---- commission de l'émetteur (détail interne) ----
let COMMISSION_TAUX = 0;   // taux du réglage, pour une facture en cours de création (venu de la liste, ou des Réglages)
let EMETTEURS = [], EMETTEURS_LUS = null;
const pourcentFr = v => `${String(v).replace(".", ",")} %`;
// `choisir` : le champ Émetteur est proposé (facture saisie à la main, toujours due, qui porte ou va porter un taux)
async function preparerCommission(f, choisir) {
  const champ = document.getElementById("facture-emetteur-champ"), select = document.getElementById("facture-emetteur");
  const c = f?.commission;
  choisir = choisir && (f ? !!c?.taux : CREATION.nature !== "devis" && COMMISSION_TAUX > 0);
  champ.classList.toggle("cache", !choisir);
  if (choisir) {
    // chargés au premier besoin, gardés le temps de la page ; un échec n'est pas gardé
    try { EMETTEURS = (await (EMETTEURS_LUS ||= socle.api("/api/compta/facturation/emetteurs"))).emetteurs; }
    catch (e) { EMETTEURS_LUS = null; EMETTEURS = []; gestion.message("zone-message-modale-facture", "La liste des émetteurs n’a pas pu se charger (" + e.message + "). Rouvrez la facture."); }
    const liste = [...EMETTEURS];
    // fiche partie ou sans compte Discord depuis : elle reste affichée sur ses anciennes factures
    if (c?.emetteurId && !liste.some(e => e.id === c.emetteurId)) liste.push({ id: c.emetteurId, nom: c.emetteurNom, grade: c.emetteurActif ? "sans compte Discord relié" : "n’est plus employé" });
    // liste habillée et avec recherche (l'effectif peut être long), comme le choix d'un employé dans Sanctions
    remplirSelect(select, liste.map(e => ({ valeur: e.id, libelle: `${e.nom} — ${e.grade}` })), { placeholder: "Aucun émetteur", rechercher: true });
    select.value = c?.emetteurId ? String(c.emetteurId) : "";   // après le repeuplage, qui garderait le choix de la facture d'avant
    select.disabled = !!c?.verrouillee;
  }
  dessinerCommission();
}
function dessinerCommission() {
  const bloc = document.getElementById("facture-commission"), f = FACTURE_COURANTE;
  const c = f?.commission, reg = c?.regularisation;
  const champ = document.getElementById("facture-emetteur-champ"), select = document.getElementById("facture-emetteur");
  const saisie = !champ.classList.contains("cache");
  const taux = c?.taux ?? (!f && saisie ? COMMISSION_TAUX : 0);
  let html = "";
  if (taux) {
    const id = saisie ? Number(select.value) || null : c?.emetteurId ?? null;
    const nom = id === null ? null : id === c?.emetteurId ? c.emetteurNom : EMETTEURS.find(e => e.id === id)?.nom;
    // en cours de saisie, le montant suit les articles et la réduction ; sinon celui du serveur (figé si la semaine l'est)
    const sousTotal = articlesFactureValides().reduce((s, a) => s + a.quantity * a.unitPrice, 0);
    const reduction = Math.round(sousTotal * (Number(document.getElementById("facture-reduction").value) || 0) / 100);
    const enSaisie = !document.getElementById("facture-saisie").classList.contains("cache");
    const montant = enSaisie && saisie && !c?.verrouillee ? Math.round((sousTotal - reduction) * Math.round(taux * 10) / 1000) : c?.montant ?? 0;
    const annulee = c?.annulee;
    const valeur = id === null ? "Aucune" : annulee ? "Annulée" : formaterArgentStats(montant);
    const note = id === null ? `Aucun émetteur choisi.${saisie && !c?.verrouillee ? ` Choisissez-en un pour lui verser ${pourcentFr(taux)} (taux de cette facture).` : ""}`
      : c?.verrouillee ? `Semaine du ${jourCourtFacture(c.semaine)} validée : figée dans sa fiche de paie.`
      : annulee ? "Facture annulée : la commission n’est plus comptée dans sa paie."
      : "Interne : n’apparaît pas sur la facture. Comptée dans sa paie de la semaine de la facture.";
    const trace = c?.trace && id === c.emetteurId ? ` ${c.emetteurId ? "Émetteur choisi" : "Émetteur retiré"} par ${echapper(c.trace.par)} le ${echapper(jourHeureFr(c.trace.le))}.` : "";
    html = `<div class="facture-commission-tete"><span>Commission${nom ? ` de ${echapper(nom)}` : ""} · ${pourcentFr(taux)}</span><strong class="${id === null || annulee ? "sans" : ""}">${valeur}</strong></div><p>${note}${trace}</p>`;
  }
  if (reg) html += `<p class="facture-commission-regularisation">${gestion.ico("alerte")} <span>À régulariser : ${echapper(reg.nom)} a touché ${formaterArgentStats(reg.montant)} de commission sur la facture ${echapper(reg.factureNumero)}, semaine du ${jourCourtFacture(reg.semaine)} déjà validée. La fiche de paie ne change pas.</span></p>`;
  bloc.innerHTML = html;
  bloc.classList.toggle("cache", !html);
}
document.getElementById("facture-emetteur").addEventListener("change", dessinerCommission);

champDateFr(document.getElementById("facture-date"));
champDateFr(document.getElementById("facture-echeance"));

// Ouvre le panel pour créer (id absent), consulter ou modifier (id présent) une facture — même panel, comme la fiche
// employé de Ressources humaines (gestion/rh.js, ouvrirFicheEmploye). Saisie (facturation-saisie.js) à la création ou sur
// une facture saisie à la main qui n'est ni un avoir ni un devis devenu commande (routes/compta.ts) ; sinon lecture.
// ce que la création en cours établit : une facture ou un devis, éventuellement pour une demande (bouton « Établir un devis » /
// « Facturer directement » de la page Demandes : ?nouveau=devis&demande=<id>) ou d'après un modèle (« Dupliquer »)
let CREATION = { nature: "facture", demande: null };
async function ouvrirFactureForm(id, creation = { nature: "facture", demande: null }) {
  gestion.message("zone-message-modale-facture", "");
  let f = null;
  if (id) {
    try { f = await socle.api(`/api/compta/factures/${id}`); }
    catch (e) { gestion.message("zone-message-factures", "Impossible d'ouvrir cette facture : " + e.message); return; }
  }
  FACTURE_COURANTE = f;
  CREATION = creation;
  const devis = f ? estDevis(f) : creation.nature === "devis";
  const commande = f?.statutPaiement === "COMMANDE";
  // un avoir reprend tels quels les montants qu'il annule ; il faut aussi le droit de gérer ce que c'est (devis ou facture)
  const editable = (!f || (f.source === "manuel" && !f.avoirDeId && !commande)) && peutFacturation(devis ? "devis" : "factures");

  noteContratFacture(f?.contratId ? { debut: f.periodeDebut?.slice(0, 10), fin: f.periodeFin?.slice(0, 10) } : null);
  etatSignatureFacture(f);
  banniereCommande(f);
  document.getElementById("titre-modale-facture-form").textContent = f ? `${devis ? "Devis" : "Facture"} ${numeroDocument(f)}` : devis ? "Nouveau devis" : "Nouvelle facture";

  // provenance, détail de la source et statut : seulement pour une facture existante
  document.getElementById("facture-infos").classList.toggle("cache", !f);
  if (f) {
    const detail = detailSourceFacture(f);
    document.getElementById("facture-infos-texte").innerHTML = devis
      ? `${f.saisiePar ? `Saisi par ${echapper(f.saisiePar)}` : "Saisi à la main"}${f.demandeNom ? ` · Demande de ${echapper(f.demandeNom)}` : ""}`
      : `${echapper(labelSourceFacture(f.source))}${detail ? ` · ${detail}` : ""}`;
    document.getElementById("facture-infos-statut").innerHTML = badgeStatutFacture(codeStatut(f));
  }
  const noteAvoir = f?.avoirDeId ? `Avoir émis pour la facture n° ${f.avoirDeId}.` : f?.avoirEmis ? "Un avoir a été émis pour cette facture." : "";
  document.getElementById("facture-note-avoir").textContent = noteAvoir;
  document.getElementById("facture-note-avoir").classList.toggle("cache", !noteAvoir);

  document.querySelectorAll("#formulaire-facture .champ-erreur").forEach(p => p.classList.add("cache"));
  document.getElementById("facture-saisie").classList.toggle("cache", !editable);
  document.getElementById("facture-lecture").classList.toggle("cache", editable);
  // le RIB figure sur une facture, pas sur un devis : un devis reçoit le RIB par défaut du serveur et le garde en devenant facture
  document.getElementById("facture-rib-edition").classList.toggle("cache", !editable || devis);
  document.getElementById("facture-rib").value = f ? f.rib || "" : RIB_DEFAUT;
  document.querySelector(".facture-total-apercu-bloc").classList.toggle("cache", editable);
  if (editable) ouvrirSaisie(f, creation);
  else {
    const texte = (idChamp, v) => { document.getElementById(idChamp).textContent = v; };
    texte("facture-lecture-numero-libelle", `N° de ${devis ? "devis" : "facture"}`);
    texte("facture-lecture-date-libelle", `Date ${devis ? "du devis" : "de la facture"}`);
    texte("facture-lecture-echeance-libelle", devis ? "Valable jusqu’au" : "Date d’échéance");
    texte("facture-lecture-client", f.clientNom || "Client inconnu");
    texte("facture-lecture-numero", f.numeroFacture || "—");
    texte("facture-lecture-date", formaterJourFr(f.dateFacture));
    texte("facture-lecture-echeance", f.dateEcheance ? formaterJourFr(f.dateEcheance) : "—");
    document.getElementById("facture-articles-lecture").innerHTML = tableArticlesFacture((f.details || {}).articles) || `<p class="champ-aide">Aucun article détaillé.</p>`;
    remplirRecapitulatifLecture(f);
  }
  // facture d'une commande : rien ne se modifie ici, sauf son émetteur (rempli à la facturation, dans Commandes)
  const emetteurSeul = !!f && f.source === "boutique" && !f.avoirDeId && !f.avoirEmis && !!f.commission?.taux && !f.commission.verrouillee && peutFacturation("factures");
  await preparerCommission(f, !devis && !f?.avoirEmis && (editable || emetteurSeul || (!!f && f.source === "boutique" && !f.avoirDeId && !!f.commission?.taux && peutFacturation("factures"))));

  dessinerPiedFacture(f, editable, emetteurSeul);

  document.getElementById("modale-facture-form").classList.remove("cache");
  (editable && !f ? document.querySelector("#nd-client input") || document.getElementById("nd-article") : document.getElementById("fermer-modale-facture-form")).focus();
}
function fermerModaleFactureForm() { document.getElementById("modale-facture-form").classList.add("cache"); }
document.getElementById("bouton-nouvelle-facture").addEventListener("click", () => ouvrirFactureForm(null));
document.getElementById("bouton-nouveau-devis").addEventListener("click", () => ouvrirFactureForm(null, { nature: "devis", demande: null }));
document.getElementById("fermer-modale-facture-form").addEventListener("click", fermerModaleFactureForm);
document.getElementById("modale-facture-form").addEventListener("click", (ev) => { if (ev.target.id === "modale-facture-form") fermerModaleFactureForm(); });

document.getElementById("formulaire-facture").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  gestion.message("zone-message-modale-facture", "");
  document.querySelectorAll("#formulaire-facture .champ-erreur").forEach(p => p.classList.add("cache"));
  const editable = !document.getElementById("facture-saisie").classList.contains("cache");
  const corps = editable ? corpsSaisie() : {};
  if (!corps) return;   // la saisie a dit quoi compléter
  const emetteur = document.getElementById("facture-emetteur");
  if (!document.getElementById("facture-emetteur-champ").classList.contains("cache") && !emetteur.disabled) corps.emetteurId = Number(emetteur.value) || null;
  if (!document.getElementById("facture-rib-edition").classList.contains("cache")) corps.rib = document.getElementById("facture-rib").value.trim();
  const accord = ev.submitter?.hasAttribute("data-accord");
  const boutons = [...document.querySelectorAll('#facture-pied button[type="submit"]')];
  boutons.forEach(b => { b.disabled = true; });
  try {
    if (FACTURE_COURANTE) {
      await socle.api(`/api/compta/factures/${FACTURE_COURANTE.id}`, { method: "PATCH", body: corps });
      if (corps.client) ndOublierConnus();
      gestion.notifier(estDevis(FACTURE_COURANTE) ? "Devis enregistré ✓" : "Facture enregistrée ✓");
      await Promise.all([ouvrirFactureForm(FACTURE_COURANTE.id), chargerFactures()]);
    } else {
      const devis = CREATION.nature === "devis";
      const { id } = await socle.api("/api/compta/factures", { method: "POST", body: { ...corps, nature: CREATION.nature, demandeId: CREATION.demande?.id } });
      if (corps.client) ndOublierConnus();
      gestion.notifier(devis ? "Devis créé ✓" : "Facture ajoutée ✓");
      choisirOnglet(devis ? "devis" : "factures");   // le document créé se retrouve dans sa liste
      await chargerFactures();
      await ouvrirFactureForm(id);   // sa fiche reste ouverte : aperçu, envoi, accord
      // un envoi qui échoue laisse le devis créé : l'erreur s'affiche dans sa fiche, à relancer depuis « Actions »
      if (accord && FACTURE_COURANTE) await demanderAccordDevis(FACTURE_COURANTE, { sansConfirmer: true });
    }
  } catch (e) {
    gestion.message("zone-message-modale-facture", e.message);
  } finally {
    boutons.forEach(b => { b.disabled = false; });
  }
});

// devis devenu commande : bandeau en tête de sa fiche
function banniereCommande(f) {
  const zone = document.getElementById("facture-commande"), c = f?.commande;
  zone.classList.toggle("cache", !c);
  zone.innerHTML = c ? `<strong>Transformé en commande n° ${echapper(c.numero)}</strong>
    <p>Le ${echapper(formaterJourFr(c.le))}${c.par ? ` par ${echapper(c.par)}` : ", après l’accord du client"}. Le devis est figé : la suite (préparation, facture) se gère dans la commande.</p>
    ${peutFacturation("commandes-voir") ? `<a class="btn btn-fantome btn-petit" href="commandes.html?commande=${Number(c.id)}">Voir la commande</a>` : ""}` : "";
}

// « Transformer en commande » : accord donné hors du site ; on ne demande que ce que le devis ne dit pas (la réception)
function transformerEnCommande(f) {
  const numero = numeroDocument(f), nb = (f.details?.articles || []).length;
  const pc = f.sousTotal ? Math.round(f.reduction / f.sousTotal * 100) : 0;
  const avant = document.activeElement;
  const fond = document.createElement("div");
  fond.className = "modale-fond modale-compacte";
  fond.innerHTML = `<div class="modale modale-compacte" style="max-width:480px;" role="dialog" aria-modal="true" aria-labelledby="tc-titre">
    <div class="modale-entete"><h2 class="modale-titre" id="tc-titre">Transformer le devis ${echapper(numero)} en commande ?</h2><button type="button" data-non aria-label="Fermer">${gestion.ico("fermer")}</button></div>
    <p class="tc-resume">Une commande « Reçue » est créée pour <b>${echapper(f.clientNom) || "ce client"}</b> avec ${nb > 1 ? `les ${nb} articles` : "l’article"} et les prix du devis${pc ? `, réduction de ${pc}\u00a0% comprise` : ""} : <b class="nowrap" id="tc-total"></b>.</p>
    <p class="champ-aide tc-client">${f.clientDiscord ? `@${echapper(f.clientDiscord)} suivra la commande dans « Mes commandes » et reçoit un message dans son salon Discord.`
      : f.demandeId ? "Le client de la demande suivra la commande dans « Mes commandes » et reçoit un message dans son salon Discord."
      : "Client sans compte Discord (devis saisi à la main) : la commande se suivra dans la gestion seulement."}</p>
    <div class="champ"><span class="label-champ fr-label" id="tc-rec">Réception</span>
      <div class="segment-mode" role="radiogroup" aria-labelledby="tc-rec">
        <button type="button" class="segment-mode-bouton" role="radio" data-reception="retrait">Retrait sur place</button>
        <button type="button" class="segment-mode-bouton" role="radio" data-reception="livraison">Livraison</button></div></div>
    <div class="champ"><label for="tc-precision">Précision <small>facultatif</small></label><input type="text" id="tc-precision" maxlength="500" placeholder="Ex. heure de passage">
      <p class="champ-aide">${f.livraison > 0 ? `Frais de livraison du devis (<span class="nowrap">${formaterArgentStats(f.livraison)}</span>) : comptés en livraison, retirés en retrait sur place. ` : ""}Le devis passe à « Commandé » et ne peut plus devenir une facture : elle se fera depuis la commande.</p></div>
    <p class="champ-erreur cache" id="tc-erreur" role="alert"></p>
    <button type="button" class="btn btn-or tc-creer" data-oui>Créer la commande</button>
  </div>`;
  let reception = f.livraison > 0 ? "livraison" : "retrait";
  // le total annoncé est celui de la commande créée : sans frais de livraison en retrait (creerCommandeDepuisDevis)
  const choisir = () => {
    fond.querySelectorAll("[data-reception]").forEach(b => { const actif = b.dataset.reception === reception; b.classList.toggle("actif", actif); b.setAttribute("aria-checked", String(actif)); });
    fond.querySelector("#tc-total").textContent = formaterArgentStats(reception === "retrait" ? f.total - f.livraison : f.total);
  };
  const fermer = () => { document.removeEventListener("keydown", clavier, true); fond.remove(); verrouillerDefilement(false); avant?.focus?.(); };
  const clavier = e => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); fermer(); }
    else if (e.key === "Tab") {
      e.preventDefault();
      const items = [...fond.querySelectorAll("button, input")], i = items.indexOf(document.activeElement);
      items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
    }
  };
  fond.addEventListener("click", async e => {
    if (e.target === fond || e.target.closest("[data-non]")) return fermer();
    const r = e.target.closest("[data-reception]");
    if (r) { reception = r.dataset.reception; choisir(); return; }
    const oui = e.target.closest("[data-oui]");
    if (!oui) return;
    oui.disabled = true;
    try {
      const c = await socle.api(`/api/compta/factures/${f.id}/commander`, { method: "POST", body: { reception, precision: fond.querySelector("#tc-precision").value } });
      fermer();
      gestion.notifier(`Commande n° ${c.numero} créée ✓`);
      await chargerFactures();
      await ouvrirFactureForm(f.id);
    } catch (err) {
      oui.disabled = false;
      const erreur = fond.querySelector("#tc-erreur");
      erreur.textContent = err.message; erreur.classList.remove("cache");
    }
  });
  document.addEventListener("keydown", clavier, true);
  document.body.append(fond);
  choisir();
  verrouillerDefilement(true);
  fond.querySelector("[data-reception].actif").focus();
}

// lecture confirmée par le client (connexion Discord) : qui et quand ; ou lien envoyé, en attente. Un devis dit où il en est (lien
// d'accord envoyé, refusé, expiré) ; la facture née d'un devis dit d'où elle vient, avec un lien vers sa demande.
const jourHeureFr = iso => {
  const d = new Date(iso), o = { timeZone: "Europe/Paris" };
  return `${d.toLocaleDateString("fr-FR", { ...o, day: "2-digit", month: "2-digit", year: "numeric" })} à ${d.toLocaleTimeString("fr-FR", { ...o, hour: "2-digit", minute: "2-digit" })}`;
};
function etatSignatureFacture(f) {
  const p = document.getElementById("facture-signature-etat"), s = f?.signature;
  const lienDemande = texte => f?.demandeId && MOI && socle.peut(MOI, "demandes-voir") ? ` <a href="/gestion/demandes.html?demande=${f.demandeId}">${echapper(texte)}</a>` : "";
  let html = "";
  if (estDevis(f)) {
    if (f.statutPaiement === "REFUSE") html = `Devis refusé${f.devisRefusePar ? ` par ${echapper(f.devisRefusePar)} (Discord)` : ""} le ${echapper(formaterJourFr(f.devisRefuseLe))}.`;
    else if (f.expire) html = `Ce devis a expiré le ${echapper(formaterJourFr(f.dateEcheance))} : le lien d’accord ne fonctionne plus. Changez sa date de validité pour le rouvrir.`;
    else if (s?.lienEnvoye) html = `Demande d’accord envoyée au client dans son salon : en attente de sa réponse, valable ${f.dateEcheance ? `jusqu’au ${echapper(formaterJourFr(f.dateEcheance))}` : "7 jours"}.`;
  } else if (f?.issueDuDevis) {
    html = s?.signeeLe
      ? `Issue du devis ${echapper(numeroDocument(f))} : bon pour accord de ${echapper(s.signeePar || "le client")} (Discord) le ${echapper(jourHeureFr(s.signeeLe))}, copie du devis conservée.${lienDemande(`Voir la demande de ${f.demandeNom}`)}`
      : `Issue du devis ${echapper(numeroDocument(f))}, transformé en facture par l’équipe (accord donné hors du site).${lienDemande(`Voir la demande de ${f.demandeNom}`)}`;
  } else if (f?.demandeId && f.demandeNom) {
    html = `Établie pour la demande de ${echapper(f.demandeNom)}.${lienDemande("Voir la demande")}`;
  } else if (s?.signeeLe) html = `Lecture confirmée par ${echapper(s.signeePar || "le client")} (Discord) le ${new Date(s.signeeLe).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" })}. Le site garde une copie figée de la facture telle qu’elle a été lue.`;
  else if (s?.lienEnvoye) html = "Lien de confirmation envoyé au client : en attente de sa lecture (valable 7 jours).";
  p.innerHTML = html;
  p.classList.toggle("cache", !html);
}

// facture d'un contrat (créée depuis son échéancier) : la note dit quelles périodes elle couvre
const jourCourtFacture = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
function noteContratFacture(p) {
  const note = document.getElementById("facture-note-contrat");
  note.textContent = p?.debut ? `Facture de contrat : périodes du ${jourCourtFacture(p.debut)} au ${jourCourtFacture(p.fin)}.` : "";
  note.classList.toggle("cache", !p?.debut);
}

// un seul appel de la coque pour toute la page (un second dessinerait le menu deux fois)
const COQUE = gestion.coque('facturation');
// sans le module « facturation », la page n'est que le catalogue de la boutique
let SANS_FACTURES = false;
COQUE.then(moi => {
  SANS_FACTURES = !!moi.modules && !moi.modules.includes("facturation");
  if (!SANS_FACTURES) return;
  document.querySelector("h1").textContent = "Catalogue";
  document.title = document.title.replace("Facturation", "Catalogue");
  SOUS_TITRES.catalogue = "Les articles de la boutique.";
  document.getElementById("facturation-sous-titre").textContent = SOUS_TITRES.catalogue;
});
COQUE.then(async moi => {
  MOI = moi;
  // page ouverte par l'un de ses trois onglets : on arrive sur le premier que le compte peut consulter
  if (!peutFacturation("factures-voir")) {
    if (peutFacturation("devis-voir")) choisirOnglet("devis");
    else {
      // catalogue seul : pas de liste à charger ; aucun des trois (adresse tapée à la main) : le dire plutôt qu'une page vide
      if (peutFacturation("catalogue")) choisirOnglet("catalogue");
      else gestion.message("zone-message-factures", "Votre grade ne donne accès ni aux factures, ni aux devis, ni au catalogue. Demandez-le à un responsable si vous en avez besoin.");
      return;
    }
  }
  await chargerFactures();
  const params = new URLSearchParams(location.search);
  // lien direct vers une facture (« Voir la facture » de la page Commandes)
  const id = Number(params.get("facture"));
  if (id) ouvrirFactureForm(id);
  // « Établir un devis » / « Facturer directement » de la page Demandes : formulaire ouvert, client repris de la demande
  const nouveau = params.get("nouveau"), idDemande = Number(params.get("demande"));
  if (["devis", "facture"].includes(nouveau) && idDemande) {
    try {
      const demande = (await socle.api("/api/demandes")).demandes.find(d => d.id === idDemande);
      if (!demande) throw new Error("Cette demande n’existe plus : rouvrez la page Demandes.");
      choisirOnglet(nouveau === "devis" ? "devis" : "factures");
      ouvrirFactureForm(null, { nature: nouveau, demande: { id: demande.id, nom: demande.nom, entrepriseNom: demande.entrepriseNom } });
    } catch (e) { gestion.message("zone-message-factures", "Impossible d’ouvrir le formulaire : " + e.message); }
  }
});

// ---------------------------------------------------------------------------
// Catalogue de prestations : raccourci de saisie (nom + prix), toujours modifiable ensuite sur la facture.
// ---------------------------------------------------------------------------
document.querySelectorAll("[data-facturation-onglet]").forEach(btn => btn.addEventListener("click", () => choisirOnglet(btn.dataset.facturationOnglet)));
// « factures » et « devis » partagent le panneau (même liste, autres filtres) ; « catalogue » a le sien
// le sous-titre décrit l'onglet affiché : un compte qui ne voit que les devis ne lit rien sur les factures du bot
const SOUS_TITRES = {
  factures: "Commande Discord et facture constatée en jeu (reçues du bot), et saisie à la main.",
  devis: "Devis saisis à la main ou établis depuis une demande, avec l’accord du client.",
  catalogue: "Les prestations proposées dans les factures et les devis (et, avec la boutique, ses articles en vente).",
  reglages: "Ce que portent les nouvelles factures, ce que devient un devis accepté, et la commission de qui émet une facture.",
};
function choisirOnglet(nom) {
  document.getElementById("facturation-sous-titre").textContent = SOUS_TITRES[nom];
  const liste = nom === "factures" || nom === "devis";
  document.querySelectorAll("[data-facturation-onglet]").forEach(b => { const actif = b.dataset.facturationOnglet === nom; b.classList.toggle("actif", actif); b.setAttribute("aria-selected", String(actif)); });
  document.getElementById("panneau-factures").classList.toggle("cache", !liste);
  document.getElementById("panneau-catalogue").classList.toggle("cache", nom !== "catalogue");
  document.getElementById("panneau-reglages").classList.toggle("cache", nom !== "reglages");
  // le bouton de l'en-tête crée ce que montre l'onglet : un devis sur « Devis », une facture sur « Factures », rien sur le catalogue
  document.getElementById("bouton-nouveau-devis").classList.toggle("cache", nom !== "devis");
  document.getElementById("bouton-nouvelle-facture").classList.toggle("cache", nom !== "factures");
  document.getElementById("actions-catalogue").classList.toggle("cache", nom !== "catalogue");
  if (liste && nom !== FACTURES_ONGLET) { FACTURES_ONGLET = nom; peuplerFiltres(); afficherFactures(); }
  if (nom === "catalogue") activerOrdreCatalogue();
  if (nom === "reglages") chargerReglagesFacturation();
}

// ---- Réglages : RIB, ce que devient un devis accepté, commission ----
let RIB_DEFAUT = "";   // dernier RIB par défaut connu (venu de la liste, ou de l'onglet Réglages)
let REGLAGES = null;   // ce qui est enregistré : pour dire ce qui ne l'est pas encore
let SUITE_CHOISIE = "facture";
const PANNEAU_REGLAGES = document.getElementById("panneau-reglages");
function changementsReglages() {
  if (!REGLAGES) return [];
  const liste = [];
  if (document.getElementById("reglages-rib").value.trim() !== REGLAGES.rib) liste.push("RIB par défaut");
  if (SUITE_CHOISIE !== REGLAGES.suiteAccord) liste.push("devis");
  if (Number(document.getElementById("reglages-commission").value) !== REGLAGES.commission) liste.push("commission");
  return liste;
}
function majReglages() {
  const rib = document.getElementById("reglages-rib").value.trim();
  document.getElementById("fr-rib-apercu").innerHTML = rib ? `Sur la facture : RIB <b>${echapper(formaterRib(rib))}</b>` : "Aucun RIB sur la facture";
  const taux = Number(document.getElementById("reglages-commission").value) || 0;
  document.getElementById("fr-exemple").innerHTML = taux > 0
    ? `Exemple : facture de <b>1\u00a0000\u00a0$</b> d’articles après réduction, hors livraison → <b>${formaterArgentStats(Math.round(taux * 10))}</b> pour l’émetteur. À 0\u00a0%, aucune commission.`
    : "À 0\u00a0%, aucune commission.";
  // « commande » impossible : le choix enregistré est gardé, le devis accepté crée la facture tant que cela dure
  const raison = REGLAGES?.sansCommande;
  document.querySelectorAll("#fr-suite-choix [data-suite]").forEach(b => {
    const actif = b.dataset.suite === (raison ? "facture" : SUITE_CHOISIE);
    b.classList.toggle("actif", actif); b.setAttribute("aria-checked", String(actif));
    b.disabled = !!raison && b.dataset.suite === "commande";
  });
  document.getElementById("fr-suite-aide").classList.toggle("cache", !!raison);
  const zone = document.getElementById("fr-impossible");
  zone.classList.toggle("cache", !raison);
  zone.innerHTML = !raison ? "" : `<strong>Créer une commande : impossible pour le moment</strong>
    <p>${raison === "bot" ? "Les commandes passent par le bot Discord (Commandes → Réglages)." : "La boutique est désactivée sur ce site."}${REGLAGES.suiteAccord === "commande" ? ` Votre choix « Créer une commande » est gardé : tant que cela dure, un devis accepté crée la facture, et le choix reprend dès que ${raison === "bot" ? "les commandes repassent par le site" : "la boutique est réactivée"}.` : " Un devis accepté crée la facture."}</p>
    ${raison === "bot" && peutFacturation("commandes-parametrer") ? '<a class="btn btn-fantome btn-petit" href="commandes.html#reglages">Réglages de la page Commandes</a>' : ""}`;
  const changes = changementsReglages(), etat = document.getElementById("fr-etat");
  // zone annoncée au lecteur d'écran : réécrite seulement quand le texte change, pas à chaque frappe
  const texte = changes.length ? `Pas encore enregistré : ${changes.join(", ")}.` : "Enregistré.";
  if (etat.textContent !== texte) etat.textContent = texte;
  etat.classList.toggle("fr-modifie", !!changes.length);
}
function afficherReglagesFacturation(r) {
  RIB_DEFAUT = r.rib; COMMISSION_TAUX = r.commission; SANS_COMMANDE = r.sansCommande;
  REGLAGES = r; SUITE_CHOISIE = r.suiteAccord;
  document.getElementById("reglages-rib").value = RIB_DEFAUT;
  document.getElementById("reglages-commission").value = COMMISSION_TAUX;
  document.getElementById("fr-taux-lu").textContent = pourcentFr(COMMISSION_TAUX);
  majReglages();
}
async function chargerReglagesFacturation() {
  if (changementsReglages().length) return;   // saisie en cours : on ne l'écrase pas en revenant sur l'onglet
  gestion.message("zone-message-reglages-facturation", "");
  // le taux change des salaires : sans « Gérer la paie », il se lit seulement (le serveur le refuse de toute façon)
  const paie = !!MOI && socle.peut(MOI, "paie");
  document.getElementById("fr-taux").classList.toggle("cache", !paie);
  document.getElementById("reglages-commission").readOnly = !paie;
  document.getElementById("reglages-commission-droit").classList.toggle("cache", paie);
  try { afficherReglagesFacturation(await socle.api("/api/compta/facturation/reglages")); }
  catch (e) { gestion.message("zone-message-reglages-facturation", `Impossible de charger les réglages : ${String(e.message).replace(/[.]+$/, "")}. Rechargez la page.`); }
}
PANNEAU_REGLAGES.addEventListener("input", majReglages);
document.getElementById("fr-suite-choix").addEventListener("click", e => {
  const b = e.target.closest("[data-suite]");
  if (b && !REGLAGES?.sansCommande) { SUITE_CHOISIE = b.dataset.suite; majReglages(); }
});
document.getElementById("formulaire-reglages-facturation").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  gestion.message("zone-message-reglages-facturation", "");
  const corps = { rib: document.getElementById("reglages-rib").value, suiteAccord: SUITE_CHOISIE };
  const champ = document.getElementById("reglages-commission");
  if (!champ.readOnly) {
    const taux = champ.value === "" ? NaN : Number(champ.value);
    if (!(taux >= 0 && taux <= 100)) { gestion.message("zone-message-reglages-facturation", "La commission doit être un pourcentage entre 0 et 100, au dixième près."); champ.focus(); return; }
    if (taux !== COMMISSION_TAUX) {
      const ok = await gestion.confirmer(`Les nouvelles factures prendront ${pourcentFr(taux)} au lieu de ${pourcentFr(COMMISSION_TAUX)}. Les factures déjà émises gardent leur taux.`, "Changer la commission ?", `Appliquer ${pourcentFr(taux)}`, { danger: false });
      if (!ok) return;
    }
    corps.commission = taux;
  }
  try {
    afficherReglagesFacturation(await socle.api("/api/compta/facturation/reglages", { method: "PUT", body: corps }));
    gestion.notifier("Réglages enregistrés ✓");
  } catch (e) { gestion.message("zone-message-reglages-facturation", e.message); }
});

let CATALOGUE = [];
let CATEGORIES = [];   // [{ id, nom }] : catégories du catalogue (bouton « Catégories »)
let CATALOGUE_INFO = { boutique: false, stockage: false };
let PRESTATION = null;          // prestation ouverte dans la fiche (null : création)
let PHOTO_EN_ATTENTE = null;    // photo choisie pendant la création : envoyée juste après (pas encore d'identifiant)
const $c = id => document.getElementById(id);
// poids d'un article : enregistré en grammes, saisi et montré en kg (« 0,75 kg »), comme le prix l'est en $
const formaterPoidsCatalogue = grammes => `${(grammes / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 3 })}\u00a0kg`;
function lirePoidsPrestation() {
  const saisi = $c("prestation-poids").value.trim();
  if (!saisi) return null;
  if (!/^\d*(?:[,.]\d{1,3})?$/.test(saisi)) return NaN;
  const grammes = Math.round(Number(saisi.replace(",", ".")) * 1000);
  return grammes > 0 && grammes <= 2_147_483_647 ? grammes : NaN;
}
const pucePrestation = a => !CATALOGUE_INFO.boutique ? "" : !a.enBoutique ? `<span class="puce puce-masquee">${SANS_FACTURES ? "Pas en vente" : "Factures seulement"}</span>` : a.disponible ? '<span class="puce puce-ok">En vente</span>' : '<span class="puce puce-alerte">Indisponible</span>';
// une carte par prestation, dans l'ordre de la boutique (même balisage que les services de la Vitrine)
function dessinerCatalogue(focusId) {
  const grille = $c("catalogue-liste");
  grille.removeAttribute("aria-busy");
  const b = CATALOGUE_INFO.boutique;
  grille.innerHTML = CATALOGUE.map(a => `
    <article class="vitrine-carte${!b || (a.enBoutique && a.disponible) ? "" : " vitrine-carte--masquee"}" data-id="${a.id}">
      <span class="vitrine-carte-photo">${a.photo ? `<img src="${echapper(a.photo)}" alt="" loading="lazy">` : '<span class="vitrine-carte-sans-photo">Pas de photo</span>'}</span>
      <span class="vitrine-carte-corps">
        <button type="button" class="vitrine-carte-ouvrir" data-prestation="${a.id}">${echapper(a.nom)}</button>
        <span class="ca-carte-prix">${formaterArgentStats(a.prix)}${b && a.poidsGrammes > 0 ? `<span class="ca-carte-poids">${formaterPoidsCatalogue(a.poidsGrammes)}</span>` : ""}</span>
        ${b ? `<span class="vitrine-carte-extrait">${a.enBoutique ? echapper(a.description) || "Pas encore de description." : (SANS_FACTURES ? "Pas en vente sur la boutique." : "Sert seulement aux factures.")}</span>` : ""}
        <span class="vitrine-carte-meta">
          <span class="catalogue-puces">${pucePrestation(a)}</span>
          <button type="button" class="vitrine-carte-poignee" aria-label="Déplacer « ${echapper(a.nom)} » (flèches haut et bas)">⠿</button>
        </span>
      </span>
    </article>`).join("") || '<p class="etat-vide" style="grid-column:1/-1;">Aucune prestation : « Nouvelle prestation » crée la première.</p>';
  if (focusId) grille.querySelector(`[data-id="${focusId}"] .vitrine-carte-poignee`)?.focus();
}
// ordre : glisser-déposé ou flèches sur la poignée (triable(), gestion.js, comme la Vitrine et la page Grades)
// Sortable (44 Ko) ne sert qu'ici : chargé à la première ouverture de l'onglet Catalogue, pas avec la page
let catalogueTriable = null;
function activerOrdreCatalogue() {
  catalogueTriable ||= new Promise(resolve => {
    const s = document.createElement("script");
    s.src = "/gestion/vendor/Sortable.min.js";
    s.onload = () => { initOrdreCatalogue(); resolve(); };
    s.onerror = () => { catalogueTriable = null; resolve(); };   // sans la bibliothèque, l'ordre reste simplement fixe
    document.head.appendChild(s);
  });
}
const initOrdreCatalogue = () => triable($c("catalogue-liste"), { ligne: ".vitrine-carte", poignee: ".vitrine-carte-poignee", surReordre: async item => {
  const ids = [...$c("catalogue-liste").querySelectorAll("[data-id]")].map(el => Number(el.dataset.id));
  try {
    await socle.api("/api/compta/catalogue/ordre", { method: "PUT", body: { ids } });
    CATALOGUE.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    dessinerCatalogue(Number(item.dataset.id));
    gestion.notifier(CATALOGUE_INFO.boutique ? "Ordre enregistré : la boutique suit le même." : "Ordre enregistré.");
  } catch (e) { gestion.notifier(e.message, "erreur"); chargerCatalogue(); }
} });
async function chargerCatalogue() {
  try {
    const r = await socle.api("/api/compta/catalogue");
    CATALOGUE = r.catalogue || []; CATEGORIES = r.categories || []; CATALOGUE_INFO = { boutique: r.boutique, stockage: r.stockage };
    $c("catalogue-aide").textContent = r.boutique ? "L’ordre est celui de la boutique et de la recherche d’articles des factures et devis. Une prestation qui ne se vend pas en ligne reste ici pour les factures."
      : "L’ordre est celui de la recherche d’articles des factures et devis. Chaque prestation remplit le nom et le prix d’un article ; l’article reste modifiable ensuite.";
    if (SANS_FACTURES) $c("catalogue-aide").textContent = "L’ordre est celui de la boutique. Un article qui n’est pas en vente reste ici.";
    dessinerCatalogue();
    if (PRESTATION) { PRESTATION = CATALOGUE.find(a => a.id === PRESTATION.id) || null; photoPrestation(); }
  } catch (e) { gestion.message("zone-message-catalogue", `Impossible de charger le catalogue : ${String(e.message).replace(/[.]+$/, "")}. Rechargez la page.`); }
}

// ---- fiche d'une prestation ----
// catégorie : choisie dans la liste réglée par le bouton « Catégories » (composant commun)
const categoriePrestation = () => CATEGORIES.find(c => String(c.id) === $c("prestation-categorie").value)?.nom || "";
const remplirCategoriesPrestation = valeur => {
  remplirSelect("prestation-categorie", CATEGORIES.map(c => ({ valeur: c.id, libelle: c.nom })), { placeholder: "Aucune catégorie" });
  $c("prestation-categorie").value = valeur ?? "";
};
function apercuPrestation() {
  const boutique = $c("prestation-boutique").checked, dispo = $c("prestation-disponible").checked;
  const nom = $c("prestation-nom").value.trim() || "Nom de l’article", cat = categoriePrestation(), desc = $c("prestation-description").value;
  $c("prestation-ligne-dispo").classList.toggle("cache", !boutique);
  $c("prestation-compteur").textContent = `${desc.length} / 160`;
  const poids = lirePoidsPrestation();   // comme sur la boutique : à côté du prix
  const photo = PHOTO_EN_ATTENTE ? URL.createObjectURL(PHOTO_EN_ATTENTE) : PRESTATION?.photo;
  $c("prestation-apercu").innerHTML = !boutique ? `<div class="ca-hors">${SANS_FACTURES ? "Pas sur la boutique : les clients ne voient pas cet article." : "Pas sur la boutique : cette prestation ne sert qu’aux factures."}</div>`
    : `<div class="apercu-carte${dispo ? "" : " apercu-carte--indispo"}"><div class="apercu-carte__visuel">${photo ? `<img src="${echapper(photo)}" alt="">` : ""}${cat ? `<span class="apercu-carte__cat">${echapper(cat)}</span>` : ""}</div>
      <div class="apercu-carte__corps"><b>${echapper(nom)}</b><p>${echapper(desc) || "&nbsp;"}</p><div class="apercu-carte__pied"><span>${formaterArgentStats(Number($c("prestation-prix").value) || 0)}${poids > 0 ? `<small>${formaterPoidsCatalogue(poids)}</small>` : ""}</span><i>${dispo ? "Ajouter" : "Indisponible"}</i></div></div></div>`;
}
function photoPrestation() {
  const p = PRESTATION, photo = PHOTO_EN_ATTENTE ? URL.createObjectURL(PHOTO_EN_ATTENTE) : p?.photo;
  $c("prestation-vignette").innerHTML = photo ? `<img src="${echapper(photo)}" alt="">` : "Pas de photo";
  $c("prestation-photo-etat").textContent = !CATALOGUE_INFO.stockage ? "Le stockage des images n’est pas configuré : demandez-le à la personne qui s’occupe du site."
    : PHOTO_EN_ATTENTE ? `« ${PHOTO_EN_ATTENTE.name} » sera enregistrée avec la prestation.`
    : p?.photo ? "Photo envoyée, réencodée en WebP." : "PNG, JPEG ou WebP, 10 Mo au plus. Sans photo, la carte garde un fond uni.";
  $c("prestation-photo-choisir").disabled = !CATALOGUE_INFO.stockage;
  $c("prestation-photo-choisir").textContent = photo ? "Remplacer la photo" : "Choisir une photo";
  $c("prestation-photo-retirer").classList.toggle("cache", !photo);
  apercuPrestation();
}
function ouvrirPrestation(id) {
  PRESTATION = CATALOGUE.find(a => a.id === id) || null;
  PHOTO_EN_ATTENTE = null;
  const p = PRESTATION || { nom: "", prix: 0, enBoutique: SANS_FACTURES, disponible: true, categorieId: null, description: "" };
  $c("prestation-titre").textContent = PRESTATION ? p.nom : "Nouvelle prestation";
  $c("prestation-nom").value = p.nom; $c("prestation-prix").value = p.prix;
  $c("prestation-poids").value = p.poidsGrammes == null ? "" : String(p.poidsGrammes / 1000).replace(".", ",");
  $c("prestation-boutique").checked = p.enBoutique; $c("prestation-disponible").checked = p.disponible;
  $c("prestation-description").value = p.description;
  remplirCategoriesPrestation(p.categorieId);
  document.querySelectorAll("#modale-prestation [data-boutique]").forEach(el => el.classList.toggle("cache", !CATALOGUE_INFO.boutique));
  $c("prestation-aide-prix").textContent = SANS_FACTURES ? "Prix et poids repris tels quels sur la boutique et dans les commandes. Poids au gramme près, par exemple 0,75 ; laissez-le vide s’il n’a pas de sens."
    : CATALOGUE_INFO.boutique ? "Prix repris tel quel dans un article de facture et sur la boutique ; poids sur la boutique et dans les commandes, au gramme près (par exemple 0,75) ; laissez-le vide s’il n’a pas de sens."
    : "Repris tels quels dans un article de facture, toujours modifiable ensuite.";
  $c("prestation-supprimer").classList.toggle("cache", !PRESTATION);
  $c("prestation-enregistrer").textContent = PRESTATION ? "Enregistrer" : "Ajouter";
  $c("prestation-modifie").hidden = true;
  gestion.message("zone-message-prestation", "");
  photoPrestation();
  $c("modale-prestation").classList.remove("cache");
  $c("prestation-nom").focus();
}
const fermerPrestation = () => { $c("modale-prestation").classList.add("cache"); PRESTATION = null; PHOTO_EN_ATTENTE = null; };
// photo : envoyée aussitôt pour une prestation existante (traitement d'images du socle), sinon juste après sa création
async function envoyerPhotoPrestation(id, fichier) {
  const corps = new FormData(); corps.append("image", fichier);
  const r = await fetch(`/api/compta/catalogue/${id}/photo`, { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" }, body: corps });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.error || "L’envoi de la photo a échoué. Réessayez avec une image PNG, JPEG ou WebP.");
}
$c("prestation-photo-choisir").addEventListener("click", () => $c("prestation-photo-fichier").click());
$c("prestation-photo-fichier").addEventListener("change", async e => {
  const fichier = e.target.files[0]; e.target.value = "";
  if (!fichier) return;
  if (!PRESTATION) { PHOTO_EN_ATTENTE = fichier; photoPrestation(); return; }
  gestion.notifier("Envoi de la photo…");
  try { await envoyerPhotoPrestation(PRESTATION.id, fichier); gestion.notifier("Photo enregistrée ✓"); await chargerCatalogue(); }
  catch (err) { gestion.message("zone-message-prestation", err.message); }
});
$c("prestation-photo-retirer").addEventListener("click", async () => {
  if (!PRESTATION) { PHOTO_EN_ATTENTE = null; photoPrestation(); return; }
  if (!await gestion.confirmer("La carte de la boutique gardera un fond uni en attendant une autre photo.", "Retirer la photo ?", "Retirer la photo")) return;
  try { await socle.api(`/api/compta/catalogue/${PRESTATION.id}/photo`, { method: "DELETE" }); gestion.notifier("Photo retirée ✓"); await chargerCatalogue(); }
  catch (err) { gestion.message("zone-message-prestation", err.message); }
});
$c("modale-prestation").addEventListener("input", () => { $c("prestation-modifie").hidden = false; apercuPrestation(); });
$c("modale-prestation").addEventListener("change", e => {
  if (e.target.type === "checkbox" || e.target.id === "prestation-categorie") { $c("prestation-modifie").hidden = false; apercuPrestation(); }
});
$c("fermer-modale-prestation").addEventListener("click", fermerPrestation);
$c("modale-prestation").addEventListener("click", e => { if (e.target.id === "modale-prestation") fermerPrestation(); });
$c("formulaire-prestation").addEventListener("submit", async e => {
  e.preventDefault();
  const corps = { nom: $c("prestation-nom").value.trim(), prix: Math.round(Number($c("prestation-prix").value)) || 0, enBoutique: $c("prestation-boutique").checked, disponible: $c("prestation-disponible").checked, categorieId: $c("prestation-categorie").value || null, description: $c("prestation-description").value.trim() };
  if (!corps.nom) { gestion.message("zone-message-prestation", "Donnez un nom à la prestation."); $c("prestation-nom").focus(); return; }
  const poidsGrammes = lirePoidsPrestation();
  if (Number.isNaN(poidsGrammes)) {
    gestion.message("zone-message-prestation", "Indiquez le poids en kg, au gramme près (par exemple 0,75), ou laissez le champ vide.");
    $c("prestation-poids").focus();
    return;
  }
  corps.poidsGrammes = poidsGrammes;
  try {
    if (PRESTATION) await socle.api(`/api/compta/catalogue/${PRESTATION.id}`, { method: "PUT", body: corps });
    else {
      const { id } = await socle.api("/api/compta/catalogue", { method: "POST", body: corps });
      if (PHOTO_EN_ATTENTE) {
        try { await envoyerPhotoPrestation(id, PHOTO_EN_ATTENTE); }
        catch (err) { await chargerCatalogue(); ouvrirPrestation(id); gestion.message("zone-message-prestation", `Prestation ajoutée, mais la photo n’a pas pu être envoyée : ${err.message}`); return; }
      }
    }
    fermerPrestation();
    gestion.notifier(`Prestation « ${corps.nom} » enregistrée ✓`);
    await chargerCatalogue();
  } catch (err) { gestion.message("zone-message-prestation", err.message); }
});
$c("prestation-supprimer").addEventListener("click", async () => {
  const p = PRESTATION;
  if (!p || !await gestion.confirmer("Les factures et commandes déjà passées la gardent.", `Supprimer « ${p.nom} » ?`, "Supprimer la prestation")) return;
  try { await socle.api(`/api/compta/catalogue/${p.id}`, { method: "DELETE" }); fermerPrestation(); gestion.notifier("Prestation supprimée ✓"); await chargerCatalogue(); }
  catch (err) { gestion.message("zone-message-prestation", err.message); }
});
$c("catalogue-liste").addEventListener("click", e => { const b = e.target.closest("[data-prestation]"); if (b) ouvrirPrestation(Number(b.dataset.prestation)); });
$c("bouton-nouvelle-prestation").addEventListener("click", () => ouvrirPrestation(null));
// le catalogue sert à qui saisit une facture ou un devis (raccourci) et à qui le tient (la route l'exige) : un simple lecteur ne le charge pas
COQUE.then(moi => {
  if (!["factures", "devis", "catalogue"].some(c => socle.peut(moi, c))) return;
  chargerCatalogue();
  if (location.hash === '#catalogue') document.querySelector('[data-facturation-onglet="catalogue"]').click();   // « Articles en vente » (Commandes)
});

// ---- catégories du catalogue : fenêtre « Catégories », comme les types de contrat (contrats.js) ----
let CATEGORIE_EN_EDITION = null;
function dessinerCategories() {
  $c("categories-compte").textContent = `${CATEGORIES.length} ${CATEGORIES.length === 1 ? "catégorie" : "catégories"}`;
  const nb = id => CATALOGUE.filter(a => a.categorieId === id).length;
  $c("categories-liste").innerHTML = CATEGORIES.length ? CATEGORIES.map(c => `
    <li class="types-ligne${CATEGORIE_EN_EDITION === c.id ? " en-edition" : ""}" data-categorie="${Number(c.id)}">
      ${CATEGORIE_EN_EDITION === c.id ? `
        <div class="types-edition-champs"><div class="champ"><label for="categorie-nom-${Number(c.id)}">Nom de la catégorie</label><input type="text" id="categorie-nom-${Number(c.id)}" value="${echapper(c.nom)}" maxlength="40" data-champ="nom"></div></div>
        <div class="types-actions">
          <button type="button" class="btn btn-or" data-enregistrer-categorie>Enregistrer</button>
          <button type="button" class="btn btn-fantome" data-annuler-categorie>Annuler</button>
        </div>` : `
        <div class="types-identite"><strong>${echapper(c.nom)}</strong><small class="types-compte">${nb(c.id) || "aucune"} ${nb(c.id) > 1 ? "prestations" : "prestation"}</small></div>
        <div class="types-actions">
          <button type="button" class="btn btn-fantome" data-modifier-categorie>Modifier</button>
          <button type="button" class="types-supprimer" data-supprimer-categorie>Supprimer</button>
        </div>`}
    </li>`).join("") : '<li class="types-vide">Aucune catégorie. Ajoutez-en une ci-dessous.</li>';
}
async function categoriesModifiees(promesse, notification) {
  try {
    CATEGORIES = (await promesse).categories || [];
    gestion.message("zone-message-categories", "");
    CATEGORIE_EN_EDITION = null;
    if (notification) gestion.notifier(notification);
    await chargerCatalogue();   // les cartes affichent le nom de leur catégorie
    dessinerCategories();
    return true;
  } catch (e) { gestion.message("zone-message-categories", e.message); return false; }
}
let OUVREUR_CATEGORIES = null;
$c("bouton-categories").addEventListener("click", () => {
  OUVREUR_CATEGORIES = document.activeElement;
  CATEGORIE_EN_EDITION = null;
  dessinerCategories();
  gestion.message("zone-message-categories", "");
  $c("modale-categories").classList.remove("cache");
  $c("categorie-nom").focus();
});
const fermerCategories = () => { $c("modale-categories").classList.add("cache"); (OUVREUR_CATEGORIES?.isConnected ? OUVREUR_CATEGORIES : $c("bouton-categories")).focus(); };
$c("fermer-modale-categories").addEventListener("click", fermerCategories);
$c("modale-categories").addEventListener("click", e => { if (e.target.id === "modale-categories") fermerCategories(); });
$c("form-categorie").addEventListener("submit", e => {
  e.preventDefault();
  const nom = $c("categorie-nom").value.trim();
  if (!nom) { gestion.message("zone-message-categories", "Donnez un nom à la catégorie avant de l’ajouter."); $c("categorie-nom").focus(); return; }
  categoriesModifiees(socle.api("/api/compta/catalogue/categories", { method: "POST", body: { nom } }), `Catégorie « ${nom} » ajoutée ✓`)
    .then(ok => { if (ok) { $c("categorie-nom").value = ""; $c("categorie-nom").focus(); } });
});
$c("categories-liste").addEventListener("click", async e => {
  const ligne = e.target.closest("[data-categorie]");
  if (!ligne) return;
  const id = Number(ligne.dataset.categorie), c = CATEGORIES.find(x => x.id === id);
  if (e.target.closest("[data-modifier-categorie]")) { CATEGORIE_EN_EDITION = id; dessinerCategories(); $c(`categorie-nom-${id}`).focus(); }
  else if (e.target.closest("[data-annuler-categorie]")) { CATEGORIE_EN_EDITION = null; dessinerCategories(); document.querySelector(`[data-categorie="${id}"] [data-modifier-categorie]`)?.focus(); }
  else if (e.target.closest("[data-enregistrer-categorie]")) {
    const nom = ligne.querySelector('[data-champ="nom"]').value.trim();
    if (!nom) { gestion.message("zone-message-categories", "Donnez un nom à la catégorie."); return; }
    categoriesModifiees(socle.api(`/api/compta/catalogue/categories/${id}`, { method: "PUT", body: { nom } }), "Catégorie renommée ✓");
  } else if (e.target.closest("[data-supprimer-categorie]")) {
    const n = CATALOGUE.filter(a => a.categorieId === id).length;
    if (!await gestion.confirmer(n ? `${n} ${n > 1 ? "prestations restent" : "prestation reste"} au catalogue, sans catégorie.` : "Aucune prestation n’y est rangée.", `Supprimer « ${c?.nom} » ?`, "Supprimer la catégorie")) return;
    categoriesModifiees(socle.api(`/api/compta/catalogue/categories/${id}`, { method: "DELETE" }), "Catégorie supprimée.");
  }
});
$c("categories-liste").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset.champ === "nom") { e.preventDefault(); e.target.closest("[data-categorie]").querySelector("[data-enregistrer-categorie]").click(); } });
