# Phased Implementation Plan (`docs/modules/implementation-plan.md`)
Tracks Wave 1 upgrades for `Obsidian Agent Manager`, aligned with `@contract :: pentagram-interop` (`@pc-manager/contracts/pentagram-interop.md`) and `@pc-manager/initiatives/pentagram-rag-completion.md`.

## Phase 1 — Diff Confirmation Modal *(Implemented)*
Optional visual modal in Obsidian to preview proposed agent edits as a line-by-line diff before accepting or rejecting.
* **Implemented Components:**
  * `plugin/src/diff.ts :: computeLineDiff`, `:: collapseDiffContext`, `:: previewFrontmatterPatch` — pure LCS line-diff and frontmatter diff preview helpers.
  * `plugin/src/ui/diff-confirm-modal.ts :: DiffConfirmModal`, `:: confirmDiffWithModal` — accessible diff preview modal using `ConfirmModal` styling (`plugin/styles.css`), `+`/`-` non-color cues, keyboard navigation (`Esc`/Reject returns `false`, `Mod+Enter`/Accept returns `true`), and `role="region"` diff scrolling.
  * `plugin/src/types.ts :: BridgeSettings` & `plugin/src/settings.ts :: AgentManagerSettingTab` — opt-in `confirmEditsWithDiff` toggle (`false` default so headless agent workflows remain non-blocking unless enabled).
  * `plugin/src/editor.ts :: applyEdit`, `:: createNote`, `:: EditCancelledError` + `plugin/src/rest-compat.ts :: writeVaultFile`, `:: patchVaultNote` + `plugin/src/server.ts :: BridgeServer.handleRequest` + `plugin/src/mcp.ts :: handleMcpRequest` — gates REST/MCP note edits when `confirmEditsWithDiff` is `true`, returns HTTP `409` (`cancelled: true`) on Reject without mutating, and preserves `Ctrl+Z` undo on Accept for active `MarkdownView.editor` instances.
  * `plugin/src/rest-compat.ts :: patchVaultNote` & `plugin/src/formats.ts :: computeHeadingPatch`, `:: computeBlockPatch`, `:: validateBaseYaml` — respects `operation` (`append`, `prepend`, `replace`), resolves `^block-id` targets cleanly (throwing `Block ID not found` instead of appending to EOF), and validates `.base` YAML in `plugin/src/formats-obsidian.ts :: manageBase`.
* **Verification Gate:**
  * `cd plugin && npm run test` (`plugin/src/__tests__/formats.test.ts` + `plugin/src/__tests__/patch-and-diff.test.ts`)
  * `cd plugin && npm run build` (`tsc -noEmit && node esbuild.config.mjs production`)
  * Manual smoke in Obsidian Nihon vault: toggle setting on, send `obsidian_edit_note` via MCP, confirm Reject leaves note untouched and Accept preserves `Ctrl+Z` undo.

## Phase 2 — RAG Manager Pointer Sync Migration *(Implemented)*
Refactored `scripts/deeptutor_sync.py` so pinned vault notes, PDFs, EPUBs, and direct `--file` targets push pointer events into centralized `RAG Manager` (`127.0.0.1:27130`) instead of copying files directly into `deeptutor kb` (preserving `--legacy-deeptutor-kb` as an explicit opt-in).
* **Implemented Components:**
  * `scripts/deeptutor_sync.py :: discover_default_manager_url`, `:: discover_manager_token`, `:: discover_rag_manager`, `:: discover_obsidian_vault_path` — resolves `RAG Manager` URL, Obsidian vault paths, and Bearer tokens dynamically from `%USERPROFILE%\.local\share\ecosystem-registry.json` (`LOCAL_ECOSYSTEM_REGISTRY`) and `%USERPROFILE%\.local\share\ecosystem-secrets.json` (`LOCAL_ECOSYSTEM_SECRETS`) with `vaults.json` fallback per `@contract :: discovery-and-security`.
  * `scripts/deeptutor_sync.py :: extract_xref_id`, `:: push_pointer_events`, `:: ingest_into_rag_manager` — reads `xref_id` frontmatter without modifying human-owned Markdown bodies (`@contract :: pentagram-interop`) and sends `POST {rag_url}/v1/ingest/event` (`source_app: "obsidian"`, `file_path`, `event_type`, optional `xref_id`, Bearer auth), failing gracefully when `RAG Manager` is offline.
* **Verification Gate:**
  * `python -m py_compile scripts/deeptutor_sync.py`
  * `python -m unittest scripts/test_deeptutor_sync.py` (mocked HTTP verifying `POST http://127.0.0.1:27130/v1/ingest/event` payload, Bearer header, registry/secrets discovery, and clean offline fallback).
