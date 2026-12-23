# Imagem do monitor: Node 22 já traz o SQLite embutido (node:sqlite).
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# tsx roda o TypeScript direto; o resto das dependências de desenvolvimento fica de fora.
RUN npm ci && npm prune --omit=dev && npm install --no-save tsx@4
COPY src ./src
COPY sdk ./sdk
COPY public ./public
ENV PORT=4000 DB_PATH=/data/monitor.db TRUST_PROXY=1
RUN mkdir -p /data
EXPOSE 4000
CMD ["npm", "start"]
