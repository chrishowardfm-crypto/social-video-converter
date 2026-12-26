FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates   && ffmpeg -hide_banner -encoders 2>/dev/null | grep -q libx264   && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/server.mjs ./server.mjs
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "server.mjs"]
