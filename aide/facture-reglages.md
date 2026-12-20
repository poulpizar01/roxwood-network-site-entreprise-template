---
titre: Régler le RIB et la suite d'un devis accepté
rubrique: facturation
mots-cles: rib, compte, paiement, virement, réglages, facture, devis, accord, commande, après l'accord du client
permission: facturation-parametrer
voir-aussi: facture-creer, devis, facture-commission-taux
---
::: si module:facturation
## Le RIB

Le RIB est le compte sur lequel le client doit verser l'argent. Il s'affiche sous les totaux de chaque facture.

::: etapes
**Ouvrez l'onglet** Dans {chemin:Comptabilité›Facturation}, cliquez sur [Réglages], à droite des onglets.
**Saisissez le RIB** Dans « RIB par défaut ». Laissez vide pour n'afficher aucun RIB.
**Enregistrez** Cliquez sur [Enregistrer].
:::

Ce RIB est proposé sur chaque **nouvelle** facture, y compris celles que crée un contrat à chaque échéance. Les factures déjà créées ne changent pas, et une facture dont le client a confirmé la lecture garde le RIB qu'il a lu. Pour une facture précise, corrigez le RIB dans son formulaire.

::: info
Un paiement constaté en jeu n'a pas de RIB : il est déjà payé. Un devis non plus, tant qu'il n'est pas devenu facture.
:::

## Après l'accord du client

Ce réglage décide ce que devient un devis quand le client donne son accord par son lien. Il est dans le même onglet [Réglages], sous **Devis** :

- **Créer la facture** : le devis devient une facture « En attente ».
- **Créer une commande** : le devis entre dans le suivi des Commandes (préparation, livraison) et se facture depuis la commande.

Cliquez ensuite sur [Enregistrer]. Si la boutique est désactivée ou que les commandes passent par le bot Discord, « Créer une commande » est impossible : un devis accepté crée la facture.
:::
