# Les deux premières étapes tournent sur la machine de build : leur résultat ne dépend pas
# du processeur visé, et `npm ci` ne termine pas sous émulation ARM.
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# L'adresse de l'API est figée ici : Next.js écrit les réécritures au moment du build.
ARG API_INTERNAL_URL=http://backend:8000/api/v1
ENV API_INTERNAL_URL=$API_INTERNAL_URL NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
# L'image ne lance que `node` : les correctifs du système, et ni npm ni yarn, dont les
# dépendances embarquées comptent pour l'essentiel des failles signalées sur l'image.
RUN apk upgrade --no-cache \
    && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
       /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --chown=node:node peer-address.cjs ./
USER node
EXPOSE 3000
# peer-address.cjs : l'adresse réelle de chaque visiteur, que l'API ne peut pas voir seule.
CMD ["node", "--require", "./peer-address.cjs", "server.js"]
