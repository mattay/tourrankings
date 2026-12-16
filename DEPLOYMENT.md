# Deployment Guide

This project uses a three-tier deployment strategy for different stages of development and testing.

## Quick Reference

| Environment | Command | Purpose | Code Updates |
|-------------|---------|---------|--------------|
| **Local Dev** | `docker compose -f docker-compose.local.yml up` | Daily coding | Instant (hot reload) |
| **Local Test** | `docker compose -f docker-compose.test.yml up --build` | Test production build | Requires rebuild |
| **Fly.io Dev** | `fly deploy --config fly.dev.toml` | Cloud testing | Requires redeploy |
| **Fly.io Prod** | `fly deploy --config fly.prod.toml` | Production | Requires redeploy |

## 1. Local Development (Hot Reload)

**When to use**: Writing and testing code locally

**Setup**:
```bash
docker compose -f docker-compose.local.yml up
```

**Features**:
- Instant code changes (hot reload via Bun)
- Full development dependencies available
- Debug logging enabled
- Source code mounted from host filesystem

**Workflow**:
1. Start the container once
2. Edit files in your editor
3. Changes reflect immediately at http://localhost:8080
4. No need to restart container for code changes

**Stopping**:
```bash
docker compose -f docker-compose.local.yml down
```

## 2. Local Build Testing

**When to use**: Before deploying to Fly.io, testing Dockerfile changes

**Setup**:
```bash
# Build and start
docker compose -f docker-compose.test.yml up --build

# Or rebuild without cache
docker compose -f docker-compose.test.yml build --no-cache
docker compose -f docker-compose.test.yml up
```

**Features**:
- Uses production Dockerfile
- Tests multi-stage builds
- Validates JSDOM + native fetch setup
- Tests with production dependencies only
- Simulates Fly.io environment locally

**Workflow**:
1. Make changes to Dockerfile or build process
2. Run build test to verify it works
3. If successful, deploy to Fly.io
4. Code changes require full rebuild

**Stopping**:
```bash
docker compose -f docker-compose.test.yml down
```

## 3. Fly.io Development Environment

**When to use**: Testing in cloud environment, sharing work with others

**Initial Setup**:
```bash
# Create the app (first time only)
fly apps create tourrankings-dev

# Create volume (first time only)
fly volumes create dev_data_volume --size 1 --region syd --app tourrankings-dev
```

**Deploy**:
```bash
fly deploy --config fly.dev.toml
```

**Features**:
- Production-like infrastructure
- Real network conditions
- Persistent data volume
- Auto-suspend when idle
- Debug logging enabled
- Faster scrape intervals (15 min)

**Access**:
```bash
# View logs
fly logs --config fly.dev.toml

# SSH into machine
fly ssh console --config fly.dev.toml

# Check status
fly status --config fly.dev.toml
```

## 4. Production Deployment

**When to use**: Deploying to live users

**Initial Setup**:
```bash
# Create the app (first time only)
fly apps create tourrankings

# Create volume (first time only)
fly volumes create data_volume --size 1 --region syd --app tourrankings
```

**Release**:
1. Cut `release/vX.Y.Z` from the current cycle/cooldown branch.
2. Bump `package.json` and update `CHANGELOG.md` in that branch.
3. Open the release PR into `main`; required checks must pass.
4. Merge the release PR. `.github/workflows/release-tag.yml` creates and
   pushes `v<package.json version>` on the merge commit. It never commits to
   `main`.
5. Production deploys from the merged `main` commit.

Dry-run the tag workflow without pushing:

```bash
gh workflow run release-tag.yml --ref cycle-4 \
  -f version=1.4.0-test -f dry_run=true
```

The workflow uses `GITHUB_TOKEN` with `contents: write`. No tag protection
rules currently exist; if tag protection is added, switch to a GitHub App
token rather than weakening the rule.

Manual production deploy (emergency use only):

```bash
git checkout main
fly deploy --config fly.prod.toml
```

**Features**:
- Optimized for performance
- Production logging
- Standard scrape intervals (30 min)
- Auto-scaling enabled
- HTTPS enforced

## Troubleshooting

### Hot Reload Not Working (Local Dev)
- Ensure you're using `docker-compose.local.yml`
- Check that volumes are mounted correctly
- Verify files are being saved in your editor

### Build Failures (Local Test / Fly.io)
```bash
# Test build locally first
docker compose -f docker-compose.test.yml build --no-cache

```

### Memory Issues
- If seeing OOM errors, check memory usage: `fly ssh console --config fly.prod.toml -C "free -m"`

### Data Persistence
- Local: Data stored in `./data` directory
- Fly.io: Data stored in volumes
- Volumes must be created before first deploy

### Backups
Before major changes or releases, back up the Fly.io data volume:

```bash
# Production backup
scripts/backup-data.sh

# Development backup
scripts/backup-data.sh dev
```

This produces a timestamped tarball (`tourrankings-<env>-backup-<timestamp>.tar.gz`) containing `/tourRanking/data`.

## Deployment Checklist

### Before Deploying to Fly.io Dev
- [ ] Test locally with `docker-compose.test.yml`
- [ ] Verify build completes successfully
- [ ] Check health endpoint responds

### Before Deploying to Production
- [ ] All tests passing
- [ ] Code reviewed and merged to `main`
- [ ] Tested on Fly.io dev environment
- [ ] Performance impact assessed
- [ ] Rollback plan prepared
- [ ] Release PR includes the `package.json` bump and `CHANGELOG.md`
- [ ] Release tag workflow created `v<version>` after merge
- [ ] Season set explicitly for the upcoming season (see [Season configuration](#season-season--start_season)); do not rely on the current-year fallback
- [ ] New season calendar published and first race visible before switching `SEASON`

## Environment Variables

### Configurable via fly.toml
- `NODE_ENV`: development | production
- `LOG_LEVEL`: debug | info | warn | error
- `DATA_AUTO_REFRESH_INTERVAL`: Milliseconds between scrapes

### Set in Dockerfile (rarely changed)
- `NODE_OPTIONS`: Memory allocation
- `PORT`: Server port (8080)
- `DATA_DIR`: CSV storage location

### Season (`SEASON` / `START_SEASON`)

The scraper resolves the race season from `SEASON` and falls back to the
current calendar year when it is unset or empty. In December that fallback is
still the old season, so the first race of the coming season would be missed.

Before the new season's first race — normally the Tour Down Under in January —
set the production `SEASON` variable explicitly to the new year. For example,
for the 2027 season:

```bash
fly secrets set SEASON=2027 --app tourrankings
```

This is a manual deployment step for the operator; it is not applied by the
release or deploy workflow. Timing matters: only switch `SEASON` once the new
season's calendar is published and the first race is actually visible on
ProCyclingStats. Setting it earlier makes the scraper look for races that are
not listed yet.

`START_SEASON` is optional and only needed when backfilling a range of years
(scraping runs from `START_SEASON` to the current year). Leave it unset for
normal single-season scraping.

## Cost Optimization

**Fly.io charges** when machines are running:
- Dev: Auto-suspends when idle (minimal cost)
- Prod: Can set `min_machines_running = 0` to suspend when idle
- Both wake up instantly on first request

**To minimize costs during development**:
```bash
# Stop dev environment when not needed
fly machine stop --config fly.dev.toml

# Start when needed
fly machine start --config fly.dev.toml
```
