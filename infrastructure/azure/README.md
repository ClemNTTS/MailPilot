# Préparation Azure Container Apps

Ce dossier fournit un socle Bicep volontairement indépendant du choix des services de données. Il crée :

- un espace Log Analytics ;
- un environnement Azure Container Apps ;
- les applications `frontend`, `backend`, `worker` et `scheduler` ;
- les identités managées et secrets nécessaires aux conteneurs.

## Préparation

1. Construire et pousser les images dans Azure Container Registry.
2. Créer ou choisir :
   - PostgreSQL Flexible Server avec l’extension `vector` ;
   - Azure Managed Redis ou un Redis compatible ;
   - un stockage compatible S3, ou conserver MinIO dans un environnement privé ;
   - Key Vault pour les secrets.
3. Copier `main.parameters.example.json` et ne jamais committer les valeurs secrètes.

## Validation et déploiement

```powershell
az bicep build --file infrastructure/azure/main.bicep
az deployment group what-if `
  --resource-group mailpilot-prod `
  --template-file infrastructure/azure/main.bicep `
  --parameters infrastructure/azure/main.parameters.json
az deployment group create `
  --resource-group mailpilot-prod `
  --template-file infrastructure/azure/main.bicep `
  --parameters infrastructure/azure/main.parameters.json
```

Les workers n’exposent aucun ingress public. L’API autorise uniquement l’ingress de l’environnement ; le frontend est le seul service public.

Pour une exploitation réelle, remplacez les secrets Bicep par des références Key Vault et ajoutez une zone DNS, un certificat, les règles réseau privées et les alertes Azure Monitor.
