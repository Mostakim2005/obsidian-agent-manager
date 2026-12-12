# Operations Runbook & CLI Guide (`RUNBOOK.md`)
Milestone operations guide for `Obsidian Agent Manager` (`obsidian-agent-manager`, `127.0.0.1:27125`) covering bridge startup/wake, EPUB/DeepTutor sync sidecar, plugin checks, and recovery. *(Pending upgrades live in [implementation-plan.md](modules/implementation-plan.md).)*

## 1. Quickstart Commands
* **Health Check (Human):** `.\doctor.bat`
* **Health Check (JSON):** `.\doctor.bat --json`
* **Smoke Test:** `.\doctor.bat --smoke`
* **Save Diagnostic Report:** `.\doctor.bat --report`
* **Ensure Obsidian Bridge Running:** `python "%USERPROFILE%\.agent-framework\skills\ecosystem\scripts\ecosystem_common.py" ensure-obsidian --vault-name Nihon --json`
* **Run RAG Manager Pointer Sync:** `python scripts/deeptutor_sync.py --from-inbox` *(or `--file <path> --dry-run`)*

## 2. CLI & Sidecar Navigation Guide

| Command | Purpose | Key Flags | Example |
| :--- | :--- | :--- | :--- |
| `.\doctor.bat` | Check bridge port `:27125`, manifests & hygiene | `--json`, `--smoke`, `--report` | `.\doctor.bat --json` |
| `python scripts/deeptutor_sync.py` | Push pinned/file pointer events to `RAG Manager` (`--legacy-deeptutor-kb` for legacy KB) | `--from-inbox`, `--include-links`, `--file`, `--event-type`, `--dry-run`, `--fts-only`, `--json`, `--legacy-deeptutor-kb` | `python scripts/deeptutor_sync.py --from-inbox --json` |
| `cli-anything-obsidian` | Fallback CLI when MCP client cached dead pipe | `--api-key`, `--json` | `cli-anything-obsidian --json` |

## 3. Targeted Test & Smoke Matrix

| Feature / Area | Targeted Unit or Build Command | 1-Line Smoke Check |
| :--- | :--- | :--- |
| Security & path traversal checks | `cd plugin && npm run test` *(when `node_modules` installed)* | `.\doctor.bat --smoke` |
| TypeScript & esbuild bundle | `cd plugin && npm run build` | `python scripts/validate-repo.py` |
| Sync sidecar syntax & unit tests | `python -m py_compile scripts/deeptutor_sync.py && python -m unittest scripts/test_deeptutor_sync.py` | `.\doctor.bat --json` |

## 4. Diagnostics & State Locations
* **Diagnostic Report:** `.\doctor.bat --report` writes `%USERPROFILE%\Downloads\Obsidian Agent Manager - Diagnostic Report.md`.
* **Vault Bridge Discovery:** `%USERPROFILE%\.obsidian-agent-manager\vaults.json` (never stores secret Bearer tokens).
* **Registry & Secrets (Outside Git):** `%USERPROFILE%\.local\share\ecosystem-registry.json`, `%USERPROFILE%\.local\share\ecosystem-secrets.json`.

## 5. Common Failures & Exact Fixes

| Symptom / Error | Likely Cause | Exact Fix |
| :--- | :--- | :--- |
| `127.0.0.1:27125` offline | Obsidian Desktop is closed or plugin disabled | Run `ecosystem_common.py ensure-obsidian --vault-name Nihon --json` |
| `403 Forbidden` on `/context` or `/mcp` | Request carried browser `Origin` or invalid `Host` header | Strip `Origin` and send `Host: 127.0.0.1:27125` + `Authorization: Bearer <token>` |
| Cached MCP connection fails after Obsidian restart | Session MCP client kept stale socket | Continue via `cli-anything-obsidian` or loopback HTTP (`127.0.0.1:27125`) |
| `Ctrl+Z` undo lost after note edit | Note written directly to disk instead of CodeMirror | Route active-note edits through `plugin/src/editor.ts :: applyEdit` (`MarkdownView.editor`) |
