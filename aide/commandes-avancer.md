---
titre: Faire avancer, encaisser ou annuler une commande
rubrique: commandes
mots-cles: commande, statut, étape, préparation, prête, terminée, facturer, annuler, rétablir, motif, notes
permission: commandes
voir-aussi: commandes-modifier, commandes-rembourser, commandes-salon
---
Tout se fait depuis {chemin:Commandes›En cours}. Le client est prévenu sur Discord à chaque changement.

## Changer l'étape

- Glissez la carte dans une autre colonne, ou ouvrez la commande et cliquez une étape dans le bloc **Statut**.
- On peut avancer comme reculer : une commande glissée par erreur se remet à sa place de la même façon.
- La notification qui confirme le changement propose [-Annuler] pendant quelques secondes pour revenir en arrière.

::: si module:facturation
## Facturer la commande

::: etapes
**Ouvrez la commande** Le bloc **Facture** indique « Pas encore facturée ».
**Cliquez sur** [Facturer]
**Confirmez** [Facturer et envoyer] crée la facture avec les articles, la livraison et l'éventuelle réduction du devis d'origine, puis envoie son image dans le salon du client. Gardez la page ouverte jusqu'à la notification.
:::

Si la facture n'a pas pu partir sur Discord, la notification le dit : envoyez-la depuis Facturation. Quand le client a payé en jeu, marquez la facture payée dans {chemin:Comptabilité›Facturation} : la carte affiche alors « Facture payée ».
:::

::: si sans-module:facturation
## Marquer la commande payée

Sans facture, le paiement se note sur la commande : quand le client a réglé en jeu, ouvrez-la et cliquez sur [Marquer payée] dans le bloc **Paiement**. [-Marquer non payée] corrige une erreur. Une commande payée ne se modifie plus.
:::

## Annuler une commande

::: etapes
**Ouvrez la commande** Sous les étapes du bloc **Statut**, cliquez sur le lien [Annuler la commande].
**Donnez un motif si besoin** Il est facultatif et montré au client (ex. « article plus disponible »).
**Confirmez** avec [Annuler la commande].
:::

::: si module:facturation
- Facture pas encore réglée : elle est annulée, rien à rembourser.
- Facture payée : un avoir l'annule et la commande devient « à rembourser » (voir « Rembourser un client »).
:::

::: si sans-module:facturation
- Commande pas encore payée : rien à rembourser.
- Commande payée : elle devient « à rembourser » (voir « Rembourser un client »).
:::

::: si module:facturation
::: attention Une facture de la boutique s'annule avec sa commande
Dans Facturation, elle ne se passe ni en « annulée » ni en avoir : annulez la commande ici, le site crée l'avoir lui-même.
:::
:::

## Rétablir une commande annulée

Ouvrez-la depuis l'onglet **Historique**, puis cliquez sur [-Rétablir la commande] : elle repart en « Reçue ». 

::: si module:facturation
Pour la facturer de nouveau, [Facturer de nouveau] apparaît dans le bloc **Facture**, une fois l'éventuel remboursement confirmé.
:::

## Laisser une note

Le bloc **Notes internes** de la fiche garde ce que l'équipe doit savoir (le client n'y a pas accès). Saisissez le texte, puis [-Enregistrer], à côté du champ.
