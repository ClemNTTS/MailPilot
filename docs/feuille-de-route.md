# Feuille de route

MailPilot est en version 0.x : une mise à jour peut encore changer une réponse de l'API ou
demander de remplacer le fichier Compose. Le journal des versions le dit à chaque fois.

La 1.0.0 ne sera pas une liste de fonctions. Elle voudra dire : **on peut installer
MailPilot et le mettre à jour sans que rien ne casse**. Elle sera publiée quand les sept
critères ci-dessous seront prouvés : les six premiers par un test que la CI joue, le
septième constaté à l'usage. Aucune date n'est
promise.

## Critères de la 1.0.0

| # | Critère | État | Ce qui le prouve aujourd'hui |
|---|---|---|---|
| 1 | **Sauvegarde automatique** : planifiée, avec rotation, la dernière sauvegarde valide jamais supprimée | Prouvé pour un tour lancé à la main ; pas pour la boucle ni pour l'alerte | Planification, vérification et rotation : étape « Scheduled backups » du job `package` de la CI (deux tours, deux archives vérifiées par leur manifeste ; la plus ancienne part ; l'avant-dernière est restaurée, empreinte identique). État lu par l'application et alerte : `backend/tests/test_backups.py`, `frontend/components/settings/backups-card.test.tsx`. **Non prouvé** : aucun test n'envoie réellement l'e-mail d'alerte par un serveur de messagerie **Non prouvé** : le déclenchement à l'heure par la boucle du service (seul le calcul de l'échéance est testé), le refus d'une archive écrite mais abîmée, la nouvelle tentative horaire, la tâche qui prévient les administrateurs (`report_backup_failure`, testée avec un faux envoi et jamais par son planificateur) |
| 2 | **Mise à jour depuis l'application prouvée jusqu'au bout** : version servie, migrations, données | Prouvé pour les images en service et les données, depuis la version précédente | Job `self-update` de la CI (`.github/scripts/update-from-application.sh`) : la version publiée précédente, avec des données, est mise à jour depuis l'application vers le commit testé, images servies par un registre propre au job ; à l'arrivée, images en service, migrations en tête, empreinte identique, sauvegarde vérifiée, trois étapes « faites ». Image introuvable : échec à l'étape des images, aucun conteneur redémarré ; image revenue : mise à jour menée au bout par le script du commit. Non couvert : un saut de plusieurs versions. Le numéro affiché n'est jugé que lorsqu'il diffère de celui de la version précédente : c'est le cas de la 0.11.0 à la 0.12.0, ce ne le sera plus après la publication, tant que le numéro n'est pas remonté. **Non exercé aujourd'hui** : l'application d'une migration — aucune ne sépare la 0.11.0 de la 0.12.0 ; le contrôle existe mais compare des valeurs égales |
| 3 | **Reprise après la mort d'un worker**, avec un vrai broker | Prouvé pour la redistribution | `backend/tests/test_worker_death_with_broker.py`, étape « A worker killed for real… » du job `postgres` : un vrai worker Celery sur un vrai Redis est tué en cours d'étape (le processus de la tâche, puis le worker entier) ; la tâche revient par le broker, le dossier est terminé, un seul e-mail arrive au serveur de messagerie. Non couvert : la mort pendant l'envoi lui-même avec un vrai broker (prouvée sans broker par `test_worker_death.py`) Périmètre : les étapes du traitement sont vidées sauf l'envoi de la réponse, et les délais raccourcis (5 s et 125 s, contre une heure par défaut en production) |
| 4 | **Contrat d'API stable** : aucun champ retiré, renommé ou retypé sans que la CI le refuse | Prouvé, pour les réponses de succès | `backend/tests/test_api_contract.py` compare le contrat à celui de la dernière version publiée : route, code de succès, type de contenu ou champ disparu, type ou format changé, valeur nouvelle dans une liste fermée, champ devenu facultatif = échec, sauf mention dans `backend/tests/accepted_api_changes.json`. Le contrôle est lui-même testé, dont deux retraits provoqués sur le contrat réel. Non couvert : ce qu'une requête doit envoyer (un nouveau champ obligatoire en entrée), le corps des erreurs, et le jour d'une publication (le contrat est alors comparé à lui-même) Le contrôle juge le contrat déclaré, pas ce que le serveur envoie : pour les dix champs décrits et les 38 champs libres, une clé peut disparaître d'une réponse réelle sans changer le contrat. Les paramètres de requête ne sont pas couverts ; une étiquette de pré-version `v…-rc` déplacerait la référence |
| 5 | **Réponses entièrement typées** : plus de dictionnaire libre | Partiel : 38 champs libres (25 opaques et 13 clés), contre 35 | `python -m app.openapi_export --free-fields` les compte ; `backend/tests/test_free_fields.py` refuse tout nouveau champ libre et prouve que les dix champs décrits sont renvoyés à l'octet près. Ces dix champs sont décrits, pas validés en sortie. Restent 38 champs listés avec leur raison dans `backend/tests/answers_open_by_nature.json` : 25 dictionnaires opaques et 13 clés libres dans les formes nouvelles. Aucune base réelle n'a été inventoriée L'identité à l'octet près est prouvée sur les types de ces champs, pas sur les réponses HTTP |
| 6 | **Retour à la version précédente** documenté et joué | Prouvé, d'une version à la précédente | Procédure dans `docs/installation.md` (« Revenir à la version précédente »), jouée par le job `return` de la CI (`.github/scripts/return-to-previous-release.sh`) : sauvegarde, mise à jour avec une migration de plus ajoutée pour l'essai, usage, retour par restauration sous l'ancien fichier Compose ; image en service, empreinte, objets stockés, migration et version servie identiques à l'avant. Chaque migration depuis la 0.9.0 est descendue puis remontée sur une base vide (`backend/tests/test_postgres.py`) : le schéma est jugé, pas les données. Non couvert : un retour de plusieurs versions ; l'archive écrite par le bouton « Mettre à jour » ; une archive d'une version plus récente restaurée par erreur (non refusée) Non couvert aussi : un retour alors que la sauvegarde planifiée tourne (désactivée dans l'essai) |
| 7 | **Un mois d'usage sans défaut bloquant** | Non atteint | Constaté à la main, pas par un test : huit défauts relevés sur la 0.10.0 en un essai |

« Non prouvé » veut dire que la chose fonctionne peut-être, mais qu'aucun test ne le
montre. « Non fait » veut dire qu'elle n'existe pas.

## Ce qui est déjà prouvé

Ces points ne sont pas des critères à atteindre : ils le sont, et la CI les rejoue à
chaque modification.

- Premier lancement sur une installation neuve, sans terminal ni moteur d'IA (job `package`).
- Sauvegarde, suppression de tous les volumes, restauration, comparaison à l'original ;
  restauration interrompue à chaque étape, installation retrouvée intacte (job `package`).
- Mise à jour de la version précédente vers la version testée, avec l'ancien et le
  nouveau fichier Compose (job `upgrade`).
- Toute la suite sur PostgreSQL, schéma construit par les migrations, avec le compte des
  tests qui ont réellement ouvert une connexion (job `postgres`).
- Un schéma de réponse sur chaque route JSON, et des types d'interface générés à partir
  de lui (`backend/tests/test_response_schemas.py`, `frontend/lib/api-answers.test.ts`).

## Ce qui n'est pas prévu avant la 1.0.0

- Haute disponibilité, plusieurs machines.
- Démonstration publique en ligne.
- Nouvelles fonctions métier : chaque version jusqu'à la 1.0.0 porte d'abord sur les
  critères ci-dessus.

## Défaut connu, laissé en l'état

- Le contrôle des règles de décision accepte `true` ou `false` pour
  `minimum_completeness` (`backend/app/schemas.py`) : un booléen passe pour un nombre,
  et vaut alors 1 ou 0 sur 100. Le réglage voisin `off_topic_threshold` le refuse.
  Le refuser change ce que l'API accepte : ce sera fait dans une version qui
  l'annonce, pas en passant.

## Découpages proposés, non faits

Aucun fichier n'a été découpé dans la 0.12.0 : elle porte sur la fiabilité, et un
découpage ne prouve aucun des sept critères. Les fichiers qui dépassent le seuil retenu
(600 lignes côté serveur, 400 pour un composant) sont notés ici, dans l'ordre proposé.
Chaque découpage aura sa propre modification, sans changement de comportement.

| Ordre | Fichier | Lignes | Pourquoi à ce rang |
|---|---|---|---|
| 1 | `frontend/app/users/page.tsx` | 507 | Une page qui porte sa logique : le plus petit découpage, pour roder la méthode |
| 2 | `frontend/components/work/problems-panel.tsx` | 1 011 | Le plus gros composant |
| 3 | `backend/app/cases/router.py` | 1 087 | Routes et règles métier mêlées |
| 4 | `backend/app/mail.py` | 1 080 | Réception, envoi et connexion dans un seul module |
| 5 | `backend/app/pipeline.py` | 1 006 | Étapes du traitement |

Notés sans rang : `backend/app/catalog/presets.py` (1 542, des données),
`backend/app/schemas.py` (1 339), `backend/app/models.py` (720),
`backend/app/exceptions/service.py` (665), `backend/app/case_types/router.py` (644),
`frontend/components/ui/sidebar.tsx` (706), `work/decisions-panel.tsx` (646),
`users/roles-panel.tsx` (563), `settings/ai-engine-card.tsx` (435),
`case-type/field-form.tsx` (416), `onboarding/getting-started.tsx` (401).

## Ce que la CI garde, et quand

Les jobs `postgres`, `package`, `upgrade`, `self-update` et `return` — qui portent les
critères 1, 2, 3 et 6 — ne bloquent pas une fusion : la règle de `main` n'exige que
`backend`, `frontend` et `e2e`. Ils bloquent une publication, qui exige le run entier
vert. Une modification qui casse l'un de ces critères peut donc entrer dans `main` ; elle
ne peut pas être publiée.
