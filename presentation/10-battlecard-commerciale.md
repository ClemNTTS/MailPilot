# Battlecard commerciale

## Pitch en une phrase

MailPilot transforme les dossiers reçus par e-mail en processus automatisés, contrôlés par règles et révisables par un humain, avec une preuve complète de bout en bout.

## Signaux d’opportunité

- Boîte partagée saturée et relances manuelles.
- Onboarding fournisseur lent ou variable.
- Contrôles IBAN et documentaires non homogènes.
- Audit reconstruit après coup dans plusieurs outils.
- Projet IA bloqué par les questions d’explicabilité.
- Besoin de générer des documents à partir de données reçues par e-mail.

## Questions de découverte

1. Combien de dossiers arrivent chaque mois et par quels canaux ?
2. Quelle part est incomplète au premier envoi ?
3. Quelles erreurs nécessitent une expertise humaine ?
4. Où sont conservées les preuves de contrôle ?
5. Combien de temps est consacré aux relances et à la ressaisie ?
6. Quels outils doivent rester en place ?
7. Quelles données ne peuvent pas quitter votre environnement ?

## Différenciation défendable

| Alternative | Limite fréquente | Réponse MailPilot |
|---|---|---|
| Traitement manuel | Lent, variable, difficile à auditer | Pipeline, règles, file d’exception et audit |
| RPA seule | Fragile face aux documents hétérogènes | Extraction structurée + validations |
| LLM générique | Réponse opaque et non garantie | Pydantic, preuves, confiance et revue |
| Ticketing | Organise le travail sans comprendre les pièces | Extraction, complétude et décision |
| Développement spécifique | Coût de maintien et faible configurabilité | Types de dossiers versionnés et adaptateurs |

## Objections

**« L’IA peut se tromper. »**  
Oui. MailPilot part de ce principe : une sortie IA n’est jamais valide avant contrôle du schéma et des règles. Les cas incertains deviennent des revues humaines.

**« Nous ne voulons pas remplacer notre messagerie. »**  
Ce n’est pas nécessaire. MailPilot se connecte à une boîte IMAP/SMTP existante.

**« Nos processus changent souvent. »**  
Les types de dossiers, champs, règles, procédures et templates sont versionnés.

**« Nous avons des exigences de sécurité. »**  
Prévoir un atelier DSI/RSSI : isolation tenant, RBAC, secrets chiffrés, antivirus optionnel, URLs signées et audit.

**« Nous avons déjà un outil de workflow. »**  
Positionner MailPilot comme la couche de compréhension et de contrôle des e-mails/documents, puis qualifier l’intégration avec le workflow existant.

## Appel à l’action

Proposer un pilote borné : une boîte, un type de dossier, un jeu de règles, des données fictives puis un échantillon contrôlé.
