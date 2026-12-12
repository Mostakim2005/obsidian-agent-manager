# Product Intent & Feature Map (`PRODUCT.md`)
The permanent source of truth for what Obsidian Agent Manager does and how it behaves across external agent harnesses, RAG Manager, and DeepTutor. *(Pending work and verification steps live in [implementation-plan.md](modules/implementation-plan.md).)*

## 1. Core Vision & User Experience Intent
* **What This App Does (Plain English):** Obsidian Agent Manager is a zero-binary-bloat Obsidian plugin and sidecar system that turns an Obsidian vault into a live, controllable context provider for external AI agent harnesses (Google Antigravity, Claude Code, Gemini CLI, Cursor, Codex) and connects it to local hybrid RAG with `RAG Manager`, `DeepTutor`, and `Ollama`.
* **How It Must Feel to Use:** Lightweight, instantaneous, and invisible to system resources. It runs on loopback `127.0.0.1`, consumes less than 100 KB in Obsidian without embedded binaries, keeps RAM low (<200 MB), throttles local embeddings to 4 CPU threads so the PC never lags, and preserves Obsidian editor undo (`Ctrl+Z`) completely.

## 2. Active Features (Do Not Break)

### Localhost Bridge Server
Secure loopback HTTP server on `127.0.0.1:27125` exposing live vault context, note reading, and graph inspection with Bearer token authentication and CSRF origin blocking.
* **User Intention (Non-Negotiable):** Allow external agents to query workspace status without exposing the user to DNS rebinding or unauthorized local network access.
* **Visual / UI Behavior:** Configured via plugin settings tab; runs silently in the background on Obsidian launch.
* **Verified By:** `cd plugin && npm run test` (`plugin/src/__tests__/security.test.ts :: isAllowedHost`)
* **Code Anchors:**
  * `plugin/src/server.ts :: BridgeServer.handleRequest`
  * `plugin/src/main.ts :: AgentManagerPlugin`

### Live Workspace Context
Live snapshot of the user's active file, open editor tabs, cursor position, heading hierarchy, highlighted text, and global search query.
* **User Intention (Non-Negotiable):** Agents must know exactly what note the user is reading or editing, what heading they are under, and what text they selected in real time.
* **Visual / UI Behavior:** Reflected whenever the agent queries `GET /context` or calls the `obsidian_get_context` MCP tool.
* **Verified By:** `plugin/src/context.ts :: getWorkspaceSnapshot`
* **Code Anchors:**
  * `plugin/src/context.ts :: getWorkspaceSnapshot`
  * `plugin/src/context.ts :: getActiveHeading`
  * `plugin/src/context.ts :: getOpenTabs`

### Graph And Attachment Traversal
Resolves outgoing wikilinks, incoming backlinks, and embedded attachments (images, PDFs, EPUBs) to absolute disk paths for multimodal AI harnesses.
* **User Intention (Non-Negotiable):** External multimodal agents must be able to read referenced PDFs and images directly from disk without manual copying.
* **Visual / UI Behavior:** Queried via `GET /note/graph` or `GET /context/attachments`.
* **Verified By:** `plugin/src/graph.ts :: getNoteGraph`
* **Code Anchors:**
  * `plugin/src/graph.ts :: getNoteGraph`
  * `plugin/src/graph.ts :: getActiveAttachments`

### Undo Safe Editing
Applies edits to the active note via CodeMirror editor transactions so `Ctrl+Z` undo is preserved, falling back to atomic file writes for inactive notes.
* **User Intention (Non-Negotiable):** Edits suggested or applied by an AI agent must never corrupt notes or break the user's standard Obsidian undo history.
* **Visual / UI Behavior:** Modifies note content in place with immediate visual feedback in the active editor.
* **Verified By:** `plugin/src/editor.ts :: applyEdit`
* **Code Anchors:**
  * `plugin/src/editor.ts :: applyEdit`

### Built In Streamable MCP Server And Local REST Compatibility
Built-in JSON-RPC 2.0 Streamable HTTP Model Context Protocol endpoint on `POST /mcp` exposing 23 tools plus a zero-dependency drop-in Local REST API compatibility layer (`GET /`, `/vault/*`, `/active/*`, `/open/*`, `/commands/*`, `/tags/`, `/search/simple/`, `/search/`) replacing the 4.36 MB `obsidian-local-rest-api` plugin.
* **User Intention (Non-Negotiable):** Maintain a single ultra-fast (<20 ms startup, <55 KB bundle) localhost REST + MCP bridge for external CLIs (`cli-anything-obsidian`), RAG Manager, DeepTutor, GaussBoard, and Mermaid Manager, with one-click "Copy MCP Config" in settings.
* **Visual / UI Behavior:** Settings tab provides a "Copy MCP Config" button that copies ready-to-paste JSON.
* **Verified By:** `cd plugin && npm run build` (`plugin/src/mcp.ts :: handleMcpRequest`)
* **Code Anchors:**
  * `plugin/src/rest-compat.ts :: listVaultDirectory`
  * `plugin/src/rest-compat.ts :: readVaultNotePayload`
  * `plugin/src/rest-compat.ts :: writeVaultFile`
  * `plugin/src/rest-compat.ts :: patchVaultNote`
  * `plugin/src/mcp.ts :: handleMcpRequest`
  * `plugin/src/settings.ts :: AgentManagerSettingTab`

### Standalone Canvas, Bases, Tasks, Properties, Template, And URL Clip Parity
Standalone MCP tools (`obsidian_manage_canvas`, `obsidian_manage_base`, `obsidian_query_tasks`, `obsidian_toggle_task`, `obsidian_manage_properties`, `obsidian_apply_template`, `obsidian_clip_url`) plus `newTab` opening support—alongside the archived reference specs under `docs/obsidian-skills-archive/`—so external harnesses can manage `.canvas` whiteboards, `.base` database views, Markdown task checklists, YAML frontmatter properties, templated notes, and web-page Markdown clipping without depending on the official Obsidian plugin or external CLIs.
* **User Intention (Non-Negotiable):** Keep Obsidian Agent Manager 100% self-sufficient for all Pentagram vault operations while preserving `Ctrl+Z` undo history on active task toggles and validating `.canvas` JSON, clip URLs (blocking private/loopback hosts), and vault paths.
* **Visual / UI Behavior:** `.canvas` and `.base` files are validated, written safely inside the vault, and can be opened directly in tabs via `obsidian_open_note`.
* **Verified By:** `cd plugin && npm run test` (`plugin/src/__tests__/formats.test.ts`)
* **Code Anchors:**
  * `plugin/src/formats.ts :: ensureExtensionPath`
  * `plugin/src/formats.ts :: normalizeCanvasJson`
  * `plugin/src/formats.ts :: extractTasksFromMarkdown`
  * `plugin/src/formats.ts :: toggleTaskLineContent`
  * `plugin/src/formats.ts :: renderTemplateContent`
  * `plugin/src/formats.ts :: htmlToMarkdownSimple`
  * `plugin/src/formats.ts :: validateClipUrl`
  * `plugin/src/formats-obsidian.ts :: manageCanvas`
  * `plugin/src/formats-obsidian.ts :: manageBase`
  * `plugin/src/formats-obsidian.ts :: queryVaultTasks`
  * `plugin/src/formats-obsidian.ts :: toggleVaultTask`
  * `plugin/src/formats-obsidian.ts :: manageProperties`
  * `plugin/src/formats-obsidian.ts :: applyNoteTemplate`
  * `plugin/src/formats-obsidian.ts :: clipUrlToNote`

### Safe Note Creation And Security Hardening
Safely creates new Markdown notes (`/note/create` and `obsidian_create_note`) with automatic parent directory creation, path traversal defense, and host header validation.
* **User Intention (Non-Negotiable):** Enable external agents to create new notes while strictly preventing directory traversal outside the vault and DNS-rebinding via host header spoofing.
* **Visual / UI Behavior:** Live status bar element displays active port and pinned item count; command palette commands allow hotkey-based pinning.
* **Verified By:** `cd plugin && npm run test` (`plugin/src/__tests__/security.test.ts :: normalizeSafeVaultPath`)
* **Code Anchors:**
  * `plugin/src/editor.ts :: createNote`
  * `plugin/src/security.ts :: constantTimeEquals`
  * `plugin/src/security.ts :: isAllowedHost`
  * `plugin/src/security.ts :: normalizeSafeVaultPath`

### Pinned Inbox And Context Menus
Right-click context menus in the editor and file explorer to explicitly push selected text, notes, or attachments into a 25-item ring buffer inbox.
* **User Intention (Non-Negotiable):** Give the user a quick physical gesture inside Obsidian to flag specific text or files for AI attention.
* **Visual / UI Behavior:** "Send selection to Agent Manager" in editor context menu; "Pin file/attachment to Agent Manager" in file explorer.
* **Verified By:** `plugin/src/menus.ts :: PinnedInbox`
* **Code Anchors:**
  * `plugin/src/menus.ts :: PinnedInbox`
  * `plugin/src/menus.ts :: attachEditorMenu`
  * `plugin/src/menus.ts :: attachFileMenu`

### UI UX Parity And Accessibility
Bot ribbon launcher, `BridgeInspectorModal`, `ConfirmModal` guardrail, live Status Bar monitor, and dedicated zero-hex `plugin/styles.css` with focus-visible and reduced-motion rules.
* **User Intention (Non-Negotiable):** Provide an intuitive GUI inspector for external agent localhost bridges, safe confirmation before destructive inbox/connection actions, and real-time status bar telemetry.
* **Visual / UI Behavior:** Ribbon bot icon and status bar open `BridgeInspectorModal`; clearing inbox prompts via `ConfirmModal`.
* **Verified By:** `cd plugin && npm run build` (`plugin/src/ui/inspector-modal.ts :: BridgeInspectorModal`)
* **Code Anchors:**
  * `plugin/src/ui/inspector-modal.ts :: BridgeInspectorModal`
  * `plugin/src/ui/confirm-modal.ts :: ConfirmModal`
  * `plugin/src/main.ts :: AgentManagerPlugin.onload`

### DeepTutor And EPUB Sync
Python automation script that reads the agent inbox, converts `.epub` books into chaptered Markdown, and ingests notes and attachments into DeepTutor knowledge bases using shared Ollama `embeddinggemma-2`.
* **User Intention (Non-Negotiable):** Seamless book and research paper ingestion into local hybrid RAG without freezing the workstation or duplicating embedding models in RAM.
* **Visual / UI Behavior:** Command-line CLI `python scripts/deeptutor_sync.py --kb <kb-name>`.
* **Verified By:** `python -m py_compile scripts/deeptutor_sync.py`
* **Code Anchors:**
  * `scripts/deeptutor_sync.py :: fetch_bridge_paths`
  * `scripts/deeptutor_sync.py :: convert_epub_to_markdown`
  * `scripts/deeptutor_sync.py :: ingest_into_deeptutor`

## 3. Planned Features & Wishlist
*(Execution phases and verification checklist live in [implementation-plan.md](modules/implementation-plan.md).)*

### Diff Confirmation Modal
Optional visual modal in Obsidian to preview proposed agent edits as a side-by-side diff before accepting or rejecting.
* **User Intention:** Allow human-in-the-loop inspection of multi-section edits for high-stakes research notes.

### RAG Manager Pointer Sync Migration
Refactor `scripts/deeptutor_sync.py` to push/link workspace pins into centralized `RAG Manager` (`127.0.0.1:27130`) via `ecosystem-registry.json` and `ecosystem-secrets.json` instead of duplicating files into `deeptutor kb`, aligned with `@contract :: pentagram-interop` and `@pc-manager/initiatives/pentagram-rag-completion.md`.
* **User Intention:** Keep `RAG Manager` as the single zero-duplication index across the Pentagram while preserving Obsidian's canonical note ownership.
