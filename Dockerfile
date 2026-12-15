FROM cloudflare/cloudflared:latest AS cloudflared
FROM node:22-bookworm-slim
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends fonts-dejavu-core ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=cloudflared /usr/local/bin/cloudflared /usr/local/bin/cloudflared
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx hardhat compile
EXPOSE 3000 8545
CMD ["node", "scripts/docker-start.js"]
