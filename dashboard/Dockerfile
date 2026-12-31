FROM oven/bun:1.5.0

WORKDIR /app

COPY package.json bun.lock bunfig.toml ./

RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile --ignore-scripts

COPY . .

EXPOSE 5173

CMD ["bun", "run", "dev", "--host"]
