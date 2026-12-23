import { App, Modal } from "obsidian";
import type CanvasPalettePlugin from "../main";
import type { PaletteItem, PaletteMetadata } from "../core/types";
import { createLabelColorPicker } from "./label-color-picker";

export class MetadataEditorModal extends Modal {
  constructor(app: App, private readonly plugin: CanvasPalettePlugin, private readonly initial: Pick<PaletteMetadata, "tags" | "label" | "labelColor" | "caption">, private readonly onSave: (metadata: Pick<PaletteMetadata, "tags" | "label" | "labelColor" | "caption">) => void, private readonly fileRename?: { name: string; rename: (name: string) => Promise<boolean> }) { super(app); }
  onOpen(): void {
    this.contentEl.addClass("canvas-palette", "cp-metadata-editor");
    this.contentEl.createEl("h2", { text: "Palette metadata" });
    const fileName = this.fileRename ? this.contentEl.createEl("input", { value: this.fileRename.name, attr: { type: "text", placeholder: "File name", "aria-label": "File name" } }) : null;
    if (fileName) fileName.insertAdjacentElement("beforebegin", this.contentEl.createEl("label", { text: "File name" }));

    const tags = document.createElement("input");
    this.contentEl.createEl("label", { text: "Label" });
    const label = this.contentEl.createEl("input", { value: this.initial.label, attr: { placeholder: "e.g. In progress" } });
    this.contentEl.createEl("label", { text: "Label color" });
    const labelColor = createLabelColorPicker(this.contentEl, this.initial.labelColor, this.plugin.store.data.settings.labelColorPresets, (color) => this.plugin.store.addLabelColorPreset(color));
    this.contentEl.createEl("label", { text: "Caption" });
    const caption = this.contentEl.createEl("textarea", { text: this.initial.caption, attr: { placeholder: "Short description" } });
    const actions = this.contentEl.createDiv({ cls: "cp-modal-actions" });
    actions.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    actions.createEl("button", { text: "Save", cls: "mod-cta" }).addEventListener("click", async () => {
      const labelValue = label.value.trim();
      if (fileName && this.fileRename && fileName.value.trim() !== this.fileRename.name && !await this.fileRename.rename(fileName.value)) return;
      this.onSave({ tags: [...new Set(tags.value.split(",").map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean))], label: labelValue, labelColor: labelValue ? labelColor.value : "", caption: caption.value.trim() });
      this.close();
    });
  }
  onClose(): void { this.contentEl.empty(); }
}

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
    const knownTags = [...new Set([...workspaceItems.flatMap((item) => item.tags), ...items.flatMap((item) => item.tags)])].sort((a, b) => a.localeCompare(b));
    const knownLabels = [...new Set([...workspaceItems.map((item) => item.label), ...items.map((item) => item.label)].filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const labelColors = new Map<string, string>();
    for (const item of [...workspaceItems, ...items]) if (item.label && item.labelColor && !labelColors.has(item.label)) labelColors.set(item.label, item.labelColor);
    this.modalEl.addClass("cp-tag-label-shell");
    this.contentEl.addClass("canvas-palette", "cp-tag-label-modal");
    this.contentEl.createEl("h2", { text: items.length === 1 ? "라벨 · 캡션" : `라벨 · 캡션 · ${items.length}개` });
    const tagSection = this.contentEl.createDiv({ cls: "cp-metadata-picker-section" });
    const tagHeading = tagSection.createDiv({ cls: "cp-metadata-picker-heading" });
    tagHeading.createEl("h3", { text: "Tags" });
    const tagCount = tagHeading.createSpan({ cls: "cp-metadata-picker-count" });
    const tagPicker = tagSection.createDiv({ cls: "cp-metadata-picker" });
    const tagSummary = tagPicker.createEl("button", { cls: "cp-metadata-picker-summary", attr: { type: "button", "aria-haspopup": "listbox", "aria-expanded": "false" } });
    const tagPanel = tagPicker.createDiv({ cls: "cp-metadata-picker-panel" });
    tagPanel.hidden = true;
    const tagSearch = tagPanel.createEl("input", { cls: "cp-metadata-picker-search", attr: { type: "search", placeholder: "Search tags", "aria-label": "Search tags" } });
    const tagStates = new Map<string, "all" | "mixed" | "none">();
    const touchedTags = new Set<string>();
    for (const tag of knownTags) {
      const count = items.filter((item) => item.tags.includes(tag)).length;
      tagStates.set(tag, count === items.length ? "all" : count > 0 ? "mixed" : "none");
    }
    const tagListHost = tagPanel.createDiv({ cls: "cp-metadata-picker-list" });
    const updateTagSummary = (): void => {
      const selected = knownTags.filter((tag) => tagStates.get(tag) !== "none");
      tagCount.setText(`Selected ${selected.length} / Total ${knownTags.length}`);
      tagSummary.empty();
      const visible = selected.slice(0, 2);
      for (const tag of visible) tagSummary.createSpan({ cls: "cp-metadata-picker-chip", text: `#${tag}` });
      if (selected.length > visible.length) tagSummary.createSpan({ cls: "cp-metadata-picker-more", text: `+${selected.length - visible.length}` });
      if (selected.length === 0) tagSummary.createSpan({ cls: "cp-metadata-picker-placeholder", text: "Select tags" });
      tagSummary.createSpan({ cls: "cp-metadata-picker-chevron", text: "⌄" });
    };
    const renderTags = this.virtualList<string>(tagListHost, (tag) => {
      const row = createDiv({ cls: "cp-metadata-picker-row" });
      row.setAttribute("role", "option");
      row.tabIndex = 0;
      const checkbox = row.createEl("input", { attr: { type: "checkbox", tabindex: "-1" } });
      const state = tagStates.get(tag) ?? "none";
      checkbox.checked = state === "all";
      checkbox.indeterminate = state === "mixed";
      row.createSpan({ text: `#${tag}` });
      const toggleTag = (): void => {
        tagStates.set(tag, state === "all" ? "none" : "all");
        touchedTags.add(tag);
        updateTagSummary();
        filterTags();
      };
      row.addEventListener("click", toggleTag);
      row.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggleTag(); } });
      return row;
    });
    const filterTags = (): void => {
      const query = tagSearch.value.trim().toLocaleLowerCase();
      renderTags(knownTags.filter((tag) => !query || tag.toLocaleLowerCase().includes(query)));
    };
    tagSearch.addEventListener("input", filterTags);
    const newTagRow = tagPanel.createDiv({ cls: "cp-metadata-picker-create" });
    const newTag = newTagRow.createEl("input", { attr: { placeholder: "New tag", "aria-label": "New tag" } });
    const addTag = newTagRow.createEl("button", { text: "Add", attr: { type: "button" } });
    const createTag = (): void => {
      const tag = newTag.value.trim().replace(/^#/, "");
      if (!tag) return;
      if (!tagStates.has(tag)) { knownTags.push(tag); knownTags.sort((a, b) => a.localeCompare(b)); }
      tagStates.set(tag, "all"); touchedTags.add(tag); newTag.value = ""; tagSearch.value = "";
      updateTagSummary(); filterTags(); tagSection.remove();
    };
    addTag.addEventListener("click", createTag);
    newTag.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); createTag(); } });
    updateTagSummary(); filterTags(); tagSection.remove();

    const labelSection = this.contentEl.createDiv({ cls: "cp-metadata-picker-section" });
    labelSection.createEl("h3", { text: "Label" });
    const currentLabels = new Set(items.map((item) => item.label));
    let selectedLabel = currentLabels.size === 1 ? items[0].label : "__keep__";
    let labelTouched = false;
    const labelPicker = labelSection.createDiv({ cls: "cp-metadata-picker" });
    const labelSummary = labelPicker.createEl("button", { cls: "cp-metadata-picker-summary", attr: { type: "button", "aria-haspopup": "listbox", "aria-expanded": "false" } });
    const labelPanel = labelPicker.createDiv({ cls: "cp-metadata-picker-panel" });
    labelPanel.hidden = true;
    const labelSearch = labelPanel.createEl("input", { cls: "cp-metadata-picker-search", attr: { type: "search", placeholder: "Search labels", "aria-label": "Search labels" } });
    const labelListHost = labelPanel.createDiv({ cls: "cp-metadata-picker-list" });
    const sharedColors = new Set(items.map((item) => item.labelColor ?? ""));
    const labelCreate = labelPanel.createDiv({ cls: "cp-metadata-picker-create" });
    const newLabel = labelCreate.createEl("input", { attr: { placeholder: "New label", "aria-label": "New label" } });
    const labelColor = labelCreate.createEl("input", { cls: "cp-metadata-picker-color", attr: { type: "color", "aria-label": "Label color" } });
    labelColor.value = sharedColors.size === 1 && items[0].labelColor ? items[0].labelColor : "#8b5cf6";
    let colorTouched = false;
    labelColor.addEventListener("input", () => { colorTouched = true; });
    const addLabel = labelCreate.createEl("button", { text: "Add", attr: { type: "button" } });
    const updateLabelSummary = (): void => {
      labelSummary.empty();
      if (selectedLabel === "__keep__") labelSummary.createSpan({ cls: "cp-metadata-picker-placeholder", text: "Keep current labels" });
      else if (!selectedLabel) labelSummary.createSpan({ cls: "cp-metadata-picker-placeholder", text: "No label" });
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
      row.createSpan({ text: label === "__keep__" ? "Keep current labels" : label || "No label" });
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
    const togglePanel = (panel: HTMLElement, summary: HTMLButtonElement, otherPanel: HTMLElement, otherSummary: HTMLButtonElement, search: HTMLInputElement): void => {
      const opening = panel.hidden;
      closePanel(otherPanel, otherSummary);
      panel.hidden = !opening; summary.setAttribute("aria-expanded", opening ? "true" : "false");
      if (opening) { search.focus(); search.select(); }
    };
    tagSummary.addEventListener("click", () => togglePanel(tagPanel, tagSummary, labelPanel, labelSummary, tagSearch));
    labelSummary.addEventListener("click", () => togglePanel(labelPanel, labelSummary, tagPanel, tagSummary, labelSearch));
    this.outsideClick = (event) => {
      const target = event.target as Node | null;
      if (target && !tagPicker.contains(target)) closePanel(tagPanel, tagSummary);
      if (target && !labelPicker.contains(target)) closePanel(labelPanel, labelSummary);
    };
    document.addEventListener("pointerdown", this.outsideClick);

    this.contentEl.createEl("h3", { text: "Caption" });
    const sharedCaptions = new Set(items.map((item) => item.caption));
    const caption = this.contentEl.createEl("textarea", {
      cls: "cp-tag-label-caption",
      text: sharedCaptions.size === 1 ? items[0].caption : "",
      attr: { placeholder: sharedCaptions.size === 1 ? "Short description" : "Keep current captions unless changed" }
    });
    let captionTouched = false;
    caption.addEventListener("input", () => { captionTouched = true; });
    const actions = this.contentEl.createDiv({ cls: "cp-modal-actions" });
    actions.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    actions.createEl("button", { text: "Apply", cls: "mod-cta" }).addEventListener("click", () => {
      for (const item of items) {
        const tags = new Set(item.tags);
        for (const tag of touchedTags) {
          if (tagStates.get(tag) === "all") tags.add(tag); else tags.delete(tag);
        }
        const label = selectedLabel === "__keep__" ? item.label : selectedLabel;
        const labelChanged = labelTouched && selectedLabel !== "__keep__";
        const labelColorValue = !label ? "" : colorTouched || labelChanged ? labelColor.value : item.labelColor ?? "";
        this.plugin.store.updateItem(item.id, { displayTitle: item.displayTitle, tags: [...tags], label, labelColor: labelColorValue, caption: captionTouched || sharedCaptions.size === 1 ? caption.value.trim() : item.caption, ...(item.type === "card" ? { content: item.content ?? "" } : {}) });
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
