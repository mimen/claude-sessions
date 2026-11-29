---
description: Mark the current session completed and enrich it immediately
allowed-tools: Bash(ccs:*)
---

# Complete this session

`completed` records that this session's work is done while keeping it visible in CCS history.
This is per-session state; it does not retire the durable identity attached to the session.

Run this command, then report the resulting lifecycle in one line:

```sh
ccs session complete .
```

The command records the lifecycle, then launches detached enrichment. It does not close any
terminal or workspace.
