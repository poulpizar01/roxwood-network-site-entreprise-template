---
titre: Traiter les commandes de la boutique
rubrique: commandes
mots-cles: commande, boutique, panier, livraison, retrait, remboursement, avoir, salon
voir-aussi: facture-catalogue
---
Les commandes viennent de la boutique du site. Le client s'est connecté avec Discord : l'équipe lui répond dans son salon Discord, où il est prévenu à chaque étape. Rien n'est payé en ligne : la facture se règle à la réception, en jeu.

## Suivre les commandes

L'onglet **En cours** range les commandes en colonnes. Ouvrez une carte pour voir les articles, la facture, le mode de réception et le salon du client. Une commande terminée reste un jour dans sa colonne, puis passe dans l'onglet **Historique**, avec les commandes annulées.

::: cycle Reçue > En préparation > Prête > Terminée | Annulée
:::

::: si commandes
## Faire avancer une commande

- Glissez la carte dans une autre colonne, ou cliquez une étape dans sa fiche : en avant comme en arrière. La notification propose [Annuler] pour revenir sur un geste de travers.
- [Facturer] crée la facture avec les articles et la livraison, et l'envoie dans le salon du client.
- [Annuler la commande], en bas du statut, demande un motif facultatif, montré au client. Une facture non réglée est annulée ; une facture payée reçoit un avoir « à rembourser ».
- Une commande annulée se rétablit depuis sa fiche : elle repart en « Reçue ».
- Le salon du client s'ouvre à sa première commande. S'il n'a pas pu s'ouvrir, [Créer le salon] le crée ; vous pouvez aussi coller l'identifiant d'un salon existant dans le bloc Réception. C'est le salon du client : il vaut pour toutes ses commandes et ses demandes.

## Modifier une commande

Tant qu'elle est en cours, [Modifier], dans le bloc Articles de la fiche, passe ce bloc en modification : change les quantités, retire ou ajoute un article (au prix du catalogue) et passe du retrait à la livraison, frais compris. Les articles déjà commandés gardent leur prix. Le client est prévenu sur Discord.

Une facture pas encore réglée suit la commande : articles et montant sont mis à jour, et si le client avait confirmé sa lecture, il devra la confirmer de nouveau. Une facture payée ne se réécrit pas : annulez la commande (un avoir rembourse le client), il pourra en passer une nouvelle.

## Rembourser un client

Quand une commande payée est annulée, un rappel s'affiche en haut de la page. Rendez la somme au client en jeu, puis cliquez sur [Marquer remboursée] dans la fiche : le client le voit dans « Mes commandes ».

## Fermer la boutique

L'interrupteur **Commandes ouvertes** ferme la boutique : le catalogue reste visible, mais plus personne ne peut commander. Vous pouvez écrire le message montré aux clients.
:::

::: si commandes-parametrer
## Régler les commandes

L'onglet **Réglages des commandes** choisit d'où arrivent les commandes : le bot Discord ou le site, jamais les deux. Pour le site, il règle aussi les frais de livraison et le montant à partir duquel elle est offerte.
:::
