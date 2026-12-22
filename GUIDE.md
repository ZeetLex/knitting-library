# Knitting Library Deployment And Operations Guide

This guide collects the practical details that do not need to live in the project overview: deployment variants, first-run behavior, storage, backups, reverse proxy configuration, fail2ban, AI text recognition, and troubleshooting.

## Requirements

Use Docker Desktop, Docker Engine, or another Docker-compatible host on `linux/amd64` or `linux/arm64` (for example a Raspberry Pi 4 or 5 with a 64-bit OS), or follow [Running without Docker](#running-without-docker) for a native Python service with a built frontend and Poppler.

Docker Desktop is available from `https://www.docker.com/products/docker-desktop/`.

## Running With Docker Compose

From the folder containing `docker-compose.yml`:

```bash
docker compose up -d
```

Open `http://localhost:3000`.

If that host port is occupied, set `KNITTING_PORT=3001` in a local `.env` file and run `docker compose up -d` again. The app then opens at `http://localhost:3001`; the internal container port stays `8080`. Set `KNITTING_IMAGE_TAG=beta` in the same file to use beta images for local testing. Without these overrides, Compose uses port `3000` and the `latest` tag.

On first launch, Knitting Library shows a setup screen for creating the first admin account unless startup setup is configured. There are no default credentials. The first admin password must be at least 12 characters.

### Automate first admin setup

Set `KNITTING_ADMIN_USERNAME` and one password source on a fresh install:

| Variable | Value |
| --- | --- |
| `KNITTING_ADMIN_USERNAME` | Login name for the initial admin |
| `KNITTING_ADMIN_PASSWORD_FILE` | Path to a readable UTF-8 password file inside the container or on the native server |
| `KNITTING_ADMIN_PASSWORD` | Password supplied directly through the environment |

Prefer the file source for a Docker or Kubernetes secret. The app removes the file's trailing line endings and preserves password spaces. For Compose, save this example as `compose.admin.yaml` alongside `docker-compose.yml`. Replace the secret's source path with a file outside the tracked checkout.

```yaml
services:
  app:
    environment:
      KNITTING_ADMIN_USERNAME: admin
      KNITTING_ADMIN_PASSWORD_FILE: /run/secrets/knitting_admin_password
    secrets:
      - knitting_admin_password
secrets:
  knitting_admin_password:
    file: /path/to/knitting_admin_password.txt
```

Start with `docker compose -f docker-compose.yml -f compose.admin.yaml up -d`. On Kubernetes, mount the password Secret as a file and set `KNITTING_ADMIN_PASSWORD_FILE` to its mounted path.

On an empty database, valid settings create the admin before the app serves requests, so the login screen appears immediately. Invalid settings block application startup and report the configuration error in the server log. If any user already exists, startup ignores these variables. You can remove them after successful provisioning, and future password changes are preserved.

## Docker Desktop

In Docker Desktop, open the Compose section, point it at `docker-compose.yml`, and start the stack.

## Unraid Or Home Server Example

```yaml
services:
  app:
    image: zeetlex/knitting-library:latest
    restart: unless-stopped
    ports:
      - "3000:8080"
    environment:
      - PUID=99
      - PGID=100
      - TRUSTED_PROXIES=
    volumes:
      - /path/to/your/data:/data
      - /path/to/your/logs:/logs
```

`PUID` and `PGID` control host ownership for files written to `/data` and `/logs`, and the server runs as that user and group instead of root. Docker Desktop users can usually set these to `0` or omit them, which keeps the server running as root. If the data or log folder cannot be written by `PUID` (some network shares ignore ownership changes), the container logs a warning in `supervisord.log` and runs as root so the library keeps working.

The defaults remain `/data`, `/logs`, and `/app/frontend/build`. Override them with `KNITTING_DATA_DIR`, `KNITTING_LOG_DIR`, and `KNITTING_STATIC_DIR` respectively. Explicit values must be absolute paths; blank values keep defaults. If changing a container data/log path, change the corresponding volume target too. Native deployments must provide these variables through their service manager and configure Uvicorn output separately. See [Running without Docker](#running-without-docker) for native setup, log destinations, and password recovery, and [Moving existing data and custom Docker paths](#moving-existing-data-and-custom-docker-paths) for migration instructions.

## Running without Docker

The backend can run directly as an unprivileged Python service and serve both the API and the built frontend. Use Python 3.12, Node.js 20.19+ (or a compatible newer release) to build the frontend, and Poppler (`poppler-utils` on Debian/Ubuntu) for PDF processing. Node.js is only needed during the build.

Serve the app at the root of its own hostname, or under a path such as `/knitting` by setting `KNITTING_BASE_PATH` as described in [Serve under a path prefix](#serve-under-a-path-prefix). A YunoHost package and YunoHost SSO integration are not provided by these instructions.

From the repository root, create a virtual environment and build the frontend:

```bash
python3.12 -m venv .venv
.venv/bin/python -m pip install -r app/backend/requirements.txt
cd app/frontend
npm ci --legacy-peer-deps
npm run build
cd ../..
```

The build is written to `app/frontend/dist`. Configure these paths before starting the backend:

| Environment variable | Default | Contents |
|---|---|---|
| `KNITTING_DATA_DIR` | `/data` | `recipes.db`, `recipes/`, `yarns/`, `branding/` |
| `KNITTING_LOG_DIR` | `/logs` | `auth.log` and files read by Admin Logs |
| `KNITTING_STATIC_DIR` | `/app/frontend/build` | Built frontend, including `index.html` |

Unset or blank values use the defaults. Explicit paths must be absolute. The backend does not automatically load `.env`; export the values or supply them through your service manager. Restart the service after changing them. Data paths must be writable by the service account, and frontend files must be readable. Do not grant the service write access to the source code or frontend assets unless needed by your packaging workflow.

For example, with the repository at `/opt/knitting-library` and writable directories already created for your service account:

```bash
export KNITTING_DATA_DIR=/var/lib/knitting-library
export KNITTING_LOG_DIR=/var/log/knitting-library
export KNITTING_STATIC_DIR=/opt/knitting-library/app/frontend/dist
cd /opt/knitting-library/app/backend
/opt/knitting-library/.venv/bin/uvicorn main:app --host 127.0.0.1 --port 8080 --access-log \
  >> /var/log/knitting-library/uvicorn.log 2>&1
```

Open the app through your reverse proxy and create the first admin account. Set `TRUSTED_PROXIES` to the proxy addresses/CIDRs when using forwarded HTTPS/client-IP headers; for a proxy on the same machine, `127.0.0.1/32,::1/128` is appropriate. See [the reverse proxy guide](#reverse-proxy). `ALLOWED_ORIGINS` is only needed when frontend and API origins differ. HTTPS is handled by the reverse proxy.

### systemd example

Create a dedicated `knitting-library` service account and provision `/var/lib/knitting-library` and `/var/log/knitting-library` with that account as owner (for example, mode `0750`). Install this unit as `/etc/systemd/system/knitting-library.service`, adjusting installation paths as needed:

```ini
[Unit]
Description=Knitting Library
After=network.target

[Service]
Type=simple
User=knitting-library
Group=knitting-library
WorkingDirectory=/opt/knitting-library/app/backend
Environment=KNITTING_DATA_DIR=/var/lib/knitting-library
Environment=KNITTING_LOG_DIR=/var/log/knitting-library
Environment=KNITTING_STATIC_DIR=/opt/knitting-library/app/frontend/dist
Environment=TRUSTED_PROXIES=127.0.0.1/32,::1/128
ExecStart=/opt/knitting-library/.venv/bin/uvicorn main:app --host 127.0.0.1 --port 8080 --access-log
StandardOutput=append:/var/log/knitting-library/uvicorn.log
StandardError=append:/var/log/knitting-library/uvicorn.log
Restart=on-failure
UMask=0027

[Install]
WantedBy=multi-user.target
```

Run `sudo systemctl daemon-reload` and `sudo systemctl enable --now knitting-library`. The `append:` output destination requires systemd 240 or newer. Arrange log rotation through the host's logging tools. The Docker entrypoint is not used by this service.

`KNITTING_LOG_DIR` selects authentication logging and Admin Logs file locations; it does not redirect Uvicorn output. Configure your service manager as above for Admin Logs to show server output. Native deployments do not produce the Docker entrypoint's `supervisord.log`; that source may remain absent. If file-based authentication logging is unavailable, authentication events fall back to stderr.

For password recovery, use the same `KNITTING_DATA_DIR` as the service and run from the backend directory:

```bash
sudo -u knitting-library env KNITTING_DATA_DIR=/var/lib/knitting-library \
  /opt/knitting-library/.venv/bin/python -m app.cli reset-password admin
```

### Moving existing data and custom Docker paths

Changing `KNITTING_DATA_DIR` does not move data. Stop the service, back up the complete existing data directory, then copy or move `recipes.db`, `recipes/`, `yarns/`, `branding/`, and any SQLite sidecar files together to the new root. Set ownership for the service account, update the environment, restart, and verify users, recipes, yarn images, custom icons, and exports before removing the old copy. A wrong or empty destination can initialize a new database and make the existing library appear missing.

Existing Docker deployments need no configuration changes. The variables select paths **inside** the container. If overriding data or log paths in `.env`, update the Compose volume targets to match; for example, `KNITTING_DATA_DIR=/storage` requires `./data:/storage` instead of `./data:/data`. A custom static directory must contain the built frontend and be copied or mounted into the container. Changing only the host side of an existing bind mount does not require these variables.

## Single sign-on (OIDC)

Knitting Library supports OpenID Connect with providers such as Authentik, Authelia, and Pocket ID. After creating the initial local administrator, open **Settings → Security & sign-in → Single sign-on (OIDC)** to enter the provider settings and enable SSO. The [OIDC setup guide](docs/oidc.md) covers registering the provider client, HTTPS, and manual account linking.

### Deployment overrides

For Docker Compose, put any overrides in the deployment's `.env` and run `docker compose up -d` to apply the changed environment. For a native installation, set them in the service environment and restart the service. Nonblank values override the corresponding saved setting and make it read-only in the app. Removing an override restores the saved setting. A client secret entered in the app is stored in the library database, so protect database backups. A secret supplied through the environment stays in the deployment configuration.

| Environment variable | Purpose |
| --- | --- |
| `KNITTING_OIDC_ISSUER` | Exact issuer URL from the provider's discovery document |
| `KNITTING_OIDC_APP_URL` | Public HTTPS origin of Knitting Library |
| `KNITTING_OIDC_CLIENT_ID` | Provider client ID |
| `KNITTING_OIDC_CLIENT_SECRET` | Provider client secret |
| `KNITTING_OIDC_TOKEN_AUTH_METHOD` | `client_secret_basic` by default, or `client_secret_post` for providers such as Pocket ID |
| `KNITTING_OIDC_LABEL` | Text used for the provider name on the sign-in button |
| `KNITTING_OIDC_AUTO_CREATE` | `true` to allow first-sign-in account creation or `false` to keep it off. Leave blank to use the in-app setting, which defaults to off. |

### Create accounts on first sign-in

Restrict the provider client to people who should have library access before enabling **Create accounts on first sign-in** in the OIDC settings. For environment-managed deployments, set `KNITTING_OIDC_AUTO_CREATE=true` and apply the environment change. The separate **Enable single sign-on** switch must also be on.

The first successful provider sign-in creates a regular account without a library password. The username comes from `preferred_username` in the ID token. It must be available and contain 1–64 printable characters after trimming. If you already have a library account, sign in with its password and link it in **My Account**. Accounts are never merged by username or email. With Pocket ID, restrict the client's allowed groups and check `preferred_username` in the ID token preview with `openid` and `profile` selected. [Pocket ID scopes and claims](https://pocket-id.org/docs/guides/scopes-and-claims)

Turning off automatic creation leaves existing links usable while SSO is enabled. Before switching providers or disabling SSO, set a local password for anyone who relies on SSO and needs continued access. This also lets them disconnect or relink their identity. To remove SSO access, revoke the person's access to the provider client before deleting the local account. Someone who still has provider access may create a new account while automatic creation is on. Existing library sessions last until sign-out or expiry unless they are revoked, such as when the library account is deleted.

## Mail Configuration

SMTP can be configured interactively under **Settings → Administration → Mail Server** or by deployment environment variables. Environment variables are useful for YunoHost, container orchestration, and other managed installations where mail credentials are provisioned during installation.

Non-blank environment values override only the matching database-backed admin settings. Overridden fields are displayed as read-only in the admin interface. Blank or unset variables leave the saved admin value in control, and removing an override restores that saved value. Email templates remain editable in the interface. Environment credentials are read at runtime and are not copied into the application database.

| Environment variable | Accepted values | Purpose |
|---|---|---|
| `KNITTING_MAIL_ENABLED` | `true` or `false` | Master switch for outgoing email |
| `KNITTING_MAIL_HOST` | Hostname or IP | SMTP server |
| `KNITTING_MAIL_PORT` | `1`-`65535` | SMTP port |
| `KNITTING_MAIL_USERNAME` | Text, optional | SMTP login username |
| `KNITTING_MAIL_PASSWORD` | Text, optional | SMTP login password; provide together with username |
| `KNITTING_MAIL_FROM` | Email or formatted sender | Sender shown on outgoing messages; defaults to username when omitted |
| `KNITTING_MAIL_SECURITY` | `none`, `starttls`, or `ssl` | SMTP transport security |
| `KNITTING_MAIL_ANNOUNCEMENTS_ENABLED` | `true` or `false` | Email published update notes to users who have an address |

Boolean values also accept `1`/`0`, `yes`/`no`, and `on`/`off`. Use `none` only for a trusted local connection, `starttls` for an SMTP connection upgraded with STARTTLS (commonly port 587), or `ssl` for implicit TLS (commonly port 465). Authentication is skipped when both username and password are absent. Supplying only one is rejected.

After changing mail variables, restart the application and use **Send Test** in the Mail Server admin page. Invalid SMTP configuration prevents mail from being sent but does not prevent Knitting Library from starting or prevent an editable email switch from being turned off. An invalid announcement toggle disables announcement emails without blocking password recovery or other transactional messages. Passwords are masked in the API and interface; protect any `.env` or service environment file because it still contains the real secret.

Both `starttls` and `ssl` verify the server certificate and hostname against trusted certificate authorities. Use a hostname covered by the certificate. For private mail servers, install the appropriate CA certificate in the application host/container trust store; do not disable certificate verification. Existing database `mail_tls` values remain supported: `true` selects STARTTLS and `false` selects implicit TLS. Legacy API updates to this field also update the explicit security mode, unless that mode is managed by the environment. When both fields are supplied, `mail_security` takes precedence.

### Docker Compose SMTP example

Copy `.env.example` to `.env` and set the values needed by your provider. For a STARTTLS service:

```dotenv
KNITTING_MAIL_ENABLED=true
KNITTING_MAIL_HOST=smtp.example.com
KNITTING_MAIL_PORT=587
KNITTING_MAIL_USERNAME=knitting@example.com
KNITTING_MAIL_PASSWORD=replace-with-app-password
KNITTING_MAIL_FROM="Knitting Library <knitting@example.com>"
KNITTING_MAIL_SECURITY=starttls
KNITTING_MAIL_ANNOUNCEMENTS_ENABLED=false
```

Then recreate the container so it receives the new environment:

```bash
docker compose up -d --force-recreate
```

If a password contains characters interpreted by Docker Compose, quote or escape it according to Compose `.env` syntax. Keep `.env` private; it is excluded by the repository's `.gitignore`.

### YunoHost SMTP example

YunoHost packages can enable mail for the application system user and pass the generated application name, `mail_pwd`, and sender address into the service environment. A typical local YunoHost configuration is:

```ini
Environment=KNITTING_MAIL_ENABLED=true
Environment=KNITTING_MAIL_HOST=127.0.0.1
Environment=KNITTING_MAIL_PORT=25
Environment=KNITTING_MAIL_USERNAME=knitting-library
Environment=KNITTING_MAIL_PASSWORD=generated-mail-password
Environment=KNITTING_MAIL_FROM=knitting-library@example.com
Environment=KNITTING_MAIL_SECURITY=none
```

The package should substitute its actual application id, generated mail password, and domain-derived sender. Store secrets in a root-readable environment file where practical instead of embedding them in a world-readable unit. If the YunoHost mail service is configured for STARTTLS on port 587, use `starttls` instead of `none`.

### Native service SMTP example

For the systemd unit shown above, place the variables in a file readable only by root and the service manager, for example `/etc/knitting-library/environment`, and add this under `[Service]`:

```ini
EnvironmentFile=/etc/knitting-library/environment
```

The environment file uses unquoted `KEY=value` entries unless systemd escaping is required. Run `sudo systemctl daemon-reload` and restart the service after changes.

## Mobile Installation

Open `http://YOUR-SERVER-IP:3000` in Safari on iPhone, then use Share -> Add to Home Screen. On Android, open it in Chrome and choose **Add to Home screen** or **Install app** from the menu.

Knitting Library is designed primarily for mobile/PWA use while still supporting desktop browsers.

## Interface Overview

- **Home dashboard**: count tiles that open Recipes, Projects (filtered to active or finished) and Inventory; active projects with their milestone progress; finished projects; and a Discover shelf that favors unfinished or not-started recipes.
- **Mobile navigation**: bottom navigation for Home, Recipes, Projects, Inventory, and Menu, with a collapsible mode for more reading space. Menu holds Statistics, Help & Guide, and Settings.
- **Desktop navigation**: left sidebar with primary navigation, the Add button, Tools, and secondary links.
- **Add menu**: one entry point for recipe imports (files, folders, and DROPS links), yarn and thread, and tools. Start new projects from the Projects page or from a recipe.
- **Help & Guide**: the in-app guide in all six languages, with a search that ignores capitals and accents. Press `/` on a computer to jump to the search box.
- **Inventory**: yarn and thread samples, yarn stock, needles, tools, and notions in one place.
- **Settings**: Personal (appearance, language and region, My Account) and, for admins, Administration (users, security and sign-in, mail, AI, recipe PDFs, data, logs and update notes).

## Recipe Library

The recipe library uses a visual grid with thumbnails and adjustable card size. Recipes can be searched by name or tag and filtered by category, tag, or project status.

Supported imports include PDFs, individual images, multiple images, and folders. The Bulk Import Wizard works through folder imports one file at a time and saves progress automatically.

The recipe viewer supports scrollable pages, zoom, fullscreen, mobile swipe gestures, desktop arrow-key navigation, and cover image selection.

Image recipes include tools for crop, rotate, reorder, cover selection, and persistent quality adjustments. Quality edits can tune brightness/exposure, contrast, gamma, saturation, warmth, and sharpness, with an original-image restore option.

## Import from DROPS

Open the recipe import wizard and select **DROPS**. Paste a single garnstudio.com pattern link; its language follows the link. The app fetches the pattern and print view, downloads their pictures and chart symbols, and renders a PDF locally. Progress is shown in the wizard and work queue. You can leave and reopen the import while it runs.

Check the suggested title, description, categories and tags in the normal import review before saving. The saved recipe includes its source link, PDF, diagrams and a directly extracted text version. AI is not required, and importing does not add owned yarn stock. Identical DROPS IDs in the same language are detected before downloading again.

If DROPS refuses automated access, is unavailable, or the PDF renderer cannot run, open the original source, save its print view as a PDF, and use the **Files** import tab. The app does not attempt to bypass human checks. Docker includes Chromium for offline PDF printing; direct installations also need `chromium` or `chromium-browser` on PATH. Network requests are paced and successful public resources are cached for up to 24 hours.

## Text Recognition And Review

Recipe pages can have a shared editable text version generated from scanned recipe images. Open **Text version** to start recognition and follow page progress. When recognition finishes, review opens in the same tab. There is no separate Review tab.

Compare each page with its original, correct the text, and use **Review tools** to add diagrams or legends. On phones, switch between Text, Original and Compare. Navigation saves the current page; **Do later** saves your place. You can accept pages individually or finish early after confirming any unchecked pages.

After finishing, Text version displays the saved, editable OCR text. Its **AI** button shows generation details and lets you delete the shared text and its review data, with confirmation. Original files, Guided content and project progress remain. Deleting returns to the start screen; stop pending OCR work before resetting.

Text recognition is configured by an admin under **Settings → Administration → AI / Text recognition**. The workflow uses a vision-capable OpenAI-compatible model and sends each recipe image or PDF page directly to AI for plain text transcription, one page at a time. Results are stored beside the matching original image for review.

Knitting Library also offers optional, experimental **Guided knitting**, with size-aware steps, source references and persistent background builds. Shared AI settings and task overrides support local LM Studio/Ollama endpoints, hosted APIs and the existing subscription connection. See the [guided knitting and local AI guide](docs/guided-knitting.md) for setup, model capabilities and limits.

An optional second cleanup pass can send raw page text back to AI for Markdown cleanup after scanning completes. This cleanup step is disabled unless an admin enables it.

Admins can preview and edit scan and cleanup prompts, tune max output tokens, configure scan and cleanup temperatures, and fetch model names from the configured OpenAI-compatible endpoint. Model fetching only lists models; generation settings are sent with each chat completion request.

Compatible providers include:

- OpenAI GPT vision-capable models, for example `https://api.openai.com/v1` plus an API key.
- Ollama, for example `http://host.docker.internal:11434/v1`.
- LM Studio, for example `http://host.docker.internal:1234/v1`.
- Other OpenAI-compatible local or hosted providers.

The workflow is user-guided:

- AI vision sends each page image directly to the model, sequentially, and marks the job as ready for review.
- Optional AI cleanup can format raw page text before review.
- The Review view shows the original page beside editable draft text.
- Reviewers can accept pages, pause and resume, cancel the draft, insert a diagram crop, or crop a legend image.
- The diagram tool can move, resize, rotate and deskew the selected diagram crop, adjust the overlay grid, blur the background preview, and change overlay/generated grid line thickness.
- Completing review publishes one shared Markdown text version with reviewed text and saved diagram or legend image inserts.

The diagram editor saves diagram and legend inserts as images inside the reviewed Markdown text version. It does not parse knitting symbols into a final machine-readable chart or complete written instructions. Generation audit details, including provider tokens and estimated image input, are shown below the text version for review.

Generated text is persistent for the whole server, not private per user. AI output should always be checked against the original recipe, especially for old scans, Norwegian/English knitting abbreviations, stitch counts, unclear page photos, and diagram symbols.

## Annotations

Draw or highlight directly on recipe pages. Brush, opacity, and color are adjustable. Strokes are saved per page to the database and persist across sessions.

## Recipe Knitting Tools

Open **Tools** from the recipe toolbar to use tools that stay attached to the current recipe and current user. They open as a sheet from the bottom on phones and at the right edge on larger screens. Projects have the same tools in their workspace.

The **Counter** tab has two modes. **Named counters** track separate things such as sleeves or repeats, each with its own count, name, reset, and delete. **Round counter** tracks the current row with plus and minus controls; tapping the large counter finishes an `omgang`/round, increases the completed-round count, and resets the row counter to `0`, and long-pressing it undoes one completed round. **Save checkpoint** records the current row and completed rounds with a name and an optional category and note, and **Saved checkpoints** lists them for review or editing.

The **Increase/decrease** tab calculates how to distribute stitch increases or decreases evenly from the current stitch count to the desired stitch count.

The **Notes** tab is one large recipe note sheet. It auto-saves through the backend, so notes are private to the signed-in user and specific to the recipe being viewed.

## Project Tracking

The **Projects** page lists every project, with filters for status and owner, a search, and Small, Medium, and Large cards. A project can stand alone or link to a recipe. Starting one from a recipe walks you through the setup step by step; it can record yarns, size, needles, tags, and notes, and optionally deduct skeins from inventory.

Each project opens its own workspace with notes, knitting tools, and a milestone for a target row or round. Progress toward the milestone shows on the project card and on Home. Finish or reopen a project from its page, copy it to start again with the same setup, or archive it to hide it from normal lists. Choose **Archived** in the status filter to find and restore it.

When you finish a project with an attached recipe, you can rate the recipe's quality, difficulty, and result on a six-star scale with optional notes, or skip the review. Reviews appear in the recipe's rating history.

Other users can start the same recipe separately without changing your projects. The Home dashboard shows active and finished projects from every user, including who started or finished them. Admin users can view and manage all projects.

## Yarn And Inventory

The yarn catalogue stores material, yardage, needle size, tension, seller, price, and color variants. Each color can have a name, price, and photo. URL import is experimental and currently works best with Sandnes Garn.

Inventory tracks yarn/thread samples, yarn stock, needles, tools, and notions. Yarn/thread entries can be saved with quantity `0` as project-planning samples, or with stock quantity for physical skeins. Quantity changes have quick controls and a history log.

## Accounts, Appearance, And Admin Tools

User accounts use username/password login with bcrypt hashing, login rate limiting, optional TOTP two-factor authentication, and per-user settings.

Appearance options include light/dark mode, multiple color themes, per-user background choices, and per-user interface language.

The interface is available in English, Norwegian, Hungarian, French, German, and Spanish. Prices and inventory values can be shown in NOK, USD, GBP, HUF, or EUR.

The admin panel includes user management, API/container logs, SMTP mail configuration, AI text recognition settings, 2FA status management, update notes, and all-user project session inspection.

## Folder Structure

After first run, your directory will contain:

```text
your-folder/
  docker-compose.yml
  data/
    recipes.db        <- database
    recipes/          <- recipe files and thumbnails
    yarns/            <- yarn images
    branding/         <- custom app icon, if set
  logs/
    uvicorn.log       <- API requests and errors; also streamed to docker logs
    supervisord.log   <- container startup and watchdog events
    auth.log          <- failed logins, useful for fail2ban
```

Logs rotate automatically: 10 MB per file, 5 backups. Use `docker logs knitting-library` for startup, access, and crash output when the UI does not load. The Admin -> Logs screen reads the same persisted files from `./logs`.

## Backups And Restore

Copy the `data/` folder. It contains the database, recipe files, yarn images, annotations, session history, and settings.

To restore, copy `data/` back and restart the container.

Back up before every update.

## Security Details

| Area | Status |
|---|---|
| Password hashing | bcrypt, rounds=12 |
| Login rate limiting | 10 attempts per 15 min per IP, plus fail2ban support |
| Two-factor authentication | TOTP |
| Session expiry | 30 days; 2FA challenges expire in 5 minutes |
| Session storage | HttpOnly SameSite cookies; legacy `X-Session-Token` still accepted for compatibility |
| CSRF | CSRF token required for cookie-authenticated write requests |
| File upload validation | Magic-byte checks plus size limits: 50 MB PDF, 20 MB image |
| CORS | Same-origin only, set `ALLOWED_ORIGINS` if needed |
| Security headers | CSP, X-Frame-Options, Referrer-Policy, Permissions-Policy |
| API documentation | Disabled in production |
| SQL injection | Parameterised queries throughout |
| Path traversal | Filename sanitisation on uploads; file downloads limited to files the app manages |
| Container user | Server runs as `PUID:PGID` when set, otherwise as root |
| SSRF | Yarn URL scraper validates DNS/IPs and redirect hops |
| Frontend dependencies | Vite build with committed npm lockfile |
| HTTPS | Not built in; use a reverse proxy |

Recommended deployment options, in order of preference:

- Home network only.
- VPN access, such as Tailscale or WireGuard.
- Reverse proxy with HTTPS.

Direct port forwarding to the internet is not recommended.

The author takes no responsibility for data loss, unauthorised access, or issues arising from how you deploy this application.

## Reverse Proxy

If the app runs behind a reverse proxy, configure `TRUSTED_PROXIES` so the app only trusts `X-Forwarded-For` and `X-Forwarded-Proto` from your proxy. Use the proxy container IP or Docker network CIDR:

```yaml
environment:
  - TRUSTED_PROXIES=172.16.0.0/12
```

For Nginx Proxy Manager, add this in the proxy host Advanced tab:

```nginx
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Real-IP $remote_addr;
```

For Caddy:

```caddyfile
knitting.example.com {
  reverse_proxy knitting-library:8080 {
    header_up X-Forwarded-For {remote_host}
    header_up X-Forwarded-Proto {scheme}
  }
}
```

Pin image versions for production when possible. `latest` is convenient for testing, but a version tag plus a backup before updating is safer.

### Serve under a path prefix

Set `KNITTING_BASE_PATH=/knitting` on the app container. With this setting, the public entry point is `https://example.com/knitting/`. The same image supports root deployments with the variable empty.

For Traefik on Kubernetes, create these middlewares in your IngressRoute's namespace:

```yaml
apiVersion: traefik.io/v1alpha1
kind: Middleware
metadata:
  name: knitting-add-slash
spec:
  redirectRegex:
    regex: '^https://example\.com/knitting(\?.*)?$'
    replacement: 'https://example.com/knitting/${1}'
    permanent: true
---
apiVersion: traefik.io/v1alpha1
kind: Middleware
metadata:
  name: knitting-strip-prefix
spec:
  stripPrefix:
    prefixes:
      - /knitting
```

Replace `example.com` in both fields with your public host. Route the exact path `/knitting` through `knitting-add-slash`. Route paths starting with `/knitting/` through `knitting-strip-prefix` to the app service on port `8080`. Apply those rules on the HTTPS entry point and preserve the public `Host` header. Set `TRUSTED_PROXIES` to the proxy addresses so the app can recognize forwarded HTTPS. The prefix comes from `KNITTING_BASE_PATH`.

Use one Knitting Library instance per browser origin. The app's session cookies and browser storage are shared across paths on that origin.

## Fail2ban Optional Setup

If the app is exposed through a reverse proxy, fail2ban can block IPs that repeatedly fail to log in.

The app writes failed login and bad 2FA attempts to `logs/auth.log`. When using a proxy, set `TRUSTED_PROXIES` as described above.

Example log line:

```text
2025-01-15 14:23:45 AUTH_FAIL ip=1.2.3.4 user=admin reason=bad_password
```

Filter, `filter.d/knitting-library.conf`:

```ini
[Definition]
failregex = ^%Y-%m-%d %H:%M:%S AUTH_FAIL ip=<HOST>\b
ignoreregex =
datepattern = ^%%Y-%%m-%%d %%H:%%M:%%S
```

Jail, `jail.d/knitting-library.conf`:

```ini
[knitting-library]
enabled  = true
filter   = knitting-library
logpath  = /path/to/your/logs/auth.log
maxretry = 5
findtime = 600
bantime  = 3600
action   = iptables-multiport[name=knitting-library, port="80,443,3000", protocol=tcp]
```

Reload fail2ban after placing the files:

```bash
fail2ban-client reload
fail2ban-client status knitting-library
```

## Troubleshooting

| Problem | Fix |
|---|---|
| Blank page or app will not load | Make sure Docker is running and the container is started. |
| Not logged in error | Refresh the page; the session may have expired. |
| PDF thumbnail not showing | Large PDFs can take time to process. |
| Cannot reach it on phone | Use the server IP, not `localhost`, and make sure the phone is on the same network. |
| Annotations not saving | Check that the `./data` volume is mounted correctly. |
| URL import did not fill everything | URL import is experimental; fill missing fields manually. |
| Live logs show nothing | Check `docker logs knitting-library` first, then confirm `./logs:/logs` is mounted. |
| Requests show the same IP | Configure forwarded headers and `TRUSTED_PROXIES`. |
| Port 8080 shows nothing | Check container logs with `docker logs knitting-library`. |
| `supervisord.log` says PUID cannot write | The data or log folder refuses ownership changes, which is common on network shares. Make it writable for `PUID`/`PGID`, or set them to the folder's owner. The app runs as root until then. |

## Updating

Before updating, back up `data/`.

With Compose:

```bash
docker compose pull
docker compose up -d
```

If you maintain a pinned image tag, update the tag in `docker-compose.yml`, then pull and restart.
