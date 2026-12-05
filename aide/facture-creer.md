---
titre: Créer une facture
rubrique: facturation
mots-cles: facture, saisie, nouvelle facture, article, livraison, réduction, client
permission: factures
---
La page {chemin:Comptabilité›Facturation} réunit toutes les factures : celles reçues du bot (**Commande Discord** et **Facture en jeu**) et celles que vous saisissez vous-même (**Saisie manuelle**). Seules les factures saisies à la main se créent et se modifient ici.

## Saisir une facture

::: etapes
**Ouvrez la fenêtre** Cliquez sur [Nouvelle facture], en haut de la page.
**Renseignez le client** Saisissez le nom du client. Le numéro de facture est facultatif.
**Indiquez les dates** La date de la facture est obligatoire, au format jj/mm/aaaa. La date d'échéance est facultative.
**Ajoutez les articles** Cliquez sur [Ajouter un article], puis remplissez le nom, la quantité (Qté) et le prix unitaire. La liste « Depuis le catalogue… » remplit un article en un clic.
**Réglez la livraison et la réduction** La réduction s'applique au montant des articles, pas à la livraison.
**Vérifiez le total** Le récapitulatif affiche le total avant l'envoi. Cliquez sur [Ajouter] pour créer la facture.
:::

La facture est créée « en attente ». Vous la marquerez payée ou annulée depuis son détail.

## Retrouver une facture

Utilisez la ligne de filtres : **Toutes les provenances**, **Tous les statuts** (En attente, Payée, Annulée) et la recherche par client ou numéro. Les flèches et le bouton [Cette semaine] changent la semaine affichée ; la touche {T} revient à la semaine en cours. [Réinitialiser les filtres] efface vos filtres.

Cliquez sur une ligne pour ouvrir la facture. Le bouton [Aperçu] l'affiche à l'écran : il n'y a pas de fichier à télécharger, vous pouvez la copier en image avec [Copier en image] quand ce bouton est proposé.

::: attention Une facture reçue du bot ne se modifie pas
Une commande Discord ou une facture constatée en jeu s'affiche en lecture seule : le site ne corrige pas ce que Discord a enregistré. Un avoir non plus n'est pas modifiable.
:::

::: attention Supprimer une facture
[Supprimer] n'existe que pour une facture saisie à la main. Après confirmation (« Supprimer la facture »), elle est définitivement supprimée.
:::

## Établir un devis

Un devis est une facture marquée « devis » : il se saisit dans le même formulaire ([Nouveau devis], ou [Établir un devis] depuis une demande), avec « Valable jusqu'au » à la place de l'échéance. Il apparaît dans l'onglet **Devis** et **ne compte ni dans le chiffre d'affaires, ni dans les quotas, ni dans la paie** : seule la facture qu'il deviendra comptera.

::: etapes
**Envoyez-le** Dans [Actions], [Envoyer sur Discord] poste le devis dans le salon du client.
**Demandez l'accord** [Demander l'accord du client] envoie un lien : le client se connecte avec Discord et clique sur « Donner mon accord » ou « Refuser le devis ». Sans date de validité, le lien reste valable 7 jours.
**Il devient facture** Au bon pour accord, la même fiche passe en facture « En attente », datée du jour, et garde son numéro. Une copie du devis lu par le client est conservée.
:::

::: attention Accord donné à l'oral ou en jeu
[Transformer en facture] fait le même passage à la main, après confirmation : le site garde la mention « accord donné hors du site ». Un devis refusé se remet en attente d'accord avant d'être transformé ; un devis expiré ne s'envoie plus. Un devis refusé ou expiré est effacé automatiquement 30 jours après le refus ou sa date de validité ; un devis en attente sans date de validité reste, et la demande d'origine n'est jamais touchée.
:::
