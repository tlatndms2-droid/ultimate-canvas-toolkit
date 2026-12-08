import type CanvasPalettePlugin from "../main";
import { DEFAULT_SIDE_LAYOUT, migrateData } from "./defaults";
import { createId } from "./ids";
import { IMAGE_EXTENSIONS } from "./media";
import type { CardFace, Collection, NumberedCanvasLink, PaletteData, PaletteItem, PaletteMetadata, PaletteWorkspace } from "./types";

export type StoreChange = { kind: "selection"; surface: "side" | "mini" } | { kind: "items"; itemIds: string[] } | { kind: "ui"; surface: "mini" } | { kind: "all" };
type Listener = (change: StoreChange) => void;

export class PaletteStore {
  data: PaletteData = migrateData(null);
  private listeners = new Set<Listener>();
  private saveTimer: number | null = null;
  private batchDepth = 0;
  private batchChanged = false;

  constructor(private readonly plugin: CanvasPalettePlugin) {}

  async load(): Promise<void> {
    this.data = migrateData(await this.plugin.loadData() as Partial<PaletteData> | null);
    this.ensureArchiveWorkspace(false);
    const migratedOutlineStructures = this.migrateOutlineStructuresToCollections();
    const repairedDuplicates = this.repairDuplicateCanvasItems();
    const repairedImageReferences = this.repairIndependentImageReferences();
    if (!this.data.uiState.activeWorkspaceId || !this.data.workspaces[this.data.uiState.activeWorkspaceId]) this.data.uiState.activeWorkspaceId = this.archiveWorkspace().id;
    if (migratedOutlineStructures || repairedDuplicates || repairedImageReferences) await this.flush();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  batch<T>(action: () => T): T {
    this.batchDepth++;
    try { return action(); }
    finally { if (--this.batchDepth === 0 && this.batchChanged) { this.batchChanged = false; this.changed(); } }
  }

  changed(change: StoreChange = { kind: "all" }): void {
    if (this.batchDepth) { this.batchChanged = true; return; }
    for (const listener of this.listeners) listener(change);
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.flush(), 150);
  }

  async flush(): Promise<void> {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = null;
    await this.plugin.saveData(this.data);
  }

  /** Repairs only an unambiguous legacy image title; never guesses between files. */
  repairIndependentImageReferences(): boolean {
    const vault = this.plugin.app?.vault;
    if (!vault) return false;
    const images = vault.getFiles().filter((file) => IMAGE_EXTENSIONS.has(file.extension.toLowerCase()));
    let repaired = false;
    for (const item of Object.values(this.data.items)) {
      if (item.type !== "image" || item.origin.filePath || item.sourceReferencePath) continue;
      const matches = images.filter((file) => file.basename.localeCompare(item.displayTitle, undefined, { sensitivity: "accent" }) === 0);
      if (matches.length !== 1) continue;
      item.sourceReferencePath = matches[0].path; repaired = true;
    }
    return repaired;
  }

  private migrateOutlineStructuresToCollections(): boolean {
    let migrated = false;
    for (const workspace of Object.values(this.data.workspaces)) {
      const structures = workspace.outlineStructures ?? [];
      if (structures.length === 0) continue;
      for (const structure of structures) {
        const name = structure.canvasPath.split("/").pop()?.replace(/\.canvas$/i, "") || "Canvas 구조";
        const collection = this.createCollection(workspace.id, name);
        const roots = structure.rootItemIds.filter((id) => Boolean(this.data.items[id]));
        collection.itemIds.push(...roots);
        workspace.looseItemIds = workspace.looseItemIds.filter((id) => !roots.includes(id));
        for (const [parentId, childIds] of Object.entries(structure.childItemIds)) {
          const parent = this.data.items[parentId]; if (!parent) continue;
          const children = childIds.filter((id) => Boolean(this.data.items[id]));
          parent.childItemIds = children;
          for (const childId of children) this.data.items[childId].parentItemId = parentId;
        }
      }
      workspace.outlineStructures = [];
      migrated = true;
    }
    return migrated;
  }


  archiveWorkspace(): PaletteWorkspace { return this.ensureArchiveWorkspace(true); }

  private ensureArchiveWorkspace(notify: boolean): PaletteWorkspace {
    const existing = Object.values(this.data.workspaces).find((workspace) => workspace.kind === "archive");
    if (existing) return existing;
    const now = Date.now();
    const archive: PaletteWorkspace = { id: "canvas-palette-archive", name: "Archive", kind: "archive", ownerCanvasPath: null, canvasPaths: [], representativeCanvasPath: null, rootCollectionIds: [], looseItemIds: [], outlineOrder: [], sideLayout: structuredClone(DEFAULT_SIDE_LAYOUT), createdAt: now, modifiedAt: now };
    this.data.workspaces[archive.id] = archive;
    if (notify) this.changed();
    return archive;
  }

  canvasWorkspaces(canvasPath: string): PaletteWorkspace[] {
    return Object.values(this.data.workspaces).filter((workspace) => workspace.kind === "canvas" && workspace.ownerCanvasPath === canvasPath);
  }

  setRepresentativeWorkspace(workspaceId: string, canvasPath: string, notify = true): boolean {
    const workspace = this.data.workspaces[workspaceId];
    if (!workspace || workspace.kind !== "canvas" || workspace.ownerCanvasPath !== canvasPath) return false;
    const now = Date.now();
    for (const candidate of this.canvasWorkspaces(canvasPath)) { candidate.representativeCanvasPath = candidate.id === workspaceId ? canvasPath : null; candidate.modifiedAt = now; }
    if (notify) this.changed();
    return true;
  }

  createCollection(workspaceId: string, name: string, parentId: string | null = null): Collection {
    const id = createId("collection");
    const collection: Collection = { id, workspaceId, parentId, name, childCollectionIds: [], itemIds: [], outlineOrder: [] };
    this.data.collections[id] = collection;
    if (parentId) { const parent = this.data.collections[parentId]; parent?.childCollectionIds.push(id); if (parent) (parent.outlineOrder ??= []).push(id); }
    else { const workspace = this.data.workspaces[workspaceId]; workspace?.rootCollectionIds.push(id); if (workspace) (workspace.outlineOrder ??= []).push(id); }
    this.changed();
    return collection;
  }

  addPending(item: PaletteItem): void {
    if (this.existingCollectedItem(item)) return;
    this.data.items[item.id] = item;
    if (!this.data.pendingItemIds.includes(item.id)) this.data.pendingItemIds.push(item.id);
    this.changed();
  }

  collectCanvasItems(items: PaletteItem[]): string[] {
    const collected: string[] = [];
    for (const captured of items) {
      const item = this.existingCollectedItem(captured) ?? captured;
      if (!this.data.items[item.id]) this.data.items[item.id] = item;
      if (!this.data.pendingItemIds.includes(item.id)) this.data.pendingItemIds.push(item.id);
      if (!collected.includes(item.id)) collected.push(item.id);
    }
    this.changed();
    return collected;
  }

  updateItem(id: string, changes: Pick<PaletteItem, "displayTitle" | "tags" | "label" | "caption"> & Partial<Pick<PaletteItem, "content" | "backContent" | "labelColor" | "captionFontSize">>): void {
    const item = this.data.items[id];
    if (!item) return;
    if (changes.displayTitle !== item.displayTitle) item.customDisplayTitle = true;
    Object.assign(item, changes, { modifiedAt: Date.now() });
    this.applyItemMetadataToLinkedNodes(item);
    this.changed();
    void this.plugin.syncPaletteItemToCanvas(item);
  }

  setItemBack(id: string, backContent: string): void {
    const item = this.data.items[id];
    if (!item || item.backContent === backContent) return;
    item.facesEnabled = true;
    this.updateItem(id, { displayTitle: item.displayTitle, tags: item.tags, label: item.label, labelColor: item.labelColor, caption: item.caption, backContent });
  }

  setPaletteFace(location: "side" | "mini", itemId: string, face: CardFace): void {
    if (location === "side") (this.data.uiState.sideItemFaces ??= {})[itemId] = face;
    else (this.data.uiState.miniItemFaces ??= {})[itemId] = face;
    this.changed();
  }

  getCanvasNodeMetadata(canvasPath: string, nodeId: string, _view?: unknown): PaletteMetadata | undefined {
    return this.data.canvasNodeMetadata[canvasPath]?.[nodeId];
  }

  linkedItemForNode(canvasPath: string, nodeId: string): PaletteItem | undefined {
    return this.allItems().find((item) => this.itemHasLinkedNode(item, canvasPath, nodeId));
  }

  existingCollectedItem(item: PaletteItem): PaletteItem | undefined {
    for (const location of this.linkedCanvasNodes(item)) {
      const existing = this.linkedItemForNode(location.canvasPath, location.nodeId);
      if (existing && existing.id !== item.id) return existing;
    }
    return this.data.items[item.id];
  }

  setCanvasNodeMetadata(canvasPath: string, nodeId: string, metadata: Pick<PaletteMetadata, "tags" | "label" | "labelColor" | "caption">): void {
    const modifiedAt = Date.now();
    const normalized = {
      tags: [...new Set(metadata.tags)],
      label: metadata.label,
      labelColor: metadata.label ? metadata.labelColor ?? "" : "",
      caption: metadata.caption
    };
    this.setMetadataRecord(canvasPath, nodeId, normalized, modifiedAt);
    const linkedItems = Object.values(this.data.items).filter((item) => this.itemHasLinkedNode(item, canvasPath, nodeId));
    for (const item of linkedItems) {
      Object.assign(item, normalized, { modifiedAt });
      this.applyItemMetadataToLinkedNodes(item);
    }
    this.changed();
    for (const item of linkedItems) void this.plugin.syncPaletteItemToCanvas(item);
  }

  setCanvasCaptionFontSize(value: number): void {
    const next = this.captionFontSize(value);
    if (this.data.settings.canvasCaptionFontSize === next) return;
    this.data.settings.canvasCaptionFontSize = next;
    this.changed();
  }

  setCanvasNodeBack(canvasPath: string, nodeId: string, backContent: string): void {
    const current = this.canvasNodeState(canvasPath, nodeId);
    const modifiedAt = Date.now();
    this.setMetadataRecord(canvasPath, nodeId, { ...current, backContent, facesEnabled: true }, modifiedAt);
    const linkedItems = Object.values(this.data.items).filter((item) => this.itemHasLinkedNode(item, canvasPath, nodeId));
    for (const item of linkedItems) {
      item.backContent = backContent;
      item.facesEnabled = true;
      item.modifiedAt = modifiedAt;
      this.applyItemMetadataToLinkedNodes(item);
    }
    this.changed();
  }

  setCanvasNodeFace(canvasPath: string, nodeId: string, currentFace: CardFace): void {
    const current = this.canvasNodeState(canvasPath, nodeId);
    this.setMetadataRecord(canvasPath, nodeId, { ...current, currentFace }, current.modifiedAt);
    this.changed();
  }

  enableCanvasNodeFaces(canvasPath: string, nodeId: string): void {
    const current = this.canvasNodeState(canvasPath, nodeId);
    const linkedItems = Object.values(this.data.items).filter((item) => this.itemHasLinkedNode(item, canvasPath, nodeId));
    if (current.facesEnabled && linkedItems.every((item) => item.facesEnabled)) return;
    this.setMetadataRecord(canvasPath, nodeId, { ...current, facesEnabled: true }, current.modifiedAt);
    for (const item of linkedItems) {
      item.facesEnabled = true;
      this.applyItemMetadataToLinkedNodes(item);
    }
    this.changed();
  }

  disableCanvasNodeFaces(canvasPath: string, nodeId: string): void {
    const current = this.canvasNodeState(canvasPath, nodeId);
    const linkedItems = Object.values(this.data.items).filter((item) => this.itemHasLinkedNode(item, canvasPath, nodeId));
    const modifiedAt = Date.now();
    this.setMetadataRecord(canvasPath, nodeId, { ...current, currentFace: "front", facesEnabled: false }, modifiedAt);
    for (const item of linkedItems) {
      item.facesEnabled = false;
      item.modifiedAt = modifiedAt;
      delete (this.data.uiState.sideItemFaces ??= {})[item.id];
      delete (this.data.uiState.miniItemFaces ??= {})[item.id];
      this.applyItemMetadataToLinkedNodes(item);
      for (const location of this.linkedCanvasNodes(item)) {
        const linkedState = this.canvasNodeState(location.canvasPath, location.nodeId);
        this.setMetadataRecord(location.canvasPath, location.nodeId, { ...linkedState, currentFace: "front", facesEnabled: false }, modifiedAt);
      }
    }
    this.changed();
  }

  unlinkCanvasNode(canvasPath: string, nodeId: string): boolean {
    const item = this.allItems().find((candidate) => this.itemHasLinkedNode(candidate, canvasPath, nodeId));
    if (!item) return false;
    const current = this.canvasNodeState(canvasPath, nodeId);
    this.setMetadataRecord(canvasPath, nodeId, { ...current, tags: [...item.tags], label: item.label, labelColor: item.labelColor ?? "", caption: item.caption, captionFontSize: this.captionFontSize(item.captionFontSize), backContent: item.backContent, facesEnabled: item.facesEnabled }, item.modifiedAt);
    if (item.origin.canvasPath === canvasPath && item.origin.canvasNodeId === nodeId) { delete item.origin.canvasPath; delete item.origin.canvasNodeId; }
    for (const placement of item.canvasPlacements) if (placement.canvasPath === canvasPath) placement.nodeIds = placement.nodeIds.filter((id) => id !== nodeId);
    item.canvasPlacements = item.canvasPlacements.filter((placement) => placement.nodeIds.length > 0);
    this.promotePlacement(item);
    this.changed();
    return true;
  }

  addLabelColorPreset(color: string): void {
    const normalized = color.trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(normalized) || this.data.settings.labelColorPresets.includes(normalized)) return;
    this.data.settings.labelColorPresets.push(normalized);
    this.changed();
  }

  reorderItems(workspaceId: string, sourceId: string, targetId: string, insertAfter = false): void {
    const workspace = this.data.workspaces[workspaceId];
    if (!workspace || sourceId === targetId) return;
    const containers = this.itemContainers(workspaceId);
    const target = containers.find((ids) => ids.includes(targetId));
    if (!target || !containers.some((ids) => ids.includes(sourceId))) return;
    for (const ids of containers) { const index = ids.indexOf(sourceId); if (index >= 0) ids.splice(index, 1); }
    const targetIndex = target.indexOf(targetId);
    target.splice(targetIndex + (insertAfter ? 1 : 0), 0, sourceId);
    this.changed();
  }

  /** Returns Items and Collections in their shared display order, repairing legacy data on first use. */
  outlineEntryIds(workspaceId: string, collectionId: string | null, parentItemId: string | null = null): string[] {
    const workspace = this.data.workspaces[workspaceId]; const collection = collectionId ? this.data.collections[collectionId] : null; const parentItem = parentItemId ? this.data.items[parentItemId] : null;
    if (!workspace || (collectionId && (!collection || collection.workspaceId !== workspaceId)) || (parentItemId && !parentItem)) return [];
    const allowed = parentItem ? [...(parentItem.childItemIds ?? []), ...(parentItem.childCollectionIds ?? [])] : collection ? [...collection.itemIds, ...collection.childCollectionIds] : [...workspace.looseItemIds, ...workspace.rootCollectionIds];
    const owner = parentItem ?? collection ?? workspace; const order = owner.outlineOrder ?? [];
    const normalized = [...new Set([...order.filter((id) => allowed.includes(id)), ...allowed])];
    owner.outlineOrder = normalized;
    return normalized;
  }

  /** No outline entry may be placed inside itself or any of its descendants. */
  canMoveCollection(id: string, parentId: string | null, parentItemId: string | null = null): boolean {
    return Boolean(this.data.collections[id]) && !this.wouldCreateOutlineCycle(id, parentId ?? parentItemId);
  }

  private removeOutlineEntry(workspaceId: string, id: string): void {
    const workspace = this.data.workspaces[workspaceId]; if (workspace) workspace.outlineOrder = (workspace.outlineOrder ?? []).filter((entry) => entry !== id);
    for (const collection of Object.values(this.data.collections)) if (collection.workspaceId === workspaceId) collection.outlineOrder = (collection.outlineOrder ?? []).filter((entry) => entry !== id);
    for (const item of this.itemsForWorkspace(workspaceId)) item.outlineOrder = (item.outlineOrder ?? []).filter((entry) => entry !== id);
  }

  private insertOutlineEntry(workspaceId: string, collectionId: string | null, id: string, targetId: string | null, insertAfter: boolean, parentItemId: string | null = null): void {
    const order = this.outlineEntryIds(workspaceId, collectionId, parentItemId); const index = targetId ? order.indexOf(targetId) : -1;
    order.splice(index >= 0 ? index + (insertAfter ? 1 : 0) : order.length, 0, id);
    const owner = parentItemId ? this.data.items[parentItemId] : collectionId ? this.data.collections[collectionId] : this.data.workspaces[workspaceId]; if (owner) owner.outlineOrder = order;
  }

  moveCollection(id: string, parentId: string | null, targetId: string | null = null, insertAfter = false, parentItemId: string | null = null): void {
    const collection = this.data.collections[id];
    if (!collection || !this.canMoveCollection(id, parentId, parentItemId)) return;
    const workspace = this.data.workspaces[collection.workspaceId];
    if (!workspace) return;
    if (collection.parentId) {
      const siblings = this.data.collections[collection.parentId]?.childCollectionIds;
      const index = siblings?.indexOf(id) ?? -1;
      if (siblings && index >= 0) siblings.splice(index, 1);
    } else if (collection.parentItemId) {
      const parentItem = this.data.items[collection.parentItemId];
      if (parentItem) parentItem.childCollectionIds = (parentItem.childCollectionIds ?? []).filter((childId) => childId !== id);
    }
    else workspace.rootCollectionIds = workspace.rootCollectionIds.filter((childId) => childId !== id);
    this.removeOutlineEntry(collection.workspaceId, id);
    collection.parentId = parentId;
    collection.parentItemId = parentItemId;
    const parentItem = parentItemId ? this.data.items[parentItemId] : null;
    if (parentItem && !parentItem.childCollectionIds) parentItem.childCollectionIds = [];
    const target = parentItem ? parentItem.childCollectionIds : parentId ? this.data.collections[parentId]?.childCollectionIds : workspace.rootCollectionIds;
    if (!target) return;
    const targetIndex = targetId ? target.indexOf(targetId) : -1;
    target.splice(targetIndex >= 0 ? targetIndex + (insertAfter ? 1 : 0) : target.length, 0, id);
    this.insertOutlineEntry(collection.workspaceId, parentId, id, targetId, insertAfter, parentItemId);
    this.changed();
  }

  associateCanvas(workspaceId: string, canvasPath: string, representative = false): void {
    const workspace = this.data.workspaces[workspaceId];
    if (!workspace) return;
    if (!workspace.canvasPaths.includes(canvasPath)) workspace.canvasPaths.push(canvasPath);
    if (workspace.kind === "canvas") {
      if (representative && workspace.ownerCanvasPath === canvasPath) this.setRepresentativeWorkspace(workspaceId, canvasPath, false);
    } else if (representative || !workspace.representativeCanvasPath) workspace.representativeCanvasPath = canvasPath;
    this.changed();
  }

  recordCanvasPlacement(itemId: string, canvasPath: string, nodeIds: string[]): void {
    const item = this.data.items[itemId];
    if (!item) return;
    const placement = item.canvasPlacements.find((candidate) => candidate.canvasPath === canvasPath);
    if (placement) {
      placement.nodeIds = [...new Set([...placement.nodeIds, ...nodeIds])];
      placement.placedAt = Date.now();
    } else item.canvasPlacements.push({ canvasPath, nodeIds: [...new Set(nodeIds)], placedAt: Date.now() });
    this.applyItemMetadataToLinkedNodes(item);
    const workspaceId = item.origin.workspaceId;
    if (workspaceId) this.associateCanvas(workspaceId, canvasPath);
    else this.changed();
  }

  restoreCanvasNodeMetadata(canvasPath: string, records: Array<{ nodeId: string; metadata: PaletteMetadata }>): void {
    if (records.length === 0) return;
    for (const { nodeId, metadata } of records) {
      this.setMetadataRecord(canvasPath, nodeId, metadata, metadata.modifiedAt);
    }
    this.changed();
  }

  linkedCanvasNodes(item: PaletteItem): Array<{ canvasPath: string; nodeId: string }> {
    const locations: Array<{ canvasPath: string; nodeId: string }> = [];
    if (item.origin.canvasPath && item.origin.canvasNodeId) locations.push({ canvasPath: item.origin.canvasPath, nodeId: item.origin.canvasNodeId });
    for (const placement of item.canvasPlacements) for (const nodeId of placement.nodeIds) locations.push({ canvasPath: placement.canvasPath, nodeId });
    return locations.filter((location, index, all) => all.findIndex((candidate) => candidate.canvasPath === location.canvasPath && candidate.nodeId === location.nodeId) === index);
  }

  numberedCanvasLinks(item: PaletteItem): NumberedCanvasLink[] {
    const byCanvas = new Map<string, Array<{ canvasPath: string; nodeId: string }>>();
    for (const location of this.linkedCanvasNodes(item)) {
      const entries = byCanvas.get(location.canvasPath) ?? [];
      entries.push(location);
      byCanvas.set(location.canvasPath, entries);
    }
    return [...byCanvas.values()].flatMap((entries) => entries.map((location, index) => ({ ...location, number: index + 1, total: entries.length })));
  }

  reconcileCanvasLinks(canvasPath: string, existingNodeIds: Set<string>): boolean {
    let changed = false;
    for (const item of this.allItems()) {
      if (item.origin.canvasPath === canvasPath && item.origin.canvasNodeId && !existingNodeIds.has(item.origin.canvasNodeId)) {
        delete item.origin.canvasPath;
        delete item.origin.canvasNodeId;
        changed = true;
      }
      for (const placement of item.canvasPlacements.filter((candidate) => candidate.canvasPath === canvasPath)) {
        const next = placement.nodeIds.filter((nodeId) => existingNodeIds.has(nodeId));
        if (next.length !== placement.nodeIds.length) { placement.nodeIds = next; changed = true; }
      }
      const before = item.canvasPlacements.length;
      item.canvasPlacements = item.canvasPlacements.filter((placement) => placement.nodeIds.length > 0);
      if (item.canvasPlacements.length !== before) changed = true;
      if (!item.origin.canvasPath || !item.origin.canvasNodeId) changed = this.promotePlacement(item) || changed;
    }
    const metadata = this.data.canvasNodeMetadata[canvasPath];
    if (metadata) {
      for (const nodeId of Object.keys(metadata)) if (!existingNodeIds.has(nodeId)) { delete metadata[nodeId]; changed = true; }
      if (Object.keys(metadata).length === 0) delete this.data.canvasNodeMetadata[canvasPath];
    }
    return changed;
  }

  reconcileDeletedFile(path: string, folder = false): void {
    let changed = !folder && path.toLocaleLowerCase().endsWith(".canvas") ? this.reconcileCanvasLinks(path, new Set()) : false;
    const prefix = `${path}/`;
    for (const item of this.allItems()) {
      if (!item.origin.filePath || (folder ? !item.origin.filePath.startsWith(prefix) : item.origin.filePath !== path)) continue;
      item.sourceDeletedAt = Date.now();
      changed = true;
    }
    if (changed) this.changed();
  }

  restoreSource(itemId: string, filePath: string): PaletteItem | null {
    const item = this.data.items[itemId];
    if (!item || item.type !== "markdown") return null;
    const previousPath = item.origin.filePath;
    const now = Date.now();
    for (const candidate of this.allItems()) {
      if (candidate.type !== "markdown" || candidate.origin.filePath !== previousPath) continue;
      candidate.origin.filePath = filePath;
      delete candidate.sourceDeletedAt;
      candidate.modifiedAt = now;
    }
    this.changed();
    return item;
  }

  private itemHasLinkedNode(item: PaletteItem, canvasPath: string, nodeId: string): boolean {
    return this.linkedCanvasNodes(item).some((location) => location.canvasPath === canvasPath && location.nodeId === nodeId);
  }

  private promotePlacement(item: PaletteItem): boolean {
    if (item.origin.canvasPath && item.origin.canvasNodeId) return false;
    const placement = item.canvasPlacements.find((candidate) => candidate.nodeIds.length > 0);
    const nodeId = placement?.nodeIds.shift();
    if (!placement || !nodeId) return false;
    item.origin.canvasPath = placement.canvasPath;
    item.origin.canvasNodeId = nodeId;
    if (placement.nodeIds.length === 0) item.canvasPlacements = item.canvasPlacements.filter((candidate) => candidate !== placement);
    return true;
  }

  private applyItemMetadataToLinkedNodes(item: PaletteItem): void {
    const normalized = { tags: [...new Set(item.tags)], label: item.label, labelColor: item.label ? item.labelColor ?? "" : "", caption: item.caption, backContent: item.backContent, facesEnabled: item.facesEnabled };
    for (const location of this.linkedCanvasNodes(item)) {
      const currentFace = this.data.canvasNodeMetadata[location.canvasPath]?.[location.nodeId]?.currentFace ?? "front";
      this.setMetadataRecord(location.canvasPath, location.nodeId, { ...normalized, currentFace }, item.modifiedAt);
    }
  }

  replaceCanvasPlacement(itemId: string, canvasPath: string, removedNodeIds: string[], newNodeIds: string[], existingNodeIds: Set<string>): void {
    const item = this.data.items[itemId];
    if (!item) return;
    const removed = new Set(removedNodeIds);
    const replacements = [...newNodeIds];
    const replacedOrigin = item.origin.canvasPath === canvasPath && Boolean(item.origin.canvasNodeId && removed.has(item.origin.canvasNodeId));
    if (replacedOrigin) {
      const replacement = replacements.shift();
      if (replacement) item.origin.canvasNodeId = replacement;
      else { delete item.origin.canvasPath; delete item.origin.canvasNodeId; }
    }
    for (const placement of item.canvasPlacements) {
      if (placement.canvasPath !== canvasPath) continue;
      const nextNodeIds: string[] = [];
      for (const nodeId of placement.nodeIds) {
        if (!removed.has(nodeId)) nextNodeIds.push(nodeId);
        else {
          const replacement = replacements.shift();
          if (replacement && !nextNodeIds.includes(replacement)) nextNodeIds.push(replacement);
        }
      }
      placement.nodeIds = nextNodeIds;
    }
    item.canvasPlacements = item.canvasPlacements.filter((placement) => placement.nodeIds.length > 0);
    if (replacements.length > 0) {
      const placement = item.canvasPlacements.find((candidate) => candidate.canvasPath === canvasPath);
      if (placement) {
        placement.nodeIds = [...new Set([...placement.nodeIds, ...replacements])];
        placement.placedAt = Date.now();
      } else item.canvasPlacements.push({ canvasPath, nodeIds: [...new Set(replacements)], placedAt: Date.now() });
    }
    this.reconcileCanvasLinks(canvasPath, existingNodeIds);
    this.applyItemMetadataToLinkedNodes(item);
    const workspaceId = item.origin.workspaceId;
    if (workspaceId) this.associateCanvas(workspaceId, canvasPath);
    else this.changed();
  }

  private canvasNodeState(canvasPath: string, nodeId: string): PaletteMetadata {
    return this.data.canvasNodeMetadata[canvasPath]?.[nodeId] ?? { tags: [], label: "", labelColor: "", caption: "", captionFontSize: 11, backContent: "", currentFace: "front", facesEnabled: false, modifiedAt: Date.now() };
  }

  private setMetadataRecord(canvasPath: string, nodeId: string, metadata: Pick<PaletteMetadata, "tags" | "label" | "labelColor" | "caption"> & Partial<Pick<PaletteMetadata, "captionFontSize" | "backContent" | "currentFace" | "facesEnabled">>, modifiedAt: number): void {
    const previous = this.data.canvasNodeMetadata[canvasPath]?.[nodeId];
    const record: PaletteMetadata = { tags: metadata.tags, label: metadata.label, labelColor: metadata.labelColor, caption: metadata.caption, captionFontSize: this.captionFontSize(metadata.captionFontSize ?? previous?.captionFontSize), backContent: metadata.backContent ?? previous?.backContent ?? "", currentFace: metadata.currentFace ?? previous?.currentFace ?? "front", facesEnabled: metadata.facesEnabled ?? previous?.facesEnabled ?? false, modifiedAt };
    const isEmpty = record.tags.length === 0 && !record.label && !record.caption && !record.backContent && record.currentFace === "front" && !record.facesEnabled;
    if (isEmpty) {
      const canvas = this.data.canvasNodeMetadata[canvasPath];
      if (!canvas) return;
      delete canvas[nodeId];
      if (Object.keys(canvas).length === 0) delete this.data.canvasNodeMetadata[canvasPath];
      return;
    }
    const canvas = this.data.canvasNodeMetadata[canvasPath] ??= {};
    canvas[nodeId] = record;
  }

  private captionFontSize(value: number | undefined): number { return Math.max(8, Math.min(32, Number.isFinite(value) ? Math.round(value as number) : 11)); }

  itemsForWorkspace(workspaceId: string | null, includeCollections = true): PaletteItem[] {
    if (!workspaceId) return [];
    const workspace = this.data.workspaces[workspaceId];
    if (!workspace) return [];
    const ids = new Set(workspace.looseItemIds);
    if (includeCollections) for (const collection of Object.values(this.data.collections)) if (collection.workspaceId === workspaceId) for (const id of collection.itemIds) ids.add(id);
    const addChildren = (id: string): void => { const item = this.data.items[id]; if (!item) return; for (const childId of item.childItemIds ?? []) { ids.add(childId); addChildren(childId); } };
    for (const id of [...ids]) addChildren(id);
    return [...ids].map((id) => this.data.items[id]).filter((item): item is PaletteItem => Boolean(item));
  }

  workspaceForItem(itemId: string): PaletteWorkspace | undefined {
    const contains = (workspace: PaletteWorkspace): boolean => {
      if (workspace.looseItemIds.includes(itemId)) return true;
      return this.itemsForWorkspace(workspace.id).some((item) => item.id === itemId);
    };
    const preferredId = this.data.items[itemId]?.origin.workspaceId;
    const preferred = preferredId ? this.data.workspaces[preferredId] : undefined;
    if (preferred && contains(preferred)) return preferred;
    return Object.values(this.data.workspaces).find(contains);
  }

  allItems(): PaletteItem[] { return Object.values(this.data.items); }

  private wouldCreateOutlineCycle(id: string, parentId: string | null): boolean {
    if (!parentId) return false;
    const targetId = parentId;
    const visit = (entryId: string, seen: Set<string>): boolean => {
      if (entryId === targetId) return true;
      if (seen.has(entryId)) return false;
      seen.add(entryId);
      const item = this.data.items[entryId];
      const collection = this.data.collections[entryId];
      const children = item ? [...(item.childItemIds ?? []), ...(item.childCollectionIds ?? [])] : collection ? [...collection.itemIds, ...collection.childCollectionIds] : [];
      return children.some((childId) => visit(childId, seen));
    };
    return parentId === id || visit(id, new Set());
  }

  private itemContainers(workspaceId: string): string[][] {
    const workspace = this.data.workspaces[workspaceId];
    if (!workspace) return [];
    return [workspace.looseItemIds, ...Object.values(this.data.collections).filter((entry) => entry.workspaceId === workspaceId).map((entry) => entry.itemIds), ...this.itemsForWorkspace(workspaceId).map((item) => item.childItemIds ??= [])];
  }

  private repairDuplicateCanvasItems(): boolean {
    const ownerByLocation = new Map<string, PaletteItem>();
    const replacements = new Map<string, string>();
    const ordered = Object.values(this.data.items).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    for (const item of ordered) {
      const owners = this.linkedCanvasNodes(item).map((location) => ownerByLocation.get(`${location.canvasPath}\n${location.nodeId}`)).filter((owner): owner is PaletteItem => Boolean(owner));
      const canonical = owners[0];
      if (!canonical) {
        for (const location of this.linkedCanvasNodes(item)) ownerByLocation.set(`${location.canvasPath}\n${location.nodeId}`, item);
        continue;
      }
      replacements.set(item.id, canonical.id);
      canonical.canvasPlacements = [...canonical.canvasPlacements, ...item.canvasPlacements].filter((placement, index, all) => all.findIndex((candidate) => candidate.canvasPath === placement.canvasPath && candidate.nodeIds.join("\n") === placement.nodeIds.join("\n")) === index);
      canonical.childItemIds = [...new Set([...(canonical.childItemIds ?? []), ...(item.childItemIds ?? [])])];
      if (item.modifiedAt > canonical.modifiedAt) {
        const createdAt = canonical.createdAt;
        Object.assign(canonical, item, { id: canonical.id, createdAt, origin: { ...item.origin, workspaceId: canonical.origin.workspaceId ?? item.origin.workspaceId }, canvasPlacements: canonical.canvasPlacements, childItemIds: canonical.childItemIds });
      }
      for (const location of this.linkedCanvasNodes(item)) ownerByLocation.set(`${location.canvasPath}\n${location.nodeId}`, canonical);
    }
    if (replacements.size === 0) return false;
    const replace = (ids: string[]): string[] => [...new Set(ids.map((id) => replacements.get(id) ?? id))];
    for (const workspace of Object.values(this.data.workspaces)) workspace.looseItemIds = replace(workspace.looseItemIds);
    for (const collection of Object.values(this.data.collections)) collection.itemIds = replace(collection.itemIds);
    for (const item of Object.values(this.data.items)) {
      item.childItemIds = replace(item.childItemIds ?? []);
      if (item.parentItemId) item.parentItemId = replacements.get(item.parentItemId) ?? item.parentItemId;
    }
    this.data.pendingItemIds = replace(this.data.pendingItemIds).filter((id) => !this.workspaceForItem(id));
    this.data.uiState.sideSelectedItemIds = replace(this.data.uiState.sideSelectedItemIds);
    this.data.uiState.miniPalette.collectSelectedItemIds = replace(this.data.uiState.miniPalette.collectSelectedItemIds);
    this.data.uiState.miniPalette.storageSelectedItemIds = replace(this.data.uiState.miniPalette.storageSelectedItemIds);
    this.data.uiState.miniPalette.storageItemIds = replace(this.data.uiState.miniPalette.storageItemIds);
    if (this.data.uiState.selectedItemId) this.data.uiState.selectedItemId = replacements.get(this.data.uiState.selectedItemId) ?? this.data.uiState.selectedItemId;
    if (this.data.uiState.miniPalette.focusedItemId) this.data.uiState.miniPalette.focusedItemId = replacements.get(this.data.uiState.miniPalette.focusedItemId) ?? this.data.uiState.miniPalette.focusedItemId;
    for (const duplicateId of replacements.keys()) delete this.data.items[duplicateId];
    return true;
  }
}
