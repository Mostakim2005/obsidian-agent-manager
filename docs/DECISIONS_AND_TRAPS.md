# Architectural Decisions, Pivots & Landmines (`DECISIONS_AND_TRAPS.md`)
Records why key architectural choices were made, what approaches were rejected, and non-obvious engineering landmines that must never be broken.

## 1. Architectural Decisions & Pivot History

### Single Shared Embedding Model
Standardized on Google's `embeddinggemma-2` in Ollama for both DeepTutor and local note RAG rather than running separate models inside Obsidian plugins.
* **Decision Maker:** Human
* **Rejected:** Embedding models bundled inside Obsidian plugins or running separate models per tool, which consumed excessive RAM (>2 GB) and saturated CPU threads during indexing.
* **Chosen:** Centralize on Ollama's OpenAI-compatible `/v1/embeddings` endpoint (`127.0.0.1:11434`), throttled to 4 CPU threads (`OLLAMA_NUM_THREAD=4`) and 5-minute memory unloading (`OLLAMA_KEEP_ALIVE=5m`).

```mermaid
flowchart LR
    classDef failedNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff
    classDef activeNode fill:#15803d,stroke:#14532d,color:#ffffff

    subgraph Failed["Old Approach (Rejected)"]
        A1[Separate Vector Models in Obsidian & DeepTutor]:::failedNode -->|high RAM & CPU saturation| A2[Desktop Freezes & OOM Errors]:::failedNode
    end

    subgraph Active["Current Approach (Active)"]
        B1[Single Ollama Service on 127.0.0.1:11434]:::activeNode -->|embeddinggemma-2 + OLLAMA_NUM_THREAD=4| B2[Smooth Multi-App RAG with <200 MB RAM]:::activeNode
    end

    subgraph Legend["Legend (Color Guide)"]
        L1[Red = Rejected Multi-Model Architecture]:::failedNode
        L2[Green = Active Shared Model Architecture]:::activeNode
    end
```

* **Code Anchors:**
  * `scripts/setup_embedding_gemma.ps1`
  * `scripts/deeptutor_sync.py :: ingest_into_deeptutor`

### Cloud First GitHub Actions Compilation
Compile production bundles in GitHub Actions CI rather than requiring large local `node_modules` on the workstation.
* **Decision Maker:** Human
* **Rejected:** Forcing full local `npm install` and local compilation before every commit.
* **Chosen:** Run compilation, type-checking, and release packaging in `.github/workflows/ci.yml` and `.github/workflows/build.yml` on push so the local repository stays lean.

### Absorb Local REST API Into Agent Manager
Absorbed Local REST API routes and MCP tools into zero-dependency `plugin/src/rest-compat.ts` and switched `onload()` to non-blocking async startup, retiring the 4.36 MB `obsidian-local-rest-api` plugin.
* **Decision Maker:** Human
* **Code Anchors:**
  * `plugin/src/rest-compat.ts :: listVaultDirectory`
  * `plugin/src/server.ts :: BridgeServer.handleRequest`
  * `plugin/src/mcp.ts :: MCP_TOOLS`
  * `plugin/src/main.ts :: AgentManagerPlugin.onload`

### Fold Visual Log Into Architecture
Folded standalone `docs/VISUAL_LOG.md` flowcharts into `docs/ARCHITECTURE.md` so visual system maps stay next to the subsystems they describe and match the Agents Framework 3-core-doc + `docs/modules/` standard.
* **Decision Maker:** Human *(2026-12-05 doc refactor)*
* **Rejected:** Maintaining a separate `docs/VISUAL_LOG.md` that drifted away from `ARCHITECTURE.md`.
* **Chosen:** Keep subsystem Mermaid diagrams directly inside `docs/ARCHITECTURE.md`.

### RAG Manager Pointer Sync Over KB Duplication
Migrated `scripts/deeptutor_sync.py` to push zero-duplication `POST /v1/ingest/event` pointer events (with `xref_id` and `source_app: "obsidian"`) to centralized `RAG Manager` (`127.0.0.1:27130`) instead of copying files into `deeptutor kb`, while keeping `--legacy-deeptutor-kb` opt-in for backward compatibility.
* **Decision Maker:** Human *(Wave 1 pentagram-rag-completion)*
* **Rejected:** Copying vault notes and `.epub` chapters into per-app DeepTutor KB directories by default, which duplicated storage and drifted from canonical Obsidian edits.
* **Chosen:** Resolve `RAG Manager` URL, Obsidian vault path, and Bearer tokens dynamically from `ecosystem-registry.json` (`LOCAL_ECOSYSTEM_REGISTRY`) and `ecosystem-secrets.json` (`LOCAL_ECOSYSTEM_SECRETS`), push pointer events, and fail gracefully when `RAG Manager` is offline.
* **Code Anchors:**
  * `scripts/deeptutor_sync.py :: discover_rag_manager`
  * `scripts/deeptutor_sync.py :: push_pointer_events`
  * `scripts/deeptutor_sync.py :: ingest_into_rag_manager`

### Opt-In Diff Confirmation Guardrail
Added `confirmEditsWithDiff` (`false` default) and `DiffConfirmModal` so interactive users can review line-by-line diffs before REST/MCP edits mutate notes without blocking headless automated workflows.
* **Decision Maker:** Human *(Wave 1 implementation)*
* **Rejected:** Always blocking every `/edit` or MCP edit with a modal dialog, which breaks unattended agent harnesses.
* **Chosen:** Default `confirmEditsWithDiff: false`; when toggled on in settings, `applyEdit` and `writeVaultFile` show `DiffConfirmModal`, throwing `EditCancelledError` (HTTP `409`) on Reject without mutating and preserving `Ctrl+Z` undo on Accept.
* **Code Anchors:**
  * `plugin/src/types.ts :: DEFAULT_SETTINGS`
  * `plugin/src/ui/diff-confirm-modal.ts :: DiffConfirmModal`
  * `plugin/src/editor.ts :: EditCancelledError`

## 2. Do-Not-Touch Engineering Landmines (Traps)

### Loopback Binding And Origin Rejection
The server must strictly listen on `127.0.0.1` and reject any request with an `Origin` header with HTTP 403.
* **Strict Rule:** **NEVER** bind `BridgeServer` to `0.0.0.0` or allow requests with browser `Origin` headers to bypass the 403 guard.
* **Why This Trap Exists:** Malicious websites in the browser can perform DNS rebinding or CSRF attacks against `localhost`; open origins would let any web tab read private vault notes and execute file edits.
* **Protected Code Anchors:**
  * `plugin/src/server.ts :: BridgeServer.handleRequest`
  * `plugin/src/security.ts :: isAllowedHost`

### DeepTutor Single Turn Owner
Never run interactive CLI chat turns (`deeptutor run chat`) against the same `DEEPTUTOR_HOME` while the backend server (`127.0.0.1:8001`) is running.
* **Strict Rule:** **NEVER** trigger concurrent CLI chat sessions while the background DeepTutor API server owns the active session.
* **Why This Trap Exists:** DeepTutor maintains internal state and SQLite locks per `DEEPTUTOR_HOME`. Simultaneous interactive CLI turns corrupt active session state; live sessions must use DeepTutor's HTTP API (`:8001`).
* **Protected Code Anchors:**
  * `scripts/deeptutor_sync.py :: ingest_into_deeptutor`

### Undo Stack Preservation
When editing the active note, always mutate through the active `MarkdownView.editor` rather than writing directly to disk.
* **Strict Rule:** **NEVER** overwrite an active note using raw file system writes (`app.vault.adapter.write` or Node `fs`) when an open editor instance exists.
* **Why This Trap Exists:** Obsidian tracks undo history in memory via CodeMirror transactions; disk overwrites wipe the user's `Ctrl+Z` stack and race with Obsidian's auto-save buffer.
* **Protected Code Anchors:**
  * `plugin/src/editor.ts :: applyEdit`

### Vault Path Traversal Prevention
All note paths received from REST endpoints or MCP arguments must pass through `normalizeSafeVaultPath` before touching the vault.
* **Strict Rule:** **NEVER** accept unvalidated file paths containing `..` or leading slashes when creating or writing notes.
* **Why This Trap Exists:** Unchecked path parameters allow traversal outside the vault boundary (`../../.ssh`), risking arbitrary file overwrites on the host OS.
* **Protected Code Anchors:**
  * `plugin/src/security.ts :: normalizeSafeVaultPath`
  * `plugin/src/editor.ts :: createNote`
