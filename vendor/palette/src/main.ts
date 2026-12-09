import { Editor, EventRef, Menu, Notice, Plugin, TAbstractFile, TFile, TFolder } from "obsidian";
import { CanvasAdapter } from "./canvas/canvas-adapter";
import { CanvasMetadataController } from "./canvas/canvas-metadata-controller";
import { CanvasCaptionControl } from "./canvas/canvas-caption-control";
import { CanvasNodeToolbarController } from "./canvas/canvas-node-toolbar-controller";
import { createId } from "./core/ids";
import { PaletteStore } from "./core/store";
import type { PaletteItem } from "./core/types";
import { PaletteEditorManager } from "./editor/editor-manager";

// UCT supplies its own Mini Palette before onload; only these calls are made on it here.
interface MiniPaletteLike { open(): void; toggle(): void; mount(): void; destroy(): void; }

export default class CanvasPalettePlugin extends Plugin {
  private lastCanvasPath: string | null = null;
  store = new PaletteStore(this);
  canvas = new CanvasAdapter(
    this.app,
    (itemId, canvasPath, nodeIds) => this.store.recordCanvasPlacement(itemId, canvasPath, nodeIds),
    (canvasPath, nodeId) => this.store.getCanvasNodeMetadata(canvasPath, nodeId),
    (canvasPath, records) => this.store.restoreCanvasNodeMetadata(canvasPath, records),
    (item, canvasPath) => this.store.linkedCanvasNodes(item).filter((location) => location.canvasPath === canvasPath).map((location) => location.nodeId),
    (itemId, canvasPath, removedNodeIds, newNodeIds, existingNodeIds) => this.store.replaceCanvasPlacement(itemId, canvasPath, removedNodeIds, newNodeIds, existingNodeIds)
  );
  canvasMetadata = new CanvasMetadataController(this, this.canvas);
  canvasCaptionControl = new CanvasCaptionControl(this, this.canvas);
  canvasToolbar = new CanvasNodeToolbarController(this.canvas, {
    editMetadata: (nodes) => this.editCanvasNodesMetadata(nodes),
    collectToMini: (anchor) => void this.collectCanvasSelection(anchor),
    cutToMini: () => void this.cutCanvasSelection(),
    isLinked: (canvasPath, nodeId) => Boolean(this.store.linkedItemForNode(canvasPath, nodeId)),
    unlink: (canvasPath, nodeId) => {
      if (this.store.unlinkCanvasNode(canvasPath, nodeId)) new Notice("Canvas node unlinked from Palette. Its Front, Back, and Metadata were preserved.");
    }
  });
  declare miniPalette: MiniPaletteLike;
  editorManager = new PaletteEditorManager(this.app, this);

  async onload(): Promise<void> {
    await this.store.load();
    this.app.workspace.onLayoutReady(() => window.setTimeout(() => {
      if (!this.store.repairIndependentImageReferences()) return;
      this.store.changed(); new Notice("독립 이미지 카드의 원본 경로를 복구했습니다.");
    }, 0));
    this.lastCanvasPath = this.store.data.uiState.lastCanvasPath;
    // UCT owns the Mini drag transaction and placement overlay.
    this.register(this.canvasToolbar.mount(this.app.workspace.containerEl.ownerDocument));
    this.register(this.store.subscribe((change) => { if (change.kind === "selection" || change.kind === "ui") return; this.canvasMetadata.refreshSoon(); this.canvasCaptionControl.refresh(); this.canvasToolbar.refreshSoon(); }));


    this.addRibbonIcon("panels-top-left", "Toggle Canvas Mini Palette", () => this.miniPalette.toggle());

    this.addCommand({ id: "open-mini-palette", name: "Toggle Mini Palette on Canvas", callback: () => this.miniPalette.toggle() });
    this.addCommand({ id: "collect-canvas-selection", name: "Collect selected Canvas items", callback: () => void this.collectCanvasSelection() });
    this.addCommand({ id: "cut-canvas-selection", name: "Cut selected Canvas items to Mini Palette", callback: () => void this.cutCanvasSelection() });
    this.addCommand({ id: "collect-selected-text", name: "Collect selected text as card", editorCheckCallback: (checking, editor, view) => {
      const selection = editor.getSelection();
      if (!selection) return false;
      if (!checking) this.collectText(selection, view.file?.path, { from: editor.getCursor("from"), to: editor.getCursor("to") });
      return true;
    }});
    const workspaceEvents = this.app.workspace as unknown as { on: (name: string, callback: (...args: unknown[]) => unknown) => EventRef };
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor) => this.addCanvasTextCollectionMenu(menu, editor)));
    this.registerEvent(this.app.vault.on("delete", (file) => this.store.reconcileDeletedFile(file.path, file instanceof TFolder)));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => void this.handleVaultRename(file, oldPath)));
    this.registerEvent(this.app.vault.on("create", (file) => { if (file instanceof TFile && file.extension.toLowerCase() === "md") void this.reconnectMovedMarkdown(file); }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
      const activeCanvas = this.canvas.activeCanvasContext();
      const context = activeCanvas ?? this.canvas.activeContext(this.lastCanvasPath);
      if (context) {
        if (activeCanvas) {
          this.lastCanvasPath = activeCanvas.file.path;
          if (this.store.data.uiState.lastCanvasPath !== activeCanvas.file.path) {
            this.store.data.uiState.lastCanvasPath = activeCanvas.file.path;
            // Only a setting changed: switching tabs used to rewrite the whole Mini library every time.
            this.store.changed({ kind: "all" }, true);
          }
        }
        this.miniPalette.mount(); this.canvasCaptionControl.mount();
      }
      else { this.miniPalette.destroy(); this.canvasCaptionControl.destroy(); }
      this.canvasMetadata.refreshSoon();
      this.canvasToolbar.refreshSoon();
    }));
    this.registerEvent(workspaceEvents.on("layout-change", () => { this.canvasMetadata.refreshSoon(); this.canvasCaptionControl.mount(); this.canvasToolbar.refreshSoon(); }));
    const initialCanvas = this.canvas.activeContext();
    if (initialCanvas) {
      this.lastCanvasPath = initialCanvas.file.path;
      this.store.data.uiState.lastCanvasPath = initialCanvas.file.path;
      this.miniPalette.mount(); this.canvasCaptionControl.mount();
    }
    this.canvasMetadata.refreshSoon();
  }

  async onunload(): Promise<void> { this.canvasToolbar.destroy(); this.canvasMetadata.destroy(); this.canvasCaptionControl.destroy(); this.miniPalette.destroy(); await this.editorManager.close(); await this.store.flush(); }

  collectText(text: string, sourcePath?: string, textRange?: { from: { line: number; ch: number }; to: { line: number; ch: number } }): void {
    const now = Date.now();
    this.store.addPending({ id: createId("card"), type: "card", displayTitle: text.split(/\r?\n/, 1)[0].slice(0, 60) || "Text scrap", tags: [], label: "", caption: "Text scrap", backContent: "", facesEnabled: false, createdAt: now, modifiedAt: now, origin: { filePath: sourcePath, textRange }, canvasPlacements: [], content: text });
    new Notice("Text collected in Mini Palette");
  }

  // UCT replaces this method; the anchor lets it show the group/individual choice.
  async collectCanvasSelection(_anchor?: HTMLElement): Promise<void> {
    const items = await this.canvas.collectSelection();
    if (items.length === 0) return;
    const collected = this.store.collectCanvasItems(items);
    this.store.data.uiState.miniPalette.tab = "collect";
    this.miniPalette.open();
    new Notice(`${collected.length} Canvas item${collected.length === 1 ? "" : "s"} collected in Mini Palette.`);
  }

  async cutCanvasSelection(): Promise<void> {
    const cut = await this.canvas.cutSelection();
    if (!cut) return;
    if (this.store.reconcileCanvasLinks(cut.canvasPath, cut.remainingNodeIds)) this.store.changed();
    this.store.collectCanvasItems([cut.item]);
    this.store.data.uiState.miniPalette.tab = "collect";
    this.miniPalette.open();
    new Notice("Selected Canvas items were cut to Mini Palette.");
  }

  // UCT replaces this with its own label editor.
  editCanvasNodesMetadata(_nodes: unknown[]): void {}

  private addCanvasTextCollectionMenu(menu: Menu, editor: Editor): void {
    const text = editor.getSelection();
    const context = this.canvas.activeContext();
    if (!text || !context) return;
    const range = { from: editor.getCursor("from"), to: editor.getCursor("to") };
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("Canvas Palette — collect selected text").setIcon("library-big").setIsLabel(true));
    menu.addItem((item) => item.setTitle("Collect text to Mini Palette").setIcon("inbox").onClick(() => this.collectCanvasTextToMini(text, context.file.path, range)));
  }

  private textItem(text: string, canvasPath: string, textRange: { from: { line: number; ch: number }; to: { line: number; ch: number } }): PaletteItem {
    const now = Date.now();
    return { id: createId("card"), type: "card", displayTitle: text.split(/\r?\n/, 1)[0].slice(0, 60) || "Text scrap", tags: [], label: "", caption: "Text scrap", backContent: "", facesEnabled: false, createdAt: now, modifiedAt: now, origin: { canvasPath, textRange }, canvasPlacements: [], content: text };
  }

  private collectCanvasTextToMini(text: string, canvasPath: string, textRange: { from: { line: number; ch: number }; to: { line: number; ch: number } }): void {
    this.store.addPending(this.textItem(text, canvasPath, textRange));
    this.store.data.uiState.miniPalette.tab = "collect";
    this.miniPalette.open();
    new Notice("Selected Canvas text collected in Mini Palette.");
  }

  // UCT replaces this; it keeps the library and label records in step with the rename.
  async handleVaultRename(_file: TAbstractFile, _oldPath: string): Promise<void> {}

  private async reconnectMovedMarkdown(file: TFile): Promise<void> {
    const deleted = this.store.allItems().filter((item) => item.type === "markdown" && Boolean(item.sourceDeletedAt) && Boolean(item.origin.filePath));
    if (deleted.length === 0) return;
    try {
      const content = await this.app.vault.cachedRead(file);
      const matches = deleted.filter((item) => item.content === content && item.origin.filePath?.split("/").pop()?.toLocaleLowerCase() === file.name.toLocaleLowerCase());
      const previousPaths = [...new Set(matches.map((item) => item.origin.filePath).filter((path): path is string => Boolean(path)))];
      if (previousPaths.length !== 1) return;
      const relatedItems = deleted.filter((item) => item.origin.filePath === previousPaths[0]);
      const item = this.store.restoreSource(matches[0].id, file.path);
      if (!item) return;
      for (const related of relatedItems) await this.canvas.renameLinkedFileNodes(this.store.linkedCanvasNodes(related), file.path);
      new Notice(`Canvas Palette followed ${file.name} to its new folder.`);
    } catch (error) { console.error("Canvas Palette failed to reconnect a moved Markdown source", error); }
  }

  async openOriginal(item: PaletteItem): Promise<void> {
    if (item.origin.canvasPath && item.origin.canvasNodeId && await this.canvas.revealNode(item.origin.canvasPath, item.origin.canvasNodeId)) return;
    const sourcePath = item.origin.filePath ?? ((item.type === "image" || item.type === "video") ? item.sourceReferencePath : undefined);
    if (sourcePath) {
      const file = this.app.vault.getAbstractFileByPath(sourcePath);
      if (file instanceof TFile) { await this.app.workspace.getLeaf("tab").openFile(file); return; }
    }
    new Notice("The original item is unavailable.");
  }

  openWebLink(item: PaletteItem): void {
    const url = item.webLink?.url ?? "";
    if (!/^https?:\/\//i.test(url)) { new Notice("Only http and https web links can be opened."); return; }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  // UCT replaces this; the store calls it when an item changes.
  async syncPaletteItemToCanvas(_item: PaletteItem): Promise<void> {}

}
