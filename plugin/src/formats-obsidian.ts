import { App, MarkdownView, parseYaml, requestUrl, TFile } from "obsidian";
import { createNote } from "./editor";
import {
  ensureExtensionPath,
  extractTasksFromMarkdown,
  htmlToMarkdownSimple,
  normalizeCanvasJson,
  renderTemplateContent,
  toggleTaskLineContent,
  validateBaseYaml,
  validateClipUrl,
  VaultTaskItem,
} from "./formats";
import { normalizeSafeVaultPath } from "./security";

async function ensureParentFolder(app: App, filePath: string): Promise<void> {
  const folder = filePath.includes("/") ? filePath.slice(0, filePath.lastIndexOf("/")) : "";
  if (folder && !app.vault.getAbstractFileByPath(folder)) {
    await app.vault.createFolder(folder);
  }
}

export async function manageCanvas(
  app: App,
  opts: {
    action: "read" | "create" | "update";
    path: string;
    canvas?: unknown;
    content?: string;
    overwrite?: boolean;
  }
) {
  const safePath = ensureExtensionPath(opts.path, ".canvas");
  const existing = app.vault.getAbstractFileByPath(safePath);

  if (opts.action === "read") {
    if (!(existing instanceof TFile)) {
      throw new Error(`Canvas not found: ${safePath}`);
    }
    const raw = await app.vault.read(existing);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      ok: true,
      vaultPath: existing.path,
      canvas: parsed,
    };
  }

  const payload = opts.canvas !== undefined ? opts.canvas : opts.content;
  if (payload === undefined) {
    throw new Error("canvas object or JSON content string is required");
  }
  const normalized = normalizeCanvasJson(payload);

  if (opts.action === "create") {
    if (existing instanceof TFile && opts.overwrite !== true) {
      throw new Error(`Canvas already exists: ${safePath}`);
    }
    if (existing instanceof TFile) {
      await app.vault.modify(existing, normalized.json);
    } else {
      await ensureParentFolder(app, safePath);
      await app.vault.create(safePath, normalized.json);
    }
    return {
      ok: true,
      vaultPath: safePath,
      action: existing instanceof TFile ? "overwritten" : "created",
      nodeCount: normalized.nodeCount,
      edgeCount: normalized.edgeCount,
    };
  }

  if (opts.action === "update") {
    if (!(existing instanceof TFile)) {
      throw new Error(`Canvas not found: ${safePath}`);
    }
    await app.vault.modify(existing, normalized.json);
    return {
      ok: true,
      vaultPath: existing.path,
      action: "updated",
      nodeCount: normalized.nodeCount,
      edgeCount: normalized.edgeCount,
    };
  }

  throw new Error(`Unsupported canvas action: ${String(opts.action)}`);
}

export async function manageBase(
  app: App,
  opts: {
    action: "read" | "create" | "update";
    path: string;
    content?: string;
    overwrite?: boolean;
  }
) {
  const safePath = ensureExtensionPath(opts.path, ".base");
  const existing = app.vault.getAbstractFileByPath(safePath);

  if (opts.action === "read") {
    if (!(existing instanceof TFile)) {
      throw new Error(`Base not found: ${safePath}`);
    }
    return {
      ok: true,
      vaultPath: existing.path,
      content: await app.vault.read(existing),
    };
  }

  if (typeof opts.content !== "string" || !opts.content.trim()) {
    throw new Error("YAML content string is required for .base file");
  }
  const validated = validateBaseYaml(opts.content, typeof parseYaml === "function" ? parseYaml : undefined);
  const normalizedContent = validated.normalized;

  if (opts.action === "create") {
    if (existing instanceof TFile && opts.overwrite !== true) {
      throw new Error(`Base already exists: ${safePath}`);
    }
    if (existing instanceof TFile) {
      await app.vault.modify(existing, normalizedContent);
    } else {
      await ensureParentFolder(app, safePath);
      await app.vault.create(safePath, normalizedContent);
    }
    return {
      ok: true,
      vaultPath: safePath,
      action: existing instanceof TFile ? "overwritten" : "created",
      bytes: Buffer.byteLength(normalizedContent, "utf8"),
    };
  }

  if (opts.action === "update") {
    if (!(existing instanceof TFile)) {
      throw new Error(`Base not found: ${safePath}`);
    }
    await app.vault.modify(existing, normalizedContent);
    return {
      ok: true,
      vaultPath: existing.path,
      action: "updated",
      bytes: Buffer.byteLength(normalizedContent, "utf8"),
    };
  }

  throw new Error(`Unsupported base action: ${String(opts.action)}`);
}

export async function queryVaultTasks(
  app: App,
  opts: {
    path?: string;
    folder?: string;
    status?: "open" | "done" | "all";
    limit?: number;
  }
): Promise<{ tasks: VaultTaskItem[]; total: number }> {
  const statusFilter = opts.status ?? "all";
  const limit = Math.max(1, Math.min(500, opts.limit ?? 100));
  const collected: VaultTaskItem[] = [];

  if (opts.path) {
    const safePath = normalizeSafeVaultPath(opts.path);
    const file = app.vault.getAbstractFileByPath(safePath);
    if (!(file instanceof TFile)) {
      throw new Error(`Note not found: ${safePath}`);
    }
    const activeView = app.workspace.getActiveViewOfType(MarkdownView);
    const content =
      activeView && activeView.file?.path === file.path
        ? activeView.editor.getValue()
        : await app.vault.read(file);
    const matches = extractTasksFromMarkdown(file.path, content, statusFilter);
    return { tasks: matches.slice(0, limit), total: matches.length };
  }

  const folderPrefix = opts.folder
    ? `${normalizeSafeVaultPath(opts.folder).replace(/\/+$/, "")}/`
    : "";

  for (const file of app.vault.getMarkdownFiles()) {
    if (folderPrefix && !file.path.startsWith(folderPrefix)) {
      continue;
    }
    const content = await app.vault.cachedRead(file);
    const fileTasks = extractTasksFromMarkdown(file.path, content, statusFilter);
    for (const item of fileTasks) {
      collected.push(item);
      if (collected.length >= limit) {
        return { tasks: collected, total: collected.length };
      }
    }
  }

  return { tasks: collected, total: collected.length };
}

export async function toggleVaultTask(
  app: App,
  rawPath: string | undefined,
  line: number,
  nextStatus?: string
) {
  if (!Number.isInteger(line) || line < 1) {
    throw new Error("line must be a 1-indexed positive integer");
  }
  const safePath = rawPath ? normalizeSafeVaultPath(rawPath) : undefined;
  const file = safePath
    ? app.vault.getAbstractFileByPath(safePath)
    : app.workspace.getActiveFile();
  if (!(file instanceof TFile)) {
    throw new Error(safePath ? `Note not found: ${safePath}` : "No active note");
  }

  const lineIdx = line - 1;
  const activeView = app.workspace.getActiveViewOfType(MarkdownView);
  if (activeView && activeView.file?.path === file.path) {
    const editor = activeView.editor;
    if (lineIdx >= editor.lineCount()) {
      throw new Error(`Line ${line} exceeds note length (${editor.lineCount()})`);
    }
    const existingLine = editor.getLine(lineIdx);
    const toggled = toggleTaskLineContent(existingLine, nextStatus);
    editor.replaceRange(
      toggled.updatedLine,
      { line: lineIdx, ch: 0 },
      { line: lineIdx, ch: existingLine.length }
    );
    return {
      ok: true,
      vaultPath: file.path,
      line,
      status: toggled.status,
      done: toggled.done,
      undoSafe: true,
    };
  }

  let resultStatus = " ";
  let resultDone = false;
  await app.vault.process(file, (data) => {
    const lines = data.split(/\r?\n/);
    if (lineIdx >= lines.length) {
      throw new Error(`Line ${line} exceeds note length (${lines.length})`);
    }
    const toggled = toggleTaskLineContent(lines[lineIdx], nextStatus);
    lines[lineIdx] = toggled.updatedLine;
    resultStatus = toggled.status;
    resultDone = toggled.done;
    return lines.join("\n");
  });

  return {
    ok: true,
    vaultPath: file.path,
    line,
    status: resultStatus,
    done: resultDone,
    undoSafe: false,
  };
}

export async function manageProperties(
  app: App,
  opts: {
    action: "get" | "set" | "remove";
    path?: string;
    properties?: Record<string, unknown>;
    keys?: string[];
  }
) {
  const safePath = opts.path ? normalizeSafeVaultPath(opts.path) : undefined;
  const file = safePath
    ? app.vault.getAbstractFileByPath(safePath)
    : app.workspace.getActiveFile();
  if (!(file instanceof TFile)) {
    throw new Error(safePath ? `Note not found: ${safePath}` : "No active note");
  }

  if (opts.action === "get") {
    const cache = app.metadataCache.getFileCache(file);
    return {
      ok: true,
      vaultPath: file.path,
      properties: (cache?.frontmatter ?? {}) as Record<string, unknown>,
    };
  }

  if (opts.action === "set") {
    if (!opts.properties || typeof opts.properties !== "object" || Array.isArray(opts.properties)) {
      throw new Error("properties object is required for set action");
    }
    await app.fileManager.processFrontMatter(file, (fm) => {
      Object.assign(fm, opts.properties);
    });
    return {
      ok: true,
      vaultPath: file.path,
      action: "set",
      keys: Object.keys(opts.properties),
    };
  }

  if (opts.action === "remove") {
    if (!Array.isArray(opts.keys) || opts.keys.length === 0) {
      throw new Error("keys array is required for remove action");
    }
    await app.fileManager.processFrontMatter(file, (fm) => {
      for (const k of opts.keys!) {
        delete fm[k];
      }
    });
    return {
      ok: true,
      vaultPath: file.path,
      action: "remove",
      keys: opts.keys,
    };
  }

  throw new Error(`Unsupported properties action: ${String(opts.action)}`);
}

export async function applyNoteTemplate(
  app: App,
  opts: {
    targetPath: string;
    templatePath?: string;
    templateContent?: string;
    vars?: Record<string, string | number | boolean>;
    overwrite?: boolean;
  }
) {
  let rawTemplate = opts.templateContent;
  if (!rawTemplate) {
    if (!opts.templatePath) {
      throw new Error("Either templatePath or templateContent is required");
    }
    const safeTemplate = normalizeSafeVaultPath(opts.templatePath);
    const tplFile = app.vault.getAbstractFileByPath(safeTemplate);
    if (!(tplFile instanceof TFile)) {
      throw new Error(`Template note not found: ${safeTemplate}`);
    }
    rawTemplate = await app.vault.read(tplFile);
  }

  const rendered = renderTemplateContent(rawTemplate, opts.vars ?? {});
  const created = await createNote(app, opts.targetPath, rendered, opts.overwrite === true);
  return { ...created, bytes: Buffer.byteLength(rendered, "utf8") };
}

export async function clipUrlToNote(
  app: App,
  opts: {
    url: string;
    path: string;
    title?: string;
    tags?: string[];
    overwrite?: boolean;
  }
) {
  const safeUrl = validateClipUrl(opts.url);
  const resp = await requestUrl({ url: safeUrl, method: "GET" });
  const extracted = htmlToMarkdownSimple(resp.text ?? "");
  const noteTitle = (opts.title ?? extracted.title) || safeUrl;
  const dateStr = new Date().toISOString().slice(0, 10);
  const tagsYaml = Array.isArray(opts.tags) && opts.tags.length > 0
    ? `[${opts.tags.map((t) => JSON.stringify(t)).join(", ")}]`
    : "[clipped]";

  const content = [
    "---",
    `title: ${JSON.stringify(noteTitle)}`,
    `date: ${dateStr}`,
    `source_url: ${JSON.stringify(safeUrl)}`,
    "source_app: obsidian-agent-manager",
    `tags: ${tagsYaml}`,
    "---",
    "",
    `# ${noteTitle}`,
    "",
    extracted.markdown,
    "",
  ].join("\n");

  const res = await createNote(app, opts.path, content, opts.overwrite === true);
  return {
    ...res,
    title: noteTitle,
    sourceUrl: safeUrl,
    characters: extracted.markdown.length,
  };
}
