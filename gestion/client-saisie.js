/* GESTION — choix du client, commun à Facturation (facture, devis) et Commandes (« Nouvelle commande ») : un seul champ de
   recherche (clients connus, nom seul, nouveau client Discord) ; et la liste proposée sous un champ de recherche. */

const nd = id => document.getElementById(id);
const ndIco = nom => `<svg class="ico" aria-hidden="true"><use href="#ico-${nom}"></use></svg>`;
const ndSansAccents = t => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// liste proposée sous un champ de recherche : flèches, Entrée, Échap ; `options(texte)` -> [{ html, classe?, choisir }]
function ndListe(input, ul, options) {
  let entrees = [], actif = 0;
  ul.tabIndex = -1;   // une liste qui défile prendrait sinon Tab : le champ perd le focus, elle se ferme, le focus tombe sur la page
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

// `client` : { nom, pseudo, ref?, discordId? } ou null ; `changer` reçoit le choix (null : « Changer ») et redessine.
// `sousTitre` / `meta` : sous le nom du client choisi ; `verifier` : adresse qui contrôle un identifiant Discord.
function champClient(zone, { client: c, connus, sousTitre, meta, changer, verifier }) {
  const esc = socle.esc;
  if (c) {
    zone.innerHTML = `<div class="nd-client"><span class="nd-avatar" aria-hidden="true">${esc((c.nom || "?").split(/\s+/).map(m => m[0]).slice(0, 2).join("").toUpperCase())}</span>
      <p><b>${esc(c.nom || "Client inconnu")}</b>${esc(sousTitre || (c.pseudo ? `@${c.pseudo}` : "Sans compte Discord"))}</p>
      <button type="button" class="btn btn-fantome btn-petit" data-nd-changer>Changer</button></div>
      <p class="nd-meta">${esc(meta)}</p>`;
    zone.onkeydown = null;
    zone.onclick = e => { if (e.target.closest("[data-nd-changer]")) changer(null); };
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
  const valider = async () => {
    const erreur = nd("nd-nouveau-erreur"), id = nd("nd-nouveau-id").value.trim();
    erreur.classList.add("cache");
    try {
      const { pseudo } = await socle.api(verifier, { method: "POST", body: { discordId: id } });
      changer({ nom: nd("nd-nouveau-nom").value.trim() || pseudo, pseudo, discordId: id });
    } catch (e) { erreur.textContent = e.message; erreur.classList.remove("cache"); }
  };
  zone.onclick = e => { if (e.target.closest("[data-nd-verifier]")) valider(); };
  zone.onkeydown = e => { if (e.key === "Enter" && e.target.tagName === "INPUT" && e.target.closest("#nd-nouveau")) { e.preventDefault(); valider(); } };
  ndListe(nd("nd-client-recherche"), nd("nd-client-liste"), texte => {
    const q = ndSansAccents(texte);
    const trouves = connus().filter(k => !q || ndSansAccents(`${k.nom} ${k.pseudo}`).includes(q)).slice(0, 6).map(k => ({
      html: `<span>${esc(k.nom || k.pseudo)}</span><small>@${esc(k.pseudo)}</small>`,
      choisir: () => changer({ nom: k.nom || k.pseudo, pseudo: k.pseudo, ref: k.ref }),
    }));
    if (texte) trouves.push({ classe: "libre", html: `${ndIco("plus")} Utiliser « ${esc(texte)} » sans compte Discord`, choisir: () => changer({ nom: texte, pseudo: null }) });
    trouves.push({ classe: "libre", html: `${ndIco("plus")} Nouveau client Discord`, choisir: () => {
      nd("nd-nouveau").classList.remove("cache");
      nd("nd-nouveau-nom").value = texte;
      nd("nd-nouveau-id").focus();
    } });
    return trouves;
  });
}
