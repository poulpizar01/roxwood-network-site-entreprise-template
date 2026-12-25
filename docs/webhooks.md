# Webhooks du bot Discord entreprise

Le bot [roxwood-network-entreprise](https://github.com/poulpizar01/roxwood-network-entreprise) (sur-couche Discord de Ticket Tool : commandes, recrutement, absences, monitoring FiveM) **pousse** des événements vers les sites qui s'y abonnent. Le site ne l'appelle jamais : il reçoit, vérifie, enregistre et confie l'événement au code de l'entreprise.

## Mise en place
1. Déclarer le type dans `server/src/entreprise/index.ts` (`entreprise.webhooks`), avec `libelle`, `description` et `traiter` (voir plus bas) : ce qui le fait apparaître dans l'onglet **Abonnements** de `gestion/webhooks.html`.
2. Sur Discord, panneau **« Monitoring »** du bot → **Ajouter un webhook** : choisir ce type d'événement, URL `https://<domaine>/webhooks/bot` (affichée, avec bouton copier, en tête de l'onglet Abonnements).
3. Le bot affiche le **secret** de l'abonnement **une seule fois** : le coller dans la gestion, onglet Abonnements → ligne du type → **Configurer** (ou **Remplacer la clé** pour un abonnement déjà relié). Discord demande de confirmer l'identité avant d'enregistrer : la connexion Discord **de la session en cours** doit dater de moins de 5 min (`req.session.connecteLe`, posée à l’ouverture de la session ; une session ouverte en jeu n’en a pas : enregistrer une clé exige une connexion Discord). Une autre session du même compte ne la rafraîchit donc pas.

Chaque type a sa **propre clé**, chiffrée en base (AES-256-GCM, `server/src/socle/webhooks-cle.ts`) avec une clé maîtresse qui vient d'un secret Docker (`secrets/cle-maitresse`, à créer une fois — voir `server/README.md`, jamais dans le dépôt ni dans les sauvegardes) : la clé d'un type n'est jamais acceptée pour l'événement d'un autre type. Remplacer une clé déjà en place propose de garder l'ancienne valable 24 h (reprise en cours côté bot) ou de la couper tout de suite. Historique (qui, quand, quelle empreinte — jamais la clé elle-même) dans l'onglet Abonnements → menu de la ligne → **Historique de la clé**.

Si la clé active ne peut plus être déchiffrée, la ligne affiche **Clé illisible**, même si des livraisons précédentes ont réussi. **Remplacer la clé** permet de rétablir l’abonnement. Toute modification de l’abonnement et son entrée d’historique sont enregistrées ensemble.

La permission qui donne accès à cette page (`webhooks`) est déclarée par le **socle** (comme `comptes` ou `grades`), pas par le site : elle existe pour tous les sites entreprise.

## Ce que fait le socle (`server/src/socle/routes/webhooks.ts`)
1. **Forme** : JSON `{ guildId, eventType, payload, sentAt }` ; sinon `400`. Corps compressé (`Content-Encoding`) : `415`.
2. **Fraîcheur** : `sentAt` doit dater de 4 h au plus (tolérance de 5 min dans le futur, pour un léger décalage d'horloge) ; sinon `400`. Un envoi trop ancien n'est jamais traité.
3. **Serveur Discord** : `guildId` doit être `DISCORD_GUILD_ID` (`403` sinon).
4. **Signature** : en-tête `X-Signature-256` = HMAC-SHA256 du **corps brut** (hexadécimal), comparé en temps constant à la clé de l'abonnement du type reçu (et à l'ancienne clé si son délai de grâce de 24 h n'est pas passé). Absent, faux, ou type sans abonnement configuré : `401`. **Retirer un abonnement côté site ne suffit donc pas** : le bot reçoit des `401`, ne fait pas avancer son curseur et rejoue l'arriéré à chaque redémarrage ; supprimer aussi l'abonnement dans le bot.
5. **Une seule fois** : l'empreinte SHA-256 du corps est enregistrée (table `webhooks_recus`, 30 jours ; pour un diagnostic d'échec, seuls l'horodatage du bot et l'identité du log `messageId` + `embedIndex` sont gardés, puis vidés au succès). Quand un envoi d'un log aboutit, les échecs antérieurs du même type et du même log (le bot refait `sentAt`, donc l'empreinte) sont soldés ; sans cette identité, chaque échec reste affiché. Une nouvelle livraison du même corps — le bot réessaie après un échec réseau, un `5xx` ou un `429` — répond `200` sans retraiter si le premier envoi est déjà traité. Si ce premier envoi est encore en cours de traitement (deux livraisons au même instant), elle répond `503` avec `Retry-After: 5` : un `200` ferait croire au bot que l'événement est traité alors que son traitement peut encore échouer ; le bot réessaie, et la nouvelle tentative reçoit `200` une fois le traitement terminé.
6. **Traitement** : `entreprise.webhooks[eventType].traiter(événement)`. Réussi : `200`, l'événement est marqué traité. Erreur levée : `500`, l'événement reste non traité et le bot réessaie (1, 2, 4… jusqu'à 30 min, 10 essais). Type sans abonnement configuré : rejeté à l'étape signature, avant d'atteindre `traiter`. Type que le site ne déclare plus (module éteint) mais dont la clé reste en base : `200`, événement ignoré et journalisé « type non déclaré » ; l'onglet Abonnements le liste avec **Retirer** (retirer aussi l'abonnement dans le bot).

Le site ne renvoie jamais de donnée sur cette route : elle sert à recevoir, pas à lire.

## Événements envoyés par le bot
| Type | Quand | `payload` (principaux champs) |
|---|---|---|
| `absence.updated` | déclaration, puis acceptation / refus d'une absence | `requestId`, `requesterId` (ID Discord), `startDate`, `endDate` (ISO), `reason`, `status` (`PENDING`, `ACCEPTED`, `REFUSED`), `resolverId`, `resolvedAt` |
| `order.updated` | validation d'une commande par le client, puis chaque (re)génération de facture | table `factures` (entreprise/facture.ts) : `orderId`, `ticketId`, `channelId`, `customerId` (ID Discord, aucun nom affiché), `confirmed`, `status` (`PENDING`/`PREPARING`/`DELIVERED`/`CANCELLED`), `paymentStatus` (`UNPAID`/`PAID`), `invoiceNumber`, `items: [{ name, unitPrice, quantity, weightGrams, answers: [{question, answer}] }]`, `subtotal`, `deliveryFee`, `discountPercent`, `discountAmount`, `total` |
| `recruitment.updated` | formulaire de candidature soumis, puis chaque changement de statut, assignation ou pièce jointe | candidat, statut, recruteur, réponses, noms des pièces jointes |
| `monitoring.duty` · `monitoring.recruitment` · `monitoring.storage` · `monitoring.invoice` · `monitoring.sale` | logs FiveM lus par le bot (service, embauche/licenciement, coffre, facture, vente) | **`payload` = tous les champs de l'embed Discord du log, sans tri** (un champ ajouté au log par le bot arrive donc automatiquement, même non documenté ici) **+ `description`** (texte brut du log) **+ `parsed`** (résultat de l'analyse de `description` par le bot, variable selon le type) **+ `logTimestamp`** (ISO, horodatage réel du log — à préférer à `sentAt`, qui est l'heure du premier envoi du webhook : une nouvelle tentative après une panne (jusqu'à 2 h 30 plus tard) renvoie le même corps, donc la même valeur). **+ `messageId`** (ID du message Discord du log, 15 à 22 chiffres) **+ `embedIndex`** (rang de l'embed dans ce message, à partir de 0) : identité du log, stable quand le bot le rejoue ; absents des envois d'un bot plus ancien. Dédoublonnage laissé au site (le bot **rejoue** au démarrage les ventes et factures qu'une coupure lui a fait manquer, avec un nouveau `sentAt` : il ne repose jamais sur `sentAt`). `monitoring.sale` et `monitoring.invoice` (`clesRun`, `clesFacture`) : clé tirée de `messageId` + `embedIndex` quand les deux sont valides — deux logs identiques à la même seconde restent deux ventes —, sinon de `logTimestamp` et du contenu du log ; une ligne déjà reçue sous l'ancienne clé bloque son rejeu sous la nouvelle (ex. pour le coffre : `discordId` + `logTimestamp` + objet + quantité, ou `messageId` + `embedIndex`). Pour le coffre (`monitoring.storage`) : `parsed.{direction, quantity, itemLabel, stockAfter}` — `itemLabel` est le nom lisible de l'objet, **n° de série inclus entre parenthèses pour une arme** (`"Pistolet de combat (BBDUHV734U)"`, à découper par regex côté site) ; `itemId` (hors `parsed`) donne la clé technique du modèle, jamais l'exemplaire ; `targetPosition` (hors `parsed`) distingue plusieurs coffres entre eux. `monitoring.sale` (table `runs`, entreprise/run.ts) : `jobId`, `playerDiscord`, `playerName`, `description`, `parsed.{quantity, itemLabel, totalPrice, companyShare, sellerName}` (`playerDiscord` et `playerName` peuvent manquer du log : rattachement alors par `sellerName`, le nom du personnage). Pour `monitoring.sale` et `monitoring.invoice`, `logTimestamp` fixe la semaine de l’événement quel que soit son âge ; **sans `logTimestamp` lisible, l’événement est ignoré** (journalisé, sans erreur : le bot ne réessaie pas), car le dédoublonnage n’a alors aucune base ; une semaine déjà verrouillée par la DOT l’ignore aussi. `monitoring.invoice` (table `factures`, entreprise/facture.ts) : mêmes champs de log que `monitoring.sale` (`jobId`, `playerDiscord`, `playerName`, `description`) + `parsed.{amount, taxPercent, payerName}` (`payerName` tiré du texte libre du log, pas d'identifiant Discord fiable). |
| `custom` | ligne ajoutée à un Google Sheet synchronisé par le bot | libre (en-têtes de la feuille) |

Une facture d'une semaine verrouillée par la DOT n'est plus altérée par `order.updated` (ignoré, journalisé). `order.updated` n'est envoyé qu'à la validation et à la (re)génération de facture : un changement de statut de la commande (`setOrderStatus` du bot) n'envoie rien, donc `status` ne suit pas chaque changement.

La forme exacte de chaque `payload` est celle du code du bot (`src/services/*Service.ts`, appels à `dispatchWebhook`) : la vérifier avant d'écrire un traitement, et après chaque mise à jour du bot — y compris pour `order.updated` et `monitoring.invoice` ci-dessus, dont la forme documentée peut changer avec le bot.

## Mouvement de coffre (`monitoring.storage`)
**Envoyé par le bot à partir de la version 1.2.0.** Types de référence : `src/services/coffreMouvement.ts` du bot. Vrais logs anonymisés et traduction attendue : `server/test/donnees/logs-coffres.json`, fichier identique dans les deux dépôts.

Le bot garde les champs bruts du log (des sites les lisent déjà) et ajoute **une seule clé**, `payload.mouvement` — une clé à part, car un champ ajouté par le jeu pourrait sinon écraser les nôtres :
```json
{
  "version": 1,
  "etat": "reconnu",
  "coffre": { "type": "entreprise", "numero": "12345", "position": "100.00, 200.00, 30.00" },
  "salonId": "…",
  "objet": { "nom": "Kit de réparation", "cle": "repairKit", "serie": null },
  "sens": "sortie",
  "quantite": 1,
  "auteur": { "discordId": "…", "personnage": "…" },
  "date": "2026-12-24T06:03:53.000Z", "dateSource": "log",
  "messageId": "…", "embedIndex": 0,
  "suite": 128
}
```
- `etat` : `reconnu` ; `inconnu` (log d'un salon de coffre que le bot ne comprend pas : `objet`, `sens` et `quantite` sont `null`, à montrer, jamais à écarter en silence) ; `armurerie` (autre script du jeu qui passe par le même événement : `coffre` est `null`, le stock l'ignore).
- `coffre` : d'entreprise, reconnu par `numero`, `position` en secours et en contrôle ; `{ "type": "supplementaire" }`, reconnu par `salonId`. Le nom écrit dans un log est libre : il n'identifie jamais un coffre.
- `objet.cle` n'existe pas pour un coffre supplémentaire : le lien entre les deux familles se fait par le nom. `objet.serie` : numéro de série d'une arme, retiré du nom.
- `auteur.discordId` est `null` pour un coffre supplémentaire (nom du personnage seulement).
- `date` reste la même à chaque renvoi : l'heure du log, sinon (`dateSource: "message"`) celle du message Discord. Ne pas dater avec `sentAt`.
- `messageId` + `embedIndex` identifient le log : deux messages différents sont deux mouvements, même identiques à la seconde près. L'unicité se garde dans la table du site, sans limite de durée (`webhooks_recus` oublie après 30 jours).
- `suite` : compteur par coffre, logs inconnus compris. Un numéro absent signale un mouvement non reçu. `null` si le coffre n'est pas identifié. Il suit l'ordre d'enregistrement par le bot, pas les dates : après une coupure, un log ancien peut porter un numéro plus grand qu'un log récent.
- Envoi : un log à la fois, dans l'ordre, jusqu'à l'acceptation du site, sans limite de durée ; `sentAt` et la signature changent à chaque essai, l'empreinte du corps ne reconnaît donc pas un renvoi. Un log refusé en 400, 413 ou 422 pendant une heure est abandonné : pour un contenu inattendu, répondre 200 et le signaler, pas une erreur. Un abonnement neuf ne reçoit rien d'antérieur à sa création.
- Côté site (module `stock`) : `server/src/entreprise/stock-reception.ts` lit et range le log, `stock.ts` calcule ; règles et pièges dans [ENTREPRISE.md](../ENTREPRISE.md).
- `parsed.stockAfter` (ancien calcul du bot) n'est pas fiable : ne pas l'utiliser.

## Écrire un traitement
```ts
// server/src/entreprise/index.ts
webhooks: {
  'order.updated': {
    libelle: 'Commandes',
    description: 'Commande validée côté client, puis chaque (re)génération de facture',
    traiter: async e => {
      const p = e.payload as { orderId?: string; total?: number; status?: string };
      if (typeof p.orderId !== 'string') return;             // forme inattendue : ignorer, ne pas planter
      await prisma.commande.upsert({ where: { idBot: p.orderId }, create: { … }, update: { … } });
    },
  },
},
```
- **Idempotent** : un même objet métier revient plusieurs fois (chaque changement de statut renvoie l'état complet) → `upsert` sur l'identifiant du bot, jamais un `create` aveugle.
- **Méfiant** : le contenu vient de saisies d'utilisateurs Discord. Vérifier la forme de chaque champ utilisé, borner les textes, échapper à l'affichage.
- **Rapide** : le bot attend la réponse 10 s au plus. Un traitement long (appel à un autre service) se fait après coup, pas dans la requête.
- **Erreur = nouvelle tentative** : ne lever une erreur que pour un échec transitoire (base indisponible). Une donnée invalide s'ignore (retour simple) : la relancer ne la rendrait pas valide.

## Tester en local
Le bot ne peut pas joindre `http://localhost`. Simuler un envoi signé :
```bash
# dans la gestion (http://localhost:3000/gestion/webhooks.html), relier l'abonnement « absence.updated » avec la clé
# de test ci-dessous (64 caractères hexadécimaux : ici 32 fois « ab »)
cle=$(printf 'ab%.0s' {1..32})
corps=$(printf '{"guildId":"","eventType":"absence.updated","payload":{"requesterId":"dev-local","startDate":"2026-10-04T00:00:00Z","endDate":"2026-10-06T00:00:00Z","status":"ACCEPTED"},"sentAt":"%s"}' "$(date -u +%Y-%m-%dT%H:%M:%SZ)")
sig=$(printf '%s' "$corps" | openssl dgst -sha256 -hmac "$cle" -hex | sed 's/^.* //')
curl -i -X POST http://localhost:3000/webhooks/bot -H 'Content-Type: application/json' -H "X-Signature-256: $sig" --data-raw "$corps"
```
`sentAt` doit être récent (moins de 4 h) : généré au moment de l'appel ci-dessus, pas une date fixe recopiée. En dev sans `DISCORD_GUILD_ID`, le contrôle du serveur Discord est ignoré (`guildId` vide accepté).
