// ENTREPRISE — les documents de contrat de CE site. Le modèle n'en livre aucun : chaque site remplace la liste par les
// siens (images de ses pages, vidées des textes variables, dans ./documents/, et zones où les réécrire).
// Format et marche à suivre : docs/contrats-travail.md. Le formulaire se construit à partir de cette liste.

export type Condition = { champ: string; vaut?: string };   // sans « vaut » : le champ n'est pas vide
// d'où vient la valeur proposée à la création
export type Source = 'nomEmploye' | 'telephone' | 'rib' | 'gradeFiche' | 'arrivee' | 'aujourdhui' | 'auteurNom' | 'auteurGrade' | `contrat:${string}`;
export type Champ = {
  cle: string;
  libelle: string;
  saisie: 'texte' | 'date' | 'nombre' | 'grade' | 'choix' | 'piece';   // piece : la pièce d'identité de la fiche
  options?: [string, string][];
  si?: Condition;
  libelleSi?: { si: Condition; libelle: string };
  source?: Source;
  defaut?: string;
  aCompleter?: string;   // « la date de naissance », pour « Il vous restera à compléter … »
  auMoins?: string;   // saisie « nombre » : clé du champ dont la valeur est le minimum de celui-ci
};
export type Section = { titre: string; aide?: string; champs: (Champ | Champ[])[] };   // un tableau : deux champs côte à côte
// x, y, d (depuis la droite), w, h, s (corps) en points d'une page A4 (595 × 842).
// `texte` : {champ}, {champ|min}, {champ|de}, **gras**, __souligné__
export type Zone = {
  page: number; x?: number; y: number; d?: number; w?: number; h?: number; s: number;
  police?: string; gras?: boolean; gris?: boolean; centre?: boolean; multiligne?: boolean; interligne?: number;
  signature?: 'employeur' | 'employe'; photo?: boolean; si?: Condition; champs: string[]; texte: string;
};
export type ModeleDocument = {
  type: 'contrat' | 'avenant';
  pages: number;   // images ./documents/<images ou type>-<n>.jpg
  images?: string;   // nouveau document d'une entreprise : nouveau nom (contrat-2027), les anciennes images restent
  polices?: { nom: string; fichier: string; poids?: string }[];   // fichiers de assets/fonts/
  texte?: string[];   // le texte fixe de chaque page (une entrée par page), pour qui ne peut pas lire son image
  champPoste: string;   // champ « grade » dont la valeur est proposée pour la fiche une fois le document signé
  resume: { si?: Condition; texte: string }[];   // ligne sous le titre, sur la fiche : la première dont la condition tient
  sections: Section[];
  zones: Zone[];
};

export const DOCUMENTS: ModeleDocument[] = [];
