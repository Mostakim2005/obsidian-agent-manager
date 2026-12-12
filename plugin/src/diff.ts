export interface DiffLine {
  type: "context" | "removed" | "added";
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface DiffResult {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  hasChanges: boolean;
}

export interface CollapsedDiffEntry {
  kind: "line" | "hunk";
  line?: DiffLine;
  collapsedCount?: number;
}

const MAX_DP_CELLS = 250_000;

export function computeLineDiff(before: string, after: string): DiffResult {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);

  if (before === after) {
    return {
      lines: a.map((text, idx) => ({
        type: "context",
        oldLine: idx + 1,
        newLine: idx + 1,
        text,
      })),
      addedCount: 0,
      removedCount: 0,
      hasChanges: false,
    };
  }

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const lines: DiffLine[] = [];
  for (let i = 0; i < prefix; i++) {
    lines.push({ type: "context", oldLine: i + 1, newLine: i + 1, text: a[i] });
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  let addedCount = 0;
  let removedCount = 0;

  if (aMid.length * bMid.length <= MAX_DP_CELLS) {
    const m = aMid.length;
    const n = bMid.length;
    const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (aMid[i] === bMid[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        lines.push({
          type: "context",
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
          text: aMid[i],
        });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        lines.push({
          type: "removed",
          oldLine: prefix + i + 1,
          newLine: null,
          text: aMid[i],
        });
        removedCount++;
        i++;
      } else {
        lines.push({
          type: "added",
          oldLine: null,
          newLine: prefix + j + 1,
          text: bMid[j],
        });
        addedCount++;
        j++;
      }
    }
    while (i < m) {
      lines.push({
        type: "removed",
        oldLine: prefix + i + 1,
        newLine: null,
        text: aMid[i],
      });
      removedCount++;
      i++;
    }
    while (j < n) {
      lines.push({
        type: "added",
        oldLine: null,
        newLine: prefix + j + 1,
        text: bMid[j],
      });
      addedCount++;
      j++;
    }
  } else {
    for (let i = 0; i < aMid.length; i++) {
      lines.push({
        type: "removed",
        oldLine: prefix + i + 1,
        newLine: null,
        text: aMid[i],
      });
      removedCount++;
    }
    for (let j = 0; j < bMid.length; j++) {
      lines.push({
        type: "added",
        oldLine: null,
        newLine: prefix + j + 1,
        text: bMid[j],
      });
      addedCount++;
    }
  }

  for (let k = 0; k < suffix; k++) {
    const oldIdx = a.length - suffix + k;
    const newIdx = b.length - suffix + k;
    lines.push({
      type: "context",
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
      text: a[oldIdx],
    });
  }

  return {
    lines,
    addedCount,
    removedCount,
    hasChanges: addedCount > 0 || removedCount > 0,
  };
}

export function collapseDiffContext(lines: DiffLine[], contextRadius = 3): CollapsedDiffEntry[] {
  if (lines.length === 0) return [];
  const keep = new Uint8Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].type !== "context") {
      const start = Math.max(0, i - contextRadius);
      const end = Math.min(lines.length - 1, i + contextRadius);
      for (let j = start; j <= end; j++) {
        keep[j] = 1;
      }
    }
  }

  const out: CollapsedDiffEntry[] = [];
  let hiddenRun = 0;
  for (let i = 0; i < lines.length; i++) {
    if (keep[i]) {
      if (hiddenRun > 0) {
        out.push({ kind: "hunk", collapsedCount: hiddenRun });
        hiddenRun = 0;
      }
      out.push({ kind: "line", line: lines[i] });
    } else {
      hiddenRun++;
    }
  }
  if (hiddenRun > 0) {
    out.push({ kind: "hunk", collapsedCount: hiddenRun });
  }
  return out;
}

function formatFrontmatterValue(value: unknown): string {
  if (typeof value === "string") {
    return /^[A-Za-z0-9_./-]+$/.test(value) ? value : JSON.stringify(value);
  }
  return JSON.stringify(value);
}

export function previewFrontmatterPatch(content: string, patch: Record<string, unknown>): string {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(content);
  const keys = Object.keys(patch);
  if (keys.length === 0) return content;

  if (!fmMatch) {
    const fmLines = keys.map((k) => `${k}: ${formatFrontmatterValue(patch[k])}`);
    return `---\n${fmLines.join("\n")}\n---\n${content ? `\n${content}` : ""}`;
  }

  const existingLines = fmMatch[1].split(/\r?\n/);
  const remaining = new Set(keys);
  const updatedLines = existingLines.map((line) => {
    const keyMatch = /^([A-Za-z0-9_.-]+)\s*:/.exec(line);
    if (keyMatch && Object.prototype.hasOwnProperty.call(patch, keyMatch[1])) {
      const key = keyMatch[1];
      remaining.delete(key);
      return `${key}: ${formatFrontmatterValue(patch[key])}`;
    }
    return line;
  });

  for (const key of keys) {
    if (remaining.has(key)) {
      updatedLines.push(`${key}: ${formatFrontmatterValue(patch[key])}`);
    }
  }

  const body = content.slice(fmMatch[0].length);
  return `---\n${updatedLines.join("\n")}\n---${fmMatch[2]}${body}`;
}
