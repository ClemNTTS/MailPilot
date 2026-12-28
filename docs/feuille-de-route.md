# Feuille de route

MailPilot est en version 0.x : une mise à jour peut encore changer une réponse de l'API ou
demander de remplacer le fichier Compose. Le journal des versions le dit à chaque fois.

La 1.0.0 ne sera pas une liste de fonctions. Elle voudra dire : **on peut installer
MailPilot et le mettre à jour sans que rien ne casse**. Elle sera publiée quand les sept
critères ci-dessous seront prouvés, chacun par un test que la CI joue. Aucune date n'est
promise.

## Critères de la 1.0.0

| # | Critère | État | Ce qui le prouve aujourd'hui |
|---|---|---|---|
| 1 | **Sauvegarde automatique** : planifiée, avec rotation, la dernière sauvegarde valide jamais supprimée | Prouvé, sauf l'envoi réel de l'alerte | Planification, vérification et rotation : étape « Scheduled backups » du job `package` de la CI (deux tours, deux archives vérifiées par leur manifeste ; la plus ancienne part ; l'avant-dernière est restaurée, empreinte identique). État lu par l'application et alerte : `backend/tests/test_backups.py`, `frontend/components/settings/backups-card.test.tsx`. **Non prouvé** : aucun test n'envoie réellement l'e-mail d'alerte par un serveur de messagerie |
| 2 | **Mise à jour depuis l'application prouvée jusqu'au bout** : version servie, migrations, données | Prouvé, pour la version précédente seulement | Job `self-update` de la CI (`.github/scripts/update-from-application.sh`) : la version publiée précédente, avec des données, est mise à jour depuis l'application vers le commit testé, images servies par un registre propre au job ; à l'arrivée, images en service, migrations en tête, empreinte identique, sauvegarde vérifiée, trois étapes « faites ». Image introuvable : échec à l'étape des images, aucun conteneur redémarré ; image revenue : mise à jour menée au bout par le script du commit. Non couvert : un saut de plusieurs versions ; la version affichée, tant que deux versions consécutives portent le même numéro |
| 3 | **Reprise après la mort d'un worker**, avec un vrai broker | Prouvé | `backend/tests/test_worker_death_with_broker.py`, étape « A worker killed for real… » du job `postgres` : un vrai worker Celery sur un vrai Redis est tué en cours d'étape (le processus de la tâche, puis le worker entier) ; la tâche revient par le broker, le dossier est terminé, un seul e-mail arrive au serveur de messagerie. Non couvert : la mort pendant l'envoi lui-même avec un vrai broker (prouvée sans broker par `test_worker_death.py`) |
| 4 | **Contrat d'API stable** : aucun champ retiré, renommé ou retypé sans que la CI le refuse | Prouvé, pour les réponses de succès | `backend/tests/test_api_contract.py` compare le contrat à celui de la dernière version publiée : route, code de succès, type de contenu ou champ disparu, type ou format changé, valeur nouvelle dans une liste fermée, champ devenu facultatif = échec, sauf mention dans `backend/tests/accepted_api_changes.json`. Le contrôle est lui-même testé, dont deux retraits provoqués sur le contrat réel. Non couvert : ce qu'une requête doit envoyer (un nouveau champ obligatoire en entrée), le corps des erreurs, et le jour d'une publication (le contrat est alors comparé à lui-même) |
| 5 | **Réponses entièrement typées** : plus de dictionnaire libre | Partiel : 25 dictionnaires opaques, contre 35 | `python -m app.openapi_export --free-fields` les compte ; `backend/tests/test_free_fields.py` refuse tout nouveau champ libre et prouve que les dix champs décrits sont renvoyés à l'octet près. Ces dix champs sont décrits, pas validés en sortie. Restent 38 champs listés avec leur raison dans `backend/tests/answers_open_by_nature.json` : 25 dictionnaires opaques et 13 clés libres dans les formes nouvelles. Aucune base réelle n'a été inventoriée |
| 6 | **Retour à la version précédente** documenté et joué | Prouvé, d'une version à la précédente | Procédure dans `docs/installation.md` (« Revenir à la version précédente »), jouée par le job `return` de la CI (`.github/scripts/return-to-previous-release.sh`) : sauvegarde, mise à jour avec une migration de plus ajoutée pour l'essai, usage, retour par restauration sous l'ancien fichier Compose ; image en service, empreinte, objets stockés, migration et version servie identiques à l'avant. Chaque migration depuis la 0.9.0 est descendue puis remontée sur une base vide (`backend/tests/test_postgres.py`) : le schéma est jugé, pas les données. Non couvert : un retour de plusieurs versions ; l'archive écrite par le bouton « Mettre à jour » ; une archive d'une version plus récente restaurée par erreur (non refusée) |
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
