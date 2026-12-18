---
titre: Corriger ou ignorer une anomalie de service
rubrique: services
mots-cles: anomalie, service, corriger, ignorer, heures, paie, bot
---
La page **Anomalies** liste les prises et fins de service mal reçues du bot. Tant qu'une ligne n'est pas corrigée ou ignorée, ses heures de service ne sont pas comptées.

::: si module:dot
Ces heures manquent alors aussi dans la paie à l'heure de la DOT.
:::

## Lire la liste

Chaque ligne indique l'employé, le type d'anomalie (« Fin sans prise de service », « Nouvelle prise sans fin » ou « Clôturé automatiquement »), puis **Début**, **Fin** et **Cause**. Cliquez sur un titre de colonne pour trier. Le champ de recherche filtre par nom ou prénom.

::: si rh-modifier
## Corriger ou ignorer une ligne

- Ouvrez le menu de la ligne avec le bouton des actions à droite, puis choisissez **Corriger**. La fenêtre « Corriger le service » s'ouvre.
- Renseignez **Jour**, **Début** et **Fin**, à l'heure de Paris, puis cliquez sur [Enregistrer]. Le message « Service corrigé » confirme l'opération.
- Pour ne pas corriger, choisissez **Ignorer** dans le même menu, puis confirmez avec [Ignorer]. Les heures resteront exclues de la paie à l'heure : corrigez la ligne plutôt si ces heures sont réelles.
:::

Sans le droit de modifier, la liste reste en lecture seule.
