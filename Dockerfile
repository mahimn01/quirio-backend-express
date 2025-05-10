# ---- Builder Stage ----
    FROM node:22-alpine AS builder

    WORKDIR /app
    
    # Copy package files and install ALL dependencies (including dev)
    COPY package*.json ./
    RUN npm ci
    
    # Copy the rest of the application source code
    COPY . .
    
    # Build TypeScript (assuming your build script outputs to 'dist')
    # Ensure you have a "build": "tsc" or similar in your package.json
    RUN npm run build
    
    # If you need to prune devDependencies for some reason before copying node_modules
    # (npm ci --omit=dev in the final stage is generally preferred if copying package files again)
    # RUN npm prune --production
    
    
    # ---- Production Stage ----
    FROM node:22-alpine
    
    WORKDIR /app
    
    # Create a non-root user and group for security
    RUN addgroup -S appgroup && adduser -S appuser -G appgroup
    
    # Copy only necessary production dependencies and built code from builder stage
    COPY --from=builder --chown=appuser:appgroup /app/package.json ./package.json
    COPY --from=builder --chown=appuser:appgroup /app/package-lock.json ./package-lock.json
    # If you have a .npmrc file needed for private packages, copy it too:
    # COPY --from=builder --chown=appuser:appgroup /app/.npmrc ./.npmrc
    
    # Install ONLY production dependencies
    RUN npm ci --omit=dev --ignore-scripts
    
    # Copy built application code
    COPY --from=builder --chown=appuser:appgroup /app/dist ./dist
    
    # If you have other assets needed by the running application (e.g., email templates, static files not bundled)
    # Example: COPY --from=builder --chown=appuser:appgroup /app/src/assets ./dist/assets
    # Example: COPY --from=builder --chown=appuser:appgroup /app/public ./public
    
    # Copy wait-for-it.sh if you intend to use it (optional for K8s, useful for docker-compose)
    COPY --from=builder --chown=appuser:appgroup /app/wait-for-it.sh /usr/local/bin/wait-for-it.sh
    RUN chmod +x /usr/local/bin/wait-for-it.sh
    
    # Switch to the non-root user
    USER appuser
    
    ENV NODE_ENV=production
    # PORT will usually be set by the orchestrator (Kubernetes) or passed via -p in docker run
    
    # Expose the port the app runs on (ensure this matches your app's config and server.listen)
    EXPOSE 8080
    
    # Command to run your application
    # Ensure you have a "start" or "start:prod" script in package.json, e.g., "node dist/index.js"
    # CMD ["npm", "run", "start"]
    # OR directly:
    CMD ["node", "dist/index.js"]
    
    # Example if using wait-for-it.sh for a database in a non-Kubernetes environment:
    # This is less common if deploying to Kubernetes which uses readiness/liveness probes.
    # CMD ["wait-for-it.sh", "your-prod-db-host:5432", "--timeout=60", "--strict", "--", "node", "dist/index.js"]