import { App } from "obsidian";
import { getWorkspaceSnapshot } from "./context";
import { applyEdit, ApplyEditOptions, createNote, openNoteAtLine, readNoteSlice } from "./editor";
import {
  applyNoteTemplate,
  clipUrlToNote,
  manageBase,
  manageCanvas,
  manageProperties,
  queryVaultTasks,
  toggleVaultTask,
} from "./formats-obsidian";
import { getActiveAttachments, getNoteGraph, searchVaultMetadata } from "./graph";
import { PinnedInbox } from "./menus";
import {
  appendVaultFile,
  deleteVaultFile,
  executeObsidianCommand,
  listObsidianCommands,
  listVaultDirectory,
  listVaultTags,
  moveVaultFile,
  patchVaultNote,
  simpleTextSearch,
} from "./rest-compat";
import { BridgeSettings, EditRequest } from "./types";

const MCP_TOOLS = [
  {
    name: "obsidian_get_context",
    description: "Get live Obsidian workspace context: active file, open tabs, cursor line, active heading, selected text, and active search query.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "obsidian_get_inbox",
    description: "Get selections, notes, or attachments explicitly pinned by the user via Obsidian's right-click menu.",
    inputSchema: { type: "object", properties: { clear: { type: "boolean" } } },
  },
  {
    name: "obsidian_get_graph",
    description: "Get outgoing wikilinks, incoming backlinks, headings, and resolved embedded attachments (with disk paths) for a note.",
    inputSchema: { type: "object", properties: { path: { type: "string" } } },
  },
  {
    name: "obsidian_read_note",
    description: "Read a note in full, by heading name, or by 1-indexed line range.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        heading: { type: "string" },
        startLine: { type: "number" },
        endLine: { type: "number" },
      },
    },
  },
  {
    name: "obsidian_edit_note",
    description: "Edit the active note (Ctrl+Z undo-safe) or a background note via replace_selection, replace_lines, replace_heading, append, or patch_frontmatter.",
    inputSchema: {
      type: "object",
      required: ["mode"],
      properties: {
        path: { type: "string" },
        mode: { type: "string", enum: ["replace_selection", "replace_lines", "replace_heading", "append", "patch_frontmatter"] },
        content: { type: "string" },
        startLine: { type: "number" },
        endLine: { type: "number" },
        heading: { type: "string" },
        frontmatterPatch: { type: "object" },
      },
    },
  },
  {
    name: "obsidian_create_note",
    description: "Create a new Markdown note in the vault (optionally creating parent folders).",
    inputSchema: {
      type: "object",
      required: ["path", "content"],
      properties: {
        path: { type: "string" },
        content: { type: "string" },
        overwrite: { type: "boolean" },
      },
    },
  },
  {
    name: "obsidian_append_note",
    description: "Append Markdown content to a note (or the active note if path is omitted), preserving Ctrl+Z undo on the active note.",
    inputSchema: {
      type: "object",
      required: ["content"],
      properties: {
        path: { type: "string" },
        content: { type: "string" },
      },
    },
  },
  {
    name: "obsidian_patch_note",
    description: "Patch a specific heading section, ^block-id block, or YAML frontmatter key inside a note (or the active note).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        targetType: { type: "string", enum: ["heading", "frontmatter", "block"] },
        target: { type: "string" },
        operation: { type: "string", enum: ["append", "prepend", "replace"] },
        content: { type: "string" },
        frontmatterPatch: { type: "object" },
      },
    },
  },
  {
    name: "obsidian_delete_note",
    description: "Move a vault note or file to the system trash.",
    inputSchema: {
      type: "object",
      required: ["path"],
      properties: { path: { type: "string" } },
    },
  },
  {
    name: "obsidian_move_note",
    description: "Move or rename a note in the vault while automatically updating wikilinks.",
    inputSchema: {
      type: "object",
      required: ["from", "to"],
      properties: { from: { type: "string" }, to: { type: "string" } },
    },
  },
  {
    name: "obsidian_list_vault",
    description: "List files and folders inside the vault root or a specific subfolder.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
    },
  },
  {
    name: "obsidian_open_note",
    description: "Open a note, canvas, or base file in Obsidian and optionally jump to a 1-indexed line or open in a new tab.",
    inputSchema: {
      type: "object",
      required: ["path"],
      properties: {
        path: { type: "string" },
        line: { type: "number" },
        newTab: { type: "boolean" },
      },
    },
  },
  {
    name: "obsidian_manage_canvas",
    description: "Read, create, or update an Obsidian JSON Canvas (.canvas) whiteboard file (e.g. inside Whiteboards/).",
    inputSchema: {
      type: "object",
      required: ["action", "path"],
      properties: {
        action: { type: "string", enum: ["read", "create", "update"] },
        path: { type: "string" },
        canvas: { type: "object" },
        content: { type: "string" },
        overwrite: { type: "boolean" },
      },
    },
  },
  {
    name: "obsidian_manage_base",
    description: "Read, create, or update an Obsidian Bases (.base) YAML database view file.",
    inputSchema: {
      type: "object",
      required: ["action", "path"],
      properties: {
        action: { type: "string", enum: ["read", "create", "update"] },
        path: { type: "string" },
        content: { type: "string" },
        overwrite: { type: "boolean" },
      },
    },
  },
  {
    name: "obsidian_query_tasks",
    description: "Query Markdown task checkboxes ([ ], [x], [/], [-]) in a note, folder, or across the vault.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        folder: { type: "string" },
        status: { type: "string", enum: ["open", "done", "all"] },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "obsidian_toggle_task",
    description: "Toggle or set a Markdown task checkbox on a 1-indexed line (Ctrl+Z undo-safe when the note is active).",
    inputSchema: {
      type: "object",
      required: ["line"],
      properties: {
        path: { type: "string" },
        line: { type: "number" },
        status: { type: "string" },
      },
    },
  },
  {
    name: "obsidian_manage_properties",
    description: "Get, set, or remove YAML frontmatter properties (e.g. xref_id, tags, source_app) on a note.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["get", "set", "remove"] },
        path: { type: "string" },
        properties: { type: "object" },
        keys: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "obsidian_apply_template",
    description: "Render a vault Markdown template (substituting {{date}}, {{time}}, and custom {{var}} keys) into a new or overwritten note.",
    inputSchema: {
      type: "object",
      required: ["targetPath"],
      properties: {
        targetPath: { type: "string" },
        templatePath: { type: "string" },
        templateContent: { type: "string" },
        vars: { type: "object" },
        overwrite: { type: "boolean" },
      },
    },
  },
  {
    name: "obsidian_clip_url",
    description: "Fetch a public HTTP/HTTPS web page, convert HTML to clean Markdown with source frontmatter, and save it into the vault.",
    inputSchema: {
      type: "object",
      required: ["url", "path"],
      properties: {
        url: { type: "string" },
        path: { type: "string" },
        title: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        overwrite: { type: "boolean" },
      },
    },
  },
  {
    name: "obsidian_search_vault",
    description: "Search vault notes by metadata (path, tags, headings) or full text content.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        limit: { type: "number" },
        fullText: { type: "boolean" },
        contextLength: { type: "number" },
      },
    },
  },
  {
    name: "obsidian_list_tags",
    description: "List all tags used across the vault with occurrence counts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "obsidian_list_commands",
    description: "List all registered Obsidian commands with their command IDs and display names.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "obsidian_execute_command",
    description: "Execute any Obsidian command by its command ID.",
    inputSchema: {
      type: "object",
      required: ["commandId"],
      properties: { commandId: { type: "string" } },
    },
  },
];

export async function handleMcpRequest(
  app: App,
  inbox: PinnedInbox,
  rpc: Record<string, unknown>,
  getSettings?: () => BridgeSettings
) {
  const id = rpc.id ?? null;
  const method = String(rpc.method ?? "");
  const params = (rpc.params ?? {}) as Record<string, unknown>;

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "obsidian-agent-manager", version: "0.2.0" },
      },
    };
  }

  if (method === "notifications/initialized" || method.startsWith("notifications/")) {
    return null;
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
  }

  if (method === "tools/call") {
    const toolName = String(params.name ?? "");
    const args = (params.arguments ?? {}) as Record<string, unknown>;
    const editOptions: ApplyEditOptions = {
      confirmWithDiff: Boolean(getSettings?.().confirmEditsWithDiff),
    };
    try {
      let data: unknown;
      switch (toolName) {
        case "obsidian_get_context":
          data = { ...getWorkspaceSnapshot(app), activeAttachments: getActiveAttachments(app).attachments };
          break;
        case "obsidian_get_inbox":
          data = inbox.list();
          if (args.clear === true) inbox.clear();
          break;
        case "obsidian_get_graph": {
          const target = typeof args.path === "string" ? args.path : app.workspace.getActiveFile()?.path;
          data = target ? getNoteGraph(app, target) : null;
          break;
        }
        case "obsidian_read_note":
          data = await readNoteSlice(
            app,
            args.path as string | undefined,
            args.heading as string | undefined,
            args.startLine as number | undefined,
            args.endLine as number | undefined
          );
          break;
        case "obsidian_edit_note":
          data = await applyEdit(app, args as unknown as EditRequest, editOptions);
          break;
        case "obsidian_create_note":
          data = await createNote(app, String(args.path ?? ""), String(args.content ?? ""), args.overwrite === true, editOptions);
          break;
        case "obsidian_append_note":
          data = await appendVaultFile(app, args.path as string | undefined, String(args.content ?? ""), editOptions);
          break;
        case "obsidian_patch_note":
          data = await patchVaultNote(
            app,
            args.path as string | undefined,
            {
              targetType: args.targetType as "heading" | "frontmatter" | "block" | undefined,
              target: args.target as string | undefined,
              operation: args.operation as "append" | "prepend" | "replace" | undefined,
              content: args.content as string | undefined,
              frontmatterPatch: args.frontmatterPatch as Record<string, unknown> | undefined,
            },
            editOptions
          );
          break;
        case "obsidian_delete_note":
          data = await deleteVaultFile(app, String(args.path ?? ""));
          break;
        case "obsidian_move_note":
          data = await moveVaultFile(app, String(args.from ?? ""), String(args.to ?? ""));
          break;
        case "obsidian_list_vault":
          data = listVaultDirectory(app, typeof args.path === "string" ? args.path : "");
          break;
        case "obsidian_open_note":
          if (typeof args.path !== "string" || !args.path.trim()) {
            throw new Error("path is required");
          }
          data = await openNoteAtLine(app, args.path, args.line as number | undefined, args.newTab === true);
          break;
        case "obsidian_manage_canvas":
          data = await manageCanvas(app, {
            action: String(args.action ?? "") as "read" | "create" | "update",
            path: String(args.path ?? ""),
            canvas: args.canvas,
            content: args.content as string | undefined,
            overwrite: args.overwrite === true,
          });
          break;
        case "obsidian_manage_base":
          data = await manageBase(app, {
            action: String(args.action ?? "") as "read" | "create" | "update",
            path: String(args.path ?? ""),
            content: args.content as string | undefined,
            overwrite: args.overwrite === true,
          });
          break;
        case "obsidian_query_tasks":
          data = await queryVaultTasks(app, {
            path: args.path as string | undefined,
            folder: args.folder as string | undefined,
            status: args.status as "open" | "done" | "all" | undefined,
            limit: args.limit as number | undefined,
          });
          break;
        case "obsidian_toggle_task":
          data = await toggleVaultTask(
            app,
            args.path as string | undefined,
            Number(args.line),
            args.status as string | undefined
          );
          break;
        case "obsidian_manage_properties":
          data = await manageProperties(app, {
            action: String(args.action ?? "") as "get" | "set" | "remove",
            path: args.path as string | undefined,
            properties: args.properties as Record<string, unknown> | undefined,
            keys: args.keys as string[] | undefined,
          });
          break;
        case "obsidian_apply_template":
          data = await applyNoteTemplate(app, {
            targetPath: String(args.targetPath ?? ""),
            templatePath: args.templatePath as string | undefined,
            templateContent: args.templateContent as string | undefined,
            vars: args.vars as Record<string, string | number | boolean> | undefined,
            overwrite: args.overwrite === true,
          });
          break;
        case "obsidian_clip_url":
          data = await clipUrlToNote(app, {
            url: String(args.url ?? ""),
            path: String(args.path ?? ""),
            title: args.title as string | undefined,
            tags: args.tags as string[] | undefined,
            overwrite: args.overwrite === true,
          });
          break;
        case "obsidian_search_vault":
          data =
            args.fullText === true
              ? await simpleTextSearch(
                  app,
                  String(args.query ?? ""),
                  (args.contextLength as number | undefined) ?? 100,
                  (args.limit as number | undefined) ?? 25
                )
              : searchVaultMetadata(app, String(args.query ?? ""), (args.limit as number | undefined) ?? 25);
          break;
        case "obsidian_list_tags":
          data = listVaultTags(app);
          break;
        case "obsidian_list_commands":
          data = listObsidianCommands(app);
          break;
        case "obsidian_execute_command":
          data = executeObsidianCommand(app, String(args.commandId ?? ""));
          break;
        default:
          throw new Error(`Unknown tool: ${toolName}`);
      }
      return {
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        },
      };
    }
  }

  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}
