---
titre: Rembourser un client
rubrique: commandes
mots-cles: remboursement, rembourser, avoir, annulée, payée, à rembourser
permission: commandes
voir-aussi: commandes-avancer, facture-suivre
---
::: si module:facturation
Quand une commande dont la facture était payée est annulée, le site crée un avoir et la commande devient « à rembourser ». L'argent, lui, se rend en jeu.

::: cycle Facture payée > ~annulation > À rembourser (avoir créé) > ~somme rendue en jeu > Remboursée
:::
:::

::: si sans-module:facturation
Quand une commande payée est annulée, elle devient « à rembourser ». L'argent se rend en jeu.

::: cycle Commande payée > ~annulation > À rembourser > ~somme rendue en jeu > Remboursée
:::
:::

::: etapes
**Repérez les remboursements dus** Un rappel « Un remboursement à faire » s'affiche en haut de {chemin:Commandes} ; cliquez sur la commande concernée pour l'ouvrir.
**Rendez la somme au client en jeu** Le montant est rappelé dans la fiche de la commande.
**Confirmez** Cliquez sur [Marquer remboursée], puis confirmez avec [Marquer remboursée].
:::

Le client voit « Remboursée » dans « Mes commandes ». Une erreur se rattrape avec [-Annuler] dans la notification : la commande redevient à rembourser.

::: si module:facturation
::: info
[-Voir l'avoir] ouvre l'avoir dans Facturation. Une fois remboursée, la commande peut être rétablie et facturée de nouveau.
:::
:::
