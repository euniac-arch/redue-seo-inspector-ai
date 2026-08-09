# syntax=docker/dockerfile:1

# Playwright base image includes Chromium + system deps for crawling/PDF
FROM mcr.microsoft.com/playwright:v1.51.1-noble

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

# Install dependencies first (better layer cache)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Application source
COPY src ./src
COPY public ./public
COPY docs ./docs

# Create writable storage directories
RUN mkdir -p storage/uploads storage/reports storage/patches \
  && chown -R pwuser:pwuser /app

USER pwuser

# Initialize SQLite schema on first build (runtime also re-inits via init.js)
RUN node -e "require('./src/db/init.js'); console.log('DB schema ready.');"

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
