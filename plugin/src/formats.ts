import { normalizeSafeVaultPath } from "./security";

export interface VaultTaskItem {
  path: string;
  line: number;
  status: string;
  done: boolean;
  text: string;
}

export function ensureExtensionPath(rawPath: string, ext: ".canvas" | ".base"): string {
  const safe = normalizeSafeVaultPath(rawPath);
  const dotIdx = safe.lastIndexOf(".");
  const slashIdx = safe.lastIndexOf("/");
  if (dotIdx > slashIdx) {
    const existingExt = safe.slice(dotIdx).toLowerCase();
    if (existingExt !== ext) {
      throw new Error(`Expected a ${ext} file path, got "${safe}"`);
    }
    return safe;
  }
  return `${safe}${ext}`;
}

export function normalizeCanvasJson(raw: unknown): {
  json: string;
  nodeCount: number;
  edgeCount: number;
} {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Invalid JSON Canvas payload: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Canvas payload must be a JSON object with nodes and edges arrays");
  }
  const obj = parsed as Record<string, unknown>;
  const nodes = obj.nodes === undefined ? [] : obj.nodes;
  const edges = obj.edges === undefined ? [] : obj.edges;
  if (!Array.isArray(nodes) || !Array.isArray(edges)) {
    throw new Error("Canvas nodes and edges must be arrays");
  }

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i] as Record<string, unknown> | null;
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      throw new Error(`Canvas node at index ${i} must be an object`);
    }
    if (typeof node.id !== "string" || !node.id.trim()) {
      throw new Error(`Canvas node at index ${i} requires a non-empty string id`);
    }
    if (typeof node.type !== "string" || !["text", "file", "link", "group"].includes(node.type)) {
      throw new Error(`Canvas node "${node.id}" has unsupported type "${String(node.type)}"`);
    }
    for (const coord of ["x", "y", "width", "height"] as const) {
      if (typeof node[coord] !== "number" || !Number.isFinite(node[coord])) {
        throw new Error(`Canvas node "${node.id}" requires numeric ${coord}`);
      }
    }
  }

  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i] as Record<string, unknown> | null;
    if (!edge || typeof edge !== "object" || Array.isArray(edge)) {
      throw new Error(`Canvas edge at index ${i} must be an object`);
    }
    if (
      typeof edge.id !== "string" ||
      !edge.id.trim() ||
      typeof edge.fromNode !== "string" ||
      !edge.fromNode.trim() ||
      typeof edge.toNode !== "string" ||
      !edge.toNode.trim()
    ) {
      throw new Error(`Canvas edge at index ${i} requires string id, fromNode, and toNode`);
    }
  }

  const normalized = { ...obj, nodes, edges };
  return {
    json: `${JSON.stringify(normalized, null, 2)}\n`,
    nodeCount: nodes.length,
    edgeCount: edges.length,
  };
}

const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const TASK_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([^\]]?)(\]\s+)(.*)$/;

export function extractTasksFromMarkdown(
  vaultPath: string,
  content: string,
  statusFilter: "open" | "done" | "all" = "all"
): VaultTaskItem[] {
  const lines = content.split(/\r?\n/);
  const items: VaultTaskItem[] = [];
  let inFence = false;
  let fenceChar = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;

    const match = TASK_RE.exec(line);
    if (!match) continue;
    const status = (match[2] || " ").slice(0, 1);
    const done = status !== " ";
    if (statusFilter === "open" && done) continue;
    if (statusFilter === "done" && !done) continue;

    items.push({
      path: vaultPath,
      line: i + 1,
      status,
      done,
      text: match[4].trim(),
    });
  }

  return items;
}

export function toggleTaskLineContent(
  lineText: string,
  nextStatus?: string
): { updatedLine: string; status: string; done: boolean } {
  const match = TASK_RE.exec(lineText);
  if (!match) {
    throw new Error("Target line is not a Markdown task checkbox");
  }
  const current = (match[2] || " ").slice(0, 1);
  const resolved =
    typeof nextStatus === "string" && nextStatus.length > 0
      ? nextStatus.slice(0, 1)
      : current === " "
        ? "x"
        : " ";
  return {
    updatedLine: `${match[1]}${resolved}${match[3]}${match[4]}`,
    status: resolved,
    done: resolved !== " ",
  };
}
