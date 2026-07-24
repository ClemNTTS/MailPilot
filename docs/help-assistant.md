# Assistant d’aide MailPilot

L’assistant est un guide conversationnel disponible sur les pages authentifiées. Il répond en français, explique l’écran courant et propose au maximum trois étapes concrètes. Il reste strictement en lecture seule : il ne consulte pas le contenu des dossiers et ne déclenche aucune action métier.

## Expérience utilisateur

L’interface conserve les six derniers tours de la conversation dans le navigateur afin de comprendre les demandes comme « Et ensuite ? ». Cet historique est envoyé avec chaque question, mais n’est pas enregistré. Les réponses présentent successivement :

1. une explication courte ;
2. les étapes utilisant les libellés exacts de l’interface ;
3. un avertissement lorsque l’action est sensible ;
4. les limites, sources et une proposition de suite.

Les suggestions initiales changent selon la page. Une demande vague comme « Je ne sais pas quoi faire » décrit l’objectif de l’écran et ses trois actions prioritaires. Une erreur reçoit des vérifications simples et un seuil d’escalade vers un administrateur.

## Contexte autorisé

Le serveur construit le contexte fiable à partir de la route normalisée, du rôle de la session et des permissions de la page. Le frontend peut seulement joindre ces métadonnées d’écran bornées :

- titre de page ;
- section active et statut ;
- présence et code non confidentiel d’une erreur ;
- nombre d’éléments sélectionnés.

Une page peut exposer ces valeurs sur un élément `data-help-context` avec les attributs `data-help-active-section`, `data-help-status`, `data-help-has-error`, `data-help-error-code` ou `data-help-selected-count`. N’y placez jamais de contenu métier, d’adresse, d’identifiant client ou de secret. Le titre envoyé par le client n’est pas considéré comme une source fiable.

## Base de connaissances et réponses

`backend/app/help_assistant/knowledge.py` centralise le prompt système, les rôles, les guides de page, les parcours, les erreurs fréquentes, les étapes et les sources. Toute évolution de page, de libellé, de permission ou de parcours doit mettre à jour cette base et ses tests.

Le moteur déterministe est la référence et reste disponible sans fournisseur IA. Il sait :

- reprendre le sujet du tour précédent ;
- expliquer une permission insuffisante sans révéler les étapes réservées ;
- distinguer une question hors périmètre d’une information produit inconnue ;
- refuser les tentatives d’injection ;
- signaler les conséquences d’une approbation, d’un rejet, d’un envoi ou d’un changement d’IBAN.

Si Mistral est configuré et que `EXTRACTION_PROVIDER` n’est pas `deterministic`, le modèle reformule uniquement la réponse déjà ancrée. Le prompt système, le contexte autorisé et la référence sont séparés des messages non fiables. La sortie JSON est validée et tout échec revient au moteur déterministe.

## Sécurité et journalisation

L’API exige une session authentifiée. Elle ne persiste ni question, ni réponse, ni historique : seulement le hash de la question, l’organisation, l’utilisateur, la route normalisée, le sujet, le fournisseur et des métriques techniques. L’assistant ne demande jamais de mot de passe, jeton, contenu d’e-mail ou donnée de dossier.

## Maintenance et tests

Exécutez :

```powershell
cd backend
uv run --extra dev pytest -q tests/test_help_assistant.py

cd ../frontend
npm test -- components/help-assistant.test.ts
```

Les scénarios couvrent les demandes vagues, le contexte de page, les conversations multi-tours, les permissions, le hors-périmètre, les informations inconnues, l’injection de prompt, l’indisponibilité du fournisseur, les erreurs métier et les actions sensibles.
