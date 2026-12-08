import { Editor, EventRef, Menu, Notice, Plugin, TAbstractFile, TFile, TFolder } from "obsidian";
import { CanvasAdapter, type CanvasRuntimeNodeLike } from "./canvas/canvas-adapter";
import { ExportPlacementController } from "./canvas/export-placement-controller";
import { CanvasMetadataController } from "./canvas/canvas-metadata-controller";
import { CanvasCaptionControl } from "./canvas/canvas-caption-control";
import { CanvasNodeToolbarController } from "./canvas/canvas-node-toolbar-controller";
import { TextScrapHighlights } from "./canvas/text-scrap-highlights";
import { createId } from "./core/ids";
import { extractHighlights, type HighlightBlock, type HighlightCanvasLayout, type HighlightExportDestination } from "./core/highlight-export";
import { PaletteStore } from "./core/store";
import type { PaletteItem } from "./core/types";
import { PaletteEditorManager } from "./editor/editor-manager";
import { CanvasTargetModal, ConfirmExportDuplicateModal } from "./ui/modal";
import { HighlightCanvasLayoutModal, HighlightExportModal } from "./ui/highlight-export-modal";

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
  exportPlacement = new ExportPlacementController(this.canvas);
  canvasMetadata = new CanvasMetadataController(this, this.canvas);
  canvasCaptionControl = new CanvasCaptionControl(this, this.canvas);
  canvasToolbar = new CanvasNodeToolbarController(this.canvas, {
    editMetadata: (nodes) => this.editCanvasNodesMetadata(nodes),
    collectToMini: (anchor) => void this.collectCanvasSelection(anchor),
    cutToMini: () => void this.cutCanvasSelection(),
    supportsFaces: (node) => this.canvas.supportsFrontBack(node),
    facesEnabled: (canvasPath, nodeId) => this.store.getCanvasNodeMetadata(canvasPath, nodeId)?.facesEnabled ?? false,
    enableFaces: (canvasPath, nodeId) => {
      this.store.enableCanvasNodeFaces(canvasPath, nodeId);
      new Notice("Front / Back enabled for this Canvas node.");
    },
    disableFaces: (canvasPath, nodeId) => {
      this.store.disableCanvasNodeFaces(canvasPath, nodeId);
      new Notice("Front / Back removed from this material.");
    },
    isLinked: (canvasPath, nodeId) => Boolean(this.store.linkedItemForNode(canvasPath, nodeId)),
    unlink: (canvasPath, nodeId) => {
      if (this.store.unlinkCanvasNode(canvasPath, nodeId)) new Notice("Canvas node unlinked from Palette. Its Front, Back, and Metadata were preserved.");
    }
  });
  textScrapHighlights = new TextScrapHighlights(this);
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
    this.registerEditorExtension(this.textScrapHighlights.extension());
    this.register(this.store.subscribe((change) => { if (change.kind === "selection" || change.kind === "ui") return; this.textScrapHighlights.refreshVisibleEditors(); this.canvasMetadata.refreshSoon(); this.canvasCaptionControl.refresh(); this.canvasToolbar.refreshSoon(); }));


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
    this.registerEvent(workspaceEvents.on("canvas:node-menu", (menu, node) => this.addCanvasHighlightMenu(menu as Menu, node as CanvasRuntimeNodeLike)));
    this.registerEvent(this.app.vault.on("delete", (file) => this.store.reconcileDeletedFile(file.path, file instanceof TFolder)));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => void this.handleVaultRename(file, oldPath)));
    this.registerEvent(this.app.vault.on("create", (file) => { if (file instanceof TFile && file.extension.toLowerCase() === "md") void this.reconnectMovedMarkdown(file); }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
      const activeCanvas = this.canvas.activeCanvasContext();
      const context = activeCanvas ?? this.canvas.activeContext(this.lastCanvasPath);
      if (!this.exportPlacement.isFor(context)) this.exportPlacement.cancel();
      if (context) {
        if (activeCanvas) {
          this.lastCanvasPath = activeCanvas.file.path;
          if (this.store.data.uiState.lastCanvasPath !== activeCanvas.file.path) {
            this.store.data.uiState.lastCanvasPath = activeCanvas.file.path;
            this.store.changed();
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

  async onunload(): Promise<void> { this.exportPlacement.cancel(); this.canvasToolbar.destroy(); this.canvasMetadata.destroy(); this.canvasCaptionControl.destroy(); this.miniPalette.destroy(); await this.editorManager.close(); await this.store.flush(); }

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

  exportCanvasHighlights(node: CanvasRuntimeNodeLike): void {
    const source = node.getData?.();
    if (source?.type !== "text") return;
    const highlights = extractHighlights(source.text ?? "");
    if (highlights.length === 0) { new Notice("이 카드에서 내보낼 하이라이트를 찾을 수 없습니다."); return; }
    const title = highlights[0].title;
    new HighlightExportModal(this.app, highlights.length, (destination) => this.chooseHighlightDestination(title, highlights, destination)).open();
  }

  private chooseHighlightDestination(sourceTitle: string, highlights: HighlightBlock[], destination: HighlightExportDestination): void {
    if (destination === "canvas") {
      new HighlightCanvasLayoutModal(this.app, (layout) => void this.exportHighlightsToCanvas(sourceTitle, highlights, layout)).open();
      return;
    }
    const items = this.highlightItems(highlights);
    this.exportHighlightsToMini(items);
  }

  private highlightItems(highlights: HighlightBlock[]): PaletteItem[] {
    return highlights.map(({ content, title }) => {
      const now = Date.now();
      return { id: createId("card"), type: "card", displayTitle: title, tags: [], label: "", caption: "", backContent: "", facesEnabled: false, createdAt: now, modifiedAt: now, origin: {}, canvasPlacements: [], content };
    });
  }

  private async exportHighlightsToCanvas(sourceTitle: string, highlights: HighlightBlock[], layout: HighlightCanvasLayout): Promise<void> {
    const items = this.highlightItems(highlights);
    if (layout === "bundle") { await this.beginExport((context) => this.canvas.createItemBundle(items, context)); return; }
    const root = this.highlightItems([{ content: sourceTitle, title: sourceTitle }])[0];
    const rootId = `highlight-root:${root.id}`;
    const entries = [
      { id: rootId, name: root.displayTitle, parentId: null, item: root },
      ...items.map((item) => ({ id: `highlight-item:${item.id}`, name: item.displayTitle, parentId: rootId, item }))
    ];
    await this.beginExport((context) => this.canvas.createTreeBundle(entries, context));
  }

  private exportHighlightsToMini(items: PaletteItem[]): void {
    this.store.collectCanvasItems(items);
    this.store.data.uiState.miniPalette.tab = "collect";
    this.miniPalette.open();
    new Notice(`${items.length}개 하이라이트를 Mini Palette Collect에 추가했습니다.`);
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

  private addCanvasHighlightMenu(menu: Menu, node: CanvasRuntimeNodeLike): void {
    if (node.getData?.().type !== "text") return;
    menu.addSeparator();
    menu.addItem((item) => item
      .setTitle(this.highlightMenuTitle())
      .setIcon("highlighter")
      .onClick(() => this.exportCanvasHighlights(node)));
  }

  private highlightMenuTitle(): DocumentFragment {
    const fragment = document.createDocumentFragment();
    const content = document.createElement("span");
    content.className = "cp-highlight-menu-title";
    const title = document.createElement("span"); title.className = "cp-highlight-menu-title__name"; title.textContent = "하이라이트 내보내기";
    const hint = document.createElement("span"); hint.className = "cp-highlight-menu-title__hint"; hint.textContent = "강조한 문장을 Card로 묶습니다";
    const brand = document.createElement("span"); brand.className = "cp-highlight-menu-title__brand"; brand.textContent = "Canvas Palette";
    content.append(title, hint, brand); fragment.append(content);
    return fragment;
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

  private async beginExport(createBundle: (context: import("./canvas/canvas-adapter").CanvasContext) => import("./canvas/canvas-adapter").ExportBundle): Promise<boolean> {
    const target = await new Promise<TFile | null>((resolve) => new CanvasTargetModal(this.app, this.canvas.canvasFiles(), this.canvas.activeContext()?.file.path ?? this.lastCanvasPath, resolve).open());
    if (!target) return false;
    const context = await this.canvas.openContext(target);
    if (!context) { new Notice("Unable to open the selected Canvas."); return false; }
    const bundle = createBundle(context);
    if (bundle.nodes.length === 0) { new Notice(bundle.warnings[0] ?? "There is nothing available to export."); return false; }
    const duplicateItemIds = this.canvas.bundleDuplicateItemIds(bundle, context);
    const mode = duplicateItemIds.length === 0 ? "copy" : await new Promise<"replace" | "copy" | null>((resolve) => new ConfirmExportDuplicateModal(this.app, duplicateItemIds.length, resolve).open());
    if (!mode) return false;
    this.exportPlacement.start(context, bundle, mode);
    return true;
  }
}
