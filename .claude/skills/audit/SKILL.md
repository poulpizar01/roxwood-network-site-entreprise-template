---
name: audit
description: Lance un audit du site par angle (acces, navigateur, webhooks, fiabilite, socle, ergonomie, argent) a partir des prompts de docs/audits.md et ecrit un plan numerote des points trouves. Sans argument, lance les 7 angles en parallele et fusionne les rapports. « /audit depuis [commit] » n'audite que ce qui a changé depuis le dernier audit. « /audit corriger [plan] » traite ensuite le plan par lots d'agents, sans laisser aucun point de cote.
argument-hint: "[acces|navigateur|webhooks|fiabilite|socle|ergonomie|argent] | depuis [commit] [angle] | corriger [audits/plan-AAAA-MM-JJ.md]"
---

# Audit par angle

Les prompts d'audit vivent dans `docs/audits.md` — c'est la seule source. Lis ce fichier à chaque invocation (il a pu changer depuis la dernière fois) ; ne réécris jamais un prompt de mémoire.

Deux phases, lancées séparément : **l'audit** (rapport et plan, aucune modification) puis, sur demande, **la correction** (`/audit corriger`). Entre les deux, l'utilisateur lit le rapport.

## Correspondance argument → section

| Argument | Section de `docs/audits.md` |
|---|---|
| `acces` | 1. Accès et sessions (serveur) |
| `navigateur` | 2. Navigateur (XSS, CSP, fichiers servis) |
| `webhooks` | 3. Webhooks et intégrations |
| `fiabilite` | 4. Fiabilité, ressources et déploiement |
| `socle` | 5. Socle et règles du modèle |
| `ergonomie` | 6. Ergonomie et accessibilité (gestion et vitrine) |
| `argent` | 7. Argent et données personnelles sensibles |

Accepte les variantes évidentes (accents, majuscules, `securite` → `acces` + `navigateur`, `xss` → `navigateur`, `bot` → `webhooks`, `deploiement` → `fiabilite`, `modele` → `socle`, `ux`, `a11y`, `accessibilite`, `responsive` → `ergonomie`, `finance`, `paie`, `rgpd`, `donnees-personnelles` → `argent`…). `corriger` (ou `correction`, `corrige`, `fix`) lance la phase de correction. Si l'argument ne correspond à rien, liste les angles disponibles et arrête-toi. Si une section numérotée a été ajoutée à `docs/audits.md` sans figurer ici, elle compte aussi comme un angle (nom = son titre).

## Audit depuis un commit (`/audit depuis [commit] [angle]`)

Pour repasser après des chantiers sans relire tout le projet. C'est la phase 1, avec ces différences :

1. **Point de départ.** Le commit donné en argument ; sinon celui noté `HEAD` en tête des plans de `audits/`, pris **par angle** dans le plan le plus récent qui l'a couvert (audité ou « sans objet »). Aucun plan, ou commit introuvable (`git cat-file -e <commit>^{commit}`) : dis-le et propose un audit complet.
2. **Ce qui a changé.** `git diff --stat <commit>..HEAD`. Si `git status` montre des modifications non committées, signale-les avant de lancer : elles sont hors du périmètre, et l'utilisateur choisit d'attendre leur commit ou de continuer.
3. **Angles.** Ne lance que ceux que les changements concernent ; les autres sont « sans objet », avec la raison en une ligne. Dans le doute, lance l'angle. Un changement transversal (droits, hiérarchie, sessions, socle, `gestion.js`, `gestion.css`) fait relancer l'angle concerné **en entier**, sans le bloc « Périmètre ».
4. **Prompt.** Celui de l'angle, puis le bloc « Périmètre depuis un commit » de `docs/audits.md`, puis le « Format de sortie commun », mot pour mot. Remplace `<commit>` et ajoute la liste des points encore ouverts du plan précédent.
5. **Plan.** Nouveau fichier. Il reprend d'abord, avec leur identifiant, leur statut et leur paragraphe, tous les points non clos des plans précédents (`à faire`, `en cours`, `à écarter ?`, `reporté au modèle`) : `/audit corriger` ne lit que le plan le plus récent. Les nouveaux points continuent la numérotation de chaque préfixe.

## Phase 1 — Audit

1. Lis `docs/audits.md`.
2. Pour chaque angle demandé (un seul avec argument, tous sans argument), construis le prompt complet : le bloc de la section + le bloc « Format de sortie commun », mot pour mot.
3. Lance un agent `general-purpose` par angle avec ce prompt — tous dans le même message pour qu'ils tournent en parallèle. Un angle seul passe aussi par un agent, pour que l'audit parte d'un contexte neuf, sans les présupposés de la conversation en cours.
4. Quand tous les rapports sont revenus, vérifie toi-même chaque problème « Indispensable avant prod » en relisant le code à la ligne indiquée : écarte ceux qui ne tiennent pas, ou qui contredisent une décision documentée dans CLAUDE.md, ENTREPRISE.md ou docs/, et signale-les comme écartés avec la raison.
5. Rends un rapport unique en français :
   - classé par gravité, puis par angle ;
   - doublons entre angles fusionnés (un même fichier:ligne signalé par deux agents = un seul point, en citant les deux angles) ;
   - chaque point : son identifiant (étape 6), fichier:ligne (lien markdown cliquable), scénario de défaillance, correction proposée ;
   - sépare les points qui touchent le **socle** (à corriger dans le modèle, pas dans le site) de ceux qui touchent le code de l'**entreprise** ;
   - à la fin : les points écartés à l'étape 4, puis ce qu'aucun angle n'a couvert si tu le remarques.
6. Écris le plan de suivi `audits/plan-AAAA-MM-JJ.md` (date du jour ; suffixe `-2`, `-3` si le fichier existe ; dossier ignoré par git) : **tous** les points du rapport, écartés compris, un par ligne, au format de la section « Plan de suivi » ci-dessous, statut `à faire` (ou `écarté` avec la raison de l'étape 4). Termine le rapport par le chemin du plan et le nombre de points qu'il contient : ce nombre doit égaler celui du rapport.

## Phase 2 — Correction (`/audit corriger [plan]`)

Le plan est la seule mémoire de la correction : la conversation peut être résumée en cours de route, le fichier non. Relis-le avant chaque étape et mets-le à jour après chaque lot, jamais de mémoire. Un point absent du plan ou d'un retour d'agent n'est pas traité.

1. **Plan.** Prends celui passé en argument, sinon le plus récent de `audits/`. Aucun plan : propose de lancer l'audit et arrête-toi. Reprise d'une correction interrompue : un point `en cours` redevient `à faire` (son agent n'a pas rendu compte) ; vérifie avec `git status` / `git diff` ce qui a déjà été modifié pour lui.
2. **Site ou modèle.** Si le dépôt a un remote `modele` (`git remote`), c'est un site : chaque point de zone socle passe à `reporté au modèle` sans être corrigé (règle de CLAUDE.md), et le résumé final les regroupe, prêts à être recopiés dans le modèle. Sinon (le modèle lui-même), les points du socle se corrigent comme les autres.
3. **Lots.** Regroupe les points `à faire` d'après les **fichiers qu'ils modifieront** (le fichier:ligne, plus ce que la correction proposée touche : route et page qui l'appelle, test, migration, doc), pas d'après l'angle : un lot = un ensemble de fichiers, environ 3 à 8 points, un même domaine si possible. Deux lots qui partagent un fichier ne tournent jamais en même temps (deux agents écraseraient mutuellement leurs modifications) : ils vont dans des **vagues** successives. Une migration Prisma est seule dans sa vague (le dossier créé et `entreprise.prisma` sont partagés). Inscris le lot de chaque point dans le plan.
4. **Validation par l'utilisateur — obligatoire.** Présente le découpage avec `AskUserQuestion` (ou, faute de cet outil, un message qui attend sa réponse) : pour chaque vague, ses lots, leurs identifiants et leurs fichiers ; les points `reporté au modèle` ; le fait que chaque lot vérifié sera committé (étape 7). Aucun agent ne part sans son accord explicite. S'il modifie le découpage, réécris le plan et représente-le.
5. **Une vague à la fois.** Passe ses points à `en cours` dans le plan, puis lance un agent `general-purpose` par lot, modèle `sonnet`, tous dans le même message. Son prompt : la « Consigne commune de correction » de `docs/audits.md` mot pour mot, puis, pour chacun de ses points, la ligne du plan et le paragraphe complet du rapport (scénario, correction proposée), puis la liste exacte des fichiers du lot.
6. **Retours.** Pour chaque agent, confronte sa réponse à la liste de ses identifiants : un identifiant absent ou sans preuve reste `à faire`. Reporte dans le plan statut et preuve de chacun. `bloqué` (il faut un fichier d'un autre lot, ou la correction contredit une règle) → `à faire` avec la note, replacé dans une vague suivante. `à écarter ?` → reste ouvert jusqu'à la décision de l'utilisateur (étape 9).
7. **Contrôle et commit de la vague.** Typage (`tsc`) et tests du site (commandes de CLAUDE.md), puis `docker compose restart app` si `server/src` a changé. Un échec : identifie le lot fautif, repasse ses points à `à faire` avec l'erreur ; ne committe pas un lot cassé. Sinon, un commit par lot (`git add` de ses seuls fichiers), message en français préfixé par le domaine, corps qui cite les identifiants corrigés. Inscris le commit dans la colonne Preuve.
8. **Vagues suivantes** jusqu'à ce qu'aucun lot ne reste. Des points revenus `à faire` forment de nouveaux lots : présente-les à l'utilisateur comme à l'étape 4 avant de les lancer.
9. **Contre-vérification.** Un agent `general-purpose` neuf, qui n'a rien corrigé, reçoit tous les points `corrigé` (ligne du plan + scénario du rapport) et relit le code actuel pour dire de chacun : « tenu » ou « rouvert » avec la raison. Il ne modifie rien. Un point rouvert repart en `à faire` (étapes 3 à 8). Puis présente à l'utilisateur, en une fois, les points `à écarter ?` avec la raison de chaque agent : il décide de chacun (`écarté` avec sa raison, ou `à faire`).
10. **Clôture.** La phase n'est terminée que si chaque ligne du plan est `corrigé` (contre-vérifié), `écarté` (raison validée par l'utilisateur, ou par l'audit pour les faux positifs de la phase 1) ou `reporté au modèle`. Il reste une ligne `à faire` ou `en cours` : la correction n'est pas finie, dis-le et reprends. Résumé final : décompte par statut (le total doit égaler le nombre de lignes du plan), commits, points vérifiés seulement en partie (« vérifié par : non vérifiable par l'agent », ex. un rendu à contrôler dans le navigateur) à contrôler par l'utilisateur, puis les points `reporté au modèle`.

## Plan de suivi

Un tableau, une ligne par point, identifiant stable : préfixe de l'angle (`ACC`, `NAV`, `WEB`, `FIA`, `SOC`, `ERG`, `ARG`) et numéro. Un point fusionné de deux angles prend le préfixe du premier et cite l'autre dans le titre.

```markdown
# Plan de correction — audit du AAAA-MM-JJ

Angles audités : … · sans objet : … · HEAD `abc1234` (depuis `def5678`, ou audit complet)

Statuts : à faire · en cours · corrigé · à écarter ? · écarté · reporté au modèle

| ID | Gravité | Zone | Fichier:ligne | Point | Lot | Statut | Preuve |
|---|---|---|---|---|---|---|---|
| ACC-1 | Indispensable | entreprise | server/src/entreprise/routes/rh.ts:120 | … | L1 | à faire | |
```

La ligne d'en-tête sert de point de départ au prochain `/audit depuis` : `HEAD` est le commit relevé (`git rev-parse --short HEAD`) **au lancement** des agents, pas à la fin.

La colonne Preuve dit ce qui atteste le statut : commit et vérification pour `corrigé`, raison et qui l'a validée pour `écarté`. Les paragraphes complets (scénario, correction proposée) restent dans le rapport ; recopie-les sous le tableau, rangés par identifiant, pour qu'une reprise après résumé de la conversation les retrouve.

## Ce que l'audit ne fait pas

La phase 1 ne modifie ni code, ni données, ni documentation, et ne committe rien : le rapport s'arrête sur une proposition, l'utilisateur choisit s'il lance la correction. La phase 2 ne modifie que les fichiers des lots validés et ne pousse rien.
