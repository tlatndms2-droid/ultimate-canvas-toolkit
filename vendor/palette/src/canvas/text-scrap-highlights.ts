import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";
import { Extension, StateEffect } from "@codemirror/state";
import { editorInfoField } from "obsidian";
import type CanvasPalettePlugin from "../main";

const refreshHighlights = StateEffect.define<void>();

export class TextScrapHighlights {
  constructor(private readonly plugin: CanvasPalettePlugin) {}

  extension(): Extension {
    const plugin = this.plugin;
    return ViewPlugin.fromClass(class {
      decorations: DecorationSet;
      constructor(view: EditorView) { this.decorations = buildDecorations(view, plugin); }
      update(update: ViewUpdate): void {
        if (update.docChanged || update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(refreshHighlights)))) this.decorations = buildDecorations(update.view, plugin);
      }
    }, {
      decorations: (value) => value.decorations
    }).extension;
  }

  refreshVisibleEditors(): void {
    for (const leaf of this.plugin.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view as unknown as { containerEl?: HTMLElement; editor?: { cm?: EditorView } };
      if (view.containerEl?.closest(".cp-native-editor-host")) continue;
      try { view.editor?.cm?.dispatch({ effects: refreshHighlights.of() }); }
      catch (error) { console.warn("Canvas Palette skipped an incompatible Markdown editor while refreshing text highlights", error); }
    }
  }
}

function buildDecorations(view: EditorView, plugin: CanvasPalettePlugin): DecorationSet {
  const builder: Array<{ from: number; to: number; decoration: Decoration }> = [];
  const text = view.state.doc.toString();
  // In a note, only mark text collected from that very note: matching the words alone painted the same
  // sentence in unrelated notes. Canvas card editors carry no file here, so they keep matching by words.
  const editorPath = view.state.field(editorInfoField, false)?.file?.path;
  for (const item of plugin.store.allItems()) {
    if (item.type !== "card" || !item.origin.textRange || !item.content) continue;
    const sourcePath = item.origin.filePath ?? item.origin.canvasPath;
    if (editorPath && sourcePath !== editorPath) continue;
    const from = positionToOffset(view, item.origin.textRange.from.line, item.origin.textRange.from.ch, item.content, text);
    if (from < 0) continue;
    const to = Math.min(view.state.doc.length, from + item.content.length);
    builder.push({ from, to, decoration: Decoration.mark({ class: "cp-text-scrap-highlight", attributes: { "data-canvas-palette-item": item.id } }) });
  }
  builder.sort((a, b) => a.from - b.from || a.to - b.to);
  return Decoration.set(builder.map((entry) => entry.decoration.range(entry.from, entry.to)), true);
}

function positionToOffset(view: EditorView, line: number, ch: number, content: string, text: string): number {
  if (line >= 0 && line < view.state.doc.lines) {
    const row = view.state.doc.line(line + 1);
    const candidate = Math.min(row.to, row.from + Math.max(0, ch));
    if (text.slice(candidate, candidate + content.length) === content) return candidate;
  }
  return text.indexOf(content);
}
