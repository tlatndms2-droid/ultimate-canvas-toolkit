import {
  App,
  MarkdownView,
  Workspace,
  WorkspaceLeaf,
  WorkspaceSplit
} from "obsidian";
import type { EditableNodeTarget } from "../types";

interface EmbeddedWorkspaceSplit extends WorkspaceSplit {
  containerEl: HTMLElement;
}

interface MeasurableMarkdownView extends MarkdownView {
  editMode?: { reinit?(): void };
}

type WorkspaceSplitConstructor = new (workspace: Workspace, direction: "horizontal" | "vertical") => EmbeddedWorkspaceSplit;

// Obsidian keeps every open editor of one note in step on each keystroke ("quick-preview"). Editors without a
// note all look like the same note (null === null), so typing in one card panel overwrote another open panel.
// Panels without a note ignore that sync; panels for a note file still follow edits made in other tabs.
let FileLessMarkdownView: (new (leaf: WorkspaceLeaf) => MarkdownView) | null = null;
function createFileLessView(leaf: WorkspaceLeaf): MarkdownView {
  FileLessMarkdownView ??= class extends MarkdownView {
    onExternalDataChange(file: unknown, data: string): unknown {
      if (!this.file) return;
      return (MarkdownView.prototype as unknown as { onExternalDataChange?: (file: unknown, data: string) => unknown }).onExternalDataChange?.call(this, file, data);
    }
  };
  return new FileLessMarkdownView(leaf);
}

/** Hosts Obsidian's real MarkdownView inside the floating panel. */
export class NativeMarkdownEditor {
  private split: EmbeddedWorkspaceSplit | null = null;
  private leaf: WorkspaceLeaf | null = null;
  private view: MarkdownView | null = null;
  private commandContext: any;
  private previousContext: any;
  private scopeActive = false;
  private abort = new AbortController();
  private measureFrame = 0;

  constructor(
    private readonly app: App,
    private readonly target: EditableNodeTarget
  ) {}

  async mount(containerEl: HTMLElement): Promise<void> {
    const Split = WorkspaceSplit as unknown as WorkspaceSplitConstructor;
    const split = new Split(this.app.workspace, "vertical");
    split.getRoot = () => this.app.workspace.rootSplit;
    split.getContainer = () => this.app.workspace.rootSplit.getContainer();
    containerEl.appendChild(split.containerEl);
    this.split = split;

    const leaf = this.app.workspace.createLeafInParent(split, 0);
    this.leaf = leaf;

    if (this.target.kind === "file" && this.target.file) {
      await leaf.openFile(this.target.file, {
        active: false,
        state: { mode: "source", source: false },
        eState: { focus: false }
      });
      await leaf.loadIfDeferred();
      if (!(leaf.view instanceof MarkdownView)) {
        throw new Error("마크다운 편집기를 열지 못했습니다.");
      }
      this.view = leaf.view;
    } else {
      const view = createFileLessView(leaf);
      await leaf.open(view);
      view.setViewData(this.target.initialText, true);
      this.view = view;
    }

    const view=this.view;
    // Detached leaves are intentionally outside the tab tree. Obsidian rejects
    // setActiveLeaf for them; expose the documented MarkdownFileInfo instead.
    this.commandContext={app:this.app,get editor(){return view?.editor;},get file(){return view?.file??null;},getMode:()=>view?.getMode(),get editMode(){return view?.editMode;},get hoverPopover(){return view?.hoverPopover;},set hoverPopover(value){if(view)view.hoverPopover=value;}};
    const activate=()=>{if(this.app.workspace.activeEditor!==this.commandContext){this.previousContext=this.app.workspace.activeEditor;this.app.workspace.activeEditor=this.commandContext;}if(!this.scopeActive&&view?.scope){this.app.keymap.pushScope(view.scope);this.scopeActive=true;}};
    const release=()=>{if(this.scopeActive&&view?.scope){this.app.keymap.popScope(view.scope);this.scopeActive=false;}if(this.app.workspace.activeEditor===this.commandContext)this.app.workspace.activeEditor=this.previousContext??null;};
    containerEl.addEventListener('focusin',activate,{signal:this.abort.signal});
    containerEl.addEventListener('pointerdown',activate,{capture:true,signal:this.abort.signal});
    containerEl.addEventListener('focusout',()=>queueMicrotask(()=>{if(!containerEl.contains(containerEl.ownerDocument.activeElement))release();}),{signal:this.abort.signal});
    this.abort.signal.addEventListener('abort',release);
    this.remeasure();
    containerEl.win.requestAnimationFrame(() => {
      if (containerEl.isConnected) this.view?.editor?.focus();
    });
  }

  getText(): string {
    return this.view?.getViewData() ?? this.target.initialText;
  }

  getView(): MarkdownView | null { return this.view; }

  async saveFile(): Promise<void> {
    if (this.target.kind === "file") await this.view?.save();
  }

  remeasure(): void {
    if(this.measureFrame||!this.view)return;
    const win=this.split?.containerEl.ownerDocument.defaultView;
    if(!win)return;
    this.measureFrame=win.requestAnimationFrame(()=>{this.measureFrame=0;(this.view as MeasurableMarkdownView | null)?.editMode?.reinit?.();});
  }

  detach(): void {
    if(this.measureFrame)this.split?.containerEl.ownerDocument.defaultView?.cancelAnimationFrame(this.measureFrame);
    this.measureFrame=0;
    this.abort.abort();
    this.leaf?.detach();
    this.leaf = null;
    this.view = null;
    this.split?.containerEl.remove();
    this.split = null;
  }
}
