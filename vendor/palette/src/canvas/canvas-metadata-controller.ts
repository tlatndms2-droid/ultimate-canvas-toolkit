import { setIcon } from "obsidian";
import type CanvasPalettePlugin from "../main";
import type { NumberedCanvasLink, PaletteMetadata } from "../core/types";
import type { CanvasAdapter, CanvasRuntimeNodeLike } from "./canvas-adapter";

export class CanvasMetadataController {
  private timer: number | null = null;
  private readonly signatures = new WeakMap<HTMLElement, string>();
  private readonly observedNodes = new Map<HTMLElement, CanvasRuntimeNodeLike>();
  private attachmentObserver: MutationObserver | null = null;
  private destroyed = false;
  private readonly nodesByElement = new WeakMap<Element, CanvasRuntimeNodeLike>();
  private readonly activeEditors = new WeakSet<HTMLElement>();
  private readonly resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const node = this.nodesByElement.get(entry.target);
      if (node) this.updateScale(node);
    }
  });

  constructor(private readonly plugin: CanvasPalettePlugin, private readonly adapter: CanvasAdapter) {}

  refreshSoon(): void {
    if (this.destroyed) return;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = null; this.refresh(); }, 60);
  }

  refresh(): void {
    if (this.destroyed) return;
    if (!this.attachmentObserver) {
      this.attachmentObserver = new MutationObserver((records) => {
        if (records.some((record) => [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some((node) => node instanceof Element && (node.matches(".canvas-node") || node.querySelector(".canvas-node"))))) this.refreshSoon();
      });
      this.attachmentObserver.observe(this.plugin.app.workspace.containerEl, { childList: true, subtree: true });
    }
    const links = new Map<string, NumberedCanvasLink>();
    for (const item of this.plugin.store.allItems()) for (const link of this.plugin.store.numberedCanvasLinks(item)) {
      const key = JSON.stringify([link.canvasPath, link.nodeId]);
      if (!links.has(key)) links.set(key, link);
    }
    const live = new Set<HTMLElement>();
    for (const context of this.adapter.openContexts()) {
      const nodes = context.runtime.nodes;
      if (!(nodes instanceof Map)) continue;
      for (const [nodeId, node] of nodes) {
        if (!node.nodeEl?.isConnected) continue;
        live.add(node.nodeEl);
        this.decorate(node, context.file.path, nodeId, this.plugin.store.getCanvasNodeMetadata(context.file.path, nodeId, context.view), links.get(JSON.stringify([context.file.path, nodeId])));
      }
    }
    for (const element of this.observedNodes.keys()) if (!live.has(element)) { this.resizeObserver.unobserve(element); this.observedNodes.delete(element); this.signatures.delete(element); this.nodesByElement.delete(element); }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.resizeObserver.disconnect();
    this.attachmentObserver?.disconnect(); this.attachmentObserver = null;
    this.observedNodes.clear();
    for (const context of this.adapter.openContexts()) {
      const nodes = context.runtime.nodes;
      if (!(nodes instanceof Map)) continue;
      for (const node of nodes.values()) this.remove(node);
    }
  }

  private decorate(node: CanvasRuntimeNodeLike, canvasPath: string, nodeId: string, metadata: PaletteMetadata | undefined, numberedLink?: NumberedCanvasLink): void {
    const nodeEl = node.nodeEl;
    if (!(nodeEl instanceof HTMLElement)) return;
    const activeEditor = nodeEl.querySelector<HTMLElement>(":scope > .cp-canvas-metadata .cp-canvas-metadata__editor");
    if (activeEditor && this.activeEditors.has(activeEditor)) return;
    const state = metadata ?? { tags: [], label: "", labelColor: "", caption: "", captionFontSize: 11, backContent: "", currentFace: "front" as const, facesEnabled: false, modifiedAt: 0 };
    const linked = Boolean(numberedLink);
    const data = node.getData?.();
    const type = data?.type ?? "unknown";
    const signature = JSON.stringify([canvasPath, nodeId, state, numberedLink, type, data?.width, data?.height, this.plugin.store.data.settings.canvasCaptionFontSize]);
    if (this.signatures.get(nodeEl) === signature && nodeEl.querySelector(":scope > .cp-canvas-metadata")) return;
    this.remove(node);
    this.signatures.set(nodeEl, signature);
    nodeEl.addClass("cp-canvas-has-metadata", `cp-canvas-has-metadata--${type}`);
    if (linked) nodeEl.addClass("cp-canvas-linked");
    if (state.label) nodeEl.addClass("cp-canvas-has-label");
    const layer = nodeEl.createDiv({ cls: `cp-canvas-metadata cp-canvas-metadata--${type}`, attr: { "aria-label": type === "label" ? "라벨" : "캡션" } });
    if (linked) {
      const linkLabel = `링크 ${numberedLink?.number}/${numberedLink?.total}`;
      const linkBadge = layer.createEl("button", { cls: "clickable-icon cp-canvas-link-badge", attr: { type: "button", "aria-label": linkLabel, title: linkLabel } });
      setIcon(linkBadge, "link-2");
      linkBadge.createSpan({ cls: "cp-canvas-link-badge__number", text: String(numberedLink?.number ?? "") });
      linkBadge.addEventListener("pointerdown", (event) => event.stopPropagation());
      linkBadge.addEventListener("click", (event) => { event.preventDefault(); event.stopPropagation(); });
      linkBadge.addEventListener("dblclick", (event) => { event.preventDefault(); event.stopPropagation(); });
    }
    if (state.label) {
      const header = layer.createDiv({ cls: "cp-canvas-metadata__header" });
      const label = header.createDiv({ cls: "cp-canvas-metadata__label", text: state.label });
      if (state.labelColor) label.style.setProperty("--cp-label-color", state.labelColor);
      label.addEventListener("pointerdown",event=>event.stopPropagation());
      label.addEventListener("dblclick",event=>{event.preventDefault();event.stopPropagation();(this.plugin as any).uctEditLabel?.(canvasPath,nodeId);});
    }
    if (state.tags.length > 0 || state.label || state.caption) {
      const footer = layer.createDiv({ cls: "cp-canvas-metadata__footer" });
      const tags = footer.createDiv({ cls: "cp-canvas-metadata__tags" });
      for (const [index, tag] of state.tags.entries()) {
        const tagEl = tags.createSpan({ cls: "cp-canvas-metadata__tag", text: `#${tag}` });
        this.makeInlineEditable(tagEl, "Edit tag", tag, (value) => {
          const current = this.plugin.store.getCanvasNodeMetadata(canvasPath, nodeId);
          if (!current) return;
          const nextTags = [...current.tags];
          const normalized = value.trim().replace(/^#/, "");
          if (normalized) nextTags[index] = normalized;
          else nextTags.splice(index, 1);
          this.saveMetadata(canvasPath, nodeId, { tags: [...new Set(nextTags)] });
        });
      }
      footer.createDiv({ cls: "cp-canvas-metadata__date", text: new Date(state.modifiedAt).toLocaleDateString() });
    }
    if (state.caption) {
      const caption = layer.createDiv({ cls: "cp-canvas-metadata__caption", text: state.caption });
      caption.style.setProperty("--cp-caption-font-size", `${this.plugin.store.data.settings.canvasCaptionFontSize}px`);
      caption.addEventListener("pointerdown",event=>event.stopPropagation());
      caption.addEventListener("dblclick",event=>{event.preventDefault();event.stopPropagation();(this.plugin as any).uctEditCaption?.(canvasPath,nodeId);});
    }
    this.nodesByElement.set(nodeEl, node);
    this.observedNodes.set(nodeEl, node);
    this.resizeObserver.observe(nodeEl);
    this.updateScale(node);
  }

  private makeInlineEditable(element: HTMLElement, label: string, value: string, onCommit: (value: string) => void): void {
    element.setAttribute("title", `${label} (더블클릭하여 편집)`);
    element.addEventListener("pointerdown", (event) => event.stopPropagation());
    element.addEventListener("click", (event) => event.stopPropagation());
    element.addEventListener("dblclick", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (element.closest(".cp-canvas-metadata")?.querySelector(".cp-canvas-metadata__editor")) return;

      const editor = document.createElement("input");
      editor.type = "text";
      editor.className = `cp-canvas-metadata__editor ${element.className}`;
      this.activeEditors.add(editor);
      editor.value = value;
      editor.setAttribute("aria-label", label);
      editor.setAttribute("title", "Enter or focus out to save; Escape to cancel");
      if (element.style.getPropertyValue("--cp-label-color")) {
        editor.style.setProperty("--cp-label-color", element.style.getPropertyValue("--cp-label-color"));
      }
      element.replaceWith(editor);

      let finished = false;
      const finish = (save: boolean): void => {
        if (finished) return;
        finished = true;
        const nodeEl = editor.closest<HTMLElement>(".canvas-node"); if (nodeEl) this.signatures.delete(nodeEl);
        editor.classList.remove("cp-canvas-metadata__editor");
        editor.disabled = true;
        if (save) onCommit(editor.value.trim());
        else this.refreshSoon();
      };
      editor.addEventListener("pointerdown", (inputEvent) => inputEvent.stopPropagation());
      editor.addEventListener("click", (inputEvent) => inputEvent.stopPropagation());
      editor.addEventListener("dblclick", (inputEvent) => inputEvent.stopPropagation());
      editor.addEventListener("keydown", (inputEvent) => {
        inputEvent.stopPropagation();
        if (inputEvent.isComposing) return;
        if (inputEvent.key === "Enter") { inputEvent.preventDefault(); finish(true); editor.blur(); }
        else if (inputEvent.key === "Escape") { inputEvent.preventDefault(); finish(false); }
      });
      editor.addEventListener("blur", () => finish(true));
      window.requestAnimationFrame(() => { editor.focus(); editor.select(); });
    });
  }

  private saveMetadata(canvasPath: string, nodeId: string, changes: Partial<Pick<PaletteMetadata, "tags" | "label" | "caption">>): void {
    const current = this.plugin.store.getCanvasNodeMetadata(canvasPath, nodeId);
    if (!current) { this.refreshSoon(); return; }
    this.plugin.store.setCanvasNodeMetadata(canvasPath, nodeId, {
      tags: changes.tags ?? current.tags,
      label: changes.label ?? current.label,
      labelColor: (changes.label ?? current.label) ? current.labelColor : "",
      caption: changes.caption ?? current.caption
    });
  }

  private remove(node: CanvasRuntimeNodeLike): void {
    const nodeEl = node.nodeEl;
    if (!(nodeEl instanceof HTMLElement)) return;
    this.resizeObserver.unobserve(nodeEl);
    nodeEl.removeClass("cp-canvas-has-metadata", "cp-canvas-has-metadata--text", "cp-canvas-has-metadata--file", "cp-canvas-has-metadata--group", "cp-canvas-has-metadata--unknown");
    nodeEl.removeClass("cp-canvas-showing-back", "cp-canvas-linked", "cp-canvas-has-label");
    nodeEl.querySelector(":scope > .cp-canvas-metadata")?.remove();
    nodeEl.style.removeProperty("--cp-canvas-meta-scale");
  }

  private updateScale(node: CanvasRuntimeNodeLike): void {
    const nodeEl = node.nodeEl;
    const data = node.getData?.();
    if (!(nodeEl instanceof HTMLElement) || !data) return;
    const widthScale = Math.max(data.width, 1) / 400;
    const heightScale = Math.max(data.height, 1) / 300;
    const scale = Math.min(2.5, Math.max(0.75, Math.min(widthScale, heightScale)));
    nodeEl.style.setProperty("--cp-canvas-meta-scale", scale.toFixed(3));
  }

}
