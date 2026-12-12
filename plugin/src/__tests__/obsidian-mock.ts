// Minimal runtime stub so Vite/Vitest can resolve the external "obsidian" package in Node tests.
export class App {}
export class TFile {}
export class TFolder {}
export class MarkdownView {}
export class Modal {}
export class Notice {}
export class Plugin {}
export class PluginSettingTab {}
export class Setting {}
export function requestUrl(): Promise<never> {
  return Promise.reject(new Error("requestUrl is not mocked"));
}
export function parseYaml(): unknown {
  return undefined;
}
