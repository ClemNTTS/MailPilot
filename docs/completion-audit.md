# Audit de complétude MailPilot

Ce document relie les exigences de `project_description.md` à des preuves
vérifiables. Un statut « couvert » signifie qu’une implémentation et au moins
une preuve automatisée ou d’exécution existent. Il ne remplace pas
l’acceptation finale Docker et navigateur.

| Lot | Exigences principales | Preuves actuelles | Statut |
| --- | --- | --- | --- |
| 1 | Monorepo, monolithe modulaire, qualité, CI | Routeurs fonctionnels sous `backend/app/*/router.py`, CI, Ruff, MyPy, Pytest, ESLint, Prettier, Vitest et Playwright exécutés localement | Couvert |
| 2 | Modèle complet, migrations, idempotence, versions | Modèles SQLAlchemy et migrations `0001` à `0026`; contraintes UID, hash, envoi et référence par tenant; test de référence multi-tenant | Couvert |
| 3 | Auth, cookies, rotation, CSRF, RBAC, administration | `auth`, sessions révocables, cookies HTTP-only, CSRF, rate limiting, utilisateurs et paramètres; tests de jetons et parcours Playwright | Couvert |
| 4 | Types de dossiers versionnés et testables | Brouillon, publication, duplication, versions immuables, champs ordonnés, règles, sources, documents et optimisation IA; tests API et Playwright | Couvert |
| 5 | IMAP/SMTP fiable | Déduplication UID/Message-ID/hash, rattachement de fil, assistant, SSL/STARTTLS/plain, scheduler et métriques; tests de threading/mail et envoi réel Mailpit | Couvert |
| 6 | Pipeline Celery persistant et relançable | 14 étapes persistées, relance globale ou ciblée, tentatives, métriques, erreurs et idempotence; tests pipeline et démonstration complète | Couvert |
| 7 | Validations et décisions explicables | IBAN MOD-97, e-mail, téléphone, dates, immatriculation, documents, cohérences génériques et titulaire du RIB; tests validateurs et interchamps | Couvert |
| 8 | Mistral sûr et structuré | Adaptateur, JSON Pydantic, une réparation, métriques, prompt anti-injection et double déterministe; tests IA et scénario d’injection | Couvert |
| 9 | RAG pgvector cité | Import sécurisé, chunks, embeddings, recherche hybride tenant, versions, réindexation, citations et source insuffisante; tests RAG | Couvert |
| 10 | Dossiers, preuves, corrections et revues | Recherche, filtres, tri, export, vues, onglets, téléchargement, corrections, pipeline, revue assignée/verrouillée; Playwright fournisseur | Couvert |
| 11 | Templates et génération Office | DOCX/PPTX/XLSX, variables simples, refus des blocs, mapping, versions, antivirus, génération Celery et snapshot des données; tests Office | Couvert |
| 12 | Observabilité, démonstration et production | JSON logs, corrélation, OTel/Sentry, métriques, healthchecks, six scénarios, script, README, Bicep Azure et détection EICAR réelle avec le profil ClamAV | Couvert |

## Invariants critiques vérifiés

- Une réponse du même fil enrichit le dossier existant : démonstration
  `6 e-mails → 5 dossiers` et tests de threading.
- Une sortie IA n’est utilisée qu’après validation Pydantic et une réparation
  au maximum.
- Les preuves conservent e-mail, pièce jointe, extrait et page. Les PDF
  multipages conservent désormais le texte page par page.
- Les réponses automatiques sont persistées, plafonnées et idempotentes.
- Les téléchargements utilisent une URL signée et produisent un audit.
- Les références lisibles sont uniques par organisation, pas globalement.

## Portes d’acceptation finales

Les portes suivantes ont été répétées sur l’état final :

1. build Docker Compose complet réussi, migration Alembic `0026` appliquée ;
2. 79 tests backend, 4 tests Vitest et 6 parcours Playwright réussis ;
3. contrôle navigateur des pages authentifiées sans exception cliente ;
4. contrôle responsive avec navigation mobile à 390 × 844 ;
5. tous les services du profil standard à l’état `healthy` et aucun traceback
   dans les logs récents ;
6. audit de dépendances Python et npm sans vulnérabilité connue ;
7. démonstration déterministe : 6 e-mails, 5 dossiers, enrichissement du même
   fil, revue, RAG cité, sécurité et génération DOCX.
Le profil ClamAV optionnel a été démarré jusqu’à l’état `healthy`, puis la
détection de la signature standard EICAR a été vérifiée depuis le conteneur
backend (`infected`, `Eicar-Test-Signature`). Il a ensuite été arrêté pour
restaurer le profil local léger par défaut.
