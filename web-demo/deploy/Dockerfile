FROM node:22-slim
RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node . .
ENV DEMO_HOST=0.0.0.0 DEMO_STATE=/data NODE_BIN=/usr/local/bin/node CLAUDE_BIN=/usr/local/bin/claude VAANI_COMPANY=northwind-demo
RUN mkdir -p /data && chown node:node /data /app
USER node
EXPOSE 8790
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:8790/api/status').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "web-demo/server.mjs"]
