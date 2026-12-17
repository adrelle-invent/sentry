FROM node:22-alpine

# Enable corepack so pnpm is available
RUN corepack enable

RUN mkdir -p /app && chown node:node /app
WORKDIR /app
USER node

# Copy package manifest and pnpm lockfile explicitly
COPY --chown=node:node package.json pnpm-lock.yaml ./

# Install dependencies with frozen lockfile for reproducible builds
RUN pnpm install --frozen-lockfile

# Copy the remaining application source code
COPY --chown=node:node . .

CMD ["pnpm", "run", "dev"]