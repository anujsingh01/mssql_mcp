FROM node:22-slim
RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY . .
ENV DEMO_HOST=0.0.0.0 DEMO_STATE=/data NODE_BIN=/usr/local/bin/node CLAUDE_BIN=claude VAANI_COMPANY=northwind-demo
RUN mkdir -p /data
EXPOSE 8790
CMD ["node", "web-demo/server.mjs"]
