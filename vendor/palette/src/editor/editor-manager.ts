import { itemTitle } from "../../../../src/plain-title";
import { App, Notice, TFile } from "obsidian";
import type CanvasPalettePlugin from "../main";
import { FloatingEditor } from "./floating-editor";
import type { PaletteEditorTarget } from "./native-markdown-editor";

export class PaletteEditorManager {
  private activeEditor: FloatingEditor | null = null;
  constructor(private readonly app: App, private readonly plugin: CanvasPalettePlugin) {}

  async openItem(itemId: string): Promise<boolean> {
    const target = await this.buildTarget(itemId);
    if (!target) return false;
    return this.openTarget(target, (text) => {
      const item = this.plugin.store.data.items[itemId];
      if (!item) return;
      this.plugin.store.updateItem(itemId, { displayTitle: item.displayTitle, tags: item.tags, label: item.label, caption: item.caption, content: text });
    });
  }

  private async openTarget(target: PaletteEditorTarget, onSave: (text: string) => void): Promise<boolean> {
    if (this.activeEditor) await this.activeEditor.close(true);
    const editor = new FloatingEditor(
      this.app,
      target,
      this.plugin.store.data.uiState.quickEditor,
      onSave,
      () => this.plugin.store.changed(),
      () => { if (this.activeEditor === editor) this.activeEditor = null; }
    );
    this.activeEditor = editor;
    try { await editor.open(); }
    catch (error) {
      this.activeEditor = null;
      const message = error instanceof Error ? error.message : String(error);
      new Notice(`편집기를 열지 못했습니다: ${message}`);
    }
    return true;
  }

  async close(): Promise<void> { await this.activeEditor?.close(true); }

  private async buildTarget(itemId: string): Promise<PaletteEditorTarget | null> {
    const item = this.plugin.store.data.items[itemId];
    if (!item || (item.type !== "card" && item.type !== "markdown")) return null;
    if (item.type === "markdown") {
      const file = item.origin.filePath ? this.app.vault.getAbstractFileByPath(item.origin.filePath) : null;
      if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md") {
        new Notice("원본 Markdown 파일을 찾지 못했습니다.");
        return null;
      }
      return { itemId, kind: "file", file, title: itemTitle(item), initialText: await this.app.vault.cachedRead(file) };
    }
    return { itemId, kind: "card", file: null, title: itemTitle(item), initialText: item.content ?? "" };
  }
}
