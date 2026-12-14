FROM node:24-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

WORKDIR /app
ENV NODE_ENV=production
# Railway mounts the volume here. It remembers which chat to text.
ENV STATE_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY src ./src

# Runs as root because Railway mounts volumes owned by root.
CMD ["node", "src/server.js"]
