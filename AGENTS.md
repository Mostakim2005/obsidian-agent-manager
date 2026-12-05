# Project Operating Instructions (`AGENTS.md`)
> **Scope:** Repo-specific facts only (inherits universal workflow from global `AGENTS.md` — never duplicate it here).

## 1. Run & Recover (Quickstart for Humans & Low-Quota Models)
* **Plugin Bridge Endpoint:** Loopback REST + MCP bridge inside Obsidian Desktop on `127.0.0.1:27125`
* **Ensure Obsidian Bridge Ready:** `python "%USERPROFILE%\.agent-templates\skills\markdown-organizer\scripts\md_audit.py" ensure-obsidian --vault-name Nihon --json`
* **Run Unit Tests (When `node_modules` Present):** `cd plugin && npm run test`
* **Type Check & Build Bundle:** `cd plugin && npm run build`
* **If Broken:** Run `python scripts/validate-repo.py` (and `cd plugin && npm run test` when installed); check Section 5 traps and `docs/DECISIONS_AND_TRAPS.md` before changing code.

## 2. Repository Identity & Stack
* **Project Name:** Obsidian Agent Manager (`obsidian-agent-manager`)
* **Verification Mode:** `[GitHub-First (Remote Configured)]` — `https://github.com/Mostakim2005/obsidian-agent-manager`, authoritative runners `.github/workflows/ci.yml` and `.github/workflows/build.yml`
* **Runtime / Language:** TypeScript 5.6+, Node.js 20+ / 24+, Python 3.11+ (`scripts/deeptutor_sync.py`)
* **Framework / Host:** Obsidian Plugin API (`obsidian`), esbuild, Vitest, native Node `http` / `crypto`
* **Target OS / Build Output:** Obsidian Desktop (`plugin/main.js`, `plugin/manifest.json`) + Python/PowerShell automation sidecars (`scripts/`)
* **Shared Libraries & Local Ports:** Loopback HTTP + MCP bridge on `127.0.0.1:27125`; optional Ollama embeddings on `127.0.0.1:11434` (`embeddinggemma-2:270m`)
* **Integrates With:** `DeepTutor`, `RAG Manager`, `Anki Pentagram Bridge`, `Practice Engine`, and `cli-anything-obsidian`

## 3. Verification & Build Commands
*(GitHub Actions `.github/workflows/ci.yml` / `build.yml` are the cloud runners to keep local disk lean without bloated `node_modules`.)*
* **Static Type Check:** `cd plugin && npx tsc --noEmit`
* **Unit Tests:** `cd plugin && npm run test`
* **Build & Package:** `cd plugin && npm run build`
* **Structure & Hygiene:** `python scripts/validate-repo.py`

## 4. Repository Layout
* `plugin/src/` — Modular TypeScript source (`main.ts`, `server.ts`, `mcp.ts`, `context.ts`, `editor.ts`, `graph.ts`, `menus.ts`, `settings.ts`, `types.ts`)
* `plugin/manifest.json` — Obsidian plugin metadata (`obsidian-agent-manager`)
* `scripts/` — `deeptutor_setup.json`, `deeptutor_sync.py`, `setup_embedding_gemma.ps1`, plus `validate-repo.py` and `report-ci-failure.py`
* `docs/` — `PRODUCT.md` (Intent), `DECISIONS_AND_TRAPS.md` (Choices & Traps), `ARCHITECTURE.md` (Execution), `VISUAL_LOG.md`

## 5. Critical Trap Warnings (1-Line Pointers)
*(Full rationale and `file :: symbol` anchors live in `docs/DECISIONS_AND_TRAPS.md`.)*
* **Loopback Binding & Origin Rejection:** Never bind the HTTP server to `0.0.0.0` or allow cross-origin browser requests.
* **DeepTutor Single-Turn Owner:** Never run concurrent CLI chat turns while the DeepTutor backend server is active.
* **Undo-Stack Preservation:** Always use active `MarkdownView.editor` methods over raw disk writes when editing the currently open note.
* **Vault Path Traversal Prevention:** Always sanitize incoming paths via `normalizeSafeVaultPath` before creating files or folders.
