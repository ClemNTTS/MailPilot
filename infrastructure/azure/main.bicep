@description('Azure region used by all resources.')
param location string = resourceGroup().location

@description('Resource name prefix.')
param prefix string = 'mailpilot'

@description('Container image references, including registry hostname and tag.')
param frontendImage string
param backendImage string

@secure()
param databaseUrl string

@secure()
param redisUrl string

@secure()
param secretKey string

@secure()
param fernetKey string

@secure()
param mistralApiKey string = ''

@secure()
param s3AccessKey string

@secure()
param s3SecretKey string

param s3Endpoint string
param s3PublicEndpoint string
param environmentName string = 'production'

var commonSecrets = [
  { name: 'database-url', value: databaseUrl }
  { name: 'redis-url', value: redisUrl }
  { name: 'secret-key', value: secretKey }
  { name: 'fernet-key', value: fernetKey }
  { name: 'mistral-api-key', value: mistralApiKey }
  { name: 's3-access-key', value: s3AccessKey }
  { name: 's3-secret-key', value: s3SecretKey }
]

var backendEnv = [
  { name: 'DATABASE_URL', secretRef: 'database-url' }
  { name: 'REDIS_URL', secretRef: 'redis-url' }
  { name: 'SECRET_KEY', secretRef: 'secret-key' }
  { name: 'FERNET_KEY', secretRef: 'fernet-key' }
  { name: 'MISTRAL_API_KEY', secretRef: 'mistral-api-key' }
  { name: 'S3_ACCESS_KEY', secretRef: 's3-access-key' }
  { name: 'S3_SECRET_KEY', secretRef: 's3-secret-key' }
  { name: 'S3_ENDPOINT', value: s3Endpoint }
  { name: 'S3_PUBLIC_ENDPOINT', value: s3PublicEndpoint }
  { name: 'ENVIRONMENT', value: environmentName }
  { name: 'LOG_LEVEL', value: 'INFO' }
]

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${prefix}-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource containerEnvironment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${prefix}-environment'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

resource backend 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${prefix}-backend'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    managedEnvironmentId: containerEnvironment.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: false
        targetPort: 8000
        transport: 'http'
      }
      secrets: commonSecrets
    }
    template: {
      containers: [{
        name: 'backend'
        image: backendImage
        env: backendEnv
        resources: { cpu: json('0.5'), memory: '1Gi' }
        probes: [{
          type: 'Liveness'
          httpGet: { path: '/api/v1/health/live', port: 8000 }
          initialDelaySeconds: 20
          periodSeconds: 15
        }]
      }]
      scale: { minReplicas: 1, maxReplicas: 5 }
    }
  }
}

resource frontend 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${prefix}-frontend'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    managedEnvironmentId: containerEnvironment.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 3000
        transport: 'http'
        allowInsecure: false
      }
    }
    template: {
      containers: [{
        name: 'frontend'
        image: frontendImage
        env: [{ name: 'API_INTERNAL_URL', value: 'https://${backend.properties.configuration.ingress.fqdn}/api/v1' }]
        resources: { cpu: json('0.5'), memory: '1Gi' }
      }]
      scale: { minReplicas: 1, maxReplicas: 5 }
    }
  }
}

resource worker 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${prefix}-worker'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    managedEnvironmentId: containerEnvironment.id
    configuration: {
      activeRevisionsMode: 'Single'
      secrets: commonSecrets
    }
    template: {
      containers: [{
        name: 'worker'
        image: backendImage
        command: ['celery']
        args: ['-A', 'app.workers.celery_app', 'worker', '--loglevel=INFO']
        env: backendEnv
        resources: { cpu: json('1.0'), memory: '2Gi' }
      }]
      scale: { minReplicas: 1, maxReplicas: 10 }
    }
  }
}

resource scheduler 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${prefix}-scheduler'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    managedEnvironmentId: containerEnvironment.id
    configuration: {
      activeRevisionsMode: 'Single'
      secrets: commonSecrets
    }
    template: {
      containers: [{
        name: 'scheduler'
        image: backendImage
        command: ['celery']
        args: ['-A', 'app.workers.celery_app', 'beat', '--loglevel=INFO']
        env: backendEnv
        resources: { cpu: json('0.25'), memory: '0.5Gi' }
      }]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

output frontendUrl string = 'https://${frontend.properties.configuration.ingress.fqdn}'
output backendFqdn string = backend.properties.configuration.ingress.fqdn
