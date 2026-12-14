# Contrats de travail et avenants : installer les documents d'un site

Le modèle fournit le mécanisme (onglet Contrat de la fiche employé, éditeur, signature, envoi Discord). Il ne livre **aucun document** : chaque site ajoute les siens. Tant que la liste est vide, l'onglet l'explique.

## Ce qu'un site fournit

1. **Les pages, en image**, une par page, vidées de tous les textes variables : `server/src/entreprise/documents/contrat-1.jpg`, `contrat-2.jpg`…, `avenant-1.jpg`… (A4, 130 dpi suffisent). Elles ne sont servies qu'à travers l'application, après contrôle des droits : jamais par une adresse publique.
   Pour vider les textes d'un PDF sans toucher au reste, la rédaction de PyMuPDF (`page.add_redact_annot` puis `page.apply_redactions(images=0)`) convient ; une ligne qui contient une valeur de largeur variable s'efface en entier et se réécrit en entier.
2. **La liste des documents** : remplacer `DOCUMENTS` dans `server/src/entreprise/contrats-travail-documents.ts` (les types y décrivent chaque propriété).
3. **Les polices** du document, s'il y en a : des `.woff2` dans `assets/fonts/`, déclarés dans la liste `polices` du document, une entrée `{ nom, fichier, poids? }` par fichier (`nom` est ce que les zones mettent dans `police`).

## Champs

Le formulaire se construit à partir des `sections`. La section « Signatures » (signature de l'employeur, mode de signature, nom de l'employé, « Fait le ») est ajoutée par le mécanisme : les zones peuvent utiliser `{sigE}`, `{sig}` et `{fait}`.

- `saisie` : `texte`, `date`, `nombre`, `grade` (liste des grades du site), `choix`, `piece` (la pièce d'identité de la fiche).
- `source` : d'où vient la valeur proposée (`nomEmploye`, `rib`, `telephone`, `gradeFiche`, `arrivee`, `aujourdhui`, `auteurNom`, `auteurGrade`, ou `contrat:<champ>` pour reprendre le contrat signé dans un avenant).
- `champPoste` : le champ `grade` qui désigne le poste ; après signature, il est proposé pour la fiche.
- `aCompleter` : comment nommer un champ que la fiche ne remplit pas, avec son article (« la date de naissance ») ; la fiche sans contrat les annonce (« Il vous restera à compléter … »).
- `auMoins` (saisie `nombre`) : la clé d’un autre champ nombre qui sert de minimum (ex. la prime maximale `auMoins` la minimale). Contrôlé par le serveur à l’envoi et à la signature.
- Convention : le champ `nom` est le nom de l'employé (il pré-remplit sa signature à la main).

## Zones

`x`, `y`, `w`, `h`, `s` (corps) sont en points d'une page A4 (595 × 842), l'origine en haut à gauche ; `d` place depuis le bord droit. `texte` est un gabarit : `{champ}`, `{champ|min}` (minuscule initiale), `{champ|de}` (« de » ou « d’ »), `**gras**`, `__souligné__`. `si` n'affiche la zone que si un champ a une valeur (ou la valeur donnée). `signature` marque une zone de signature ; `photo` la zone de la pièce d'identité.

Les clés des champs sont enregistrées avec chaque document : ne pas les renommer une fois des documents créés.

## Texte des pages

Les pages sont des images : sans `texte` (une entrée par page, le texte fixe des articles, retours à la ligne compris), un lecteur d’écran ne lit que les zones variables. Fourni, il s’affiche replié sous chaque page (« Lire le texte de la page n »), lisible aussi sur téléphone.

## Envoi sur Discord

Le lien part dans le ticket de l’employé, sinon en message privé. Si le ticket trouvé est aussi ouvert à une autre personne (bots exclus), rien ne part sans confirmation ; le document reste enregistré.

## Changer un document

Un document envoyé ou signé garde sa description (zones, polices, nom des images). Pour une nouvelle version, ajoutez de **nouvelles** images sous un autre nom (`images: 'contrat-2027'` → `contrat-2027-1.jpg`…) et gardez les anciennes, ainsi que les polices : sans elles, les documents déjà signés ne s’afficheraient plus.

## Conservation et droits

Permissions « Consulter les contrats de travail » (exige de voir téléphone, RIB et pièce d'identité) et « Créer et modifier les contrats de travail ». Les documents d'un employé parti sont effacés 90 jours après le départ, et avec sa fiche si elle est supprimée ; à annoncer dans `confidentialite.html`.

## Pièce d’identité et nginx

Une image choisie dans l’éditeur part avec le document à son enregistrement : ajoutez `rh/employes/\d+/contrats|rh/contrats/\d+` au bloc nginx des envois d’images du site (`deploy/INSTALLATION.md`), pour le même délai que les autres.
