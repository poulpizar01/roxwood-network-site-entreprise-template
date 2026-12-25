---
titre: Suivre le paiement d'une facture
rubrique: facturation
mots-cles: facture, payée, annulée, avoir, plusieurs fois, discord, confirmation de lecture, supprimer
permission: factures
voir-aussi: facture-retrouver, echeancier-creer
---
Ouvrez une facture depuis {chemin:Comptabilité›Facturation}. Ses boutons sont en bas de la fiche, rangés dans [-Actions] quand ils sont plus de deux : seuls ceux qui ont un sens pour cette facture sont proposés.

::: cycle En attente > ~réglée en jeu > Payée | Annulée
:::

## Changer le statut

Sur une facture saisie à la main : [-Marquer payée], [-Marquer en attente] (confirmation « Remettre en attente ») ou [-Marquer annulée] (confirmation « Annuler la facture »). Une fois qu'un avoir a été émis pour une facture payée, son statut ne change plus.

Une facture de la **Boutique** ne propose que payée ou en attente, et [-Voir la commande] : elle s'annule avec sa commande, depuis {chemin:Commandes}.

## Créer un avoir

Sur une facture payée, cliquez sur [-Créer un avoir], puis confirmez. Un avoir est créé avec des montants négatifs et lié à la facture. Si elle a été saisie à la main, elle passe elle-même « Annulée ». Un avoir ne se crée qu'une fois par facture.

## Payer en plusieurs fois

Sur une facture encore due, [-Payer en plusieurs fois] ouvre la page Échéanciers pour choisir le rythme et le nombre d'échéances. Ensuite, le bouton devient [-Voir le règlement en plusieurs fois] et le statut de la facture suit ses échéances.

## Envoyer sur Discord

[-Envoyer sur Discord] poste l'image de la facture, la même que l'aperçu, avec une phrase qui rappelle le total et l'échéance. Elle part dans le salon de son contrat, sinon dans celui du client. S'il n'y en a aucun d'utilisable, le site demande l'identifiant du salon (des chiffres seulement), puis [Envoyer]. Il est gardé avec la facture : les envois suivants et la réponse du client y arrivent. Le bouton n'apparaît pas pour une facture annulée.

Quand une facture automatique, une commande facturée ou la réponse d'un client part mal, un bandeau rouge sur la fiche donne la raison, et l'Accueil le signale dans « À traiter ». Réglez le problème, puis cliquez sur [-Envoyer sur Discord], ou sur [-Ignorer].

## Demander une confirmation de lecture

Pour une facture liée à un client identifié, [-Envoyer le lien de confirmation] poste dans le salon Discord un lien personnel, valable 7 jours. Le client s'y connecte avec Discord pour confirmer qu'il a relu la facture. L'image de la facture est alors postée dans le salon. [-Renvoyer le lien de confirmation] remplace l'ancien lien.

::: info
Cette confirmation prouve la lecture. Ce n'est pas une signature juridique.
:::

::: attention Supprimer une facture
[Supprimer] n'existe que pour une facture saisie à la main, sans avoir (un avoir ne se supprime pas non plus). Après confirmation (« Supprimer la facture »), elle disparaît définitivement.
:::
