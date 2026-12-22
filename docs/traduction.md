# Traduction de l’interface

L’interface existe en français et en anglais. Le français est la langue source : tout texte s’écrit d’abord en français, l’anglais suit.

## Ce qui est traduit, et ce qui ne l’est pas

| Traduit | Laissé tel quel |
| --- | --- |
| Tous les écrans, la page de connexion, le portail public | Le contenu saisi par l’organisation (noms, types de dossier, modèles) |
| Les erreurs renvoyées par l’API | Les e-mails envoyés aux correspondants |
| Les phrases écrites par le serveur (motifs, journal d’activité, guides de connexion) | Les données de démonstration et les préconfigurations du catalogue |
| Les rôles fournis et les permissions | Les consignes données aux modèles d’IA |
| Dates, nombres, tailles | |

Les e-mails aux correspondants restent dans la langue de l’organisation : la langue de la personne à l’écran ne doit pas changer ce que reçoit un fournisseur.

## Choix de la langue

La langue se choisit dans le menu du profil et se garde avec le compte (`users.language`). Sans choix enregistré, et pour les pages sans compte, c’est la langue du navigateur.

## Où sont les textes

| Quoi | Où | Clé |
| --- | --- | --- |
| Textes des écrans | `frontend/messages/<langue>/<domaine>.json` | un nom de clé (`cases.title`) |
| Erreurs de l’API | `frontend/messages/errors.en.json` | le code, ou `code\|phrase` si un code couvre plusieurs phrases |
| Phrases écrites par le serveur | `frontend/messages/server.en.json` | la phrase française elle-même |
| Rôles fournis, permissions | `frontend/messages/<langue>/roles.json` | la clé du rôle ou de la permission |

Les phrases du serveur suivent le principe de gettext : la phrase française sert de clé. `{0}`, `{1}`… représentent ce que le serveur calcule (un nom, un nombre) et se retrouvent dans l’anglais. La recherche se fait dans `frontend/lib/server-text.ts`, sur les seuls champs où le serveur écrit ses propres phrases (`message`, `reason`, `detail`…). Ce choix traduit aussi les lignes déjà enregistrées, sans migration.

## Ajouter ou modifier un texte

- **Dans un écran** : ajouter la clé dans `messages/fr/…` et `messages/en/…`, puis `t("domaine.cle")`. Une phrase est un message entier avec ses variables, jamais des morceaux collés ; les quantités utilisent les pluriels ICU.
- **Une erreur de l’API** : ajouter sa formulation anglaise dans `errors.en.json`.
- **Une phrase écrite par le serveur** : ajouter la phrase française et son anglais dans `server.en.json`. Si elle n’est pas destinée aux écrans (e-mail à un correspondant, consigne à un modèle), l’inscrire avec sa raison dans `backend/tests/sentences_not_translated.json`.

## Garde-fous

| Oubli | Ce qui échoue |
| --- | --- |
| Clé absente du français | le typage (`tsc`) |
| Clé absente d’une langue, variables différentes, message mal formé | `frontend/lib/messages.test.ts` |
| Texte écrit en dur dans un écran | ESLint (`react/jsx-no-literals`) |
| Erreur de l’API sans anglais | `backend/tests/test_error_translations.py` |
| Phrase du serveur sans anglais ni raison | `backend/tests/test_server_translations.py` |
| Permission sans libellé | `frontend/components/users/roles.test.ts` |

## Limites connues

- Une phrase que le serveur assemble à partir de plusieurs morceaux n’est traduite que si l’assemblage complet figure dans `server.en.json`.
- Le texte d’une exception technique enregistré tel quel (réponse d’un serveur de messagerie, par exemple) reste dans sa langue d’origine.
- Les libellés des champs d’un type de dossier sont du contenu de l’organisation : ils s’affichent comme ils ont été saisis.
