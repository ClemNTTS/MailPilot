# MailPilot

MailPilot transforme les e-mails entrants en dossiers métier structurés, contrôlés et auditables. Le scénario de référence est l’onboarding fournisseur : réception IMAP, extraction par le moteur d’IA de votre choix (service hébergé ou modèle local), contrôle d’IBAN, demande automatique de RIB, enrichissement du même dossier, revue humaine, analyse de procédures citée et génération Office.

L’interface existe en français et en anglais, au choix de chaque utilisateur. Le code, les modèles et les contrats API utilisent l’anglais.

![MailPilot lit un e-mail, en extrait les champs avec leur source, puis laisse la décision à une personne](docs/media/mailpilot-film.gif)

Le film complet, 45 secondes sans son : [docs/media/mailpilot-film.mp4](docs/media/mailpilot-film.mp4). Il est écrit en code et se rend de nouveau à la demande : voir [docs/media/film](docs/media/film/README.md).

| Fiche dossier | Conclusions citées |
|---|---|
| ![Fiche dossier](docs/media/case.png) | ![Procédures citées](docs/media/case-procedures.png) |
| **Tableau de bord** | **Moteur d’IA et clés d’API** |
| ![Tableau de bord](docs/media/dashboard.png) | ![Moteur d’IA](docs/media/settings-ai.png) |
| **Dossiers à valider** | **Incidents à traiter** |
| ![Dossiers à valider](docs/media/reviews.png) | ![Incidents](docs/media/incidents.png) |
| **Ajouter un champ, sans notion technique** | **Connecteurs sortants** |
| ![Ajouter un champ](docs/media/case-type-field.png) | ![Connecteurs](docs/media/connectors.png) |
| **Rôles et permissions** | **Interface en anglais** |
| ![Droits d’un rôle](docs/media/roles.png) | ![Fiche dossier en anglais](docs/media/case-english.png) |
| **Thème : un mode, une couleur en clair, une en sombre** | **Les douze couleurs** |
| ![Menu Thème](docs/media/theme-menu.png) | ![Les thèmes sur le tableau de bord](docs/media/themes-dashboard.png) |

Les huit premières images sont produites par `frontend/scripts/capture-readme.mjs` sur une
installation neuve de la version 0.3 chargée avec la démonstration, moteur local
`qwen2.5:7b`. Les quatre dernières datent de la version 0.7.

## Fonctionnalités

- comptes locaux multi-tenant, quatre rôles fournis et rôles personnalisés : 34 permissions, vérifiées sur chaque route ;
- interface en français et en anglais, choisie par chaque utilisateur et gardée avec son compte ;
- dix thèmes de couleur en plus du clair et du sombre, avec une couleur pour chaque mode ;
- cookies HTTP-only, rotation des refresh tokens, Argon2 et protection CSRF ;
- boîtes IMAP/SMTP réelles avec diagnostic séparé et synchronisation Celery Beat toutes les cinq minutes ;
- déduplication UID, `Message-ID`, hash du message et clé d’envoi automatique ;
- rattachement strict des réponses au dossier existant ;
- stockage S3/MinIO, contrôle MIME, taille, macro, chiffrement et antivirus ClamAV optionnel ;
- extraction PDF, OCR, DOCX, PPTX, XLSX, TXT, CSV, images et messages joints ;
- moteur d’IA choisi dans l’application : OpenAI, Mistral, OpenRouter, tout service au format OpenAI ou modèle local Ollama ;
- sortie JSON du modèle validée par Pydantic ;
- validateurs déterministes et cohérences interchamps configurables ;
- pipeline persistant, idempotent et relançable par étape ;
- procédures versionnées, embeddings pgvector (locaux avec Ollama), recherche hybride et citations obligatoires ;
- clés d’API en lecture seule ou en écriture, connecteurs sortants signés ;
- installation par un seul fichier Docker Compose, HTTPS automatique, sauvegarde et alerte de nouvelle version ;
- décisions humaines et problèmes réunis dans « À traiter », avec affectation, priorité et journal d’activité ;
- templates DOCX, PPTX et XLSX versionnés avec variables simples ;
- métriques techniques et IA, logs JSON, OpenTelemetry et Sentry configurables.

## Architecture

```text
frontend Next.js ───────┐
                       ├── FastAPI ── PostgreSQL + pgvector
IMAP/SMTP ──────────────┘       │
                               ├── Redis ── Celery worker / scheduler
                               ├── MinIO ou stockage S3
                               ├── moteur d’IA : service au format OpenAI ou Ollama local
                               └── ClamAV optionnel
```

Le backend reste un monolithe modulaire : l’API et les workers partagent les modèles et services métier, mais les opérations longues ne s’exécutent pas dans les requêtes HTTP. Consultez [l’architecture détaillée](docs/architecture.md).

## Installation

MailPilot s’installe à partir d’un seul fichier, sans cloner le dépôt ni préparer de
secret :

```bash
docker compose up -d
docker compose exec backend python -m app.first_boot credentials
```

Ouvrir ensuite <http://localhost:3000> et choisir le moteur d’IA dans **Paramètres >
Moteur d’IA** (service hébergé avec sa clé, ou modèle local). Sans moteur, MailPilot
ne traite aucun e-mail et l’affiche dans un bandeau.

Pour partir avec des dossiers d’exemple : `docker compose --profile demo up -d`, puis
`docker compose exec backend python -m app.demo`. Pour les voir sans aucun modèle,
ajouter `EXTRACTION_PROVIDER=deterministic` dans un fichier `.env` à côté de
`docker-compose.yml` avant ces deux commandes.

Le fichier `docker-compose.yml` est joint à chaque publication ; il se trouve aussi
dans [deploy/](deploy). Les secrets sont générés au premier démarrage.

| Besoin | Commande |
|---|---|
| HTTPS avec certificat automatique | `docker compose --profile https up -d` |
| Modèle local | `docker compose --profile local-ai up -d` |
| Sauvegarde de la base | `docker compose --profile tools run --rm backup` |
| Mise à jour | sauvegarde, puis `docker compose pull` et `docker compose up -d` |
| Mise à jour par un administrateur depuis l’application | `docker compose --profile self-update up -d` |

Réglages, HTTPS, accès par API, restauration et limites :
[docs/installation.md](docs/installation.md).

La suite de ce document décrit le développement à partir des sources.

## Prérequis

- Docker Desktop avec Docker Compose ;
- Node.js 22 pour le développement frontend hors Docker ;
- [`uv`](https://docs.astral.sh/uv/) pour toute commande Python hors Docker.

Python doit toujours être lancé avec `uv run`. Aucun environnement `pip` manuel n’est nécessaire.

## Démarrage local

1. Copier `.env.example` vers `.env`.
2. Générer des secrets forts :

   ```powershell
   uv run python -c "import secrets; print(secrets.token_urlsafe(48))"
   uv run python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
   ```

3. Renseigner `SECRET_KEY` et `FERNET_KEY`. Le moteur d’IA se choisit ensuite dans l’application.
4. Lancer :

   ```powershell
   docker compose up --build
   ```

5. Ouvrir :

   - application : <http://localhost:3000/login> ;
   - OpenAPI : <http://localhost:8000/docs> ;
   - Mailpit : <http://localhost:8025> ;
   - console MinIO : <http://localhost:9001>.

Le compte de démonstration initial est `admin@demo.mailpilot.fr` / `ChangeMe123!`. Changez ce mot de passe avant tout environnement partagé.

ClamAV est optionnel :

```powershell
docker compose --profile security up --build
```

## Rôles et permissions

Un administrateur gère les accès dans **Utilisateurs > Rôles**, sans développeur.

- Quatre rôles sont fournis et ne se modifient pas : Administrateur, Relecteur, Opérateur
  et Lecteur. Ils servent de modèles : dupliquez-en un pour l’adapter.
- Un rôle personnalisé coche, groupe par groupe, ce qu’il permet de voir et de faire
  (34 permissions : dossiers, décisions, configuration, administration).
- Personne ne peut accorder un droit qu’il n’a pas lui-même, ni modifier un compte qui en
  a davantage. Une clé d’API ne dépasse jamais les droits de la personne qui la crée.
- Il reste toujours au moins un administrateur, et un rôle encore porté par un compte ne
  se supprime pas.
- Chaque changement de droits est écrit dans le journal d’activité, avec l’avant et
  l’après.

Chaque route de l’API déclare la permission qu’elle exige ; un test échoue si une route
n’en déclare aucune.

## Langue et thème

Les deux réglages se trouvent dans le menu du profil, en bas de la barre latérale, et
suivent le compte d’un navigateur à l’autre.

**Langue.** Français ou anglais. Sans choix enregistré, et sur les pages sans compte
(connexion, portail externe), c’est la langue du navigateur. Les dates, les nombres et
les tailles suivent la langue. Trois choses restent volontairement dans la langue de
l’organisation : les e-mails envoyés aux correspondants, le contenu saisi (types de
dossier, modèles, procédures) et les préconfigurations du catalogue. L’organisation des
textes et la marche à suivre pour en ajouter sont dans
[docs/traduction.md](docs/traduction.md).

**Thème.** Le mode (clair, sombre ou celui du système) se choisit séparément de la
couleur, et chaque mode garde la sienne : sept couleurs en clair, cinq en sombre. Avec
le mode « Système », l’application passe de l’une à l’autre en même temps que
l’ordinateur. Chaque couleur respecte un contraste AA sur les textes.

## Configuration d’une boîte IMAP/SMTP

Dans **Boîtes e-mail**, cliquez sur **Connecter une boîte** et saisissez l’adresse.
MailPilot reconnaît le service — pour une adresse d’entreprise, d’après les serveurs de
messagerie du domaine — et remplit les réglages. L’assistant indique alors, étape par
étape, ce qu’il faut pour ce service (par exemple un mot de passe d’application Google,
avec le lien direct), puis teste la réception et l’envoi dès l’enregistrement.

Les serveurs, ports et options restent modifiables sous **Réglages avancés** ;
**Autre service** couvre tout hébergeur IMAP/SMTP. Le détail par service est dans
[docs/installation.md](docs/installation.md#connecter-une-boîte-e-mail).

Enregistrez, puis lancez le diagnostic. Il contrôle IMAP et SMTP séparément et
propose une action précise pour chaque échec (hôte, port, SSL 465, STARTTLS 587,
mot de passe d’application ou politique du fournisseur). Les secrets ne sont jamais
réaffichés ni inclus dans le diagnostic. Le mode `plain` sans authentification est
réservé à Mailpit local (`mailpit:1025`) et ne doit pas être utilisé avec une boîte
externe.

Le scheduler lance `sync_mailboxes` toutes les cinq minutes pour les boîtes dont la synchronisation automatique est activée. Le bouton **Synchroniser** déclenche une exécution immédiate. La durée, le nombre de messages, le dernier UID et l’erreur éventuelle sont visibles dans l’interface.

## OAuth Gmail et Microsoft 365

La connexion sans mot de passe se prépare une fois dans **Paramètres > Connexion
Google et Microsoft** : l’écran guide l’administrateur chez le fournisseur, donne les
valeurs à copier, puis enregistre l’identifiant et le secret (chiffré) sans fichier à
modifier ni redémarrage. Le bouton « Se connecter » apparaît ensuite dans **Boîtes
e-mail** ; tant que rien n’est préparé, l’assistant guide vers le mot de passe
d’application.

Les variables d’environnement restent acceptées, en repli :

```env
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:8000/api/v1/oauth/gmail/callback
MICROSOFT_OAUTH_CLIENT_ID=
MICROSOFT_OAUTH_CLIENT_SECRET=
MICROSOFT_OAUTH_TENANT=common
MICROSOFT_OAUTH_REDIRECT_URI=http://localhost:8000/api/v1/oauth/microsoft/callback
```

Autorisez exactement les URI de redirection ci-dessus dans Google Cloud et
Microsoft Entra. Les permissions demandées sont limitées à la lecture de la
boîte et à l’envoi. Les jetons sont chiffrés, rafraîchis avant expiration,
révocables depuis la liste des boîtes et isolés par organisation.

Le bouton **Connexion de démonstration** n’est disponible qu’hors production.
Il utilise un double déterministe, porte clairement la mention « Aucun appel
fournisseur » et ne nécessite aucun identifiant réel. La CI utilise uniquement
ce double.

## Portail externe sécurisé

Depuis le détail d’un dossier, cliquez sur **Créer un lien sécurisé** :

1. vérifiez l’adresse du correspondant ;
2. sélectionnez uniquement les champs qu’il peut voir ou corriger ;
3. indiquez les documents demandés ;
4. générez puis copiez le lien.

Par défaut, le lien expire après 72 heures et une utilisation. Il peut être
révoqué immédiatement depuis le même dialogue. Le correspondant n’a pas besoin
de compte MailPilot et ne voit ni les validations internes, ni l’audit, ni les
autres données du dossier.

Le jeton comporte 256 bits d’aléa, une expiration signée par HMAC et seul son
hash est conservé durablement. Chaque dépôt
est limité en fréquence puis passe par les contrôles de taille, nom, MIME réel,
hash, antivirus optionnel et pipeline commun. L’utilisation, la révocation et
les données effectivement reçues sont auditées sans journaliser le jeton,
l’adresse IP brute ou l’agent utilisateur brut.

## Tester sans effet réel avec le sandbox

La page **Sandbox** permet aux comptes qui en ont le droit de choisir une version précise
de type de dossier, saisir un e-mail ou importer un fichier `.eml`, puis observer étape
par étape l’extraction, les contrôles, la décision, la recherche dans les procédures et
l’aperçu de réponse.

Deux façons de lancer un essai :

- **Simulés — recommandé** : aucun appel à une IA, le résultat est reproductible ;
- **Moteur d’IA configuré** : le moteur réglé dans **Paramètres > Moteur d’IA**, quel
  qu’il soit. S’il n’est pas disponible, l’essai le dit au lieu de basculer en silence.

Dans les deux cas :

- aucun dossier, e-mail ou fichier de production n’est créé ou modifié ;
- aucune réponse n’est envoyée ;
- le contenu importé reste une donnée non fiable et les tentatives d’instruction
  sont signalées puis ignorées ;
- seul le scénario textuel et son diagnostic sont conservés dans un historique
  propre à l’organisation, comparable et supprimable.

## Installer un parcours depuis le catalogue

La page **Catalogue** fournit quatorze parcours prêts à adapter, dont l’onboarding
fournisseur, le traitement de factures, la note de frais, la demande d’achat, la
candidature RH, la réclamation client, la déclaration de sinistre, le changement de
coordonnées bancaires et l’entrée en relation avec une personne morale. L’aperçu
présente avant installation les champs, documents, cohérences, seuils et scénarios
inclus.

Le bouton **Installer** crée une nouvelle famille de type de dossier en brouillon,
ainsi qu’une procédure fictive indexée et un template DOCX. Il ne publie rien et
n’écrase jamais un type existant. Après installation :

1. ouvrir le brouillon ;
2. adapter les champs, règles, réponses et seuils ;
3. utiliser **Tester** ou le **Sandbox** ;
4. publier uniquement lorsque les contrôles sont satisfaits.

L’action **Créer une mise à jour** produit une version brouillon supplémentaire liée
à la précédente. La version publiée et les dossiers qui l’utilisent restent
inchangés jusqu’à une publication volontaire.

## Décisions à prendre et problèmes à régler

La page **À traiter** réunit, en deux onglets, tout ce qui attend une personne.

**Décisions à prendre.** Les dossiers que MailPilot n’a pas voulu trancher seul. Le
relecteur lit les points d’attention, prend la décision en charge, puis approuve ou
rejette le dossier entier. Une décision peut être affectée à quelqu’un et recevoir une
priorité.

**Problèmes à régler.** Ce qui empêche MailPilot d’avancer : lecture peu sûre, document
absent ou illisible, informations contradictoires, IBAN nouveau ou modifié, titulaire
différent, doublon possible, tentative de manipulation, traitement interrompu, boîte
e-mail en panne, accès bientôt expiré, réponse automatique non envoyée, délai dépassé.
La détection tourne toutes les 60 secondes ; **Rechercher de nouveaux problèmes** la
relance tout de suite.

Pour régler un problème :

1. filtrer, ou reprendre un jeu de filtres enregistré ;
2. ouvrir **Examiner** pour lire ce qui se passe, les preuves et ce que vous pouvez
   faire ;
3. le confier à quelqu’un, ajuster sa priorité, ajouter les commentaires utiles ;
4. expliquer ce que vous avez fait, puis **Marquer comme réglé**.

Régler un problème recalcule les contrôles et la complétude du dossier lorsque c’est
nécessaire, et s’écrit dans le journal d’activité. La sélection multiple permet de
confier plusieurs problèmes ou de les passer en priorité haute d’un coup. Les problèmes
techniques sans dossier ne sont montrés qu’aux comptes qui en ont la permission.

## Démonstration fournisseur

Les six scénarios sont décrits dans [sample-data/onboarding-scenarios.md](sample-data/onboarding-scenarios.md). Ils couvrent :

1. dossier complet ;
2. RIB manquant ;
3. réponse dans le même fil avec le RIB ;
4. titulaire incohérent ;
5. document illisible ;
6. tentative de prompt injection.

Exécuter le parcours complet contre l’environnement Docker :

```powershell
cd backend
uv run python scripts/run_demo.py --run-id recette
```

Le script importe les EML via la même chaîne d’ingestion que l’IMAP, attend les exécutions Celery et vérifie le rattachement, la demande de complément, les revues, les citations et la génération DOCX.

Pour une recette entièrement locale dont les réponses sont inspectées dans Mailpit :

```powershell
uv run python scripts/run_demo.py --local-mailpit --run-id recette-locale
```

Pour régénérer les fichiers de démonstration :

```powershell
cd backend
uv run python scripts/build_demo_fixtures.py
```

## Migrations

Depuis `backend` :

```powershell
uv run alembic upgrade head
uv run alembic revision --autogenerate -m "description"
uv run alembic downgrade -1
```

Le conteneur API applique `alembic upgrade head` au démarrage.

## Qualité et tests

Backend :

```powershell
cd backend
uv run --extra dev pytest -q
uv run --extra dev ruff check app tests
uv run --extra dev mypy app
```

Frontend :

```powershell
cd frontend
npm ci
npm run lint
npm test
npm run build
npm run test:e2e
```

Playwright attend l’application sur `http://localhost:3000`. La suite vérifie toutes les pages principales, les erreurs console, la création d’un type, l’ajout d’un champ, l’assistant mail, la recherche dossier et le RAG.

## Pipeline

Chaque exécution conserve statut, tentatives, durée, erreur, métriques et coût IA pour les étapes suivantes :

```text
ingestion → security → antivirus → text_extraction → classification
→ structured_extraction → normalization → validation → completeness
→ decision → automatic_response → rag → review → indexing
```

Une étape ou le pipeline complet peut être relancé depuis l’onglet **Pipeline** d’un dossier. Les clés d’idempotence empêchent la duplication des données et des e-mails.

## Moteur d’IA : service hébergé ou modèle local

Un administrateur choisit le moteur dans **Paramètres > Moteur d’IA**, par organisation :
OpenAI, Mistral, OpenRouter, tout service qui parle le format OpenAI, ou un modèle local
servi par Ollama. La liste des modèles est lue chez le fournisseur au moment du choix,
un bouton teste la connexion, et la clé est chiffrée en base sans jamais revenir au
navigateur.

Avec un modèle local, aucun contenu ne quitte le déploiement, recherche dans les
procédures comprise (embeddings `bge-m3`) :

```powershell
docker compose --profile local-ai up -d
docker compose exec ollama ollama pull bge-m3
```

Le modèle de langage se télécharge depuis l’écran, qui en propose plusieurs tailles.
Avec une carte NVIDIA, ajouter `-f docker-compose.yml -f docker-compose.gpu.yml`.

Sans choix dans l’application, `EXTRACTION_PROVIDER` s’applique : `auto` (Mistral si
`MISTRAL_API_KEY` est fournie), `mistral`, `ollama` ou `deterministic`. Ce dernier
l’emporte toujours sur le choix fait dans l’application : les tests et la CI
l’utilisent, c’est un double borné aux fixtures de démonstration qui n’effectue aucun
appel réseau et ne doit pas servir de moteur en production.

Les contenus importés sont délimités comme données non fiables. La réponse du modèle
doit être un JSON strict validé par Pydantic ; une seule tentative de réparation est
autorisée. Modèle, tokens, durée, confiance et citations sont conservés ; le coût n’est
calculé que pour Mistral, seul fournisseur dont les tarifs sont configurés.

## Évaluation de l’extraction

La qualité d’extraction est mesurée sur des cas de référence annotés : précision,
rappel et F1 par champ, valeurs inventées, erreurs qui passeraient le seuil
automatique, calibration de la confiance, coût et latence.

```powershell
cd backend
uv run python scripts/run_evals.py --failures
```

La CI impose un plancher sur le fournisseur déterministe. Méthode, jeux et limites :
[docs/evaluation.md](docs/evaluation.md).

## Procédures et RAG

Importez une procédure depuis **Procédures**. Le worker :

1. sécurise et extrait le fichier ;
2. découpe le contenu ;
3. calcule les embeddings avec le moteur de l’organisation (`bge-m3` en local, `mistral-embed`, `text-embedding-3-small`) ;
4. écrit les vecteurs pgvector ;
5. rend la version interrogeable.

Changer de moteur relance l’indexation : les vecteurs de deux modèles ne sont pas comparables. Chaque conclusion conserve ses chunks et extraits. En l’absence de passage pertinent, l’interface affiche explicitement **Source insuffisante**.

## Templates Office

Les fichiers `.docx`, `.pptx` et `.xlsx` acceptent :

```text
{{company_name}}
{{case.reference}}
```

Chaque variable doit être mappée avant publication. Les syntaxes `if`, `each` et les variables inconnues sont refusées. Le rendu est généré par Celery, stocké dans MinIO et téléchargé via une URL signée.

## Exploitation et intégration des données

Un autre logiciel s’authentifie avec une clé d’API créée dans **Paramètres > Clés d’API** (`Authorization: Bearer mp_…`), en lecture seule ou en lecture et écriture, sans jamais obtenir les droits d’administration.

La liste des dossiers propose un export CSV enrichi avec les champs métier configurés. L’API d’intégration fournit également un export CSV, XLSX ou JSON : `GET /api/v1/integrations/export?format=csv|xlsx|json`.

Pour exporter un dossier dans un modèle cible, utilisez `GET /api/v1/integrations/cases/{case_id}?mapping_id={mapping_id}`. Les mappings sont versionnés et publiés avant utilisation. Les administrateurs configurent ensuite, dans **Administration > Connecteurs**, des connecteurs HTTP génériques, ERP, CRM ou GED ; les événements `case.completed`, `case.incomplete`, `case.approved`, `case.rejected` et `case.exception` sont livrés de façon asynchrone et historisés. Un secret optionnel est chiffré au repos et signe l’horodatage et le corps de chaque envoi en HMAC SHA-256 (`x-mailpilot-timestamp`, `x-mailpilot-signature`), ce qui permet au destinataire de refuser un rejeu. Les adresses internes à l’installation et la plage des métadonnées cloud sont refusées.

## Sécurité

- secrets de messagerie chiffrés avec Fernet ;
- cookies d’accès et refresh HTTP-only ;
- jeton CSRF double-submit ;
- isolation par `organization_id` ;
- permissions vérifiées sur chaque route, par rôle (voir Rôles et permissions) ;
- URLs de téléchargement temporaires ;
- contrôle MIME réel et quarantaine ;
- rejet des exécutables, archives suspectes, macros et PDF chiffrés ;
- détection des messages automatiques et des instructions malveillantes ;
- aucune valeur sensible dans les logs ou l’audit.

En production, activez HTTPS (profil `https`), remplacez tous les secrets de démonstration, configurez Sentry/OTLP, ClamAV et un gestionnaire de secrets.

## Observabilité

- `/api/v1/health/live` : processus API ;
- `/api/v1/health/ready` : PostgreSQL, Redis, stockage et fournisseurs ;
- `/api/v1/metrics` : synchronisations, pipeline, latence, volumes, tokens et coûts ;
- logs JSON avec `correlation_id` ;
- `SENTRY_DSN` et `OTEL_EXPORTER_OTLP_ENDPOINT` optionnels.

## Déploiement Azure

Le dossier [infrastructure/azure](infrastructure/azure) contient une base Bicep pour Azure Container Apps. Elle prépare l’environnement, Log Analytics et les quatre applications `frontend`, `backend`, `worker` et `scheduler`. PostgreSQL, Redis, stockage objet, registre et secrets doivent être fournis comme services managés ou paramètres sécurisés.

## Dépannage

- **Authentification nécessaire alors que l’interface affiche l’utilisateur** : rechargez la page ; le client tente automatiquement une rotation du refresh token. Vérifiez aussi que les cookies ne sont pas bloqués.
- **Connexion IMAP refusée** : vérifiez le port 993, TLS, l’activation IMAP et le mot de passe d’application.
- **SMTP 465 échoue** : essayez la configuration STARTTLS 587 proposée par votre fournisseur.
- **Mailpit ne reçoit rien** : utilisez `mailpit`, le port `1025` et le mode SMTP local sans TLS ni authentification.
- **Un e-mail n’apparaît pas** : contrôlez l’état du scheduler, `last_sync_at`, `last_sync_error` et les logs du worker.
- **Un PDF ne contient aucune donnée** : activez l’OCR, les langues nécessaires et vérifiez le problème « Document illisible » dans **À traiter**.
- **MinIO indisponible** : contrôlez `/api/v1/health/ready` et les identifiants S3.
- **Aucun moteur d’IA** : les opérations déterministes fonctionnent, mais l’extraction réelle demande un moteur choisi dans Paramètres > Moteur d’IA ou `MISTRAL_API_KEY`.

## Limites connues

- seuls les placeholders Office simples sont pris en charge ;
- à partir des sources, le bootstrap crée un compte de démonstration au mot de passe
  connu ; l’installation par images en génère un ;
- la préparation Azure ne crée pas automatiquement les services managés coûteux ;
- l’OCR dépend de Tesseract et de ses packs de langues.

## Roadmap

- Azure Blob natif en plus de l’interface S3 ;
- tableaux de bord OpenTelemetry prêts à importer ;
- tests de charge et reprise après sinistre ;
- composants de règles visuels plus avancés.
