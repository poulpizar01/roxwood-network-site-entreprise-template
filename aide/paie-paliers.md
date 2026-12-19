---
titre: Régler les paliers de prime
rubrique: paie
mots-cles: paie, palier, prime, run, facture, quota, vitrine, candidats, recrutement
voir-aussi: recrutement-prime
permission: paie
---
Dans {chemin:Comptabilité›Paie}, l'onglet **Primes** règle les primes de toute l'équipe : une liste pour le run et, avec la facturation, une pour les factures. Ces paliers sont les mêmes pour tous les grades.

## Régler les paliers

::: etapes
**Ajoutez un palier** Dans « Paliers de run » (unités vendues par semaine) ou « Paliers de factures » (dollars facturés par semaine), cliquez sur [Ajouter un palier]. Saisissez le seuil et la prime.
**Retirez un palier si besoin** Cliquez sur la corbeille de sa ligne. Un palier qui sert de quota à un grade ne se retire pas : choisissez d'abord un autre quota à ce grade, dans l'onglet **Grades**.
**Enregistrez** Cliquez sur [Enregistrer]. Tout l’onglet est enregistré d’un coup.
:::

## Comment les primes se calculent

Dans chaque liste, seul le palier le plus haut atteint compte : les paliers ne se cumulent jamais. La prime de run et la prime de factures s'additionnent entre elles. Un palier à 0 $ ne verse rien : il sert de quota sans prime (par exemple l'objectif d'une recrue).

## Quota des grades

Le quota d'un grade est l'un de ces paliers. Il se choisit dans la fiche du grade, onglet **Grades**.

::: si module:quota
La page Quota affiche pour chacun la prime déjà gagnée et le prochain palier.
:::

::: si module:dot
## Prime de recrutement

Le bloc **Prime de recrutement**, en haut de l'onglet, fixe le montant versé par embauche. Il s'enregistre avec le même bouton : voir « Verser une prime au recruteur ».
:::

## Sur la vitrine

Le bloc **Sur la vitrine** règle ce que voient les candidats sous les postes ouverts : les paliers de run qui versent une prime, le quota du grade d'arrivée et une estimation des ventes de chaque palier. Le prix moyen vient des ventes reçues du bot sur les 4 dernières semaines ; il n'y a rien à saisir. Désactivez **Afficher les primes sur la vitrine** pour tout masquer. Les salaires ne sont jamais montrés.

## Nom de l'unité

Le nom de l'unité vendue (« cartons », « bidons »…) se règle dans {chemin:Paramètres}, onglet **Quota**. Il est repris dans Quota, Paie et sur la vitrine.
