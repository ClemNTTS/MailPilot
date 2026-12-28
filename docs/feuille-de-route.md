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
| 3 | **Reprise après la mort d'un worker**, avec un vrai broker | Non prouvé | `backend/tests/test_worker_death.py` tue un vrai processus, mais sans Redis ni worker Celery |
| 4 | **Contrat d'API stable** : aucun champ retiré, renommé ou retypé sans que la CI le refuse | Non fait | `backend/tests/test_response_schemas.py` impose un schéma à chaque route ; rien ne compare au contrat publié |
| 5 | **Réponses entièrement typées** : plus de dictionnaire libre | Partiel : 25 dictionnaires opaques, contre 35 | `python -m app.openapi_export --free-fields` les compte ; `backend/tests/test_free_fields.py` refuse tout nouveau champ libre et prouve que les dix champs décrits sont renvoyés à l'octet près. Ces dix champs sont décrits, pas validés en sortie. Restent 38 champs listés avec leur raison dans `backend/tests/answers_open_by_nature.json` : 25 dictionnaires opaques et 13 clés libres dans les formes nouvelles. Aucune base réelle n'a été inventoriée |
| 6 | **Retour à la version précédente** documenté et joué | Non prouvé | La restauration d'une sauvegarde est prouvée (job `package`, « Back up everything, wipe… ») ; le retour d'une version N à N-1 ne l'est pas |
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
