# Assistant d’aide MailPilot

L’assistant est un guide conversationnel accessible depuis toutes les pages authentifiées. Il répond en français aux questions d’utilisation ; il ne lit pas les données de dossiers et ne déclenche aucune action métier.

## Base de connaissance

La base contrôlée est définie dans `backend/app/help_assistant/knowledge.py`. Chaque sujet indique : les mots-clés, les pages concernées, les rôles autorisés, les étapes, les limites et les sources produit. Elle doit être mise à jour dans la même modification que toute évolution de fonctionnalité, de rôle, de page ou de route API. Les sources de référence sont le README, l’architecture, les routes, les pages et les scénarios de démonstration.

## Sécurité

L’API requiert une session authentifiée et journalise uniquement un hash de la question, le contexte de page, le mode de réponse et des métriques de durée. Le contenu de conversation et les secrets ne sont pas persistés. Les informations sont isolées par organisation.

Par défaut, l’assistant utilise un moteur déterministe fondé sur la base de connaissance. Si Mistral est configuré et que `EXTRACTION_PROVIDER` n’est pas `deterministic`, il reformule seulement la réponse ancrée dans cette base, avec un JSON contrôlé ; tout échec revient au mode déterministe.

## Limites

L’assistant ne remplace pas les procédures ni une décision humaine. Il ne peut pas créer, modifier, approuver, exporter ou envoyer de contenu à la place de l’utilisateur.
