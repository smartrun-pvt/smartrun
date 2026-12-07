# Build Stage
FROM node:22-alpine AS builder

WORKDIR /app

# Copy dependency manifests (supports both lockfile and lockfile-less builds)
COPY package.json package-lock.json* ./

# Install dependencies without running lifecycle/postinstall scripts
# (falls back to npm install if package-lock.json is missing or out of sync with package.json after Bun updates)
RUN if [ -f package-lock.json ]; then \
      npm ci --ignore-scripts || npm install --no-audit --no-fund --ignore-scripts; \
    else \
      npm install --no-audit --no-fund --ignore-scripts; \
    fi

# Copy source files
COPY . .

# Ensure runtime asset/data directories exist and never bundle untracked runtime customer data
# (server.ts creates missing runtime JSON files automatically at startup; only fee-settings.json is kept)
RUN mkdir -p /app/public /app/data && \
    rm -f /app/data/welcomed_users.json /app/data/order_reviews.json /app/data/rider_assignments.json /app/data/delivered_emails_sent.json

# Build Vite client and bundle server.ts -> dist/server.cjs
RUN npm run build

# Production Stage
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# Copy package manifests
COPY package.json package-lock.json* ./

# Install only production dependencies without running lifecycle/postinstall scripts
RUN if [ -f package-lock.json ]; then \
      npm ci --omit=dev --ignore-scripts || npm install --omit=dev --no-audit --no-fund --ignore-scripts; \
    else \
      npm install --omit=dev --no-audit --no-fund --ignore-scripts; \
    fi

# Copy built distribution bundle from builder stage
COPY --from=builder /app/dist ./dist
# Copy public assets, configurations and data files
COPY --from=builder /app/public ./public
COPY --from=builder /app/data ./data
COPY --from=builder /app/package.json /app/firebase-applet-config.json* ./

# Expose port (Google Cloud Run dynamically routes to PORT, default 8080)
EXPOSE 8080

# Start server
CMD ["node", "dist/server.cjs"]
