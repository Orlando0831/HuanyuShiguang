# 环宇拾光 · 云端部署镜像（零运行时依赖）
FROM node:20-alpine
WORKDIR /app
COPY . .
# 数据持久化：云平台请把持久卷挂载到 /data（否则重启会丢数据）
ENV STORE_DIR=/data
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.mjs"]
