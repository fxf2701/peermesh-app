FROM node:22-slim

WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./

RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

COPY src ./src
COPY scripts ./scripts

# Dedicated, non-root Registry runtime identity.
# Keep this UID/GID synchronized with production provisioning.
RUN groupadd --system --gid 20001 registry \
    && useradd --system --uid 20001 --gid 20001 \
       --home-dir /nonexistent --no-create-home \
       --shell /usr/sbin/nologin registry \
    && install -d -m 0700 -o 20001 -g 20001 /app/data

USER 20001:20001

EXPOSE 8080

CMD ["node", "src/index.js"]
