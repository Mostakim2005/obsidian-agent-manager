# Project Operating Instructions (`AGENTS.md`)
> **Scope:** Repo-specific facts only (inherits universal workflow from global `AGENTS.md` — never duplicate it here).

## 1. Run & Recover (Quickstart for Humans & Low-Quota Models)
* **Health & Diagnostics:** `.\doctor.bat` (or `.\doctor.bat --json`, `.\doctor.bat --smoke`)
* **Full Runbook & CLI Guide:** `docs/RUNBOOK.md`
* **Plugin Bridge Endpoint:** Loopback REST + MCP bridge inside Obsidian Desktop on `127.0.0.1:27125`
* **Ensure Obsidian Bridge Ready:** `python "%USERPROFILE%\.agent-framework\skills\ecosystem\scripts\ecosystem_common.py" ensure-obsidian --vault-name Nihon --json`
* **Run Unit Tests (When `node_modules` Present):** `cd plugin && npm run test`
* **Type Check & Build Bundle:** `cd plugin && npm run build`
* **If Broken:** Run `python scripts/validate-repo.py` (and `cd plugin && npm run test` when installed); check Section 5 traps and `docs/DECISIONS_AND_TRAPS.md` before changing code.
* **Doc Impact Check:** `python "%USERPROFILE%\.agent-framework\skills\repo-sync\scripts\doc_graph.py" impact --git-diff .`

## 2. Repository Identity & Stack
* **Project Name:** Obsidian Agent Manager (`obsidian-agent-manager`)
* **Verification Mode:** `[GitHub-First (Remote Configured)]` — `https://github.com/Mostakim2005/obsidian-agent-manager`, authoritative runners `.github/workflows/ci.yml` and `.github/workflows/build.yml`
* **Runtime / Language:** TypeScript 5.6+, Node.js 20+ / 24+, Python 3.11+ (`scripts/deeptutor_sync.py`)
* **Framework / Host:** Obsidian Plugin API (`obsidian`), esbuild, Vitest, native Node `http` / `crypto`
* **Target OS / Build Output:** Obsidian Desktop (`plugin/main.js`, `plugin/manifest.json`) + Python/PowerShell automation sidecars (`scripts/`)
* **Shared Libraries & Local Ports:** Loopback HTTP + MCP bridge on `127.0.0.1:27125`; optional Ollama embeddings on `127.0.0.1:11434` (`embeddinggemma-2:270m`)
* **Integrates With:** `DeepTutor`, `RAG Manager` (`:27130`), `Anki Pentagram Bridge` (`:8766`), `Practice Engine`, `GaussBoard`, `Mermaid Manager`, `cli-anything-obsidian`, `@contract :: pentagram-interop` (`@pc-manager/contracts/pentagram-interop.md`)

## 3. Verification & Build Commands
*(GitHub Actions `.github/workflows/ci.yml` / `build.yml` are the cloud runners to keep local disk lean without bloated `node_modules`.)*
* **Static Type Check:** `cd plugin && npx tsc --noEmit`
* **Unit Tests:** `cd plugin && npm run test`
* **Build & Package:** `cd plugin && npm run build`
* **Structure & Hygiene:** `python scripts/validate-repo.py`

## 4. Repository Layout
* `plugin/src/` — Modular TypeScript source (`main.ts`, `server.ts`, `mcp.ts`, `context.ts`, `editor.ts`, `diff.ts`, `formats.ts`, `formats-obsidian.ts`, `rest-compat.ts`, `graph.ts`, `menus.ts`, `settings.ts`, `types.ts`, `ui/`)
* `plugin/manifest.json` — Obsidian plugin metadata (`obsidian-agent-manager`)
* `scripts/` — `doctor.py`, `deeptutor_setup.json`, `deeptutor_sync.py`, `test_deeptutor_sync.py`, `setup_embedding_gemma.ps1`, plus `validate-repo.py` and `report-ci-failure.py`
* `docs/` — `PRODUCT.md` (Intent), `DECISIONS_AND_TRAPS.md` (Choices & Traps), `ARCHITECTURE.md` (Execution & Visual Flows), `RUNBOOK.md` (Ops/CLI), and `modules/implementation-plan.md` (Pending Roadmap)

## 5. Critical Trap Warnings (1-Line Pointers)
*(Full rationale and `file :: symbol` anchors live in `docs/DECISIONS_AND_TRAPS.md`.)*
* **Loopback Binding & Origin Rejection:** Never bind the HTTP server to `0.0.0.0` or allow cross-origin browser requests.
* **DeepTutor Single-Turn Owner:** Never run concurrent CLI chat turns while the DeepTutor backend server is active.
* **Undo-Stack Preservation:** Always use active `MarkdownView.editor` methods over raw disk writes when editing the currently open note.
* **Vault Path Traversal Prevention:** Always sanitize incoming paths via `normalizeSafeVaultPath` before creating files or folders.

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **obsidian-agent-manager** (464 symbols, 1044 relationships, 36 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact before editing.** Use `impact({target: "symbolName", direction: "upstream"})` or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .`; report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "main"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "main" --repo .`.
- MUST warn on HIGH/CRITICAL `risk` pre-edit; never use `riskSharedAxes` to waive a HIGH/CRITICAL `risk` warning. Compare File/symbol: MCP File omits axes; Graph-RAG expands File.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- **MUST use `query({search_query: "concept"})` for concepts/flows, `context({name: "symbolName"})` for a named symbol, or `impact` for blast radius, on read-only callers, dependencies, imports, or execution flow.** Graph first; text search only for empty/`UNKNOWN`/literals.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/obsidian-agent-manager/context` | Codebase overview, check index freshness |
| `gitnexus://repo/obsidian-agent-manager/clusters` | All functional areas |
| `gitnexus://repo/obsidian-agent-manager/processes` | All execution flows |
| `gitnexus://repo/obsidian-agent-manager/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
