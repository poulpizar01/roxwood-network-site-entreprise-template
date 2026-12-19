---
titre: Recevoir les candidatures sur le site
rubrique: rh
mots-cles: recrutement, candidature, postuler, formulaire, pièces jointes, bot
permission: rh-parametrer
---
Les candidatures arrivent soit par le bot Discord, soit par le site, jamais les deux. Le choix se fait dans l'onglet **Réglages du recrutement** de la page Employés.

## Choisir l'origine des candidatures

::: etapes
**Ouvrez les réglages.** Allez dans {chemin:Employés›Réglages du recrutement}.
**Choisissez le canal.** Sous « Les candidatures arrivent par », sélectionnez le bot ou le site.
**Réglez le formulaire.** Si vous avez choisi le site, trois étapes de réglage apparaissent : elles sont décrites plus bas.
:::

::: attention Un seul canal à la fois
Avec le mode « site », les candidatures envoyées par le bot sont ignorées. Les fiches déjà créées ne changent pas.
:::

## Régler le mode « site »

Les réglages se suivent dans la page.

- **1. La fiche créée à l'acceptation.** Choisissez le grade d'arrivée. Pour le téléphone, le RIB et l'ID Unique, indiquez « Pas demandé », « Demandé, facultatif » ou « Demandé, obligatoire ». Un champ demandé devient une question du formulaire, qui porte le nom du champ.
- **2. Pièces jointes demandées.** Vous pouvez en demander 2 au plus, des images de 5 Mo maximum en tout, obligatoires ou facultatives. Dans la colonne « Rangée dans », une seule pièce peut aller dans « Fiche de l'employé » : elle devient sa pièce d'identité à l'acceptation. Les autres restent dans le « Dossier de candidature ».
- **3. Le formulaire, dans l'ordre.** Glissez une ligne par sa poignée pour la déplacer. Au clavier, placez-vous sur la poignée puis utilisez les flèches haut et bas. Prénom, Nom et Poste visé restent toujours en tête.
- **4. Messages envoyés au candidat.** Un texte par décision (convocation, refus, acceptation). Insérez les variables proposées (prénom, date, nom du recruteur…) : le site les remplace à l'envoi. Une variable inconnue est refusée à l'enregistrement.

Une ligne marquée « Ajoutée, à enregistrer » n'est pas encore visible des candidats : elle ne compte qu'une fois les réglages enregistrés.

## Traiter une candidature

Le candidat se connecte avec Discord avant d'envoyer son dossier, et un salon Discord est ouvert pour échanger avec lui. Ouvrez l'onglet **Candidatures** : les cartes sont rangées en quatre colonnes, Reçues, Entretien, Acceptées et Refusées.

::: etapes
**Ouvrez la carte.** Vous y voyez ses réponses et ses pièces jointes.
**Donnez votre avis.** Votez et laissez une note interne pour le reste de l'équipe.
**Décidez.** Cliquez sur [Convoquer à l’entretien], [Accepter] ou [Refuser], ou glissez la carte dans la bonne colonne.
:::

::: si rh-creer
À chaque décision, une fenêtre montre ce que le candidat lira et permet d'ajouter un message complémentaire. Si le message ne part pas (pas de salon, salon supprimé), la décision reste enregistrée : créez le salon puis cliquez sur [Renvoyer le message].

[Accepter] crée la fiche de l'employé avec le grade d'arrivée réglé, et lui transmet la pièce rangée dans « Fiche de l'employé ».
:::

::: si module:dot
Quand une prime de recrutement est réglée, la fenêtre d'acceptation demande aussi le **Recruteur** : voir « Verser une prime au recruteur ».
:::

::: info
Une candidature et toutes ses pièces sont effacées 90 jours après sa réception, quel que soit son statut.
:::
