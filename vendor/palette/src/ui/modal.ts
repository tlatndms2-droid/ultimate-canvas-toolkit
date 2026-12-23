import { App, Modal } from "obsidian";
import type CanvasPalettePlugin from "../main";
import type { PaletteItem } from "../core/types";

export class TextPromptModal extends Modal {
  private value: string;
  constructor(app: App, private readonly title: string, initial: string, private readonly onSubmit: (value: string) => unknown | Promise<unknown>, private readonly placeholder = "") { super(app); this.value = initial; }
  onOpen(): void {
    this.contentEl.createEl('h2',{text:this.title});let busy=false;
    const input=this.contentEl.createEl('input',{value:this.value,attr:{'aria-label':this.title,placeholder:this.placeholder}});
    const submit=async()=>{if(busy||!input.value.trim())return;busy=true;try{if(await this.onSubmit(input.value.trim())!==false)this.close();}finally{busy=false;}};
    input.onkeydown=e=>{e.stopPropagation();if(e.isComposing)return;if(e.key==='Enter'){e.preventDefault();void submit();}if(e.key==='Escape'){e.preventDefault();this.close();}};
    const actions=this.contentEl.createDiv({cls:'cp-modal-actions'});actions.createEl('button',{text:'취소'}).onclick=()=>this.close();actions.createEl('button',{text:'저장',cls:'mod-cta'}).onclick=()=>void submit();input.focus();input.select();
  }
  onClose(): void { this.contentEl.empty(); }
}

export class ConfirmDeleteModal extends Modal {
  constructor(app: App, private readonly names: string[], private readonly onlyCopies: number, private readonly onConfirm: () => void) { super(app); }
  onOpen(): void {
    this.contentEl.addClass("canvas-palette", "cp-confirm-modal");
    this.contentEl.createEl("h2", { text: "Mini 자료를 삭제할까요?" });
    const shown = this.names.slice(0, 5).map((name) => `“${name}”`).join(", ");
    this.contentEl.createEl("p", { text: this.names.length > 5 ? `${shown} 외 ${this.names.length - 5}개` : shown });
    this.contentEl.createEl("p", { text: `Mini에서 ${this.names.length}개를 삭제합니다. 볼트의 원본 파일과 캔버스에 있는 카드는 지워지지 않습니다.` });
    if (this.onlyCopies > 0) this.contentEl.createEl("p", { cls: "mod-warning", text: `잘라낸 자료 ${this.onlyCopies}개는 Mini에만 있는 유일본입니다. 삭제하면 캔버스에도 남아 있지 않습니다.` });
    const actions = this.contentEl.createDiv({ cls: "cp-modal-actions" });
    actions.createEl("button", { text: "취소" }).addEventListener("click", () => this.close());
    actions.createEl("button", { text: "삭제", cls: "mod-warning" }).addEventListener("click", () => { this.onConfirm(); this.close(); });
  }
  onClose(): void { this.contentEl.empty(); }
}

export class TagLabelModal extends Modal {
  private outsideClick: ((event: PointerEvent) => void) | null = null;

  constructor(app: App, private readonly plugin: CanvasPalettePlugin, private readonly itemIds: string[]) { super(app); }

  onOpen(): void {
    const items = this.itemIds.map((id) => this.plugin.store.data.items[id]).filter((item): item is PaletteItem => Boolean(item));
    if (items.length === 0) { this.close(); return; }
    const workspaceItems = this.plugin.store.itemsForWorkspace(this.plugin.store.data.uiState.activeWorkspaceId);
    const knownLabels = [...new Set([...workspaceItems.map((item) => item.label), ...items.map((item) => item.label)].filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const labelColors = new Map<string, string>();
    for (const item of [...workspaceItems, ...items]) if (item.label && item.labelColor && !labelColors.has(item.label)) labelColors.set(item.label, item.labelColor);
    this.modalEl.addClass("cp-tag-label-shell");
    this.contentEl.addClass("canvas-palette", "cp-tag-label-modal");
    this.contentEl.createEl("h2", { text: items.length === 1 ? "라벨 · 캡션" : `라벨 · 캡션 · ${items.length}개` });
    const labelSection = this.contentEl.createDiv({ cls: "cp-metadata-picker-section" });
    labelSection.createEl("h3", { text: "라벨" });
    const currentLabels = new Set(items.map((item) => item.label));
    let selectedLabel = currentLabels.size === 1 ? items[0].label : "__keep__";
    let labelTouched = false;
    const labelPicker = labelSection.createDiv({ cls: "cp-metadata-picker" });
    const labelSummary = labelPicker.createEl("button", { cls: "cp-metadata-picker-summary", attr: { type: "button", "aria-haspopup": "listbox", "aria-expanded": "false" } });
    const labelPanel = labelPicker.createDiv({ cls: "cp-metadata-picker-panel" });
    labelPanel.hidden = true;
    const labelSearch = labelPanel.createEl("input", { cls: "cp-metadata-picker-search", attr: { type: "search", placeholder: "라벨 검색", "aria-label": "라벨 검색" } });
    const labelListHost = labelPanel.createDiv({ cls: "cp-metadata-picker-list" });
    const sharedColors = new Set(items.map((item) => item.labelColor ?? ""));
    const labelCreate = labelPanel.createDiv({ cls: "cp-metadata-picker-create" });
    const newLabel = labelCreate.createEl("input", { attr: { placeholder: "새 라벨", "aria-label": "새 라벨" } });
    const labelColor = labelCreate.createEl("input", { cls: "cp-metadata-picker-color", attr: { type: "color", "aria-label": "라벨 색" } });
    labelColor.value = sharedColors.size === 1 && items[0].labelColor ? items[0].labelColor : "#8b5cf6";
    let colorTouched = false;
    labelColor.addEventListener("input", () => { colorTouched = true; });
    const addLabel = labelCreate.createEl("button", { text: "추가", attr: { type: "button" } });
    const updateLabelSummary = (): void => {
      labelSummary.empty();
      if (selectedLabel === "__keep__") labelSummary.createSpan({ cls: "cp-metadata-picker-placeholder", text: "지금 라벨 유지" });
      else if (!selectedLabel) labelSummary.createSpan({ cls: "cp-metadata-picker-placeholder", text: "라벨 없음" });
      else {
        const swatch = labelSummary.createSpan({ cls: "cp-metadata-picker-swatch" });
        swatch.style.backgroundColor = labelColors.get(selectedLabel) ?? labelColor.value;
        labelSummary.createSpan({ cls: "cp-metadata-picker-value", text: selectedLabel });
      }
      labelSummary.createSpan({ cls: "cp-metadata-picker-chevron", text: "⌄" });
    };
    const labelChoices = (): string[] => [...(currentLabels.size > 1 ? ["__keep__"] : []), "", ...knownLabels];
    const renderLabels = this.virtualList<string>(labelListHost, (label) => {
      const row = createDiv({ cls: "cp-metadata-picker-row" });
      row.setAttribute("role", "option");
      row.tabIndex = 0;
      const radio = row.createEl("input", { attr: { type: "radio", tabindex: "-1" } });
      radio.checked = label === selectedLabel;
      if (label && label !== "__keep__") { const swatch = row.createSpan({ cls: "cp-metadata-picker-swatch" }); swatch.style.backgroundColor = labelColors.get(label) ?? "#8b5cf6"; }
      row.createSpan({ text: label === "__keep__" ? "지금 라벨 유지" : label || "라벨 없음" });
      const chooseLabel = (): void => {
        selectedLabel = label; labelTouched = true;
        const knownColor = labelColors.get(label);
        if (knownColor) labelColor.value = knownColor;
        updateLabelSummary(); filterLabels(); closePanel(labelPanel, labelSummary);
      };
      row.addEventListener("click", chooseLabel);
      row.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); chooseLabel(); } });
      return row;
    });
    const filterLabels = (): void => {
      const query = labelSearch.value.trim().toLocaleLowerCase();
      renderLabels(labelChoices().filter((label) => label === "__keep__" || !query || label.toLocaleLowerCase().includes(query)));
    };
    labelSearch.addEventListener("input", filterLabels);
    const createLabel = (): void => {
      const label = newLabel.value.trim();
      if (!label) return;
      if (!knownLabels.includes(label)) { knownLabels.push(label); knownLabels.sort((a, b) => a.localeCompare(b)); }
      labelColors.set(label, labelColor.value); selectedLabel = label; labelTouched = true; colorTouched = true;
      newLabel.value = ""; labelSearch.value = ""; updateLabelSummary(); filterLabels(); closePanel(labelPanel, labelSummary);
    };
    addLabel.addEventListener("click", createLabel);
    newLabel.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); createLabel(); } });
    updateLabelSummary(); filterLabels();

    const closePanel = (panel: HTMLElement, summary: HTMLButtonElement): void => { panel.hidden = true; summary.setAttribute("aria-expanded", "false"); };
    labelSummary.addEventListener("click", () => {
      const opening = labelPanel.hidden;
      labelPanel.hidden = !opening; labelSummary.setAttribute("aria-expanded", String(opening));
      if (opening) { labelSearch.focus(); labelSearch.select(); }
    });
    this.outsideClick = (event) => {
      const target = event.target as Node | null;
      if (target && !labelPicker.contains(target)) closePanel(labelPanel, labelSummary);
    };
    document.addEventListener("pointerdown", this.outsideClick);

    this.contentEl.createEl("h3", { text: "캡션" });
    const sharedCaptions = new Set(items.map((item) => item.caption));
    const caption = this.contentEl.createEl("textarea", {
      cls: "cp-tag-label-caption",
      text: sharedCaptions.size === 1 ? items[0].caption : "",
      attr: { placeholder: sharedCaptions.size === 1 ? "짧은 설명" : "입력하지 않으면 지금 캡션을 유지합니다" }
    });
    let captionTouched = false;
    caption.addEventListener("input", () => { captionTouched = true; });
    const actions = this.contentEl.createDiv({ cls: "cp-modal-actions" });
    actions.createEl("button", { text: "취소" }).addEventListener("click", () => this.close());
    actions.createEl("button", { text: "적용", cls: "mod-cta" }).addEventListener("click", () => {
      for (const item of items) {
        const label = selectedLabel === "__keep__" ? item.label : selectedLabel;
        const labelChanged = labelTouched && selectedLabel !== "__keep__";
        const labelColorValue = !label ? "" : colorTouched || labelChanged ? labelColor.value : item.labelColor ?? "";
        this.plugin.store.updateItem(item.id, { displayTitle: item.displayTitle, tags: item.tags, label, labelColor: labelColorValue, caption: captionTouched || sharedCaptions.size === 1 ? caption.value.trim() : item.caption, ...(item.type === "card" ? { content: item.content ?? "" } : {}) });
      }
      this.close();
    });
  }

  onClose(): void {
    if (this.outsideClick) document.removeEventListener("pointerdown", this.outsideClick);
    this.outsideClick = null;
    this.contentEl.empty();
  }

  private virtualList<T>(host: HTMLElement, createRow: (value: T) => HTMLElement): (values: T[]) => void {
    const rowHeight = 36;
    const overscan = 4;
    const spacer = host.createDiv({ cls: "cp-virtual-list-spacer" });
    let values: T[] = [];
    const render = (): void => {
      const viewportHeight = host.clientHeight || 216;
      const start = Math.max(0, Math.floor(host.scrollTop / rowHeight) - overscan);
      const end = Math.min(values.length, Math.ceil((host.scrollTop + viewportHeight) / rowHeight) + overscan);
      spacer.empty(); spacer.style.height = `${values.length * rowHeight}px`;
      for (let index = start; index < end; index += 1) {
        const row = createRow(values[index]);
        row.style.position = "absolute"; row.style.top = `${index * rowHeight}px`; row.style.height = `${rowHeight}px`;
        spacer.appendChild(row);
      }
    };
    host.addEventListener("scroll", render);
    return (nextValues) => { values = nextValues; host.scrollTop = 0; render(); };
  }
}
