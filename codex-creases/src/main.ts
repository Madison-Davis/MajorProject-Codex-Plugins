import type { EditorView } from "@codemirror/view";
import { MarkdownView, Plugin } from "obsidian";
import type { TFile } from "obsidian";
import { headingPolicy, policyForHeadings } from "./headings";
import type { HeadingPolicy } from "./headings";

interface FoldRange {
  from: number;
  to: number;
}

interface FoldInfo {
  folds: FoldRange[];
  lines: number;
}

interface FoldMode {
  getFoldInfo(): FoldInfo | null;
  applyFoldInfo(info: FoldInfo): void;
  renderer?: { onRendered(callback: () => void): void };
  cm?: EditorView;
}

// Obsidian's native fold methods are not in the public MarkdownView type.
type NativeMarkdownView = MarkdownView & {
  currentMode?: FoldMode;
  onMarkdownFold(): void;
};

interface OpenNote {
  file: TFile;
  markdown: string;
  policy: HeadingPolicy;
}

export default class CreasesPreview extends Plugin {
  private active = false;
  private readonly notes = new WeakMap<MarkdownView, OpenNote>();
  private readonly listening = new WeakSet<MarkdownView>();
  private readonly clickListeners = new AbortController();

  onload(): void {
    this.active = true;
    const plugin = this;
    const prototype = MarkdownView.prototype as NativeMarkdownView;
    const loadFile = prototype.onLoadFile;
    const saveFolds = prototype.onMarkdownFold;

    const loadWithDefaults = async function (this: NativeMarkdownView, file: TFile): Promise<void> {
      await loadFile.call(this, file);
      if (plugin.active && this.file === file) plugin.openNote(this, file);
    };
    prototype.onLoadFile = loadWithDefaults;

    const saveWithoutLockedHeadings = function (this: NativeMarkdownView): void {
      if (plugin.active) plugin.enforceOpenHeadings(this);
      saveFolds.call(this);
    };
    if (typeof saveFolds === "function") prototype.onMarkdownFold = saveWithoutLockedHeadings;

    this.register(() => {
      this.active = false;
      this.clickListeners.abort();
      if (prototype.onLoadFile === loadWithDefaults) prototype.onLoadFile = loadFile;
      if (prototype.onMarkdownFold === saveWithoutLockedHeadings) prototype.onMarkdownFold = saveFolds;
    });

    this.app.workspace.onLayoutReady(() => {
      if (!this.active) return;
      for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
        if (view instanceof MarkdownView && view.file && !this.notes.has(view)) {
          this.openNote(view as NativeMarkdownView, view.file);
        }
      }
    });
  }

  private openNote(view: NativeMarkdownView, file: TFile): void {
    this.tryFolding(() => {
      const markdown = view.getViewData();
      const cache = this.app.metadataCache.getFileCache(file);
      const policy = cache
        ? policyForHeadings((cache.headings ?? []).map(({ level, position }) => ({ level, line: position.start.line })))
        : headingPolicy(markdown);
      const session = { file, markdown, policy };
      this.notes.set(view, session);
      this.registerClickHandler(view);
      const mode = view.currentMode;
      if (!mode || !session.policy.startClosed.size) return;

      const apply = () => this.tryFolding(() => {
        const current = view.currentMode;
        if (this.active && this.notes.get(view) === session && view.file === file && current) {
          this.applyPolicy(view, current, this.getPolicy(view), true);
        }
      });

      // Reading View restores its saved folds after rendering, so apply the defaults after it.
      if (mode.renderer) mode.renderer.onRendered(() => queueMicrotask(apply));
      else apply();
    });
  }

  private getPolicy(view: MarkdownView): HeadingPolicy | undefined {
    const session = this.notes.get(view);
    if (!session || view.file !== session.file) return;
    const markdown = view.getViewData();
    if (markdown !== session.markdown) {
      session.markdown = markdown;
      session.policy = headingPolicy(markdown);
    }
    return session.policy;
  }

  private registerClickHandler(view: NativeMarkdownView): void {
    if (this.listening.has(view)) return;
    this.listening.add(view);
    view.contentEl.addEventListener("click", (event) => this.tryFolding(() => {
      const target = event.target as Element | null;
      const indicator = target?.closest?.(".heading-collapse-indicator, .cm-fold-indicator");
      if (!indicator) return;
      const policy = this.getPolicy(view);
      if (!policy?.keepOpen.size) return;

      const editor = view.currentMode?.cm;
      const locked = indicator.matches(".heading-collapse-indicator")
        ? indicator.parentElement?.matches("h4")
        : editor && policy.keepOpen.has(editor.state.doc.lineAt(editor.posAtDOM(indicator)).number - 1);
      if (!locked || indicator.closest(".is-collapsed")) return;

      event.preventDefault();
      event.stopPropagation();
    }), { capture: true, signal: this.clickListeners.signal });
  }

  private enforceOpenHeadings(view: NativeMarkdownView): void {
    this.tryFolding(() => {
      const mode = view.currentMode;
      const policy = this.getPolicy(view);
      if (mode && policy?.keepOpen.size) this.applyPolicy(view, mode, policy, false);
    });
  }

  private applyPolicy(
    view: MarkdownView,
    mode: FoldMode,
    policy: HeadingPolicy | undefined,
    useDefaults: boolean,
  ): void {
    if (!policy) return;
    const existing = mode.getFoldInfo();
    const folds = existing?.folds ?? [];
    const next = folds.filter(({ from }) => !policy.keepOpen.has(from));
    if (useDefaults) {
      const alreadyFolded = new Set(next.map(({ from }) => from));
      const lines = existing?.lines ?? view.editor.lineCount();
      for (const from of policy.startClosed) {
        if (from < lines - 1 && !alreadyFolded.has(from)) next.push({ from, to: from + 1 });
      }
    }
    if (next.length === folds.length && next.every((fold, index) => fold === folds[index])) return;
    next.sort((a, b) => a.from - b.from);
    mode.applyFoldInfo({ folds: next, lines: existing?.lines ?? view.editor.lineCount() });
  }

  private tryFolding(action: () => void): void {
    try {
      action();
    } catch (error) {
      console.error("[Creases Preview] Could not update heading folds.", error);
    }
  }
}
