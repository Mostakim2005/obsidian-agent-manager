import { App, MarkdownView, TFile } from "obsidian";
import { previewFrontmatterPatch } from "./diff";
import { normalizeSafeVaultPath } from "./security";
import { EditRequest } from "./types";
import { confirmDiffWithModal, DiffConfirmModalOptions } from "./ui/diff-confirm-modal";

export class EditCancelledError extends Error {
  readonly cancelled = true;
  readonly statusCode = 409;

  constructor(message = "Edit rejected by user in diff confirmation modal") {
    super(message);
    this.name = "EditCancelledError";
  }
}

export interface ApplyEditOptions {
  confirmWithDiff?: boolean;
  confirmHandler?: (opts: Omit<DiffConfirmModalOptions, "onDecision">) => Promise<boolean>;
}

export function resolveTargetNoteFile(app: App, rawPath?: string): TFile {
  const safePath = rawPath ? normalizeSafeVaultPath(rawPath) : undefined;
  const targetFile = safePath
    ? app.vault.getAbstractFileByPath(safePath)
    : app.workspace.getActiveFile();
  if (!(targetFile instanceof TFile)) {
    throw new Error(safePath ? `Note not found: ${safePath}` : "Target note not found");
  }
  return targetFile;
}

export async function readLiveNoteContent(app: App, file: TFile): Promise<string> {
  const activeView = app.workspace.getActiveViewOfType(MarkdownView);
  return activeView && activeView.file?.path === file.path
    ? activeView.editor.getValue()
    : app.vault.read(file);
}

export async function maybeConfirmDiff(
  app: App,
  vaultPath: string,
  mode: string,
  before: string,
  after: string,
  options?: ApplyEditOptions
): Promise<void> {
  if (!options?.confirmWithDiff || before === after) return;
  const handler = options.confirmHandler ?? ((modalOpts) => confirmDiffWithModal(app, modalOpts));
  const accepted = await handler({
    title: "Review agent edit",
    vaultPath,
    mode,
    before,
    after,
  });
  if (!accepted) {
    throw new EditCancelledError();
  }
}

function spliceLinesPreview(fullText: string, startIdx: number, endIdx: number, content: string): string {
  const lines = fullText.split(/\r?\n/);
  const clampedStart = Math.min(Math.max(0, startIdx), lines.length);
  const clampedEnd = Math.min(Math.max(clampedStart, endIdx), Math.max(0, lines.length - 1));
  const deleteCount = lines.length === 0 ? 0 : Math.max(0, clampedEnd - clampedStart + 1);
  lines.splice(clampedStart, deleteCount, ...content.split(/\r?\n/));
  return lines.join("\n");
}

function findHeadingRange(app: App, file: TFile, headingQuery: string): { start: number; end: number } | null {
  const cache = app.metadataCache.getFileCache(file);
  const headings = cache?.headings ?? [];
  const norm = headingQuery.replace(/^#+\s*/, "").trim().toLowerCase();
  const idx = headings.findIndex((h) => h.heading.trim().toLowerCase() === norm);
  if (idx === -1) return null;
  const target = headings[idx];
  const start = target.position.start.line;
  let end = -1;
  for (let i = idx + 1; i < headings.length; i++) {
    if (headings[i].level <= target.level) {
      end = headings[i].position.start.line - 1;
      break;
    }
  }
  return { start, end };
}

export async function readNoteSlice(
  app: App,
  vaultPath?: string,
  heading?: string,
  startLine?: number,
  endLine?: number
) {
  const safePath = vaultPath ? normalizeSafeVaultPath(vaultPath) : undefined;
  const file = safePath
    ? app.vault.getAbstractFileByPath(safePath)
    : app.workspace.getActiveFile();
  if (!(file instanceof TFile)) throw new Error("Note not found");

  // Prefer live unsaved editor buffer when reading the active note
  const activeView = app.workspace.getActiveViewOfType(MarkdownView);
  const fullText =
    activeView && activeView.file?.path === file.path
      ? activeView.editor.getValue()
      : await app.vault.read(file);
  const lines = fullText.split(/\r?\n/);

  if (heading) {
    const range = findHeadingRange(app, file, heading);
    if (!range) throw new Error(`Heading not found: ${heading}`);
    const sliceEnd = range.end === -1 ? lines.length : range.end + 1;
    return {
      vaultPath: file.path,
      startLine: range.start + 1,
      endLine: sliceEnd,
      totalLines: lines.length,
      content: lines.slice(range.start, sliceEnd).join("\n"),
    };
  }

  if (typeof startLine === "number") {
    const s = Math.max(1, startLine);
    const e = Math.min(lines.length, endLine ?? lines.length);
    if (e < s) throw new Error("endLine must be >= startLine");
    return {
      vaultPath: file.path,
      startLine: s,
      endLine: e,
      totalLines: lines.length,
      content: lines.slice(s - 1, e).join("\n"),
    };
  }

  return {
    vaultPath: file.path,
    startLine: 1,
    endLine: lines.length,
    totalLines: lines.length,
    content: fullText,
  };
}

export async function createNote(
  app: App,
  rawPath: string,
  content: string,
  overwrite = false,
  options?: ApplyEditOptions
) {
  const safePath = normalizeSafeVaultPath(rawPath);
  const finalPath = safePath.endsWith(".md") ? safePath : `${safePath}.md`;
  const existing = app.vault.getAbstractFileByPath(finalPath);
  if (existing instanceof TFile) {
    if (!overwrite) throw new Error(`Note already exists: ${finalPath}`);
    if (options?.confirmWithDiff) {
      const before = await readLiveNoteContent(app, existing);
      await maybeConfirmDiff(app, existing.path, "overwrite", before, content, options);
    }
    const activeView = app.workspace.getActiveViewOfType(MarkdownView);
    if (activeView && activeView.file?.path === existing.path) {
      const editor = activeView.editor;
      const lastLine = Math.max(0, editor.lineCount() - 1);
      editor.replaceRange(content, { line: 0, ch: 0 }, { line: lastLine, ch: editor.getLine(lastLine).length });
      return { ok: true, vaultPath: existing.path, created: false, overwritten: true, undoSafe: true };
    }
    await app.vault.modify(existing, content);
    return { ok: true, vaultPath: existing.path, created: false, overwritten: true, undoSafe: false };
  }
  const folder = finalPath.includes("/") ? finalPath.slice(0, finalPath.lastIndexOf("/")) : "";
  if (folder && !app.vault.getAbstractFileByPath(folder)) {
    await app.vault.createFolder(folder);
  }
  const created = await app.vault.create(finalPath, content);
  return { ok: true, vaultPath: created.path, created: true, overwritten: false };
}

export async function applyEdit(app: App, req: EditRequest, options?: ApplyEditOptions) {
  const targetFile = resolveTargetNoteFile(app, req.path);

  if (req.mode === "patch_frontmatter") {
    if (!req.frontmatterPatch) throw new Error("frontmatterPatch is required");
    if (options?.confirmWithDiff) {
      const before = await readLiveNoteContent(app, targetFile);
      const after = previewFrontmatterPatch(before, req.frontmatterPatch);
      await maybeConfirmDiff(app, targetFile.path, req.mode, before, after, options);
    }
    await app.fileManager.processFrontMatter(targetFile, (fm) => {
      Object.assign(fm, req.frontmatterPatch);
    });
    return { ok: true, vaultPath: targetFile.path, mode: req.mode };
  }

  const content = req.content ?? "";
  const activeView = app.workspace.getActiveViewOfType(MarkdownView);
  const isEditingActive = Boolean(activeView && activeView.file?.path === targetFile.path);

  if (req.mode === "replace_selection") {
    if (!isEditingActive || !activeView) throw new Error("replace_selection requires the target note to be active");
    if (options?.confirmWithDiff) {
      const editor = activeView.editor;
      const before = editor.getValue();
      let after = before;
      if (typeof editor.getCursor === "function" && typeof editor.posToOffset === "function") {
        const fromOffset = editor.posToOffset(editor.getCursor("from"));
        const toOffset = editor.posToOffset(editor.getCursor("to"));
        const lo = Math.min(fromOffset, toOffset);
        const hi = Math.max(fromOffset, toOffset);
        after = `${before.slice(0, lo)}${content}${before.slice(hi)}`;
      } else {
        const sel = editor.getSelection();
        after = sel ? before.replace(sel, content) : `${before}\n${content}`;
      }
      await maybeConfirmDiff(app, targetFile.path, req.mode, before, after, options);
    }
    activeView.editor.replaceSelection(content);
    return { ok: true, vaultPath: targetFile.path, mode: req.mode, undoSafe: true };
  }

  if (req.mode === "replace_lines") {
    if (typeof req.startLine !== "number" || typeof req.endLine !== "number") {
      throw new Error("startLine and endLine (1-indexed) are required");
    }
    if (req.startLine < 1 || req.endLine < req.startLine) {
      throw new Error("Invalid line range: require 1 <= startLine <= endLine");
    }
    if (options?.confirmWithDiff) {
      const before = await readLiveNoteContent(app, targetFile);
      const after = spliceLinesPreview(before, req.startLine - 1, req.endLine - 1, content);
      await maybeConfirmDiff(app, targetFile.path, req.mode, before, after, options);
    }
    if (isEditingActive && activeView) {
      const editor = activeView.editor;
      const maxIdx = Math.max(0, editor.lineCount() - 1);
      const startIdx = Math.min(maxIdx, Math.max(0, req.startLine - 1));
      const endIdx = Math.min(maxIdx, Math.max(startIdx, req.endLine - 1));
      const from = { line: startIdx, ch: 0 };
      const to = { line: endIdx, ch: editor.getLine(endIdx).length };
      editor.replaceRange(content, from, to);
      return { ok: true, vaultPath: targetFile.path, mode: req.mode, undoSafe: true };
    }
    await app.vault.process(targetFile, (data) => {
      const lines = data.split(/\r?\n/);
      const clampedStart = Math.min(req.startLine! - 1, lines.length);
      const deleteCount = Math.max(0, Math.min(req.endLine!, lines.length) - clampedStart);
      lines.splice(clampedStart, deleteCount, ...content.split(/\r?\n/));
      return lines.join("\n");
    });
    return { ok: true, vaultPath: targetFile.path, mode: req.mode, undoSafe: false };
  }

  if (req.mode === "replace_heading") {
    if (!req.heading) throw new Error("heading is required");
    const range = findHeadingRange(app, targetFile, req.heading);
    if (!range) throw new Error(`Heading not found: ${req.heading}`);
    if (options?.confirmWithDiff) {
      const before = await readLiveNoteContent(app, targetFile);
      const lines = before.split(/\r?\n/);
      const sliceEnd = range.end === -1 ? Math.max(0, lines.length - 1) : range.end;
      const after = spliceLinesPreview(before, range.start, sliceEnd, content);
      await maybeConfirmDiff(app, targetFile.path, req.mode, before, after, options);
    }
    if (isEditingActive && activeView) {
      const editor = activeView.editor;
      const maxIdx = Math.max(0, editor.lineCount() - 1);
      const startIdx = Math.min(maxIdx, Math.max(0, range.start));
      const lastLine = range.end === -1 ? maxIdx : Math.min(maxIdx, Math.max(startIdx, range.end));
      editor.replaceRange(content, { line: startIdx, ch: 0 }, { line: lastLine, ch: editor.getLine(lastLine).length });
      return { ok: true, vaultPath: targetFile.path, mode: req.mode, undoSafe: true };
    }
    await app.vault.process(targetFile, (data) => {
      const lines = data.split(/\r?\n/);
      const sliceEnd = range.end === -1 ? lines.length - 1 : range.end;
      lines.splice(range.start, sliceEnd - range.start + 1, ...content.split(/\r?\n/));
      return lines.join("\n");
    });
    return { ok: true, vaultPath: targetFile.path, mode: req.mode, undoSafe: false };
  }

  if (req.mode === "append") {
    if (options?.confirmWithDiff) {
      const before = await readLiveNoteContent(app, targetFile);
      const after = `${before}\n${content}`;
      await maybeConfirmDiff(app, targetFile.path, req.mode, before, after, options);
    }
    if (isEditingActive && activeView) {
      const editor = activeView.editor;
      const last = editor.lineCount() - 1;
      editor.replaceRange(`\n${content}`, { line: last, ch: editor.getLine(last).length });
      return { ok: true, vaultPath: targetFile.path, mode: req.mode, undoSafe: true };
    }
    await app.vault.append(targetFile, `\n${content}`);
    return { ok: true, vaultPath: targetFile.path, mode: req.mode, undoSafe: false };
  }

  throw new Error(`Unsupported edit mode: ${String(req.mode)}`);
}

export async function openNoteAtLine(app: App, vaultPath: string, line?: number, newTab = false) {
  const safePath = normalizeSafeVaultPath(vaultPath);
  const file = app.vault.getAbstractFileByPath(safePath);
  if (!(file instanceof TFile)) throw new Error("Note not found");
  const leaf = app.workspace.getLeaf(newTab ? "tab" : false);
  await leaf.openFile(file);
  if (typeof line === "number" && leaf.view instanceof MarkdownView) {
    const pos = { line: Math.max(0, line - 1), ch: 0 };
    leaf.view.editor.setCursor(pos);
    leaf.view.editor.scrollIntoView({ from: pos, to: pos }, true);
  }
  return { ok: true, vaultPath: file.path, line: line ?? 1, newTab };
}
