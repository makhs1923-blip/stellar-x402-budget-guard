FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY policy.json ./
COPY src ./src
COPY public ./public
COPY examples ./examples

ENV HOST=0.0.0.0
ENV PORT=4021

EXPOSE 4021

CMD ["node", "src/dashboard-server.js"]
