---
titre: Modifier une commande en cours
rubrique: commandes
mots-cles: modifier, quantité, article, ajouter, retirer, livraison, retrait, frais, total
permission: commandes
voir-aussi: commandes-avancer
---
Une commande « Reçue », « En préparation » ou « Prête » se modifie dans sa fiche, tant qu'elle n'est pas payée.

::: etapes
**Ouvrez la commande** depuis l'onglet **En cours**.
**Cliquez sur** [-Modifier], en haut du bloc **Articles** : le bloc passe en modification.
**Changez les articles** Ajustez une quantité (de 1 à 99), retirez une ligne avec la corbeille, ou choisissez un article dans « Ajouter un article ».
**Choisissez la réception** **Retrait sur place** ou **Livraison** ; pour une livraison, les frais sont modifiables.
**Vérifiez le nouveau total** puis cliquez sur [Enregistrer]. [-Annuler les modifications] remet la commande comme avant.
:::

- Une ligne déjà commandée garde son prix et son poids ; un article ajouté prend ceux du catalogue.
- Une commande garde au moins un article : pour tout retirer, annulez-la.
- Le client est prévenu sur Discord.

::: si module:facturation
## Et la facture ?

Une facture pas encore réglée suit la commande : articles et montant sont mis à jour. Si le client avait confirmé sa lecture, il devra la confirmer de nouveau.

::: attention Facture payée : la commande ne se modifie plus
[-Modifier] disparaît. Pour changer un article, annulez la commande (un avoir rembourse le client) : il pourra en passer une nouvelle.
:::
:::

::: si sans-module:facturation
::: attention Commande payée : elle ne se modifie plus
[-Modifier] disparaît. Pour changer un article, annulez la commande puis remboursez le client : il pourra en passer une nouvelle.
:::
:::
