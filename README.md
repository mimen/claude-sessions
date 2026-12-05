# claude-sessions (retired)

`ccs`, the Claude Code session catalogue, is retired. The repository holds only its design history
in `docs/` and is waiting to be archived. Nothing on any Mac runs or imports anything from it.

Where its parts went:

- **Session index.** `bin/sessions` in [mimen/hub](https://github.com/mimen/hub), rebuilt from
  `~/.claude/projects` on every read.
- **Session ids for automations.** Callers mint a UUID and run `claude --session-id <id>`.
- **Launcher.** Claude Code settings in ClaudeConfig, written by `bin/sync-all-models.py`.
- **Provider usage and its menu bar.** `bin/usage` and HubUsage in the hub.

The old catalogue databases are archived per Mac under `~/Archives/reaper/`.
