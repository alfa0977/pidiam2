# PIDIAM — Run Locally on Windows

This app is 100% portable: Next.js 16 + Prisma/SQLite + local file storage.
It does **not** depend on the Z.ai sandbox, Caddy gateway, or any cloud/AI SDK.

---

## 1. Prerequisites

Install **one** of:

- **Option A (recommended): Node.js 22 LTS** — <https://nodejs.org> (Node ≥ 20.9 required by Next.js 16)
- **Option B: Bun for Windows** — <https://bun.sh> (v1.2+; original scripts work as-is because Bun ships a cross-platform shell with `tee`/`cp`)

Optional: Git for Windows (PowerShell + Git Bash are handy).

## 2. Keep these folders/files when copying from the sandbox

**Required:** `src/`, `prisma/`, `public/`, `package.json`, `tsconfig.json`,
`next.config.ts`, `postcss.config.mjs`, `tailwind.config.ts`, `components.json`,
`eslint.config.mjs`

**Strongly recommended:** `db/` — contains `custom.db` (seeded SQLite database)
and `db/storage/` (drawing images + DEXPI XML referenced by the seeded rows).

**Sandbox artifacts — safe to delete:** `Caddyfile`, `agent-ctx/`, `tool-results/`,
`upload/`, `download/`, `examples/`, `tests/`, `dev.log`, `server.log`,
`bun.lock` (only if using npm), `.env` (you'll recreate it — see below).

Extract into a **short path**, e.g. `C:\dev\pidiam` (avoids Windows MAX_PATH issues).

## 3. Recreate `.env` (IMPORTANT — #1 cause of local failures)

The sandbox `.env` contains a Linux absolute path. Replace it with a relative one
(Prisma resolves `file:` paths relative to `prisma/schema.prisma`):

```dotenv
DATABASE_URL=file:../db/custom.db
```

Create the file in the project root, e.g. in PowerShell:

```powershell
Set-Content -Path .env -Value "DATABASE_URL=file:../db/custom.db"
```

If you ever get `unable to open database file`, use an absolute path with
forward slashes instead:

```dotenv
DATABASE_URL=file:C:/dev/pidiam/db/custom.db
```

## 4. Fix package.json scripts (npm/Node users only)

Windows `cmd.exe` has no `tee`, `cp`, or `NODE_ENV=` prefix. Edit `scripts`:

```json
{
  "dev": "next dev -p 3000",
  "db:push": "prisma db push",
  "db:generate": "prisma generate",
  "lint": "eslint ."
}
```

(Leave `build`/`start` alone — see §8 for production notes. Bun users: no edits needed.)

## 5. Install dependencies

```powershell
npm install        # Option A
# or
bun install        # Option B
```

> `sharp` (image processing) downloads a prebuilt Windows binary — needs internet.
> Behind a proxy? set `$env:HTTPS_PROXY="http://proxy:port"` first.

## 6. Set up the database

```powershell
npx prisma generate
npx prisma db push
```

- If you copied `db/custom.db` from the sandbox → it will say "already in sync"
  and you keep all demo data.
- If you started empty → `db push` creates a fresh `db/custom.db`; then seed it
  (next step).

## 7. Run the app

```powershell
npm run dev
# or
bun run dev
```

Open <http://localhost:3000> (allow Node through the Windows Firewall prompt).

**Seed demo data** (only needed for a fresh DB) — click the **Seed / Load Demo Data**
button on the Dashboard, or from PowerShell:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/seed
```

Verify: <http://localhost:3000/api/v1/health> → `{"status":"ok",...}`

## 8. Production build (optional)

```powershell
npx next build
Copy-Item -Recurse .next\static .next\standalone\.next\static
Copy-Item -Recurse public .next\standalone\public
$env:NODE_ENV = "production"
node .next\standalone\server.js
```

## 9. Troubleshooting

| Symptom | Fix |
|---|---|
| `unable to open database file` | `.env` still has the Linux path → see §3 |
| `'tee' is not recognized` | You skipped §4 with npm → edit scripts |
| Port 3000 busy | `npx next dev -p 3001` |
| Drawings list empty, images 404 | Fresh DB → run the seed step (§7); images live in `db/storage/` keyed by PID id |
| `sharp` install fails | Use Node 22 LTS, or clean install: delete `node_modules` + `package-lock.json`, retry |
| Prisma client not generated | `npx prisma generate` |

## 10. The "15-minute webDevReview" job — what it means locally

That recurring review job is a **sandbox-only automation**: it wakes the AI agent
(me) inside this Z.ai environment every 15 minutes to QA the app with agent-browser,
fix bugs, add features, and update `worklog.md`. **It is not part of the app code —
nothing in the repo references it, and your local Windows copy runs 100% without it.**
You can simply ignore it.

Want a local equivalent? (all optional)

1. **Manual QA script:** `npm run lint` + open `/` and `/api/v1/health`.
2. **Windows Task Scheduler (no AI):** every 15 min run a script like
   `qa.ps1` below.
3. **AI-driven:** schedule an AI CLI agent (Claude Code, etc.) with Task
   Scheduler to run the review prompt against your local repo — requires your
   own AI subscription/keys.

```powershell
# qa.ps1 — save in project root
$log = "qa.log"
"=== $(Get-Date -Format o) ===" | Add-Content $log
npm run lint *>&1 | Add-Content $log
try {
  $h = Invoke-RestMethod http://localhost:3000/api/v1/health
  "health: $($h.status)" | Add-Content $log
} catch {
  "health: FAILED (is dev server running?)" | Add-Content $log
}
```

Task Scheduler command: `powershell -ExecutionPolicy Bypass -File C:\dev\pidiam\qa.ps1`,
trigger: repeat every 15 minutes.

## 11. Optional: the live tag-bridge mini-service (T-533)

The Animation Studio and the scenario runner stream live tag values through a
small **socket.io service** (`mini-services/tag-service`, port 3003). In the
sandbox it is started automatically and routed by the gateway; on Windows it is
**optional**:

- **Without it:** the app runs fine — the Live Tag Feed panel just shows an
  "offline" chip and degrades silently (one 404 probe every 30 s).
- **With it (recommended):** open a second terminal:

```powershell
cd mini-services\tag-service
npm install        # once (installs socket.io)
npm run dev        # bun: "bun run dev" — listens on http://localhost:3003
```

Keep it running alongside `npm run dev` of the main app. Routing is already
wired: `next.config.ts` contains a `beforeFiles` rewrite that forwards any
request carrying `?XTransformPort=3003` (the socket.io handshake and stream)
to `127.0.0.1:3003`, so visiting `http://localhost:3000` just works.

To verify it is up: `curl "http://localhost:3003/?EIO=4&transport=polling"`
should return something like `0{"sid":"…","upgrades":["websocket"],…}`.
