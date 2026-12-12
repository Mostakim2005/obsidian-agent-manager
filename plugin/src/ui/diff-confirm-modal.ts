import { App, Modal } from "obsidian";
import { collapseDiffContext, computeLineDiff } from "../diff";

export interface DiffConfirmModalOptions {
  title: string;
  vaultPath: string;
  mode: string;
  before: string;
  after: string;
  acceptLabel?: string;
  rejectLabel?: string;
  onDecision: (accepted: boolean) => void;
}

export class DiffConfirmModal extends Modal {
  private settled = false;

  constructor(app: App, private readonly options: DiffConfirmModalOptions) {
    super(app);
  }

  private settle(accepted: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.close();
    this.options.onDecision(accepted);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("oam-root", "oam-diff-modal");

    if (this.modalEl && typeof this.modalEl.setAttribute === "function") {
      this.modalEl.setAttribute("aria-label", this.options.title);
    }

    contentEl.createEl("h3", { text: this.options.title });

    const diff = computeLineDiff(this.options.before, this.options.after);
    const meta = contentEl.createDiv({ cls: "oam-meta-card" });
    meta.createDiv({ text: `File: ${this.options.vaultPath} · Mode: ${this.options.mode}` });
    meta.createDiv({
      text: `+${diff.addedCount} added · -${diff.removedCount} removed`,
      cls: "oam-diff-stats",
      attr: { role: "status", "aria-live": "polite" },
    });

    const diffContainer = contentEl.createDiv({
      cls: "oam-diff-view",
      attr: {
        role: "region",
        "aria-label": "Proposed before and after line diff",
        tabindex: "0",
      },
    });

    if (!diff.hasChanges) {
      diffContainer.createDiv({
        text: "No textual changes detected.",
        cls: "oam-empty-state",
      });
    } else {
      const entries = collapseDiffContext(diff.lines, 3);
      for (const entry of entries) {
        if (entry.kind === "hunk") {
          diffContainer.createDiv({
            text: `⋯ ${entry.collapsedCount ?? 0} unchanged line(s) ⋯`,
            cls: "oam-diff-hunk",
          });
          continue;
        }
        const line = entry.line!;
        const prefix = line.type === "added" ? "+" : line.type === "removed" ? "-" : " ";
        const row = diffContainer.createDiv({
          cls: `oam-diff-line oam-diff-${line.type}`,
        });
        row.createEl("span", {
          text: line.oldLine !== null ? String(line.oldLine) : "",
          cls: "oam-diff-gutter",
          attr: { "aria-hidden": "true" },
        });
        row.createEl("span", {
          text: line.newLine !== null ? String(line.newLine) : "",
          cls: "oam-diff-gutter",
          attr: { "aria-hidden": "true" },
        });
        row.createEl("span", {
          text: prefix,
          cls: "oam-diff-prefix",
          attr: { "aria-label": line.type === "added" ? "added" : line.type === "removed" ? "removed" : "context" },
        });
        row.createEl("span", {
          text: line.text.length > 0 ? line.text : " ",
          cls: "oam-diff-text",
        });
      }
    }

    const actions = contentEl.createDiv({ cls: "oam-confirm-actions" });
    const rejectBtn = actions.createEl("button", {
      text: this.options.rejectLabel ?? "Reject",
      attr: { type: "button", "aria-label": "Reject proposed edit" },
    });
    rejectBtn.addEventListener("click", () => this.settle(false));

    const acceptBtn = actions.createEl("button", {
      text: this.options.acceptLabel ?? "Accept edit",
      cls: "mod-cta",
      attr: { type: "button", "aria-label": "Accept and apply proposed edit" },
    });
    acceptBtn.addEventListener("click", () => this.settle(true));

    if (this.scope && typeof this.scope.register === "function") {
      this.scope.register([], "Escape", () => {
        this.settle(false);
        return false;
      });
      this.scope.register(["Mod"], "Enter", () => {
        this.settle(true);
        return false;
      });
    }

    rejectBtn.focus();
  }

  onClose(): void {
    if (!this.settled) {
      this.settled = true;
      this.options.onDecision(false);
    }
    this.contentEl.empty();
  }
}

export function confirmDiffWithModal(
  app: App,
  options: Omit<DiffConfirmModalOptions, "onDecision">
): Promise<boolean> {
  return new Promise((resolve) => {
    new DiffConfirmModal(app, {
      ...options,
      onDecision: (accepted) => resolve(accepted),
    }).open();
  });
}
