# Conception des pages : règles, erreurs déjà commises, outils du modèle

Base de connaissance pour quiconque crée ou modifie une page, un composant ou un texte d'interface, sur le modèle comme sur un site qui en dérive. Chaque règle vient d'une erreur réellement commise puis corrigée sur un site du réseau : la ligne « Vu : » la décrit, pour qu'elle ne se reproduise pas. Les règles courtes et absolues sont dans `CLAUDE.md` (section *Ergonomie*) ; celles-ci les détaillent.

**À lire avant** d'écrire une page, un composant, une feuille de style ou un texte affiché. **À relire** avant de dire qu'un écran est fini : la dernière section dit comment le vérifier.

**Ce qui est commun, ce qui est libre.** Ces règles portent sur le comportement : rien ne saute ni ne déborde, tout reste atteignable, chaque texte se comprend, rien n'est en dur. Elles ne fixent pas l'apparence : chaque site a sa propre direction artistique (couleurs, polices, formes, mise en page, ton des textes) et ne doit pas ressembler aux autres. Les outils cités (`gestion.js`, `gestion.css`, dans `gestion/`) sont un point de départ : un site les habille à sa façon, les réécrit ou en change la forme, mais garde la règle qu'ils appliquent. Une solution donnée en exemple (« un indicateur qui ouvre un panneau ») dit quoi obtenir, pas à quoi cela doit ressembler.

---

## 1. Menu et coque de la gestion

- **Le menu ne porte que la navigation et le compte.** Une information qui se met à jour seule (qui est en service, des alertes) s'y réduit à un indicateur qui ouvre un panneau ; la liste complète va dans une page (l'accueil).
  Vu : une liste « En service » ajoutée sous le menu, avec sa propre barre de défilement, qui bougeait sur toutes les pages et repoussait le compte ; sur téléphone, elle n'était visible qu'en ouvrant le menu pour aller ailleurs.
- **Jamais deux zones qui défilent l'une dans l'autre.** Une seule zone défile dans le menu, la navigation ; le compte et la déconnexion restent fixés en bas. Ce qui est caché se signale par un fondu, la barre n'apparaît qu'au survol.
  Vu : la navigation et la liste en dessous défilaient chacune de leur côté ; la molette agissait sur l'une ou l'autre selon la position de la souris.
- **Rubriques sur une ligne, à hauteur fixe.** Un libellé sur deux lignes donne une colonne en dents de scie.
- **Groupes repliables, état mémorisé par compte.** Chaque groupe est un `<details>`/`<summary>` natif ; replié ou non, c'est gardé par compte (`localStorage`, `gestion.groupesMenu.<id>`) — le groupe de la rubrique en cours s'ouvre toujours, sans changer cet état mémorisé. Viser que les groupes qu'un compte garde ouverts tiennent sans défilement à 800 px de haut (vérifier avec toutes les permissions) ; le menu entier déployé peut dépasser, la navigation au quotidien ne doit pas en dépendre.
  Un `<details>` se pose fermé puis s'ouvre par script, jamais avec `open` dans le texte inséré par `innerHTML` : Chromium envoie alors « toggle » à chaque insertion, ce qui réécrirait l'état mémorisé à chaque page.
  Vu : à 18 rubriques et 6 groupes, le menu entier ne tenait plus sans défilement, et la seule signalétique (fondu, barre visible au survol) ne suffisait pas à rendre la scrollbar intuitive.
- **Le menu est posé au premier affichage, avant toute réponse du serveur** (`gestion.coque()` le dessine d'après le compte gardé pour l'onglet, puis le corrige) ; sa place est réservée en CSS avant même l'appel.
  Vu : chaque page s'affichait d'abord sans menu, puis tout le contenu sautait de 256 px vers la droite.
- **Laisser respirer le logo** : au moins 16 px entre le logo et le premier titre de groupe.
- **Le site public est atteignable depuis la gestion par un lien nommé** (« Voir le site »), dans le même onglet ; un logo cliquable ne suffit pas (personne ne le devine, la bulle d'aide n'existe ni sur téléphone ni en jeu).

## 2. Stabilité de l'affichage : rien ne saute, rien ne clignote

- **Un contenu qui arrive ne pousse pas un contenu déjà affiché.** Réserver sa place avec un squelette de la taille finale (`.squelette`), ou afficher le bloc d'un seul coup quand toutes ses données sont là.
  Vu : des cartes de chiffres arrivant au-dessus d'un tableau et le faisant descendre de 140 px ; un bloc « À traiter » apparu au-dessus d'un panneau déjà lu.
- **Un libellé qui change ne fait pas bouger ses voisins** : largeur minimale à la taille du libellé le plus long.
  Vu : un bouton « Aujourd'hui » / « Cette semaine » / « Sem. du 28 sept. » qui décalait les flèches à chaque changement.
- **Un titre qui s'allonge revient à la ligne, il ne fait pas passer la barre d'outils dessous** (titre en `flex: 1 1 …; min-width: 0`, commandes calées en haut).
- **Pas de flash à l'arrivée sur une page** :
  - précharger les polices principales dans l'en-tête de chaque page (`<link rel="preload" as="font" crossorigin>`) — sinon le texte se redessine après le premier affichage ;
  - un fond animé (canvas, WebGL) arrive en fondu, il ne remplace pas le fond uni d'un coup ;
  - une transition de page ne passe jamais par une page vide.
- **Transition entre pages : un seul mouvement, sur le contenu seulement**, en réponse au clic (la rubrique cliquée s'allume aussitôt, le contenu s'estompe, la page suivante le fait reprendre) ; menu et en-tête immobiles ; rien pour `prefers-reduced-motion`.
  À ne pas faire : les transitions natives entre documents (`@view-transition`) — en test elles ont été sautées par le navigateur et ont figé l'affichage. Ni des entrées « fondu-glissement » section par section (effet de page générée).
- **Une coque en grille sur toute la hauteur (`min-height: 100vh`) fixe ses rangées à leur contenu** (`grid-template-rows: auto 1fr`) : sinon, sur une page courte, la hauteur en trop se répartit et la barre du haut grandit.
  Vu : une barre du haut de 176 px sur téléphone pour un logo et un bouton, sur les pages courtes seulement.
- **Pas de cadre décoratif fixé au bord de l'écran** sur une page qui défile : le contenu passe dessous en permanence.

## 3. Défilement et éléments flottants

- **Une page ne défile pas pour ne montrer que du vide.** La réserve du bas de page (pour la bulle de messagerie ou un bouton fixe) n'existe que là où un élément pourrait passer dessous ; sa taille est celle de l'élément flottant, pas plus.
  Vu : 104 px réservés sous « Mon profil », alors que le dernier bouton, à gauche, ne pouvait pas croiser la bulle à droite : la page défilait de 63 px pour rien.
- **Un élément flottant ne recouvre jamais une action.** Placer la dernière action (souvent destructrice) à gauche, du côté opposé à la bulle.
- **Bouton d'enregistrement flottant sans bandeau** : un bouton collant (`position: sticky`), sans rectangle de fond derrière lui, avec `pointer-events` limités au bouton.
  Vu : une barre d'enregistrement collante qui dessinait un rectangle sombre sur le contenu.
- **Fenêtre longue : le bandeau (titre et fermeture) et le pied (actions) restent fixes ; seul le contenu défile**, dans une fenêtre à hauteur limitée. Sur téléphone, elle peut prendre tout l’écran, sans déplacer ces repères.
  Vu : dans l’agenda, la croix et les boutons de validation disparaissaient en faisant défiler les champs ; même défaut dans les fenêtres longues d'autres rubriques.
- **Barres de défilement aux couleurs du site**, fines ; aucune zone qui défile à l'intérieur d'une autre.
- **Une barre de défilement ne longe jamais un menu.** Un en-tête fixé en haut reste hors de la zone qui défile : seul le contenu dessous défile (un conteneur dédié, ex. `.defile` sous l'en-tête), et la barre commence sous le menu ; sinon le menu défile avec la page. Un menu déroulant qui sort de cette zone (burger) défile lui-même s'il dépasse la hauteur de l'écran.
  Vu : sur une vitrine à en-tête collant, la barre de la page courait de haut en bas de l'écran, par-dessus le menu ; et un menu burger posé hors de la zone qui défile était coupé sur un écran bas (téléphone en paysage).

## 4. Tableaux

- **Un tableau ne défile jamais de côté.** Trop large pour sa place, il devient une grille de cartes (`tablesAdaptatives`, `gestion.js`) — sinon les colonnes cachées sont souvent les actions.
- **La bascule se décide sur la place réellement mesurée, pas sur la largeur de l'écran.** La place dépend du menu, de la barre de défilement, du contenu affiché.
  Vu : un seuil fixe à 1 200 px ; à 1 280 px avec une barre de défilement visible et un menu élargi, le tableau débordait de 29 px et cachait « Supprimer ».
- **Ajouter une colonne ou une icône d'action, c'est revérifier la largeur à 1 280 px.** Préférer rendre cliquable un élément existant (le nom d'un bien qui mène à sa page) à une icône de plus.
- **Le tri se fait sur l'en-tête de colonne** (clic, flèche d'état), pas avec un sélecteur à part.
- **En cartes, l'action d'une ligne reste en haut à droite de la carte**, à côté du titre, jamais sur une ligne à elle seule.
  Vu : le menu « ⋮ » de chaque facture, sous le nom du client, laissait une bande vide de 40 px dans chaque carte sur téléphone.
- **Un montant ne se coupe pas sur deux lignes**, ni avant son symbole (« 6 200 » puis « $ » seul à la ligne) : espace insécable et `white-space: nowrap` sur un chiffre mis en avant.
- **Une barre de progression montre la proportion réelle.** À 0, elle reste vide ; l'état (rien de fait, en cours, atteint) passe par la teinte du fond et le texte, jamais par une barre remplie.
  Vu : une barre de quota pleine et rouge pour « 0 unité sur 100 », qui se lisait « 100 % ».

## 5. Contrôles : boutons, flèches, sélecteurs, champs

- **Une flèche ou un chevron est dessiné (SVG), jamais un caractère** (« ← », « → », « ↗ », « ‹ », « › », « ↑ », « ⌄ »). Un caractère se pose sur la ligne de base et paraît trop bas, surtout à côté de majuscules. Outil : `fleche('gauche' | 'droite' | 'sortie' | 'precedent' | 'suivant' | 'haut' | 'bas')` et `svg.fleche` (`gestion.js`, `gestion.css`). Exception : une flèche dans une phrase (« Paramètres → Discord »), qui se lit comme un mot.
  Vu : à une vingtaine d'endroits — boutons de retour, flèches de photos, tri, fil d'Ariane, menus déroulants.
- **Le chevron d'un sélecteur est dessiné et centré verticalement**, à distance du bord ; son ouverture ne dépasse jamais de l'écran (s'ouvrir vers le haut près du bas de la fenêtre).
- **Un bouton nomme l'action** (« Supprimer le grade »), il n'est rouge que si l'action détruit — sauf « Annuler », toujours rouge ; un groupe de boutons reste sur une ligne tant que la place le permet.
  Vu : « Refuser » qui passait sous « Valider » sans raison de place.
- **La croix ferme un tiroir ou une fiche en fenêtre** (comme le fond et Échap) : pas d'« Annuler » à son pied. « Annuler » est réservé aux confirmations, et à l'abandon d'une modification sur place, là où aucune croix ne le fait.
  Vu : des tiroirs avec une croix et un « Annuler » pour le même geste.
- **Avant d'écrire dans un salon Discord trouvé automatiquement et lu par d'autres que le destinataire** (ticket partagé), rien ne part sans une confirmation qui les nomme ; refusée, l'action reste enregistrée et la page dit que le message n'est pas parti.
  Vu : un message personnel posté dans le ticket d'un client.
- **Chaque lien fait ce qu'il promet.** Deux liens vers la même page dans le même bloc font croire à deux actions différentes : le second doit faire autre chose (« Ajouter un rendez-vous » ouvre directement le formulaire, `agenda.html?nouveau=1`) ou disparaître.
- **Un champ qui ressemble à un champ désactivé ou surligné trompe** : un champ modifiable a l'apparence de tous les autres ; un champ en lecture seule n'a pas l'air d'un champ.
- **Obligatoire / facultatif** : marquer « facultatif » sur les champs facultatifs plutôt qu'une astérisque inexpliquée.
- **Bouton « Copier »** : confirme la copie par une notification, sans changer la taille ni le libellé du bouton.
- **Boutons radio et cases** alignés sur la première ligne de leur libellé.
- **Notification d'une action réussie** : en bas de l'écran, une seule à la fois (`gestion.notifier`) ; une confirmation affichée en haut de page passe inaperçue quand on a cliqué en bas.
- **Un glisser-déposer passe par les outils de la coque**, jamais par un `new Sortable` écrit dans la page : `triable()` pour ordonner une liste (poignée, flèches au clavier), `glisserColonnes()` avec `.colonnes-statut` pour faire passer une carte d'une colonne à l'autre (`gestion.js`, `gestion.css`).
  Vu : deux tableaux par statut réglés chacun à la main ; leurs classes d'état du glissé n'existaient pas en CSS, si bien qu'aucun des deux n'avait de contour pendant le glissé.
- **Toute la colonne reçoit la carte, et elle garde sa hauteur pendant le glissé.**
  Vu : seule la pile de cartes comptait (51 px de zone de dépôt pour une colonne vide qui en paraissait 750) ; et quand la carte quittait la colonne la plus remplie, toutes rétrécissaient sous le pointeur, qui ne visait plus rien.
- **Seule une colonne où le dépôt aboutira s'éclaire** ; relâchée hors de toute colonne, la carte revient à sa place. Une carte ne se réordonne pas dans sa colonne quand l'ordre vient des données (date).
  Vu : une colonne qui acceptait la carte puis la renvoyait ; des cartes voisines qui sautaient à chaque survol.
- **La carte traînée est opaque, la place qu'elle laisse n'est qu'un pointillé.**
  Vu : le clone à 80 % d'opacité (imposé par Sortable en style en ligne) laissait voir le contour des cartes dessous, et l'emplacement gardait sa bordure pleine plus un anneau.
- **Un glissé ne démarre qu'après quelques pixels, et au doigt après un appui long** ; un bouton posé sur une carte reste un simple clic (`filtreDepart`). Ce qui se fait en glissant se fait aussi au clavier : flèches sur la poignée (`triable()`), commande dans la fiche ou menu « Déplacer vers… » pour des colonnes.
- **Un tiroir de plus de deux actions les range dans « Actions ».** `gestion.actionsPied(items)` (gestion.js) renvoie les boutons tels quels jusqu'à deux, au-delà un bouton « Actions » qui ouvre une feuille ancrée en bas du tiroir (jamais un menu flottant : collé au bord bas de l'écran, il n'a pas la place de s'ouvrir sur téléphone). La feuille est écrite dans le pied : l'écouteur du tiroir traite ses boutons comme ceux du pied. Facturation, Échéanciers, Demandes, Candidatures s'en servent.
  Vu : six boutons de facture sur trois rangées dans le pied d'un tiroir.
- **« Supprimer » d'un tiroir est toujours le bouton de Facturation** : `btn btn-danger`, icône corbeille, le seul mot « Supprimer » (la confirmation, elle, nomme l'objet). Le pied a deux zones : `.tiroir-pied-actions` (les actions variables, sur leur ligne) puis `.tiroir-pied-fin` (Supprimer et l'action principale, groupés à gauche sur la dernière ligne), de sorte que ces deux boutons ne bougent pas quand le nombre d'actions change.
  Vu : « Supprimer le grade », « Supprimer la fiche », « Supprimer l'échéancier », en contour rouge ou en bouton fantôme selon la page.
- **Sous une barre d'onglets, 20 px avant le premier bloc** (`.compta-sous-onglets`, margin-bottom), jamais 4.
  Vu : les cartes de Facturation et d'Employés collées au trait des onglets.
- **Toute barre d'onglets porte une icône, une par onglet**, de la famille de traits du site (`<svg class="ico" aria-hidden="true"><use href="#ico-…"></use></svg>` devant le libellé), et l'icône nommée existe dans le sprite de la page. Un onglet sans icône dépare ses voisins ; un `href` vers un symbole absent n'affiche rien, sans erreur.
  Vu : Agenda, Contrats, Employés, Grades et Paramètres sans aucune icône, puis l'icône « briefcase » de l'onglet Recrutement de la Vitrine, citée mais jamais définie.
- **Une même chose se choisit partout avec le même composant** : un seul champ pour choisir un client (`gestion/client-saisie.js`, commun aux factures, devis et commandes).
  Vu : « Nouvelle commande » proposait « Compte Discord / Nom seul » alors que la facture avait son champ de recherche.
- **Un champ et ce qu'il ouvre (liste, calendrier) partagent le même arrondi**, réglé par une seule variable (`--rayon-champ`).
  Vu : un champ en pastille comme les boutons, la zone de texte à 14 px, la liste et le calendrier à angles droits.
- **Une recherche ignore les accents et les majuscules** (comparer des textes normalisés, `normalize('NFD')` sans les signes diacritiques).
  Vu : dans une liste déroulante, « lea » ne trouvait pas « Léa ».

## 6. Dates, heures, périodes

- **À la française, à l'heure de Paris** : champ texte jj/mm/aaaa et 24 h (un champ natif suit la langue du navigateur : « 02:00 PM ») ; une date invalide affiche une erreur claire et bloque l'enregistrement (`champDateFr`, `champHeureFr`, `assets/js/champs-date.js` : la page le charge par `<script src="/assets/js/champs-date.js">` ; une page de gestion y ajoute `<link rel="stylesheet" href="/assets/css/champs-date.css">`). « Aujourd'hui » se calcule avec `timeZone: 'Europe/Paris'`.
  Vu : une date saisie au hasard, aucune erreur, et rien d'enregistré.
- **Le premier du mois s'écrit « 1er »** : une date dont le mois est en lettres passe par `socle.premier()`, car le navigateur écrit « 1 février ».
  Vu : agenda, contrats, tombola et « Mon compte ».
- **Un message d'erreur n'apparaît pas en quittant un champ** : il pousserait le bouton sur lequel on est en train de cliquer, et le clic tomberait à côté. En quittant le champ, seul son contour change (rien ne bouge) ; le message vient à l'envoi.
  Vu : « Ajouter » qui ne faisait rien après une date invalide corrigée — le message apparu au départ du champ avait déplacé le bouton.
- **Une période se nomme par sa date**, sauf la période actuelle (« Aujourd'hui », « Cette semaine », « Ce mois-ci ») : jamais « hier », « semaine prochaine », qu'il faut recalculer de tête. Le bouton qui ramène à la période actuelle le dit (nom accessible « … : revenir à cette semaine »).

## 7. Textes d'interface

- **Pour la personne qui utilise le site, pas pour celle qui l'a codé.** Aucun nom de variable, de fichier ou de configuration à l'écran (`DISCORD_BOT_TOKEN`, `.env`, « webhook ») ; dire ce qui se passe et qui contacter (« demandez-le à la personne qui s'occupe du site »).
  Vu : une aide de paramètre qui renvoyait au `.env` ; un onglet « Discord » incompréhensible sans explication de ce qu'il règle.
- **Ne pas inventer de terme.** Reprendre le vocabulaire de l'activité ; un champ au nom inventé (« ligne de départ ») est incompris.
- **Nommer par la fonction** : « Simulateur » plutôt que « Vérifier un salaire » ; « collé depuis un outil externe » plutôt qu'une liste d'outils.
- **Une erreur dit ce qui s'est passé et quoi faire ; un état vide dit ce qui manque et comment commencer** (avec le lien pour le faire).
- **Une même chose porte le même nom partout** (menu, titre, boutons, notifications).
- **Guillemets français avec espaces insécables** à l'intérieur ; un nom court entre guillemets (« Mon profil ») entièrement insécable.
- **Pas de lecture automatique répétée** (`aria-live`) sur une information relue périodiquement : elle serait lue à chaque relecture, sur chaque page.

## 8. Contenu intégré (carte, présentation, service tiers)

- **Un contenu principal se lit sur le site, jamais dans un nouvel onglet** : il s'affiche dans un cadre de la page, avec un « Plein écran » sur place (`pleinEcran`, masqué si le navigateur ne le permet pas, comme certains navigateurs en jeu).
  Vu : une carte qui s'ouvrait dans un autre onglet (contraire au cahier des charges d'un site), un bouton « Ouvrir sur Google Slides » qui envoyait les visiteurs hors du site.
- **Une seule source pour un contenu.** Ne pas recopier dans le code (texte, images) ce qui vit ailleurs et change : l'afficher depuis sa source. Un contenu « à moitié modifiable, à moitié en dur » est pire que l'un ou l'autre : les deux versions finissent par se contredire.
  Vu : un règlement en trois exemplaires (présentation, copies d'images, résumé écrit dans le code).
- **Pas de bouton « Afficher » pour révéler un contenu attendu** : l'afficher directement, chargé quand il arrive à l'écran (`loading="lazy"`).
- **Le cadre prend la proportion exacte du contenu** (ex. 16:9 + la barre du lecteur) : pas de bandes ; pas de boîte bordée autour, le contenu est présenté comme une pièce (angles adoucis, filet, ombre).
- **Toute ressource tierce se déclare** : `entreprise.csp` (https, et en dev un sous-domaine de `localhost`), et `confidentialite.html` dit ce qu'elle reçoit et quand.
- **Une adresse à ne pas divulguer passe par un relais** (`entreprise.hotes`) ; l'adresse du relais, ouverte directement dans un onglet, renvoie vers la page du site.

## 9. Réglages : rien en dur

- **Un lien, un identifiant Discord, une adresse de service se règle dans Paramètres**, jamais dans le code ni le `.env` (réservé à l'infrastructure et aux secrets).
  Vu : les liens de quatre présentations écrits dans un script.
- **Un réglage propre à une rubrique vit dans la page qu'il concerne, dans un onglet toujours nommé « Réglages »**, montré avec sa propre permission ; la page Paramètres garde ce qui vaut pour tout le site.
  Vu : les jours d'accès des clients et l'objectif de l'équipe réglés dans Paramètres, loin des Contrats et du Quota.
- **Un réglage Discord se choisit par son nom** (`discord: 'role' | 'salon' | 'categorie'`), l'identifiant n'est qu'un repli.
- **Page Paramètres** : réglages rangés par onglet, enregistrés par onglet, état des lectures automatiques en tête de l'onglet concerné, « Modifications non enregistrées » visible et confirmation avant de changer d'onglet.

## 10. Compatibilité : navigateur en jeu et CSS

- **Le navigateur de l'ordinateur en jeu est ancien** : pas de `:has()`, pas de `color-mix()` ; une API récente (plein écran, transitions) se teste et se masque si elle manque.
- **Pas de mélange de couleurs en jeu** (`mix-blend-mode`) : sous `html.en-jeu`, un voile simple le remplace.
  Vu : des photos teintées par mélange ; sans carte graphique, 30 % des images sautaient.
- **Pas de transformation persistante sur un conteneur** : une animation garde `animation-fill-mode: backwards`, sinon l'élément garde une transformation et tout élément `position: fixed` à l'intérieur (fenêtre, bouton) se place par rapport à lui.
- **Un identifiant posé par la coque ne doit pas exister dans une page** : préfixer ceux de la coque.
  Vu : un panneau de la coque nommé comme un bloc de l'accueil — il s'ouvrait au mauvais endroit et ne se fermait plus.
- **Pas d'attribut `onclick`, de `confirm()`, `alert()`, `prompt()`, `print()` ni `beforeunload`** : la CSP bloque le premier, les autres gèlent le jeu entier dans l'ordinateur en jeu (le joueur doit fermer FiveM).
- **Ordinateur en jeu** (cahier des charges complet : `docs/folkos.md`) : un raccourci sur une lettre compare `e.key.toLowerCase()` (avec Maj, la touche arrive en majuscule) ; une page tolère un paramètre inconnu dans l'adresse (`?_cb=…` anti-cache) ; rien ne dépend de `window.top` ni de `document.referrer` ; près de chaque envoi de fichier, un texte `.seulement-en-jeu` dit quoi faire si le sélecteur ne s'ouvre pas ; une fenêtre `position: fixed` est enfant de `<body>` ou d'un parent sans `transform`, `filter`, `backdrop-filter`, `perspective` ni `contain`, sinon elle s'y retrouve enfermée.

## 11. Vitrine : fenêtres de dépôt (avis, demandes, candidature)

- **Une fenêtre `<dialog>` native, trois étapes** : connexion Discord, formulaire, remerciement. Si le site exige une identité Discord pour ce formulaire, vérifier l'identité avant l'envoi. Les coordonnées et le canal de suivi dépendent du parcours documenté dans ENTREPRISE.md.
- **L'étape de connexion est centrée, avec une icône et un bouton pleine largeur** (`avis-bloc--connexion`, posée par chaque `*-depot.js`) ; les écrans de remerciement et d'indisponibilité gardent `avis-bloc` seul, sans icône Discord.
  Vu : une première version posait l'icône sur tout `.avis-bloc` et la montrait au-dessus de « Les candidatures sont fermées ».
- **Chaque fenêtre lit son propre marqueur au retour de Discord** (`?avis=1`, `?demande=<type>`, `?candidature=1`) : sinon la première consomme `?discord=ok` et ouvre la mauvaise fenêtre.
  Vu : un retour de connexion qui rouvrait la fenêtre d'avis depuis la page des demandes.
- **« Se déconnecter » oublie l'identité vérifiée** (`/api/discord/oublier`) et revient à l'étape de connexion.
- **Liste déroulante et calendrier s'attachent au `<dialog>` ouvert** : un `<dialog>` modal passe au-dessus de tout, un composant posé dans `<body>` resterait caché derrière.
- **Une section de la vitrine sans contenu n'existe pas** : pas de titre au-dessus du vide ; elle est rendue par le serveur dans le HTML (rien ne saute).
- **Un fichier demandé dit son poids et sa durée de garde** près du champ (« 5 Mo au plus pour l’ensemble, effacée 90 jours après réception »).
- **Réglage d'un formulaire** (gestion) : un aperçu en direct de ce qui sera enregistré (pastille « à enregistrer », libellé barré pour ce qui sera retiré), jamais un changement qui ne se voit qu'après enregistrement.

## 12. Couleurs, images et formes

- **Un texte posé sur la couleur du site, ou écrit avec elle, se calcule pour rester lisible** (`--on-accent`, `--accent-dark`), jamais blanc ou assombri d'office.
  Vu : avec un jaune ou un bleu ciel, du blanc illisible sur les boutons et des titres de la gestion sous 3:1.
- **Un texte qui peut être long ne se place pas en position absolue dans une hauteur fixe** : il reste dans le flux et la boîte grandit avec lui.
  Vu : un nom géant qui recouvrait les boutons avec un slogan long ; des étiquettes posées sur le titre d'un service sur téléphone.
- **Ni fond ni contour derrière une photo** qui remplit son cadre.
  Vu : un liseré qui apparaissait à certains niveaux de zoom.
- **Une découpe se fait par masque** (`mask`), jamais par une forme peinte à la couleur du fond.
  Vu : les encoches d'un ticket ; sur son ombre, celle du bas se voyait comme une pastille.
- **Survoler un bouton dont la zone cliquable couvre la carte ne change rien à cette zone** : pas de `filter` ni de `transform` sur lui.
  Vu : le filtre du survol faisait du bouton le cadre de sa propre zone ; la carte perdait puis reprenait le survol sans fin.

---

## Vérifier avant de dire que c'est fini

- **Dans un navigateur, pas seulement en lisant le code** : `docker compose up`, connexion de dev, puis 375, 768, 1 024 et 1 280 px de large et 800 px de haut, menu ouvert compris, au clavier (Tab, Échap).
- **Avec les barres de défilement visibles.** Un navigateur automatisé les masque par défaut (Playwright : `ignoreDefaultArgs: ['--hide-scrollbars']`) ; sans elles, un débordement de 12 à 30 px passe inaperçu.
  Vu : un tableau annoncé « sans débordement » qui débordait chez l'utilisateur.
- **Avec de vraies données chargées.** Une page vide ou en erreur (limite de requêtes atteinte par des tests répétés) est plus courte et cache les défauts.
  Vu : « Mon profil » jugé sans défilement sur une page dont le profil ne s'était pas chargé.
- **Avec tous les droits et avec le moins de droits** (`/auth/discord?compte=<ID>` en dev), et avec le faux bot Discord (`DISCORD_BOT_TOKEN=simulation`) pour ce qui en dépend.
- **Sur téléphone lent et réseau lent** : outils de développement, processeur ralenti ×4 et réseau « 3G » (Playwright : `Network.emulateNetworkConditions` et `Emulation.setCPUThrottlingRate` par CDP). En local, tout répond en quelques millisecondes : un squelette absent, une place non réservée ou une requête en série ne se voient qu'ainsi.
- **Mesurer ce qui bouge** quand le défaut est temporel (flash, saut) : relever les instants de peinture et de chargement des polices, ou capturer une image toutes les 50 ms, plutôt que de supposer.
- **Ne pas affirmer une correction non vérifiée.** Si un point n'a pas pu être vérifié, le dire.
