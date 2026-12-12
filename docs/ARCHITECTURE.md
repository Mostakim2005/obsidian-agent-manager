# System Architecture (`ARCHITECTURE.md`)
Architectural overview of Obsidian Agent Manager, illustrating how external agent harnesses, local embeddings, RAG Manager, DeepTutor, and Obsidian's workspace state communicate safely. *(See [implementation-plan.md](modules/implementation-plan.md) for upcoming enhancements.)*

## 1. High-Level System Overview
* **Plain-English Overview:** External AI harnesses (Google Antigravity, Claude Code, Cursor, Gemini CLI) connect to Obsidian through an in-process loopback HTTP REST + Streamable HTTP MCP server (`127.0.0.1:27125`). When the user interacts with notes or right-clicks attachments, the plugin captures live editor state and resolves disk paths, while `RAG Manager` (`:27130`), `DeepTutor` (`:8001`), and `Ollama` (`:11434`) share local hybrid retrieval and embeddings.

```mermaid
flowchart TB
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef serviceNode fill:#6b21a8,stroke:#581c87,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    Harness([External AI Harness: Antigravity / Claude Code / Cursor]):::startNode -->|HTTP REST or MCP JSON-RPC| Server[Obsidian Agent Manager Server on 127.0.0.1:27125]:::processNode
    Server -->|inspects active note & selection| Workspace[Obsidian Workspace & Metadata Cache]:::processNode
    Workspace -->|resolves attachment disk paths| Vault[(Obsidian Vault on SSD)]:::outputNode

    User([User in Obsidian UI]):::startNode -->|Right-click: Send to Agent Manager| Menus[Pinned Inbox Ring Buffer]:::processNode
    Menus -->|reads inbox queue| Server

    Sidecar[Sync Sidecar: scripts/deeptutor_sync.py]:::processNode -->|fetches context & attachments| Server
    Sidecar -->|POST /v1/ingest/event pointer| DT[RAG Manager :27130 / Legacy DeepTutor]:::serviceNode
    DT -->|computes embeddings| Ollama[Ollama on 127.0.0.1:11434]:::serviceNode

    Server -.->|Origin header check: blocks CSRF| SecurityGuard[403 Forbidden Guard]:::trapNode

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Starting User Action / External AI Agent]):::startNode
        L2[Teal = Core Processing / Obsidian Plugin]:::processNode
        L3[(Green = Local Vault Files / Stored Notes)]:::outputNode
        L4[Purple = Shared Local Service: Ollama, RAG Manager & DeepTutor]:::serviceNode
        L5[Red = Security Guard: Rejection & Fallback]:::trapNode
    end
```

## 2. Tech Stack & Why We Chose It

| Layer | Tool / Library | Plain-English Reason Why |
| :--- | :--- | :--- |
| **Plugin Host** | Obsidian Plugin API (`obsidian`) | Direct access to active leaf views, CodeMirror editor instances, and metadata cache. |
| **Bundler** | `esbuild` | Sub-second builds producing a clean, single-file CommonJS `main.js` (<100 KB) with zero bundled binaries. |
| **Protocol** | Model Context Protocol (MCP) Streamable HTTP + Local REST | Allows Antigravity, Claude Code, Cursor, and `cli-anything-obsidian` to call tools natively over JSON-RPC 2.0 and REST without extra Node processes. |
| **Embeddings** | Ollama (`embeddinggemma-2:270m`) | Compact 768-dimensional model running on CPU (`OLLAMA_NUM_THREAD`) sharing memory across Pentagram apps. |
| **EPUB Pipeline** | `ebooklib` + `beautifulsoup4` | Parses `.epub` archives into structured chaptered Markdown with clean headings before ingestion. |

## 3. Core Subsystems & Feature Flows

### Agent Context And Inspection Flow
Captures live workspace context, cursor position, active heading, open tabs, and resolved attachment paths for external agents.
* **Plain-English Walkthrough:** When an agent queries `/context` or calls `obsidian_get_context`, the plugin validates Bearer auth and rejects browser `Origin` headers (`403`), inspects the active editor leaf, gathers open tabs, and resolves linked attachments (images, PDFs, EPUBs) to absolute disk paths.

```mermaid
flowchart TD
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    Start([AI Harness sends GET /context or obsidian_get_context]):::startNode --> AuthCheck{Bearer Token Valid?}:::processNode
    AuthCheck -->|No| Rejection[Return 401 Unauthorized]:::trapNode
    AuthCheck -->|Yes| OriginCheck{Has Origin Header?}:::processNode
    OriginCheck -->|Yes| Forbidden[Return 403 Forbidden - CSRF Guard]:::trapNode
    OriginCheck -->|No| Snapshot[Gather Workspace Snapshot]:::processNode

    Snapshot --> Leaves[Iterate Workspace Leaves for Open Tabs]:::processNode
    Snapshot --> Editor[Inspect Active MarkdownView: Cursor, Heading, Selection]:::processNode
    Snapshot --> Attachments[Resolve Linked Attachments to Absolute Disk Paths]:::processNode

    Leaves --> Assemble[Assemble Snapshot JSON Payload]:::processNode
    Editor --> Assemble
    Attachments --> Assemble

    Assemble --> Done([Return Complete Live Context to Agent]):::outputNode

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Starting Request / Entry Point]):::startNode
        L2[Teal = Processing & Extraction Step]:::processNode
        L3([Green = Successful Final Output]):::outputNode
        L4[Red = Security Guard & Rejection]:::trapNode
    end
```

* **Code Anchors:**
  * `plugin/src/server.ts :: BridgeServer.handleRequest`
  * `plugin/src/context.ts :: getWorkspaceSnapshot`
  * `plugin/src/context.ts :: getActiveHeading`
  * `plugin/src/graph.ts :: getActiveAttachments`

### Undo Safe Editor Transactions And Diff Confirmation
Applies note updates via active CodeMirror transactions when editing the active note, ensuring the user's `Ctrl+Z` history remains intact, and optionally gates REST/MCP mutations with `DiffConfirmModal` when `confirmEditsWithDiff` is enabled.
* **Plain-English Walkthrough:** When an agent requests `/edit`, `/note/create` (`overwrite`), `PUT`/`PATCH` REST routes, or MCP edit/patch tools, `applyEdit` (and `writeVaultFile`) checks `confirmEditsWithDiff`. When enabled, `DiffConfirmModal` renders a line-by-line before/after diff (`computeLineDiff`); Reject aborts with `EditCancelledError` (HTTP `409`) before any mutation, while Accept applies the change via `editor.replaceRange()` / `editor.replaceSelection()` on active views (preserving `Ctrl+Z`) or `app.vault.process()` in the background. `patchVaultNote` resolves heading sections (`computeHeadingPatch`) and `^block-id` targets (`computeBlockPatch`) for `append`, `prepend`, and `replace` operations.

```mermaid
flowchart LR
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    In([Edit or Patch Request]):::startNode --> Gate{confirmEditsWithDiff enabled?}:::processNode
    Gate -->|Yes| Modal[Open DiffConfirmModal]:::processNode
    Modal -->|Reject or Esc| Abort([HTTP 409 / EditCancelledError]):::trapNode
    Modal -->|Accept| Check{Is note active in editor?}:::processNode
    Gate -->|No| Check
    Check -->|Yes| ActivePath[Apply via CodeMirror editor.replaceRange]:::processNode
    Check -->|No| BgPath[Apply via app.vault.process atomic write]:::processNode
    ActivePath --> UndoStack([Obsidian Undo Stack Preserved: Ctrl+Z]):::outputNode
    BgPath --> Saved([Disk File Updated Safely]):::outputNode

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Input Request]):::startNode
        L2[Teal = Decision & Execution Branch]:::processNode
        L3([Green = Output Result]):::outputNode
        L4[Red = Cancelled Without Mutation]:::trapNode
    end
```

* **Code Anchors:**
  * `plugin/src/editor.ts :: applyEdit`
  * `plugin/src/editor.ts :: EditCancelledError`
  * `plugin/src/rest-compat.ts :: patchVaultNote`
  * `plugin/src/formats.ts :: computeHeadingPatch`
  * `plugin/src/formats.ts :: computeBlockPatch`
  * `plugin/src/diff.ts :: computeLineDiff`
  * `plugin/src/ui/diff-confirm-modal.ts :: DiffConfirmModal`

### Safe Note Creation And Path Validation Flow
Validates incoming note paths against directory traversal and Host-header spoofing before creating or updating vault files.
* **Plain-English Walkthrough:** When an agent invokes `/note/create` or `obsidian_create_note`, the target path passes through `normalizeSafeVaultPath()`. Paths containing `..` or invalid syntax are rejected; valid paths verify/create parent directories and write via `app.vault.create` or `modify`.

```mermaid
flowchart TD
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    Start([Agent calls /note/create or obsidian_create_note]):::startNode --> HostCheck{Host Header Allowed?}:::processNode
    HostCheck -->|No| BlockHost[Return 403 Invalid Host - Rebinding Guard]:::trapNode
    HostCheck -->|Yes| PathCheck{normalizeSafeVaultPath valid?}:::processNode

    PathCheck -->|Contains '..' or invalid syntax| BlockPath[Throw Error: Invalid Vault Path]:::trapNode
    PathCheck -->|Valid| ExistsCheck{File already exists?}:::processNode

    ExistsCheck -->|Yes & overwrite=false| Conflict[Error: Note already exists]:::trapNode
    ExistsCheck -->|Yes & overwrite=true| Modify[Overwrite existing file via modify]:::processNode
    ExistsCheck -->|No| FolderCheck{Parent folder exists?}:::processNode

    FolderCheck -->|No| CreateFolder[Create parent folder structure]:::processNode
    FolderCheck -->|Yes| CreateFile[Create note via app.vault.create]:::processNode
    CreateFolder --> CreateFile

    Modify --> Success([Return JSON: ok: true, vaultPath]):::outputNode
    CreateFile --> Success

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Request Entry]):::startNode
        L2[Teal = Validation & File System Logic]:::processNode
        L3([Green = Note Created / Updated Successfully]):::outputNode
        L4[Red = Security Rejection / Error Path]:::trapNode
    end
```

* **Code Anchors:**
  * `plugin/src/security.ts :: normalizeSafeVaultPath`
  * `plugin/src/security.ts :: isAllowedHost`
  * `plugin/src/editor.ts :: createNote`

### Multi Vault Discovery
Maintains an active directory registry in `~/.obsidian-agent-manager/vaults.json` so CLI tools can find running vault ports and paths automatically without exposing secret tokens.
* **Code Anchors:**
  * `plugin/src/server.ts :: BridgeServer.updateDiscovery`
  * `plugin/src/server.ts :: BridgeServer.discoveryFile`

### RAG Manager Pointer Sync Sidecar
Reads pinned inbox items from `/inbox` (or direct `--file` paths), resolves `RAG Manager` (`:27130`), Obsidian vault paths, and Bearer tokens dynamically from `ecosystem-registry.json` and `ecosystem-secrets.json`, extracts read-only `xref_id` frontmatter metadata, and pushes `POST /v1/ingest/event` pointer events without duplicating files. Legacy `--legacy-deeptutor-kb` mode remains available for `.epub` Markdown staging into `deeptutor kb add`.

```mermaid
flowchart TD
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff

    UserPin([User Right-Clicks Note / PDF / EPUB -> Pin to Agent Manager]):::startNode --> InboxQueue[Stored in Memory: PinnedInbox Ring Buffer]:::processNode
    SyncCLI([Run: python scripts/deeptutor_sync.py --from-inbox]):::startNode --> Discover[Resolve RAG Manager & Tokens from Registry/Secrets]:::processNode
    InboxQueue --> Discover
    Discover --> Fetch[Fetch Disk Paths + Read-Only xref_id]:::processNode
    Fetch --> Push[POST /v1/ingest/event source_app=obsidian]:::processNode
    Push --> Ollama[RAG Manager Indexes via Ollama on 127.0.0.1:11434]:::processNode
    Ollama --> KnowledgeBase([Centralized Hybrid RAG Index Updated]):::outputNode

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = User Action & CLI Trigger]):::startNode
        L2[Teal = Discovery & Pointer Event Push]:::processNode
        L3([Green = Indexed Knowledge Base Ready]):::outputNode
    end
```

* **Code Anchors:**
  * `plugin/src/menus.ts :: attachFileMenu`
  * `plugin/src/menus.ts :: PinnedInbox`
  * `scripts/deeptutor_sync.py :: discover_default_manager_url`
  * `scripts/deeptutor_sync.py :: discover_rag_manager`
  * `scripts/deeptutor_sync.py :: extract_xref_id`
  * `scripts/deeptutor_sync.py :: push_pointer_events`
  * `scripts/deeptutor_sync.py :: ingest_into_rag_manager`
  * `scripts/deeptutor_sync.py :: convert_epub_to_markdown`
  * `scripts/deeptutor_sync.py :: ingest_into_deeptutor`

### UI UX Parity And Accessibility
Integrates native Obsidian workspace UI touchpoints (ribbon bot launcher, live localhost bridge Status Bar item, `BridgeInspectorModal`, `ConfirmModal`, `DiffConfirmModal`) and WCAG AA accessibility styles (`plugin/styles.css`).
* **Code Anchors:**
  * `plugin/src/main.ts :: AgentManagerPlugin`
  * `plugin/src/ui/inspector-modal.ts :: BridgeInspectorModal`
  * `plugin/src/ui/confirm-modal.ts :: ConfirmModal`
  * `plugin/src/ui/diff-confirm-modal.ts :: DiffConfirmModal`

## 4. Recipes: How to Add New Things Safely
* **To add a new MCP tool or REST endpoint:**
  1. Implement the pure vault operation in `plugin/src/editor.ts`, `plugin/src/graph.ts`, `plugin/src/formats-obsidian.ts`, or `plugin/src/rest-compat.ts` using `normalizeSafeVaultPath` (with pure testable parsers in `plugin/src/formats.ts`).
  2. Register the tool schema and handler in `plugin/src/mcp.ts :: MCP_TOOLS` and `plugin/src/server.ts :: BridgeServer.handleRequest`.
  3. Add unit coverage in `plugin/src/__tests__/` and update `docs/PRODUCT.md`.

## 5. Productizable Interop Standard & Ecosystem Contracts
* **Open Standards:** Exposes Streamable HTTP MCP (`POST /mcp`) and Local REST API-compatible HTTP endpoints on `127.0.0.1:27125` with standard `Authorization: Bearer` headers and zero hardcoded personal paths.
* **Cross-Repo Contract Links:** `@contract :: topology-and-ports`, `@contract :: discovery-and-security`, `@contract :: pentagram-interop` (`@pc-manager/contracts/pentagram-interop.md`, `@pc-manager/initiatives/pentagram-rag-completion.md`).
