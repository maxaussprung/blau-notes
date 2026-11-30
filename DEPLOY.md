# Deploying the notes server

One server hosts the **web app** and the **sync service**. Every device keeps a full local copy
of its notes and works offline; the server keeps a merged copy per user so devices catch up
whenever they reconnect. Each user's notes are isolated.

```
            your server (Docker)
 ┌─────────────────────────────────────┐
 │ caddy   :80/:443  automatic HTTPS   │
 │   └── notes :8080                    │
 │        ├─ web app (static files)     │
 │        ├─ sync  wss://DOMAIN/u/<user>│
 │        └─ /data  notes.db, users.json│
 └─────────────────────────────────────┘
```

## Requirements

- A Linux server with a public IP and ~1 GB RAM (the web app is built on the server).
- Docker with the compose plugin (`docker compose version`).
- A domain or subdomain, e.g. `notes.example.com`, with a DNS **A** (and/or **AAAA**) record
  pointing at the server. Ports **80** and **443** must be open.

## First deploy

```bash
git clone https://github.com/maxaussprung/simple-notes.git
cd simple-notes
cp .env.example .env        # then set DOMAIN=notes.example.com
docker compose up -d --build
```

Caddy requests the HTTPS certificate on first start; check with `docker compose logs caddy`.
Open `https://notes.example.com` – you should see the app.

## Users

Create one user per person. The access key is printed once – store it in your password manager.

```bash
docker compose exec notes node index.mjs add-user alice
docker compose exec notes node index.mjs list-users
docker compose exec notes node index.mjs reset-key alice     # new key, old one stops working
docker compose exec notes node index.mjs remove-user alice   # revoke access, notes stay in the DB
```

## Connect a device

In the app: **Settings → Sync** → server `notes.example.com`, user name, access key → **Connect**.
On the web app served by your server, the server field is pre-filled.

- A device whose notes are still the untouched welcome page adopts the account's notes.
- A device with its own notes **merges** them into the account (nothing is lost).
- **Disconnect** keeps the notes on that device.

## Updating

```bash
git pull
docker compose up -d --build
```

Clients keep working during the restart and resync automatically afterwards.

## Backups

Everything lives in `./data` next to `docker-compose.yml`:

- `notes.db` – all users' notes (SQLite, WAL mode)
- `users.json` – user names and hashed access keys

Back up safely while running:

```bash
docker compose exec notes node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('/data/notes.db').exec(\"VACUUM INTO '/data/backup.db'\")"
cp data/backup.db ~/backups/notes-$(date +%F).db && cp data/users.json ~/backups/
```

Even without backups, every synced device holds a full copy and re-uploads it when it reconnects
to an empty server.

## Security notes

- Access keys are random 192-bit tokens; only their SHA-256 hashes are stored.
- Keys travel in the WebSocket URL over TLS; Caddy is configured not to log them.
- Notes are stored unencrypted on the server. End-to-end encryption is a possible next step.

## Known limitations

- Images added on web are embedded in the notes data and sync (keep them modest in size).
  Images added on iOS/Android are stored on that device only for now.
- Editing the same block's text on two devices while both are offline: the later edit wins.
