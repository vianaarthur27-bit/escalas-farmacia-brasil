# Farmácia Brasil – Gestão de Escalas
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev
COPY client/package*.json client/
RUN npm --prefix client ci
COPY . .
RUN npm --prefix client run build && rm -rf client/node_modules

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
WORKDIR /app
COPY --from=build /app /app
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server/index.js"]
