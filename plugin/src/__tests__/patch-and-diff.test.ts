import { App } from "obsidian";
import { beforeEach, describe, expect, it } from "vitest";
import { collapseDiffContext, computeLineDiff, previewFrontmatterPatch } from "../diff";
import { applyEdit, EditCancelledError } from "../editor";
import { manageBase } from "../formats-obsidian";
import { patchVaultNote, writeVaultFile } from "../rest-compat";
import { DEFAULT_SETTINGS } from "../types";
import { DiffConfirmModal } from "../ui/diff-confirm-modal";
import { modalInstances, MockEditor, MockMarkdownView, MockTFile } from "./obsidian-mock";

function createMockEditor(initial: string): MockEditor {
  const editor: MockEditor = {
    value: initial,
    replaceRangeCalls: [],
    getValue: () => editor.value,
    lineCount: () => editor.value.split(/\r?\n/).length,
    getLine: (idx: number) => editor.value.split(/\r?\n/)[idx] ?? "",
    replaceRange: (text, from, to) => {
      editor.replaceRangeCalls.push({ text, from, to });
      const lines = editor.value.split(/\r?\n/);
      const prefix = lines[from.line].slice(0, from.ch);
      const suffix = lines[to.line].slice(to.ch);
      const inserted = `${prefix}${text}${suffix}`.split(/\r?\n/);
      lines.splice(from.line, to.line - from.line + 1, ...inserted);
      editor.value = lines.join("\n");
    },
    replaceSelection: (text) => {
      editor.value = text;
    },
    getSelection: () => "",
  };
  return editor;
}

function createMockHarness(files: Record<string, string>, activePath?: string) {
  const fileMap = new Map<string, MockTFile>();
  const store = new Map<string, string>();
  for (const [p, content] of Object.entries(files)) {
    fileMap.set(p, new MockTFile(p));
    store.set(p, content);
  }
  const editor = activePath && store.has(activePath) ? createMockEditor(store.get(activePath)!) : null;
  const activeFile = activePath ? fileMap.get(activePath) ?? null : null;
  const activeView = activeFile && editor ? new MockMarkdownView(activeFile, editor) : null;

  const app = {
    vault: {
      getAbstractFileByPath: (p: string) => fileMap.get(p) ?? null,
      read: async (f: MockTFile) => store.get(f.path) ?? "",
      modify: async (f: MockTFile, content: string) => {
        store.set(f.path, content);
      },
      create: async (p: string, content: string) => {
        const tf = new MockTFile(p);
        fileMap.set(p, tf);
        store.set(p, content);
        return tf;
      },
      createFolder: async () => {},
      process: async (f: MockTFile, fn: (data: string) => string) => {
        const next = fn(store.get(f.path) ?? "");
        store.set(f.path, next);
        return next;
      },
      append: async (f: MockTFile, text: string) => {
        store.set(f.path, `${store.get(f.path) ?? ""}${text}`);
      },
    },
    workspace: {
      getActiveFile: () => activeFile,
      getActiveViewOfType: () => activeView,
    },
    metadataCache: {
      getFileCache: () => null,
    },
    fileManager: {
      processFrontMatter: async (f: MockTFile, fn: (fm: Record<string, unknown>) => void) => {
        const fm: Record<string, unknown> = {};
        fn(fm);
        store.set(f.path, previewFrontmatterPatch(store.get(f.path) ?? "", fm));
      },
    },
  } as unknown as App;

  return { app, store, editor };
}

describe("diff utilities, patchVaultNote, manageBase, and DiffConfirmModal", () => {
  beforeEach(() => {
    modalInstances.length = 0;
  });

  it("keeps confirmEditsWithDiff disabled by default in DEFAULT_SETTINGS", () => {
    expect(DEFAULT_SETTINGS.confirmEditsWithDiff).toBe(false);
  });

  it("computes minimal line diffs and collapses unchanged context", () => {
    const before = ["1", "2", "3", "4", "old", "6", "7", "8", "9", "10"].join("\n");
    const after = ["1", "2", "3", "4", "new", "6", "7", "8", "9", "10"].join("\n");
    const diff = computeLineDiff(before, after);
    expect(diff.hasChanges).toBe(true);
    expect(diff.removedCount).toBe(1);
    expect(diff.addedCount).toBe(1);

    const collapsed = collapseDiffContext(diff.lines, 1);
    expect(collapsed.some((e) => e.kind === "hunk")).toBe(true);
    expect(collapsed.some((e) => e.kind === "line" && e.line?.type === "removed" && e.line.text === "old")).toBe(true);
    expect(collapsed.some((e) => e.kind === "line" && e.line?.type === "added" && e.line.text === "new")).toBe(true);
  });

  it("patches heading and ^block-id targets with append/prepend/replace and undo-safe editor writes", async () => {
    const { app, editor, store } = createMockHarness(
      {
        "Notes/Active.md": "## Log\nEntry 1\n\n## Summary\nSummary line ^sum-1\n\n## End\nDone",
        "Notes/Bg.md": "Background item ^bg-1",
      },
      "Notes/Active.md"
    );

    await patchVaultNote(app, "Notes/Active.md", {
      targetType: "heading",
      target: "Log",
      operation: "append",
      content: "Entry 2",
    });
    expect(editor!.value).toContain("Entry 1\nEntry 2");
    expect(editor!.replaceRangeCalls.length).toBe(1);

    await patchVaultNote(app, "Notes/Active.md", {
      targetType: "block",
      target: "^sum-1",
      operation: "replace",
      content: "Updated summary",
    });
    expect(editor!.value).toContain("Updated summary ^sum-1");
    expect(editor!.replaceRangeCalls.length).toBe(2);

    await patchVaultNote(app, "Notes/Bg.md", {
      targetType: "block",
      target: "bg-1",
      operation: "prepend",
      content: "Header line",
    });
    expect(store.get("Notes/Bg.md")).toBe("Header line\nBackground item ^bg-1");

    await expect(
      patchVaultNote(app, "Notes/Bg.md", {
        targetType: "block",
        target: "nonexistent",
        operation: "append",
        content: "Should fail",
      })
    ).rejects.toThrow(/Block ID not found: \^nonexistent/);
    expect(store.get("Notes/Bg.md")).toBe("Header line\nBackground item ^bg-1");
  });

  it("validates .base YAML inside manageBase", async () => {
    const { app, store } = createMockHarness({});

    await expect(
      manageBase(app, { action: "create", path: "Trackers/Invalid.base", content: "bad: [unclosed" })
    ).rejects.toThrow(/Invalid \.base YAML/i);

    await expect(
      manageBase(app, { action: "create", path: "Trackers/BadViews.base", content: "views: invalid" })
    ).rejects.toThrow(/'views' must be a YAML list/i);

    const created = await manageBase(app, {
      action: "create",
      path: "Trackers/Study",
      content: "views:\n  - type: table\n    name: Study",
    });
    expect(created.vaultPath).toBe("Trackers/Study.base");
    expect(store.get("Trackers/Study.base")).toBe("views:\n  - type: table\n    name: Study\n");
  });

  it("gates applyEdit and writeVaultFile via DiffConfirmModal when confirmEditsWithDiff is enabled", async () => {
    const { app, editor, store } = createMockHarness(
      { "Notes/Lab.md": "Line 1\nLine 2" },
      "Notes/Lab.md"
    );

    const rejectPromise = applyEdit(
      app,
      { path: "Notes/Lab.md", mode: "replace_lines", startLine: 2, endLine: 2, content: "Changed" },
      { confirmWithDiff: true }
    );
    await Promise.resolve();
    const rejectModal = modalInstances[modalInstances.length - 1];
    expect(rejectModal).toBeInstanceOf(DiffConfirmModal);
    const rejectBtn = rejectModal.contentEl.findAll(
      (el) => el.tag === "button" && el.attrs["aria-label"] === "Reject proposed edit"
    )[0];
    expect(rejectBtn).toBeDefined();
    expect(rejectBtn.focused).toBe(true);
    rejectBtn.click();

    await expect(rejectPromise).rejects.toBeInstanceOf(EditCancelledError);
    expect(editor!.value).toBe("Line 1\nLine 2");
    expect(editor!.replaceRangeCalls.length).toBe(0);

    const rejectWritePromise = writeVaultFile(app, "Notes/Lab.md", "Overwritten", { confirmWithDiff: true });
    await Promise.resolve();
    const escModal = modalInstances[modalInstances.length - 1];
    const escHandler = escModal.scopeHandlers.find((h) => h.key === "Escape");
    expect(escHandler).toBeDefined();
    escHandler!.cb();
    await expect(rejectWritePromise).rejects.toBeInstanceOf(EditCancelledError);
    expect(editor!.value).toBe("Line 1\nLine 2");

    const acceptPromise = applyEdit(
      app,
      { path: "Notes/Lab.md", mode: "replace_lines", startLine: 2, endLine: 2, content: "Line 2 Accepted" },
      { confirmWithDiff: true }
    );
    await Promise.resolve();
    const acceptModal = modalInstances[modalInstances.length - 1];
    const diffRegion = acceptModal.contentEl.findAll((el) => el.attrs.role === "region")[0];
    expect(diffRegion?.attrs.tabindex).toBe("0");
    const acceptBtn = acceptModal.contentEl.findAll(
      (el) => el.tag === "button" && el.attrs["aria-label"] === "Accept and apply proposed edit"
    )[0];
    acceptBtn.click();

    const res = await acceptPromise;
    expect(res).toEqual({ ok: true, vaultPath: "Notes/Lab.md", mode: "replace_lines", undoSafe: true });
    expect(editor!.value).toBe("Line 1\nLine 2 Accepted");
    expect(editor!.replaceRangeCalls.length).toBe(1);
    expect(store.get("Notes/Lab.md")).toBe("Line 1\nLine 2");
  });
});
