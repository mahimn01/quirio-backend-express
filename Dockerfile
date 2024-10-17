# FROM node:22

# WORKDIR /app

# COPY package*.json ./
# RUN npm install

# COPY . .

# COPY wait-for-it.sh /wait-for-it.sh
# RUN chmod +x /wait-for-it.sh

# CMD ["/wait-for-it.sh", "postgres:5432", "--", "npm", "run", "test"]

FROM node:22

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .
# ENV NODE_OPTIONS="--max-old-space-size=4096 --trace-warnings"
# ENV DEBUG="*"
# ENV LOG_LEVEL="debug"

CMD ["npm", "run", "test"]
