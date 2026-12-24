---
titre: Établir un devis et obtenir l'accord du client
rubrique: facturation
mots-cles: devis, accord, bon pour accord, transformer en facture, transformer en commande, dupliquer, refusé, expiré, valable
permission: devis
voir-aussi: facture-creer, demandes-devis
---
Un devis se saisit comme une facture, mais **ne compte ni dans le chiffre d'affaires, ni dans les quotas, ni dans la paie** : seule la facture qu'il deviendra comptera. Les devis sont dans l'onglet **Devis** de {chemin:Comptabilité›Facturation}.

::: cycle En attente d'accord > ~accord du client > Facture (en attente de paiement) | Refusé (remis en attente possible) | Expiré (date de validité passée)
:::

## Saisir le devis

Cliquez sur [Nouveau devis] (ou **Établir un devis** depuis une demande).

::: etapes
**Choisissez le client** Tapez son nom ou son pseudo Discord et prenez-le dans la liste, ou gardez un nom seul, sans compte Discord. « Nouveau client Discord » demande son identifiant. La liste ne propose que les clients venus de ce que vous pouvez consulter : commandes, demandes, devis ou factures.
**Ajoutez les articles** Tapez quelques lettres dans « Article du catalogue ou ligne libre », puis Entrée : la quantité, puis Entrée pour revenir à la recherche. Prix et poids restent modifiables. [-Livraison] et [-Réduction] s'ajoutent au besoin.
**Choisissez la validité** Sans limite, 7, 15 ou 30 jours, ou une autre date. « modifier » ouvre la date et le numéro ; sans numéro saisi, le site en attribue un.
**Créez** [Créer et demander l'accord] envoie aussitôt le lien au client (s'il a un compte Discord) ; [-Créer seulement] garde le devis. La fiche reste ouverte.
:::

[-Dupliquer], dans [-Actions], repart d'un devis existant.

## Obtenir l'accord du client

Les boutons du devis sont dans [-Actions], en bas de sa fiche.

::: etapes
**Envoyez-le** [-Envoyer sur Discord] poste l'image du devis dans le salon du client, rouvert au besoin. S'il n'y en a aucun d'utilisable, le site demande l'identifiant d'un salon.
**Demandez l'accord** [-Demander l'accord du client] envoie un lien personnel. Le client y relit le devis, se connecte avec Discord, puis clique sur « Donner mon accord » ou « Refuser le devis ». Sans date de validité, le lien reste valable 7 jours ; un nouveau lien remplace l'ancien.
**La suite** Au bon pour accord, la même fiche passe en facture « En attente », datée du jour, et garde son numéro — ou devient une commande, selon le réglage (voir plus bas). Une copie du devis lu par le client est conservée. Le client reçoit l'image de la facture (ou du devis accepté) dans son salon Discord.
:::

## Accord donné à l'oral ou en jeu

[-Transformer en facture] fait le même passage à la main, après confirmation : le site note que l'accord a été donné hors du site. Ce bouton demande aussi le droit de gérer les factures, puisqu'il en crée une.

::: si module:boutique
## En faire une commande

[-Transformer en commande] crée une commande « Reçue » avec les articles, les prix et la réduction du devis ; seuls le retrait ou la livraison sont à préciser. En retrait sur place, les frais de livraison du devis sont retirés de la commande, donc de sa facture. Le devis passe à « Commandé » et ne change plus : préparation et facture se gèrent dans {chemin:Commandes}. Ce bouton demande aussi le droit de traiter les commandes, et n'apparaît pas quand les commandes passent par le bot Discord.

Dans l'onglet **Réglages** de la facturation, « Après l'accord du client » peut le faire automatiquement.
:::

## Refus et expiration

- [-Marquer refusé] classe le devis « Refusé » : le lien d'accord envoyé ne sert plus. [-Remettre en attente d'accord] le relance.
- Un devis expiré ne peut plus recevoir de demande d'accord : changez d'abord sa date de validité.

::: attention Effacement automatique
Un devis refusé ou expiré est effacé 30 jours après le refus ou sa date de validité. Un devis en attente sans date de validité reste, et la demande d'origine n'est jamais touchée.
:::
