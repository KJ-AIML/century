# 04 · Dev, Test, Build, Deploy & Reset Runbook

## 1. Local Build & Run

### macOS
```bash
cd projects/century
git checkout feat/spaces-channels

# Release build (produces Century + century-board in src-tauri/target/release/)
cargo build --locked --release --manifest-path src-tauri/Cargo.toml

# Launch app
./src-tauri/target/release/Century
```

### Windows (PowerShell)
```powershell
git fetch origin
git checkout feat/spaces-channels
cargo build --locked --release --manifest-path src-tauri/Cargo.toml

# Launch app (keep Century.exe and century-board.exe in the same directory)
.\src-tauri\target\release\Century.exe
```

---

## 2. Automated Verification Suite

### Rust Unit + Integration Tests (84 tests)
```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

### Real TLS Cross-Device Team Chat Test (Node.js + OpenSSL)
```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml --test team_chat -- --ignored --nocapture
```

### Live Managed Codex Handshake Test (requires `codex` on PATH)
```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml -- --ignored installed_cli_negotiates_private_stdio
```

### Frontend JS Unit Tests (8 suites)
```bash
for f in tests/*.mjs; do
  [ "$(basename "$f")" = "team-chat.mjs" ] && continue
  node "$f" || exit 1
done
```

### Cloudflare Worker Typecheck & Local Durable Objects E2E Test
Tests both `CenturyRoom` and `SpaceHub` against real `workerd` + local TLSv1.2 proxy + two isolated `century-board` SQLite databases:
```bash
cd relay
npm install
npm run typecheck
npm test
```

---

## 3. Cloudflare Workers Relay Deployment

```bash
cd relay
npm install

# First-time only (or when rotating your private relay secret):
npx wrangler secret put RELAY_SECRET

# Dry-run bundle check:
npx wrangler deploy --dry-run

# Production deploy (applies SQLite DO migrations v1 & v2 automatically):
npm run deploy

# Verify live health:
curl -fsS https://century-relay.kongphop-ct-ja-sc.workers.dev/health
# Expected: {"ok":true,"service":"century-relay","version":2,"spaces":true,"configured":true}
```

> **Security Note:** Never commit `RELAY_SECRET`, `.dev.vars`, or `team-invites/*.json` into Git. To rotate `RELAY_SECRET`, run `npx wrangler secret put RELAY_SECRET` and update the secret in Century on each device. Note that `SpaceHub` partitions tenant data by `SHA-256(RELAY_SECRET)` — rotating `RELAY_SECRET` starts a fresh tenant hub unless you switch `tenantKey` to a stable `TENANT_ID` env var first.

---

## 4. Clean Local State / Cache Reset ("Fresh Setup")

Use these commands after closing Century when you want to verify the empty first-run experience cleanly (old data is backed up first):

### macOS
```bash
pkill -x Century 2>/dev/null || true
STAMP=$(date +%Y%m%d-%H%M%S)
mv "$HOME/Library/Application Support/Century" "$HOME/Library/Application Support/Century.backup-$STAMP"
rm -rf "$HOME/Library/WebKit/dev.century.desktop" \
       "$HOME/Library/Caches/dev.century.desktop" \
       "$HOME/Library/Saved Application State/dev.century.desktop.savedState"
```

### Windows (PowerShell)
```powershell
Stop-Process -Name Century -ErrorAction SilentlyContinue
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
Move-Item "$env:APPDATA\Century" "$env:APPDATA\Century.backup-$stamp" -ErrorAction SilentlyContinue
Remove-Item "$env:LOCALAPPDATA\dev.century.desktop" -Recurse -Force -ErrorAction SilentlyContinue
```
