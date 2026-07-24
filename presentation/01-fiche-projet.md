# MailPilot — fiche projet

## Le problème

Les équipes opérationnelles reçoivent des demandes par e-mail, souvent accompagnées de documents hétérogènes. Elles doivent ensuite relire, extraire les informations, vérifier les pièces, demander les éléments manquants, appliquer les procédures internes, suivre les exceptions et conserver une preuve de chaque décision. Le travail est répétitif, fragile et difficile à auditer.

## La réponse MailPilot

MailPilot orchestre ce traitement de bout en bout. Il collecte les e-mails, sécurise les pièces jointes, extrait les données, applique des contrôles déterministes et des règles de cohérence, puis oriente le dossier vers une réponse automatisée ou une revue humaine. Les éléments de preuve, les citations de procédure et l’historique restent attachés au dossier.

## Valeur apportée

- Réduire le temps consacré à la lecture et à la ressaisie des e-mails.
- Uniformiser les contrôles et les demandes de compléments.
- Garder un humain responsable pour les anomalies, les cas ambigus et les décisions sensibles.
- Rendre chaque décision explicable grâce aux sources, validations et événements d’audit.
- Déployer un même modèle sur plusieurs parcours : fournisseurs, factures, RH, sinistres, ouverture de compte ou réclamations.

## Parcours de référence : onboarding fournisseur

1. Un fournisseur transmet son dossier par e-mail.
2. MailPilot rattache l’e-mail et les pièces au bon dossier, sans doublon.
3. Les données utiles sont extraites et normalisées ; les règles valident notamment l’IBAN et la cohérence des informations.
4. Un dossier complet peut recevoir une réponse adaptée ; un dossier incomplet déclenche une demande de complément.
5. Une incohérence, une faible confiance, un document illisible ou une tentative malveillante crée une exception à traiter.
6. Le relecteur dispose des preuves, de la procédure citée et de l’historique pour décider.

## Ce qui différencie le produit

| Sujet | MailPilot |
| --- | --- |
| E-mail | Synchronisation IMAP/SMTP, OAuth Gmail/Microsoft 365, déduplication et rattachement de fil |
| IA | Extraction structurée validée, score de confiance et protection contre les instructions malveillantes |
| Métier | Types de dossiers, champs, cohérences et seuils configurables |
| Contrôle | Revue humaine, verrouillage, affectation, décisions et journal d’audit |
| Documents | Lecture de formats bureautiques, génération DOCX/PPTX/XLSX et liens de téléchargement temporaires |
| Procédures | Recherche hybride RAG, versionnement et citations obligatoires |
| Exploitation | Pipeline relançable, métriques, logs JSON, OpenTelemetry et Sentry configurables |

## Périmètre actuel

MailPilot est un produit web français composé d’un frontend Next.js, d’une API FastAPI et de workers Celery. La démonstration locale s’exécute avec Docker Compose et comprend PostgreSQL/pgvector, Redis, MinIO, Mailpit, l’API, les workers et le frontend.

## Décision attendue après une présentation

Identifier un parcours métier pilote, ses règles de complétude et ses sources de procédure, puis cadrer une expérimentation sur des données non sensibles ou anonymisées.
