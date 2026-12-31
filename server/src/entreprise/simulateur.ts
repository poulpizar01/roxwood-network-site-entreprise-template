// ENTREPRISE — simulateur de tarifs de la vitrine (module « simulateur », pour les garages) : le visiteur choisit la catégorie de son
// véhicule et ce qu'il veut changer, le prix s'affiche. Tarifs et options se changent ici, nulle part ailleurs (ni base, ni gestion).
// Section écrite par le serveur ; calcul dans la page (assets/js/simulateur.js), qui lit les prix dans les attributs data-*.

export type Tarif = 'performance' | 'peinture' | 'couleur' | 'piece';
const TARIFS: Tarif[] = ['performance', 'peinture', 'couleur', 'piece'];

// prix en $ d'une option, dans l'ordre de TARIFS
export const CATEGORIES: [nom: string, ...prix: [number, number, number, number]][] = [
  ['Compactes', 200, 200, 100, 20],
  ['Vans', 1500, 400, 200, 300],
  ['Motos', 2000, 800, 400, 450],
  ['Muscle', 2000, 800, 400, 450],
  ['Tout-terrain', 2000, 800, 400, 450],
  ['Imports', 2000, 800, 400, 450],
  ['Berlines', 2500, 800, 400, 500],
  ['SUV', 4000, 1000, 500, 650],
  ['Sportives classiques', 1000, 1000, 500, 650],
  ['Sportives', 7500, 3000, 1500, 750],
  ['Super sportives', 15000, 5000, 3250, 1250],
];

export const FAMILLES: { nom: string; options: [nom: string, tarif: Tarif][] }[] = [
  { nom: 'Performances', options: [['Moteur', 'performance'], ['Freins', 'performance'], ['Transmission', 'performance'], ['Suspensions', 'performance'], ['Turbo', 'performance']] },
  { nom: 'Peinture', options: [['Peinture principale', 'peinture'], ['Peinture secondaire', 'peinture'], ['Couleur nacrée', 'couleur'], ['Couleur intérieure', 'couleur'], ['Couleur du tableau de bord', 'couleur']] },
  { nom: 'Roues', options: [['Modèle des roues', 'piece'], ['Couleur des roues', 'piece'], ['Fumée des pneus', 'piece']] },
  { nom: 'Carrosserie', options: [['Aileron', 'piece'], ['Pare-chocs avant', 'piece'], ['Pare-chocs arrière', 'piece'], ['Bas de caisse', 'piece'], ['Pot d’échappement', 'piece'], ['Cadre', 'piece'], ['Calandre', 'piece'], ['Capot', 'piece'], ['Aile gauche', 'piece'], ['Aile droite', 'piece'], ['Toit', 'piece']] },
  { nom: 'Accessoires', options: [['Klaxon', 'piece'], ['Intérieur', 'piece'], ['Tableau de bord', 'piece'], ['Haut-parleurs et portières', 'piece'], ['Sièges', 'piece'], ['Volant', 'piece'], ['Bloc moteur', 'piece'], ['Filtre à air', 'piece'], ['Entretoises', 'piece'], ['Pare-boue des ailes', 'piece'], ['Antennes', 'piece'], ['Ailes', 'piece'], ['Bouchon du réservoir', 'piece'], ['Fenêtres', 'piece'], ['Autocollants', 'piece'], ['Phares xénon', 'piece'], ['Couleur des phares', 'piece'], ['Vitres teintées', 'piece'], ['Plaque', 'piece']] },
  { nom: 'Néons', options: [['Néon gauche', 'piece'], ['Néon droit', 'piece'], ['Néon avant', 'piece'], ['Néon arrière', 'piece'], ['Couleur des néons', 'piece']] },
];

// même écriture que la page (simulateur.js) : rien ne change d'aspect quand le script reprend la main
const dollars = (n: number) => `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0$`;
const icone = (trace: string, classe: string) => `<svg class="${classe}" viewBox="0 0 24 24" aria-hidden="true"><path d="${trace}"/></svg>`;
const prix = (t: Tarif) => `<span class="sim__prix" data-tarif="${TARIFS.indexOf(t)}">${dollars(CATEGORIES[0]![TARIFS.indexOf(t) + 1] as number)}</span>`;
const famille = (nom: string, contenu: string, rang: number) => `<div class="sim__famille">
            <h3><button type="button" aria-expanded="${rang === 0}" aria-controls="sim-famille-${rang}">${nom}<small></small>${icone('m6 9 6 6 6-6', 'sim__chevron')}</button></h3>
            <div class="sim__options" id="sim-famille-${rang}"${rang ? ' hidden' : ''}>${contenu}</div>
          </div>`;

// textes constants du fichier : rien à échapper
function simulateurHtml(): string {
  const familles = FAMILLES.map((f, i) => famille(f.nom, f.options.map(([nom, t]) =>
    `<button type="button" class="sim__option" aria-pressed="false">${icone('M12 5v14M5 12h14', 'sim__plus')}${icone('m5 12 5 5 9-10', 'sim__ok')}<span>${nom}</span>${prix(t)}</button>`).join(''), i));
  familles.push(famille('Extras', `<div class="sim__extras"><span>Nombre d’extras, ${prix('piece')}\u00a0pièce</span>
              <button type="button" data-extra="-1" aria-label="Retirer un extra" disabled>${icone('M5 12h14', '')}</button><output id="sim-extras" aria-live="polite">0</output><button type="button" data-extra="1" aria-label="Ajouter un extra">${icone('M12 5v14M5 12h14', '')}</button></div>`, FAMILLES.length));
  return `<div class="sim">
          <div class="sim__tete">
            <h2 class="section__titre">Estimez votre personnalisation</h2>
            <p class="sim__intro">Choisissez votre véhicule et ce que vous voulez changer\u00a0: le prix s’affiche aussitôt.</p>
            <div class="champ"><label for="sim-categorie">Catégorie du véhicule</label><select id="sim-categorie">${CATEGORIES.map(([nom, ...p]) => `<option data-prix="${p.join(' ')}">${nom}</option>`).join('')}</select></div>
          </div>
          <div class="sim__familles">${familles.join('\n          ')}</div>
          <div class="sim__recap" id="sim-recap" tabindex="-1">
            <p>Estimation</p>
            <p class="sim__total" id="sim-total" role="status">${dollars(0)}</p>
            <ul id="sim-lignes"><li>Aucune option choisie pour le moment.</li></ul>
            <button type="button" class="lien" id="sim-effacer" hidden>Tout effacer</button>
            <p class="sim__note">Prix indicatif. Le montant final est confirmé au garage.</p>
          </div>
          <a class="sim__barre" href="#sim-recap"><span>Estimation<small>Voir le détail</small></span><b>${dollars(0)}</b></a>
        </div>`;
}

// montre la section et remplit son conteneur ; une page qui ne les a pas (vitrine d'un site plus ancien) est rendue telle quelle
export const injecterSimulateur = (html: string): string => html
  .replace(/ data-si-simulateur hidden/g, '')
  .replace('<div class="wrap" id="simulateur-contenu"></div>', () => `<div class="wrap" id="simulateur-contenu">${simulateurHtml()}</div>`);
