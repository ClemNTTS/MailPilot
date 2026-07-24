# Questions fréquentes

## L’application remplace-t-elle les opérateurs ?

Non. Elle prend en charge l’ingestion, l’extraction, les contrôles et les relances répétitives. Les cas ambigus, sensibles ou non conformes sont explicitement orientés vers une revue humaine.

## Comment éviter qu’une extraction IA invente une donnée ?

Les sorties attendues sont structurées et validées. Les valeurs sont accompagnées de leur confiance et de leur source ; les règles déterministes et les cohérences interchamps gardent la priorité. Les faibles confiances et incohérences sont visibles comme exceptions.

## Que se passe-t-il si un document est illisible ?

Le traitement le signale, conserve l’état d’échec utile au diagnostic et crée une revue plutôt que de faire passer le dossier pour complet.

## Comment les e-mails sont-ils rattachés au bon dossier ?

MailPilot s’appuie successivement sur l’identifiant de fil fournisseur, `In-Reply-To`, `References`, une référence MailPilot dans l’objet puis une correspondance normalisée expéditeur/objet. La déduplication combine UID IMAP, `Message-ID` et hash du message brut.

## Quelles messageries sont prises en charge ?

Les boîtes IMAP/SMTP sont configurables. L’interface propose des préréglages pour Gmail, Google Workspace, Outlook.com, Microsoft 365, OVHcloud, Infomaniak, IONOS et Mailpit ; Gmail et Microsoft 365 peuvent être connectés en OAuth.

## Peut-on brancher nos procédures internes ?

Oui. Les procédures sont versionnées, découpées et indexées. Les conclusions pertinentes conservent des citations ; quand la source est insuffisante, ce statut est affiché explicitement.

## Les données de plusieurs entités sont-elles séparées ?

Oui. Les ressources sont isolées par organisation et les routes appliquent les rôles et les contrôles d’appartenance avant les opérations de lecture ou d’écriture.

## Peut-on générer des documents ?

Oui. Les templates DOCX, PPTX et XLSX acceptent des variables simples, sont versionnés avant publication et donnent lieu à des documents générés stockés de façon contrôlée.

## Comment suivre le système en production ?

L’application expose des endpoints de santé et de métriques. Elle produit des logs JSON avec identifiant de corrélation et peut exporter vers Sentry et OpenTelemetry.

## Quelle est la première étape pour expérimenter ?

Choisir un processus à volume suffisant et règles explicites, réunir un jeu de données autorisé, définir les critères de succès puis lancer un pilote limité avec les personnes métier et techniques responsables.
