# Architecture de MailPilot

## Vue d’ensemble

MailPilot est un monolithe modulaire. FastAPI expose l’API REST et Celery exécute les opérations longues, en partageant les mêmes services métier, schémas et modèles SQLAlchemy.

```text
Navigateur
   │
   ▼
Next.js ───────► FastAPI ─────────► PostgreSQL + pgvector
                    │
                    ├─────────────► MinIO / S3
                    │
                    ├─────────────► Redis ─► worker Celery
                    │                           ▲
                    │                           │
                    ├─────────────► IMAP/SMTP   │
                    └─────────────► moteur d’IA │
                                                │
                                Celery Beat ────┘
```

## Isolation multi-tenant

Les ressources racines portent `organization_id`. Les ressources indirectes sont résolues par leur dossier ou parent avant toute lecture ou modification. Chaque route exige une permission (34 au total, regroupées en rôles fournis ou personnalisés) puis vérifie l’organisation de la ressource. Une installation ne porte aujourd’hui qu’une organisation : aucun écran n’en crée une seconde.

Les dossiers conservent la version du type utilisée lors de leur création. La publication d’une nouvelle version ne réécrit donc pas les traitements historiques.

## Authentification

- mot de passe Argon2 ;
- access token court et refresh token en cookies HTTP-only ;
- session refresh persistée, rotation et révocation ;
- cookie CSRF lisible et en-tête `x-csrf-token` sur les mutations ;
- navigation filtrée selon les permissions du compte.

## Ingestion e-mail

Le scheduler interroge les boîtes toutes les cinq minutes. `ingest_raw_message` est la frontière commune entre IMAP et les imports de démonstration.

Ordre de rattachement :

1. identifiant de fil du fournisseur ;
2. `In-Reply-To` ;
3. `References` ;
4. référence MailPilot dans l’objet ;
5. expéditeur et objet normalisé.

La déduplication combine UID IMAP, `Message-ID` et hash du message brut. Une réponse reconnue enrichit obligatoirement le dossier existant.

## Pipeline

Une `PipelineExecution` contient des `PipelineStep` :

```text
ingestion
security
antivirus
text_extraction
classification
structured_extraction
normalization
validation
completeness
decision
automatic_response
rag
review
indexing
```

Chaque étape possède une clé d’idempotence, un nombre de tentatives, des dates, une erreur, des métriques et un coût IA. Une relance ciblée ne rejoue pas les étapes non demandées.

Si le worker meurt pendant un traitement, Celery rend la tâche (`acks_late`,
`reject_on_worker_lost`) avec la même exécution : les étapes terminées sont lues, l’étape
interrompue recommence, trois fois au plus. La réponse automatique est le seul effet
extérieur du traitement : sa ligne est validée en base avant l’envoi SMTP, sous une clé
propre au dossier et à son contenu, donc un rejeu la retrouve et n’écrit pas une seconde
fois. Le prix est assumé : tué entre l’écriture et l’envoi, le worker laisse un message
marqué « envoi interrompu » qui n’est peut-être jamais parti — au plus une fois, pas
exactement une fois. `tests/test_worker_death.py` tue un vrai processus aux deux endroits.

## Fichiers

Le flux de sécurité vérifie la taille, le nom, la signature MIME, les macros, le chiffrement et les formats dangereux avant stockage. ClamAV est abstrait et activable par profil Docker.

Les fichiers sont stockés sous des clés non prévisibles. Les téléchargements passent par des URLs signées de courte durée.

## IA et confiance

L’adaptateur du moteur d’IA (OpenAI, Mistral, Anthropic, Gemini, OpenRouter, tout service au format OpenAI, ou Ollama en local) reçoit les contenus importés comme données délimitées, jamais comme instructions. Les réponses sont validées par Pydantic, avec une seule tentative de réparation JSON.

Une extraction conserve :

- valeur brute et normalisée ;
- confiance et méthode ;
- e-mail ou pièce jointe ;
- extrait et page ;
- modèle, durée, tokens et coût.

Les règles déterministes sont prioritaires sur le LLM.

## RAG

Les procédures sont versionnées, découpées et indexées dans pgvector. La recherche hybride associe score lexical et similarité vectorielle, avec filtrage par organisation.

Une conclusion sans chunk pertinent persiste le statut `insufficient_source`. Une conclusion citée conserve le document, sa version, le chunk, la page, l’extrait et le score.

## Documents Office

Le moteur détecte et remplace les variables simples dans les paragraphes, tableaux, en-têtes, diapositives et cellules. Les blocs de contrôle sont refusés avant publication. Le document généré conserve le template, sa version, l’auteur, son statut et ses erreurs.

## Observabilité

Les requêtes et tâches propagent un identifiant de corrélation. Les logs sont en JSON. Sentry et l’export OTLP sont optionnels. Les métriques regroupent latence, erreurs, volume de fichiers, tokens et coûts.

## Déploiement

En local, Docker Compose fournit PostgreSQL/pgvector, Redis, MinIO, Mailpit, API, worker, scheduler et frontend.
