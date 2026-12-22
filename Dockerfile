# Dockerfile
# Stage 1: Build the React frontend
# Stage 2: Final image — Python/uvicorn serves both API and React frontend directly.
# No nginx — eliminates all nginx permission issues across different host UIDs.

# The build stage produces static files, so Node can run on the builder's platform.
FROM --platform=$BUILDPLATFORM node:24.24.0-alpine3.25@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS builder
WORKDIR /app
COPY app/frontend/package.json app/frontend/package-lock.json ./
RUN npm ci --legacy-peer-deps
COPY app/frontend/ .

# Fonts are bundled via @fontsource npm packages (imported in index.jsx).
# No external font downloads needed — they are included in node_modules.
RUN npm run build

FROM python:3.12.16-alpine3.25@sha256:3ed2b2d6f92e4b4fce1ae0ea0e6759f05799626387ec288962e947565ab7d3dc

LABEL org.opencontainers.image.source="https://github.com/ZeetLex/knitting-library"

# poppler-utils: converts PDF pages to images for AI vision scanning
# .build-deps supports source builds when a dependency has no compatible wheel.
# Runtime libraries are explicitly retained before the build group is removed.
RUN apk upgrade --no-cache \
    && apk add --no-cache poppler-utils \
    && apk add --no-cache --virtual .build-deps \
    gcc \
    musl-dev \
    zlib-dev \
    jpeg-dev \
    libffi-dev

WORKDIR /app/backend
COPY LICENSE NOTICE /app/
COPY app/backend/requirements.txt app/backend/requirements.lock ./

# Install runtime libraries explicitly so removing build dependencies preserves them.
# Remove build tooling rather than altering its vulnerability metadata.
# su-exec lets the entrypoint start the server as PUID:PGID.
RUN apk add --no-cache libjpeg-turbo zlib libffi chromium font-noto su-exec \
    && pip install --no-cache-dir -r requirements.txt -c requirements.lock \
    && pip uninstall -y pip setuptools wheel \
    && apk del .build-deps

COPY app/backend/ .
# Precompile bytecode: a server running as PUID cannot write it under /app.
RUN python -m compileall -q /app/backend
# Copy frontend build — FastAPI's SPA middleware serves it directly
COPY --from=builder /app/dist /app/frontend/build

# Create data dirs — entrypoint will set final permissions at runtime
RUN mkdir -p /data /logs && chmod 777 /data /logs
COPY entrypoint.sh /entrypoint.sh
# Strip Windows CRLF line endings if the file was edited on Windows
RUN sed -i 's/\r//' /entrypoint.sh && chmod +x /entrypoint.sh

EXPOSE 8080

# The container starts as root so entrypoint.sh can chown /data and /logs, then
# runs uvicorn as PUID:PGID when PUID is set. Port 8080 needs no root privileges.
ENTRYPOINT ["/entrypoint.sh"]
