# syntax=docker/dockerfile:1

# ---- 构建阶段：完整依赖，产出前端静态文件 + 打包后的服务端 ----
FROM node:22-alpine AS build
WORKDIR /app

# 仅拷贝依赖清单，最大化利用层缓存
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# 拷贝源码并构建（vite build + esbuild 服务端打包）
COPY . .
RUN npm run build

# ---- 运行阶段：只带生产依赖和构建产物 ----
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
# boot.js 已打包全部运行时依赖，装生产依赖仅为兜底；跳过脚本加速
RUN npm ci --omit=dev --no-audit --no-fund --ignore-scripts && npm cache clean --force

COPY --from=build /app/dist ./dist

EXPOSE 3000
ENV PORT=3000
CMD ["node", "dist/boot.js"]
