FROM node:22-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY backend/server.mjs ./server.mjs
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "server.mjs"]
