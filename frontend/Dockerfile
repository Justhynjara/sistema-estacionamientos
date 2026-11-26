FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
# El postinstall copia los recursos del lector de patentes y necesita su script antes de instalar.
COPY scripts ./scripts
RUN npm install
COPY . .
EXPOSE 5173
CMD ["npm","run","dev","--","--host","0.0.0.0"]
