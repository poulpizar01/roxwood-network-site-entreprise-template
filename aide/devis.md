---
titre: Établir un devis et obtenir l'accord du client
rubrique: facturation
mots-cles: devis, accord, bon pour accord, transformer en facture, refusé, expiré, valable
permission: devis
voir-aussi: facture-creer, demandes-devis
---
Un devis se saisit comme une facture, mais **ne compte ni dans le chiffre d'affaires, ni dans les quotas, ni dans la paie** : seule la facture qu'il deviendra comptera. Les devis sont dans l'onglet **Devis** de {chemin:Comptabilité›Facturation}.

::: cycle En attente d'accord > ~accord du client > Facture (en attente de paiement) | Refusé (remis en attente possible) | Expiré (date de validité passée)
:::

## Saisir le devis

Cliquez sur [Nouveau devis] (ou **Établir un devis** depuis une demande). Le formulaire est celui d'une facture, avec « Valable jusqu'au » à la place de la date d'échéance. Terminez par [Ajouter].

## Obtenir l'accord du client

Les boutons du devis sont dans [-Actions], en bas de sa fiche.

::: etapes
**Envoyez-le** [-Envoyer sur Discord] poste le devis dans le salon du client. Sans salon connu, le site demande son identifiant.
**Demandez l'accord** [-Demander l'accord du client] envoie un lien personnel. Le client y relit le devis, se connecte avec Discord, puis clique sur « Donner mon accord » ou « Refuser le devis ». Sans date de validité, le lien reste valable 7 jours ; un nouveau lien remplace l'ancien.
**Il devient facture** Au bon pour accord, la même fiche passe en facture « En attente », datée du jour, et garde son numéro. Une copie du devis lu par le client est conservée.
:::

## Accord donné à l'oral ou en jeu

[-Transformer en facture] fait le même passage à la main, après confirmation : le site note que l'accord a été donné hors du site. Ce bouton demande aussi le droit de gérer les factures, puisqu'il en crée une.

## Refus et expiration

- [-Marquer refusé] classe le devis « Refusé » : le lien d'accord envoyé ne sert plus. [-Remettre en attente d'accord] le relance.
- Un devis expiré ne peut plus recevoir de demande d'accord : changez d'abord sa date de validité.

::: attention Effacement automatique
Un devis refusé ou expiré est effacé 30 jours après le refus ou sa date de validité. Un devis en attente sans date de validité reste, et la demande d'origine n'est jamais touchée.
:::
