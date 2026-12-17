# Inventaire des assets de démonstration

## Données de démonstration incluses

Le dossier `demo-assets/` contient une copie de travail des fixtures fournies par le projet. Elles sont fictives et servent à illustrer six situations :

| Ordre | E-mail | Attendu |
| --- | --- | --- |
| 1 | `emails/01-dossier-complet.eml` | dossier fournisseur complet |
| 2 | `emails/02-rib-manquant.eml` | dossier incomplet et demande de complément |
| 3 | `emails/03-reponse-rib-meme-fil.eml` | enrichissement du dossier 2, sans doublon |
| 4 | `emails/04-titulaire-incoherent.eml` | exception et revue humaine |
| 5 | `emails/05-document-illisible.eml` | document non exploitable et revue |
| 6 | `emails/06-prompt-injection.eml` | détection d’instruction malveillante |

Les pièces jointes associées sont dans `demo-assets/attachments/`. Le fichier `demo-assets/manifest.json` conserve l’ordre de lecture et le nombre de dossiers attendu.

## Ressources source du dépôt

| Ressource | Emplacement | Utilisation |
| --- | --- | --- |
| Spécification | `project_description.md` | référence fonctionnelle détaillée |
| Guide de démarrage | `README.md` | environnement local, sécurité, exploitation |
| Architecture | `docs/architecture.md` | explication technique |
| Scénarios | `sample-data/onboarding-scenarios.md` | résultat attendu de chaque fixture |
| Templates Office | `backend/app/demo/data/templates/` | illustration de génération DOCX/PPTX/XLSX |
| Déploiement Azure | `infrastructure/azure/` | base Bicep et paramètres d’exemple |

## Conseils d’usage externe

- Ces fichiers contiennent des données fictives ; ne les mélanger à aucune donnée réelle.
- Pour une démonstration client, créer une copie d’environnement et vérifier le contenu affiché avant la réunion.
- Les templates Office du dépôt sont des supports de démonstration. Conserver leur version source hors de toute modification liée à une démo ponctuelle.
