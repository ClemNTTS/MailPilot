# Cas d’usage

MailPilot fournit un socle réutilisable : une entrée e-mail, des documents, des données à extraire, des règles, un circuit de décision, une base documentaire et une piste d’audit. Le parcours fournisseur est l’exemple de référence, mais le catalogue comporte déjà plusieurs parcours à adapter.

| Parcours | Informations / documents typiques | Contrôles et décisions |
| --- | --- | --- |
| Onboarding fournisseur | identité, immatriculation, RIB, justificatifs | complétude, IBAN, cohérence du titulaire, revue conformité |
| Factures | fournisseur, montant, référence, échéance, PDF | doublon, rapprochement, seuil d’approbation, anomalie |
| Candidatures RH | CV, coordonnées, poste, disponibilité | complétude, conformité de la candidature, routage vers recruteur |
| Ouverture de compte client | identité, adresse, pièces justificatives | pièces requises, cohérence, validation humaine |
| Sinistres | déclaratif, photos, contrats, justificatifs | classification, pièces manquantes, escalade métier |
| Demandes d’achat | besoin, budget, fournisseur, validation | politique d’achat, seuil, approbation, génération de document |
| Réclamations client | message, commande, preuves, historique | priorité, routage, réponse encadrée, suivi de résolution |

## Méthode de cadrage d’un nouveau parcours

1. Décrire le message et les pièces qui arrivent réellement.
2. Définir les champs à extraire, leur format et les sources de preuve attendues.
3. Formaliser les règles de validation, les cohérences et les seuils de revue.
4. Déterminer les réponses automatiques, les rôles et le circuit d’escalade.
5. Importer les procédures pertinentes et les templates de sortie.
6. Tester en Sandbox avec un jeu de cas normaux et d’exceptions.
7. Publier une version contrôlée puis suivre les métriques et retours opérateurs.

## Critères pour choisir un bon pilote

- Volume régulier d’e-mails ou de dossiers.
- Temps manuel significatif et règles déjà compréhensibles.
- Cas d’exception identifiables et équipe métier disponible pour les revoir.
- Données de test autorisées ou anonymisables.
- Indicateurs simples à mesurer : délai de traitement, taux de complétude, volume d’exceptions, reprise manuelle et qualité des réponses.
