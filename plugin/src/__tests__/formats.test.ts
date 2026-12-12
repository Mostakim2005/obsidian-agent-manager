import { describe, expect, it } from "vitest";
import {
  ensureExtensionPath,
  extractTasksFromMarkdown,
  htmlToMarkdownSimple,
  normalizeCanvasJson,
  renderTemplateContent,
  toggleTaskLineContent,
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
});
