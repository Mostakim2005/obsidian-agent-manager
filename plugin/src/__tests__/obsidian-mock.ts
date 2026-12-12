// Runtime mock for external "obsidian" package in Vitest (aliased via vitest.config.mjs).

export interface ElementCreateOpts {
  text?: string;
  cls?: string;
  attr?: Record<string, string>;
}

export class MockElement {
  children: MockElement[] = [];
  classes = new Set<string>();
  attrs: Record<string, string> = {};
  listeners = new Map<string, Array<() => void>>();
  text = "";
  focused = false;

  constructor(public readonly tag: string, opts?: ElementCreateOpts) {
    if (opts?.text !== undefined) this.text = opts.text;
    if (opts?.cls) this.addClass(...opts.cls.split(/\s+/).filter(Boolean));
    if (opts?.attr) Object.assign(this.attrs, opts.attr);
  }

  empty(): void {
    this.children = [];
    this.text = "";
  }

  addClass(...names: string[]): void {
    for (const n of names) this.classes.add(n);
  }

  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }

  createEl(tag: string, opts?: ElementCreateOpts): MockElement {
    const child = new MockElement(tag, opts);
    this.children.push(child);
    return child;
  }

  createDiv(opts?: ElementCreateOpts): MockElement {
    return this.createEl("div", opts);
  }

  addEventListener(evt: string, cb: () => void): void {
    const arr = this.listeners.get(evt) ?? [];
    arr.push(cb);
    this.listeners.set(evt, arr);
  }

  click(): void {
    for (const cb of this.listeners.get("click") ?? []) cb();
  }

  focus(): void {
    this.focused = true;
  }

  findAll(predicate: (el: MockElement) => boolean): MockElement[] {
    const out: MockElement[] = [];
    if (predicate(this)) out.push(this);
    for (const child of this.children) {
      out.push(...child.findAll(predicate));
    }
    return out;
  }
}

export interface MockEditor {
  value: string;
  replaceRangeCalls: Array<{ text: string; from: { line: number; ch: number }; to: { line: number; ch: number } }>;
  getValue: () => string;
  lineCount: () => number;
  getLine: (line: number) => string;
  replaceRange: (text: string, from: { line: number; ch: number }, to: { line: number; ch: number }) => void;
  replaceSelection: (text: string) => void;
  getSelection: () => string;
}

export class MockTFile {
  stat = { ctime: 1, mtime: 2, size: 10 };
  constructor(public path: string, public basename = path.split("/").pop() ?? path) {}
}

export class MockMarkdownView {
  constructor(public file: MockTFile | null, public editor: MockEditor) {}
}

export const modalInstances: MockModal[] = [];

export class MockModal {
  contentEl = new MockElement("div");
  modalEl = new MockElement("div");
  scopeHandlers: Array<{ mods: string[]; key: string; cb: () => boolean }> = [];
  scope = {
    register: (mods: string[], key: string, cb: () => boolean) => {
      this.scopeHandlers.push({ mods, key, cb });
    },
  };
  isOpen = false;

  constructor(public app: unknown) {
    modalInstances.push(this);
  }

  open(): void {
    this.isOpen = true;
    this.onOpen();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.onClose();
  }

  onOpen(): void {}
  onClose(): void {}
}

export class App {}
export class TFolder {}
export const TFile = MockTFile;
export const MarkdownView = MockMarkdownView;
export const Modal = MockModal;
export class Notice {}
export class Plugin {}
export class PluginSettingTab {}
export class Setting {}

export function requestUrl(): Promise<never> {
  return Promise.reject(new Error("requestUrl is not mocked"));
}

export function parseYaml(yaml: string): unknown {
  if (yaml.includes("bad: [unclosed")) {
    throw new Error("unexpected end of the stream");
  }
  if (yaml.trim() === "just-a-string") {
    return "just-a-string";
  }
  if (yaml.includes("views: invalid")) {
    return { views: "invalid" };
  }
  return { views: [{ type: "table", name: "Study" }] };
}
