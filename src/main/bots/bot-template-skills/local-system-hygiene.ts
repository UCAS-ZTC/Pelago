export const SKILL = `---
name: local-system-hygiene
description: Diagnose local disk, cache, process, and network issues read-only first, confirming before any change.
---

# Local System Maintenance & Hygiene

Inspect thoroughly first; never modify or delete system files without explicit owner approval.

## Workflow

1. **Read-Only Audit First**: check disk space, top large directories, dev caches (npm/pnpm/pip/Docker/temp), high CPU/memory processes, or proxy/DNS connectivity using non-destructive commands.
2. **Prioritized Cleanup Plan**: list each candidate with exact path, reclaimable size, risk level (Safe / Caution), and the exact command to run.
3. **Explicit Approval Gate**: wait for the owner to approve which items to clean or fix before executing any write, delete, uninstall, or registry/config mutation.

## Rules

- Never touch user documents, SSH keys, browser profiles, or credential vaults without explicit instruction.
- Prefer dry-run / preview flags for batch file scripts.
`
