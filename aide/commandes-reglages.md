---
titre: Régler les commandes et la livraison
rubrique: commandes
mots-cles: réglages, bot, site, origine, livraison, frais, offerte
permission: commandes-parametrer
voir-aussi: facture-catalogue
---
::: si module:facturation
L'onglet **Réglages des commandes** de {chemin:Commandes} choisit d'où arrivent les commandes, et, pour le site, ce que coûte la livraison. Rien n'est pris en compte avant [Enregistrer].

## D'où arrivent les commandes

« Les commandes arrivent par » : **Le bot Discord** ou **Le site**, jamais les deux.

- **Le site** : les clients commandent sur la boutique du site et suivent leurs commandes dans « Mes commandes ». Elles se traitent sur cette page.
- **Le bot Discord** : le client commande dans le salon boutique du bot. Chaque commande devient une facture dans Facturation, provenance « Commande Discord ». La boutique du site et « Mes commandes » se ferment ; les commandes déjà passées sur le site se terminent ici.

Changer d'origine demande une confirmation ([Passer sur le bot] ou [Passer sur le site]).

::: attention Avec le bot, vérifiez l'abonnement
Les commandes du bot n'arrivent que si l'abonnement aux commandes est actif dans {chemin:Bot Discord›Abonnements}.
:::
:::

::: si sans-module:facturation
L'onglet **Réglages des commandes** de {chemin:Commandes} règle ce que coûte la livraison. Rien n'est pris en compte avant [Enregistrer].
:::

## La livraison

Le client choisit en commandant : retrait sur place, toujours gratuit, ou livraison.

- **Frais de livraison** : ajoutés à la commande. 0 : livraison toujours offerte.
- **Livraison offerte à partir de** (facultatif) : montant des articles au-delà duquel la livraison est gratuite. Vide : jamais offerte.

Une commande déjà passée garde les frais du moment.
