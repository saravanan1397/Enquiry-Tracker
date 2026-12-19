FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node server.mjs .
USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.mjs"]
