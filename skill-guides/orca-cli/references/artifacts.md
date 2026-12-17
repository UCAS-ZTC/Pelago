<!-- host-capability: artifact-publishing -->

# Artifact commands

## Local Verified Artifacts (standalone Pelago default)

For local, source-grounded evidence artifacts (works offline with zero cloud sign-in), use `bot artifact`:

```text
ORCA bot artifact extract (--file <path> | --text <str>) --instructions "<prompt>" [--title <text>] [--json]
ORCA bot artifact verify --title "<title>" (--file <path> | --text <str>) (--claims-file <path|-> | --claims-json '<json>') [--json]
ORCA bot artifact list [--json]
ORCA bot artifact show <artifact-id> --json
ORCA bot artifact remove <artifact-id> --json
```

## Cloud Artifact Sharing (`[cloud-compat only]`)

> **Cloud Compatibility only:** `ORCA artifacts share|update|unshare|list|delete` requires
> Pelago Cloud Compatibility mode (`pelagoCloudCompatEnabled`) and a cloud account sign-in.
> In standalone Pelago (the default), these cloud sharing commands are unavailable — use
> `ORCA bot artifact *` above for local artifacts instead.

The publish gate, explicit-intent rule, and denial recovery are in the guide body.

```text
ORCA artifacts share <file> --json
ORCA artifacts update <file> --json
ORCA artifacts unshare <file> --json
ORCA artifacts list [--cursor <cursor>] --json
ORCA artifacts delete <id> --json
```

- `share`, `update`, and `unshare` accept `.html`, `.htm`, `.md`, and `.markdown` files.
- `share` saves the returned edit token in the active profile and never includes it
  in CLI output. `update` and `unshare` look up that record by the resolved local file
  path, so use the same path and profile that originally shared the file.
- `list` returns one page of artifacts owned by the signed-in account. If JSON output has
  `nextCursor`, pass it back with `--cursor <cursor>`. `delete <id>` deletes an account-owned
  artifact by the id returned from `list`; it does not need the original local file or its
  edit-token record.
- Relative HTML assets are not uploaded. Share a self-contained HTML file or use absolute
  asset URLs.
- If an upload exceeds the CLI transport limit, use the browser upload page as directed
  by the error.
- For local or staging development, `--api-url <url>` overrides the artifact service;
  `ORCA_ARTIFACTS_API_URL` provides the same override for the session.
- `ORCA_CLOUD_AUTH_TOKEN` is a development-only authentication override. Never expose the token in logs or agent output.

<!-- /host-capability -->
