import { describe, expect, it } from "vitest";
import {
  computeBlockPatch,
  computeHeadingPatch,
  ensureExtensionPath,
  extractTasksFromMarkdown,
  htmlToMarkdownSimple,
  normalizeCanvasJson,
  renderTemplateContent,
  toggleTaskLineContent,
  validateBaseYaml,
  validateClipUrl,
} from "../formats";

describe("standalone format helpers", () => {
  it("enforces .canvas and .base extensions safely", () => {
    expect(ensureExtensionPath("Whiteboards/Circuits", ".canvas")).toBe("Whiteboards/Circuits.canvas");
    expect(ensureExtensionPath("Trackers/Books.base", ".base")).toBe("Trackers/Books.base");
    expect(() => ensureExtensionPath("Notes/Test.md", ".canvas")).toThrow();
    expect(() => ensureExtensionPath("../escape.canvas", ".canvas")).toThrow();
  });

  it("validates and normalizes JSON Canvas payloads", () => {
    const res = normalizeCanvasJson({
      nodes: [{ id: "n1", type: "text", x: 0, y: 0, width: 240, height: 120, text: "Ohm's Law" }],
      edges: [],
    });
    expect(res.nodeCount).toBe(1);
    expect(res.edgeCount).toBe(0);
    expect(JSON.parse(res.json).nodes[0].id).toBe("n1");
    expect(() => normalizeCanvasJson({ nodes: [{ id: "bad", type: "unknown", x: 0, y: 0, width: 10, height: 10 }] })).toThrow();
  });

  it("extracts Markdown tasks while skipping fenced code blocks", () => {
    const md = [
      "# Tasks",
      "- [ ] Derive KVL loop",
      "- [x] Export Anki cards",
      "```markdown",
      "- [ ] Ignored code block task",
      "```",
      "1. [/] Partial review",
    ].join("\n");

    const all = extractTasksFromMarkdown("EE/Lab1.md", md, "all");
    expect(all).toHaveLength(3);
    expect(all[0]).toEqual({ path: "EE/Lab1.md", line: 2, status: " ", done: false, text: "Derive KVL loop" });
    expect(all[2]).toEqual({ path: "EE/Lab1.md", line: 7, status: "/", done: true, text: "Partial review" });

    const open = extractTasksFromMarkdown("EE/Lab1.md", md, "open");
    expect(open).toHaveLength(1);
  });

  it("toggles task status cleanly", () => {
    expect(toggleTaskLineContent("- [ ] Revise op-amps")).toEqual({
      updatedLine: "- [x] Revise op-amps",
      status: "x",
      done: true,
    });
    expect(toggleTaskLineContent("- [x] Revise op-amps")).toEqual({
      updatedLine: "- [ ] Revise op-amps",
      status: " ",
      done: false,
    });
    expect(toggleTaskLineContent("- [ ] Revise op-amps", "/")).toEqual({
      updatedLine: "- [/] Revise op-amps",
      status: "/",
      done: true,
    });
    expect(() => toggleTaskLineContent("Plain paragraph")).toThrow();
  });

  it("renders template variables and converts HTML to Markdown safely", () => {
    const out = renderTemplateContent(
      "# {{title}}\nDate: {{date}}\nTopic: {{subject}}",
      { title: "KVL", subject: "EE" },
      new Date("2026-12-12T10:30:00Z")
    );
    expect(out).toBe("# KVL\nDate: 2026-12-12\nTopic: EE");

    const clipped = htmlToMarkdownSimple(
      "<html><head><title>Ohm &amp; Law</title><script>bad()</script></head><body><h1>Intro</h1><p>Read <a href='https://example.com'>guide</a>.</p><ul><li>Item 1</li></ul></body></html>"
    );
    expect(clipped.title).toBe("Ohm & Law");
    expect(clipped.markdown).toContain("# Intro");
    expect(clipped.markdown).toContain("[guide](https://example.com)");
    expect(clipped.markdown).not.toContain("bad()");

    expect(validateClipUrl("https://example.com/docs")).toBe("https://example.com/docs");
    expect(() => validateClipUrl("http://127.0.0.1:8000")).toThrow();
    expect(() => validateClipUrl("file:///C:/secret.txt")).toThrow();
  });

  it("validates .base YAML structure and parser errors", () => {
    const valid = validateBaseYaml(
      [
        "filters:",
        "  and:",
        "    - 'status == \"active\"'",
        "views:",
        "  - type: table",
        "    name: Active Notes",
      ].join("\n"),
      () => ({ filters: { and: ['status == "active"'] }, views: [{ type: "table", name: "Active Notes" }] })
    );
    expect(valid.normalized.endsWith("\n")).toBe(true);

    expect(() => validateBaseYaml("")).toThrow(/required/i);
    expect(() => validateBaseYaml("\tviews:\n\t  - type: table")).toThrow(/tabs/i);
    expect(() => validateBaseYaml("- item1\n- item2")).toThrow(/mapping/i);
    expect(() => validateBaseYaml("just plain text without keys")).toThrow(/mapping key/i);
    expect(() => validateBaseYaml('views:\n  - name: "unclosed')).toThrow(/unbalanced quotes/i);
    expect(() =>
      validateBaseYaml("views: invalid", () => ({ views: "not-an-array" }))
    ).toThrow(/'views' must be a YAML list/i);
  });

  it("computes heading patches for append, prepend, and replace", () => {
    const note = [
      "# Title",
      "",
      "## Notes",
      "Line A",
      "",
      "```md",
      "## Notes",
      "Fake heading inside code fence",
      "```",
      "",
      "## Next",
      "Tail",
    ].join("\n");

    const appended = computeHeadingPatch(note, "Notes", "append", "Line B");
    expect(appended).toEqual({ startLine: 9, endLine: 9, replacement: "```\nLine B" });

    const prepended = computeHeadingPatch(note, "## Notes", "prepend", "First!");
    expect(prepended).toEqual({ startLine: 3, endLine: 3, replacement: "## Notes\nFirst!" });

    const replaced = computeHeadingPatch(note, "Notes", "replace", "## Notes\nClean");
    expect(replaced).toEqual({ startLine: 3, endLine: 10, replacement: "## Notes\nClean" });

    expect(() => computeHeadingPatch(note, "Missing", "append", "x")).toThrow(/Heading not found/i);
  });

  it("computes ^block-id patches and rejects missing block IDs", () => {
    const note = [
      "Intro paragraph ^intro-1",
      "",
      "```md",
      "Code line ^fake-block",
      "```",
      "",
      "| Col A | Col B |",
      "| 1 | 2 |",
      "^table-1",
    ].join("\n");

    expect(computeBlockPatch(note, "^intro-1", "replace", "Updated intro")).toEqual({
      startLine: 1,
      endLine: 1,
      replacement: "Updated intro ^intro-1",
    });
    expect(computeBlockPatch(note, "intro-1", "append", "After intro")).toEqual({
      startLine: 1,
      endLine: 1,
      replacement: "Intro paragraph ^intro-1\nAfter intro",
    });
    expect(computeBlockPatch(note, "intro-1", "prepend", "Before intro")).toEqual({
      startLine: 1,
      endLine: 1,
      replacement: "Before intro\nIntro paragraph ^intro-1",
    });
    expect(computeBlockPatch(note, "table-1", "append", "| 3 | 4 |")).toEqual({
      startLine: 9,
      endLine: 9,
      replacement: "| 3 | 4 |\n^table-1",
    });

    expect(() => computeBlockPatch(note, "fake-block", "replace", "x")).toThrow(/Block ID not found/i);
    expect(() => computeBlockPatch(note, "^missing", "append", "x")).toThrow(/Block ID not found: \^missing/);
  });
});
