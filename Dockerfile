# ---- Stage 1: Builder ----
# Use a specific Node.js LTS version on a stable base (Debian Slim)
# Using arm64 variant explicitly if building on ARM and deploying to ARM,
# or amd64 if building on/for amd64. Docker Desktop usually handles this,
# but for production, you might build for a specific target architecture.
# For now, we'll let Docker infer the platform.
FROM node:22-slim AS builder

LABEL stage="builder"
ENV NODE_ENV=development

WORKDIR /usr/src/app

# 1. Copy package.json and package-lock.json (or yarn.lock)
# This is done first to leverage Docker cache. These layers only rebuild if these files change.
COPY package.json package-lock.json* ./
# If you have a .npmrc for private repositories:
# COPY .npmrc ./.npmrc

# 2. Install ALL dependencies (including devDependencies)
# Using npm ci for deterministic builds based on the lock file.
# This installs everything needed for building, linting, testing.
# Clean npm cache before install for good measure, though ci should handle it.
RUN npm cache clean --force && npm ci

# 3. Copy the rest of the application source code
# This includes your src/, tsconfig.json, etc.
COPY . .

# DEBUG: Investigate build context for system documents
RUN echo "=== BUILD CONTEXT DEBUG ==="
RUN ls -la 
RUN echo "=== ASSETS DIRECTORY ==="
RUN ls -la assets/ || echo "No assets directory found"
RUN echo "=== SYSTEM DOCUMENTS DIRECTORY ==="
RUN ls -la assets/system-documents/ || echo "No system-documents directory found"
RUN echo "=== QUIRIO SYSTEM DOCS DIRECTORY ==="
RUN ls -la "assets/system-documents/Quirio System Docs/" || echo "No Quirio System Docs directory found"
RUN echo "=== COUNT PDFS IN BUILD CONTEXT ==="
RUN find assets/system-documents/ -name "*.pdf" | wc -l || echo "No PDFs found"
RUN echo "=== SAMPLE PDF PATHS ==="
RUN find assets/system-documents/ -name "*.pdf" | head -5 || echo "No sample PDFs found"
RUN echo "=== END BUILD CONTEXT DEBUG ==="

# 4. Run linters and tests (Highly Recommended for Enterprise CI/CD)
# If these fail, the build stops here, preventing bad code from proceeding.
# RUN npm run lint
# RUN npm run test -- --runInBand --ci # Example Jest CI flags

# 5. Build the TypeScript application
# This should output to a "dist" directory (or whatever your tsconfig.json specifies).
# Ensure your build script cleans the output directory first (e.g., using rimraf).
# Force clean build by removing any existing dist directory and node caches
RUN rm -rf dist/ && rm -rf node_modules/.cache && npm run build

# Optional: If you need to prune devDependencies from the node_modules that will be copied
# to the next stage (if you were to copy the whole node_modules folder, which we AREN'T doing here for bcryptjs).
# For bcryptjs, we don't need this pruning in the builder if we reinstall prod deps in the final stage.
# If you had complex native modules you wanted to copy pre-built from here, this might be relevant.
# RUN npm prune --production


# ---- Production Stage ----
FROM node:22-slim AS production

LABEL stage="production"
ENV NODE_ENV=production
WORKDIR /app

ARG APP_USER_UID=1001
ARG APP_GROUP_GID=1001
RUN addgroup --system --gid ${APP_GROUP_GID} appgroup && \
    adduser --system --uid ${APP_USER_UID} --gid ${APP_GROUP_GID} --no-create-home appuser
    
# Install build tools needed for native modules (sqlite3, etc.)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-distutils \
    make \
    g++ \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /app/logs && chown -R appuser:appgroup /app/logs
RUN mkdir -p /app/uploads && chown -R appuser:appgroup /app/uploads

# Copy package.json and package-lock.json from the builder stage explicitly
COPY --from=builder --chown=appuser:appgroup /usr/src/app/package.json /app/package.json
COPY --from=builder --chown=appuser:appgroup /usr/src/app/package-lock.json /app/package-lock.json
# If you have a .npmrc for private packages, copy it from builder too:
# COPY --from=builder --chown=appuser:appgroup /usr/src/app/.npmrc /app/.npmrc

# Copy pre-built node_modules from builder stage (includes native bindings)
COPY --from=builder --chown=appuser:appgroup /usr/src/app/node_modules ./node_modules

# Remove dev dependencies manually (keeping production ones)
RUN npm prune --omit=dev && npm cache clean --force

# Clean up build tools to reduce image size
RUN apt-get purge -y --auto-remove python3 python3-distutils make g++ build-essential && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

# Fix ownership after build
RUN chown -R appuser:appgroup /app

COPY --from=builder --chown=appuser:appgroup /usr/src/app/dist ./dist
COPY --chown=appuser:appgroup swagger.json /app/swagger.json
COPY --chown=appuser:appgroup .env.example /app/.env.example
COPY --from=builder --chown=appuser:appgroup /usr/src/app/wait-for-it.sh /usr/local/bin/wait-for-it.sh
RUN chmod +x /usr/local/bin/wait-for-it.sh

# Copy system documents and assets from builder stage
COPY --from=builder --chown=appuser:appgroup /usr/src/app/assets/ /app/assets/
RUN chown -R appuser:appgroup /app/assets/

# DEBUG: Check what was copied to production stage
RUN echo "=== PRODUCTION STAGE DEBUG ==="
RUN ls -la /app/assets/ || echo "No assets directory in production"
RUN ls -la /app/assets/system-documents/ || echo "No system-documents in production"
RUN ls -la "/app/assets/system-documents/Quirio System Docs/" || echo "No Quirio System Docs in production"
RUN find /app/assets/system-documents/ -name "*.pdf" | wc -l || echo "No PDFs in production"
RUN find /app/assets/system-documents/ -name "*.pdf" | head -3 || echo "No sample PDFs in production"
RUN echo "=== END PRODUCTION STAGE DEBUG ==="

# System documents ready for production deployment

USER appuser
EXPOSE 8080
CMD ["node", "dist/server.js"]
    