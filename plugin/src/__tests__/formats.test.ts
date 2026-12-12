import { describe, expect, it } from "vitest";
import {
  ensureExtensionPath,
  extractTasksFromMarkdown,
  normalizeCanvasJson,
  toggleTaskLineContent,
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
});
