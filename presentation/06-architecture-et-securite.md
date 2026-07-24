# Architecture, sécurité et exploitation

## Architecture fonctionnelle

```text
Utilisateurs
    │
    ▼
Frontend Next.js ───► API FastAPI ───► PostgreSQL + pgvector
                         │
                         ├── Redis ───► workers Celery / scheduler
                         ├── MinIO ou stockage S3
                         ├── IMAP / SMTP / OAuth
                         └── Mistral (optionnel pour l’extraction réelle)
```

L’API et les workers partagent le même domaine métier dans un monolithe modulaire. Les opérations longues sortent des requêtes HTTP et sont exécutées de manière asynchrone.

## Pipeline de traitement

```text
ingestion → security → antivirus → text_extraction → classification
→ structured_extraction → normalization → validation → completeness
→ decision → automatic_response → rag → review → indexing
```

Chaque étape conserve statut, tentatives, durée, erreur, métriques et coût IA. Le pipeline et ses étapes peuvent être relancés de façon ciblée ; des clés d’idempotence empêchent la duplication des données et des e-mails.

## Contrôles clés

- Authentification par Argon2, cookies HTTP-only, rotation/révocation de refresh tokens et protection CSRF.
- Isolation multi-tenant par `organization_id` et vérification des rôles sur les ressources.
- Chiffrement des secrets de messagerie, URLs de téléchargement temporaires et stockage avec clés non prévisibles.
- Vérification de taille, nom, signature MIME, macros, chiffrement et formats dangereux avant stockage ; antivirus ClamAV activable.
- Données importées transmises à l’IA comme contenu non fiable ; réponse JSON validée et détection des instructions malveillantes.
- Audit des actions, affectations, décisions et évolutions pertinentes sans journaliser les secrets.

## Observabilité et exploitation

| Besoin | Mécanisme |
| --- | --- |
| Disponibilité | `/api/v1/health/live` et `/api/v1/health/ready` |
| Performance et coûts | `/api/v1/metrics`, latence, volumes, tokens et coûts IA |
| Diagnostic | logs JSON avec `correlation_id` |
| Traces et alertes | Sentry et endpoint OTLP configurables |
| Déploiement local | Docker Compose : frontend, API, worker, scheduler, PostgreSQL, Redis, MinIO et Mailpit |
| Déploiement Azure | Base Bicep pour Azure Container Apps ; services managés et secrets fournis séparément |

## Points de vigilance pour la production

- Remplacer les identifiants et secrets de démonstration.
- Activer HTTPS, un gestionnaire de secrets, la supervision et l’antivirus selon la politique de sécurité.
- Utiliser des boîtes et données de démonstration isolées pendant le pilote.
- Valider les règles métier et les seuils de revue avant publication d’un nouveau type de dossier.
