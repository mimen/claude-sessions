---
deployment_status: verified
deployment_production_trigger: merge to master
deployment_verify_command: cd /Users/mimen/Programming/Deployments/claude-sessions && bun test && ccs --version
deployment_last_assessed: 2026-11-06
deployment_targets:
  - component: ccs CLI and engine
    where: local-install
    detail: Bun-linked ccs from the deployment checkout on M5, M3, and Mini
  - component: Catalogue-refresh LaunchAgent
    where: mac-mini
    detail: launchd com.milad.ccs.catalogue-refresh
  - component: Catalogue-refresh LaunchAgent
    where: m5-laptop
    detail: launchd com.milad.ccs.catalogue-refresh
  - component: Catalogue-refresh LaunchAgent
    where: m3-laptop
    detail: launchd com.milad.ccs.catalogue-refresh
---

# Claude Sessions deployment

The repository ships a local CLI. It has no reachable URL.

## Shipped files

| Surface | Destination |
|---|---|
| Deployment checkout | `/Users/mimen/Programming/Deployments/claude-sessions` |
| `ccs` executable | `/Users/mimen/.bun/bin/ccs` |

`ccs` reads shared configuration from `/Users/mimen/Documents/milad-vault/ClaudeConfig/`. Models are `models.toml` at the top level, linked at `~/.ccs/models.toml`: the source of every model id, family, launcher membership, label, colour, price and birth eligibility. The launcher fleet and the launch-location routes are in `modes/infra/data/session-routing/`, linked at `~/.ccs/launchers.toml` and `~/.ccs/locations.toml`.

## Deploy production

After `master` advances, update the deployment checkout:

```sh
git -C /Users/mimen/Programming/Deployments/claude-sessions pull --ff-only
bun install --cwd /Users/mimen/Programming/Deployments/claude-sessions --frozen-lockfile
cd /Users/mimen/Programming/Deployments/claude-sessions && bun run setup
```

`bun run setup` updates the Bun link for `ccs`, writes `~/.config/ccs/hub-ingest-token` (mode 0600) from `op://Sol/Hub Ingest/credential`, and reports the checkout's commit to the hub with `POST /ingest/build`. Rerunning it rewrites nothing that already matches. A failed `op read` keeps the existing token file.

## Verify production

```sh
cd /Users/mimen/Programming/Deployments/claude-sessions && bun test && ccs --version
```

Both commands must exit 0, and `ccs --version` must print the `version` in `package.json`.

## Recover

Revert the bad commit on `master`. Then repeat the production deployment and verification commands.
