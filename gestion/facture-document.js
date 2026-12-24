/* GESTION — le document d'une facture ou d'un devis : son HTML (aperçu) et son image, copiée ou envoyée sur Discord.
   Partagé par Facturation et Commandes, pour que le client reçoive exactement ce que l'aperçu montre. */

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
// devis : une facture marquée « devis » (nature), établie pour une demande ou saisie à la main ; il ne compte nulle part dans l'argent
// tant qu'il n'est pas devenu facture (server/src/entreprise/facture.ts)
const estDevis = f => f?.nature === "devis";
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
async function imageDepuisApercu(noeud, { echelle, windowWidth } = {}) {
  const html2canvas = await chargerHtml2Canvas();
  const dpr = echelle || Math.min(devicePixelRatio || 1, 2);   // net sans générer une image inutilement lourde
  if (document.fonts?.ready) await document.fonts.ready;   // métriques de police correctes avant de dessiner le badge
  const badgeNoeud = noeud.querySelector(".facture-doc-statut");
  const badge = badgeNoeud ? imageBadgeStatut(badgeNoeud) : null;
  const ribNoeud = noeud.querySelector(".facture-doc-rib");
  const rib = ribNoeud ? imageBlocRib(ribNoeud) : null;
  const canvas = await html2canvas(noeud, {
    scale: dpr, backgroundColor: getComputedStyle(noeud).backgroundColor, ...(windowWidth && { windowWidth }),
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

// Image d'un document qui n'est pas à l'écran (envoi sur Discord) : dessiné hors de la vue, toujours à la largeur de bureau et
// en double définition, pour que le client reçoive la même image depuis un téléphone ou l'ordinateur en jeu.
async function imageDocumentFacture(f) {
  const hors = document.createElement("div");
  hors.setAttribute("aria-hidden", "true");
  hors.style.cssText = "position:fixed;top:0;left:-3000px;width:600px;";
  hors.innerHTML = rendreDocumentFacture(f);
  document.body.append(hors);
  try { return await imageDepuisApercu(hors.firstElementChild, { echelle: 2, windowWidth: 1280 }); }
  finally { hors.remove(); }
}
// formulaire attendu par les routes d'envoi sur Discord : l'image du document, et le salon s'il a été saisi
async function formulaireDocument(f) {
  const corps = new FormData();
  corps.append("image", await imageDocumentFacture(f), "document.png");
  return corps;
}
