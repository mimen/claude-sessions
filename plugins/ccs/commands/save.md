---
description: Save the current session for later and enrich it immediately
allowed-tools: Bash(ccs:*)
---

# Save this session for later

Saved sessions leave the active working set but remain preserved and resumable. Resuming the
session automatically returns it to Active.

Run this command, then report the resulting lifecycle in one line:

```sh
ccs session save .
```

The command records the lifecycle, then launches detached enrichment. It does not close any
terminal or workspace.
