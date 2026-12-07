FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --fetch-retries=5 --fetch-retry-mintimeout=20000 --fetch-timeout=120000
COPY src ./src
EXPOSE 3000
CMD ["node", "src/index.js"]