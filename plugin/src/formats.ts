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

export function renderTemplateContent(
  templateText: string,
  vars: Record<string, string | number | boolean> = {},
  now = new Date()
): string {
  const iso = now.toISOString();
  const builtIn: Record<string, string> = {
    date: iso.slice(0, 10),
    time: iso.slice(11, 16),
  };
  return templateText.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (full, key: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
      return String(vars[key]);
    }
    if (Object.prototype.hasOwnProperty.call(builtIn, key)) {
      return builtIn[key];
    }
    return full;
  });
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCharCode(Number(num)));
}

export function htmlToMarkdownSimple(html: string): { title: string; markdown: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";

  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  let text = bodyMatch ? bodyMatch[1] : html;

  text = text
    .replace(/<(script|style|noscript|svg|nav|footer|aside)[^>]*>[\s\S]*?<\/\1>/gi, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<pre[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_, code: string) => {
      const clean = decodeHtmlEntities(code.replace(/<[^>]+>/g, "")).trim();
      return `\n\`\`\`\n${clean}\n\`\`\`\n`;
    })
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl: string, inner: string) => {
      const headingText = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
      return headingText ? `\n${"#".repeat(Number(lvl))} ${headingText}\n` : "\n";
    })
    .replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, label: string) => {
      const cleanLabel = decodeHtmlEntities(label.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
      return cleanLabel ? `[${cleanLabel}](${href})` : href;
    })
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, inner: string) => `**${inner.replace(/<[^>]+>/g, "").trim()}**`)
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, inner: string) => `*${inner.replace(/<[^>]+>/g, "").trim()}*`)
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_, inner: string) => `\`${inner.replace(/<[^>]+>/g, "").trim()}\``)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, inner: string) => `\n- ${inner.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()}`)
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner: string) => {
      const q = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
      return q ? `\n> ${q}\n` : "\n";
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|tr)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "");

  const markdown = decodeHtmlEntities(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { title, markdown };
}

export function validateClipUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error(`Refusing to clip private/loopback host: ${host}`);
  }
  return parsed.toString();
}

export interface PatchLineEdit {
  startLine: number;
  endLine: number;
  replacement: string;
}

function hasUnbalancedQuotesOnLine(line: string): boolean {
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === null) {
      if (ch === "#") break; // comment starts outside quotes
      if (ch === "'" || ch === '"') {
        quote = ch;
      }
    } else if (quote === "'") {
      if (ch === "'") {
        if (line[i + 1] === "'") {
          i++; // YAML escaped single quote ''
        } else {
          quote = null;
        }
      }
    } else if (quote === '"') {
      if (ch === "\\") {
        i++; // escaped char inside double quotes
      } else if (ch === '"') {
        quote = null;
      }
    }
  }
  return quote !== null;
}

export function validateBaseYaml(
  rawYaml: string,
  parseYamlFn?: (yaml: string) => unknown
): { normalized: string; parsed?: unknown } {
  if (typeof rawYaml !== "string" || !rawYaml.trim()) {
    throw new Error("YAML content string is required for .base file");
  }

  const lines = rawYaml.split(/\r?\n/);
  let firstContentLine: string | null = null;
  let hasMappingKey = false;
  let inBlockScalarIndent: number | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\t+/.test(line)) {
      throw new Error(`Invalid .base YAML at line ${i + 1}: tabs cannot be used for indentation`);
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const indent = line.length - line.trimStart().length;
    if (inBlockScalarIndent !== null) {
      if (indent > inBlockScalarIndent) {
        continue;
      }
      inBlockScalarIndent = null;
    }

    if (firstContentLine === null) {
      firstContentLine = trimmed;
      if (trimmed.startsWith("-") && !trimmed.startsWith("---")) {
        throw new Error("Invalid .base YAML: root document must be a YAML mapping, not a list");
      }
    }

    if (/^(?:[A-Za-z0-9_.-]+|"[^"]+"|'[^']+')\s*:/.test(trimmed)) {
      hasMappingKey = true;
    }

    if (hasUnbalancedQuotesOnLine(line)) {
      throw new Error(`Invalid .base YAML at line ${i + 1}: unbalanced quotes`);
    }

    if (/:\s*[|>][+-]?\d*\s*(?:#.*)?$/.test(trimmed)) {
      inBlockScalarIndent = indent;
    }
  }

  if (!hasMappingKey) {
    throw new Error("Invalid .base YAML: expected at least one YAML mapping key");
  }

  let parsed: unknown;
  if (parseYamlFn) {
    try {
      parsed = parseYamlFn(rawYaml);
    } catch (err) {
      throw new Error(`Invalid .base YAML: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (parsed !== undefined) {
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid .base YAML: root document must be a YAML mapping");
      }
      const obj = parsed as Record<string, unknown>;
      if (obj.views !== undefined && !Array.isArray(obj.views)) {
        throw new Error("Invalid .base YAML: 'views' must be a YAML list");
      }
    }
  }

  return {
    normalized: rawYaml.endsWith("\n") ? rawYaml : `${rawYaml}\n`,
    parsed,
  };
}

export function computeHeadingPatch(
  fullText: string,
  headingQuery: string,
  operation: "append" | "prepend" | "replace",
  content: string
): PatchLineEdit {
  const cleanQuery = headingQuery.replace(/^#+\s*/, "").trim().toLowerCase();
  if (!cleanQuery) {
    throw new Error("Heading target is required for heading patch");
  }

  const lines = fullText.split(/\r?\n/);
  let inFence = false;
  let fenceChar = "";
  let startIdx = -1;
  let targetLevel = 0;
  let endIdx = lines.length - 1;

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

    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (!headingMatch) continue;
    const level = headingMatch[1].length;
    const title = headingMatch[2].trim().toLowerCase();

    if (startIdx === -1) {
      if (title === cleanQuery) {
        startIdx = i;
        targetLevel = level;
      }
    } else if (level <= targetLevel) {
      endIdx = i - 1;
      break;
    }
  }

  if (startIdx === -1) {
    throw new Error(`Heading not found: ${headingQuery}`);
  }

  if (operation === "replace") {
    return {
      startLine: startIdx + 1,
      endLine: endIdx + 1,
      replacement: content,
    };
  }

  if (operation === "prepend") {
    return {
      startLine: startIdx + 1,
      endLine: startIdx + 1,
      replacement: content ? `${lines[startIdx]}\n${content}` : lines[startIdx],
    };
  }

  if (operation === "append") {
    let insertAfter = endIdx;
    while (insertAfter > startIdx && lines[insertAfter].trim() === "") {
      insertAfter--;
    }
    return {
      startLine: insertAfter + 1,
      endLine: insertAfter + 1,
      replacement: content ? `${lines[insertAfter]}\n${content}` : lines[insertAfter],
    };
  }

  throw new Error(`Unsupported patch operation: ${String(operation)}`);
}

export function computeBlockPatch(
  fullText: string,
  rawBlockId: string,
  operation: "append" | "prepend" | "replace",
  content: string
): PatchLineEdit {
  const blockId = rawBlockId.trim().replace(/^\^/, "");
  if (!blockId) {
    throw new Error("Block target ID is required for block patch");
  }

  const escaped = blockId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blockRe = new RegExp(`(?:^|\\s)\\^${escaped}\\s*$`);
  const lines = fullText.split(/\r?\n/);
  let inFence = false;
  let fenceChar = "";
  let blockLineIdx = -1;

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

    if (blockRe.test(line)) {
      blockLineIdx = i;
      break;
    }
  }

  if (blockLineIdx === -1) {
    throw new Error(`Block ID not found: ^${blockId}`);
  }

  const origLine = lines[blockLineIdx];
  const isStandaloneMarker = origLine.trim() === `^${blockId}`;
  let blockStartIdx = blockLineIdx;
  if (isStandaloneMarker) {
    while (blockStartIdx > 0 && lines[blockStartIdx - 1].trim() !== "" && !/^#{1,6}\s/.test(lines[blockStartIdx - 1])) {
      blockStartIdx--;
    }
  }

  if (operation === "prepend") {
    return {
      startLine: blockStartIdx + 1,
      endLine: blockStartIdx + 1,
      replacement: content ? `${content}\n${lines[blockStartIdx]}` : lines[blockStartIdx],
    };
  }

  if (operation === "append") {
    if (isStandaloneMarker) {
      return {
        startLine: blockLineIdx + 1,
        endLine: blockLineIdx + 1,
        replacement: content ? `${content}\n${origLine}` : origLine,
      };
    }
    return {
      startLine: blockLineIdx + 1,
      endLine: blockLineIdx + 1,
      replacement: content ? `${origLine}\n${content}` : origLine,
    };
  }

  if (operation === "replace") {
    const hasBlockSuffix = blockRe.test(content);
    const trimmedContent = content.replace(/\s+$/, "");
    let replacement: string;
    if (hasBlockSuffix) {
      replacement = content;
    } else if (!trimmedContent) {
      replacement = `^${blockId}`;
    } else if (isStandaloneMarker || trimmedContent.includes("\n")) {
      replacement = `${trimmedContent}\n^${blockId}`;
    } else {
      replacement = `${trimmedContent} ^${blockId}`;
    }
    return {
      startLine: blockStartIdx + 1,
      endLine: blockLineIdx + 1,
      replacement,
    };
  }

  throw new Error(`Unsupported patch operation: ${String(operation)}`);
}
