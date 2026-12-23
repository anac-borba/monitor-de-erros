# Imagem do monitor: Node 22 já traz o SQLite embutido (node:sqlite).
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# Só as dependências de produção; o tsx (que roda o TypeScript direto) está entre elas.
RUN npm ci --omit=dev
COPY src ./src
COPY sdk ./sdk
COPY public ./public
ENV PORT=4000 DB_PATH=/data/monitor.db TRUST_PROXY=1
RUN mkdir -p /data
EXPOSE 4000
CMD ["npm", "start"]
