# Phased Implementation Plan (`docs/modules/implementation-plan.md`)
Tracks the remaining planned upgrades for `Obsidian Agent Manager`, aligned with `@contract :: pentagram-interop` (`@pc-manager/contracts/pentagram-interop.md`) and `@pc-manager/initiatives/pentagram-rag-completion.md`.

## Phase 1 — Diff Confirmation Modal *(Pending)*
Optional visual modal in Obsidian to preview proposed agent edits as a side-by-side diff before accepting or rejecting.
* **Target Files:**
  * `plugin/src/editor.ts :: applyEdit` — check confirmation setting and route interactive multi-section/high-stakes edits through the diff modal before applying `editor.replaceRange()` / `app.vault.process()`.
  * `plugin/src/settings.ts :: AgentManagerSettingTab` and `plugin/src/types.ts :: BridgeSettings` — add opt-in `confirmEditsWithDiff` toggle (`false` default so headless agent workflows remain non-blocking unless enabled).
  * `plugin/src/ui/` — add accessible `DiffConfirmModal` using `ConfirmModal` styling patterns (`plugin/styles.css`).
* **Verification Gate:**
  * `cd plugin && npm run test` + `cd plugin && npm run build`
  * Manual smoke in Obsidian Nihon vault: toggle setting on, send `obsidian_edit_note` via MCP, confirm Reject leaves note untouched and Accept preserves `Ctrl+Z` undo.

## Phase 2 — RAG Manager Pointer Sync Migration *(Pending)*
Refactor `scripts/deeptutor_sync.py` so pinned vault notes, PDFs, and converted EPUB chapters register/sync as pointer events into centralized `RAG Manager` (`127.0.0.1:27130`) instead of copying files directly into `deeptutor kb`.
* **Contract & Ecosystem Rules:**
  * Resolve `RAG Manager` URL and Obsidian vault paths dynamically from `%USERPROFILE%\.local\share\ecosystem-registry.json` (`LOCAL_ECOSYSTEM_REGISTRY`) and Bearer token from `%USERPROFILE%\.local\share\ecosystem-secrets.json` (`tokens.ragManager`) per `@contract :: discovery-and-security`.
  * Preserve `xref_id` and `source_app: obsidian` metadata without modifying human-owned Markdown bodies (`@contract :: pentagram-interop`).
* **Target Files:**
  * `scripts/deeptutor_sync.py :: discover_default_manager_url`, `:: ingest_into_deeptutor`
* **Verification Gate:**
  * `python -m py_compile scripts/deeptutor_sync.py`
  * Dry-run / mocked HTTP test verifying `POST http://127.0.0.1:27130/v1/ingest/event` payload (`xref_id`, `source_app`, `path`, Bearer header) and clean offline fallback.
