"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => CreasesPreview
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");

// src/headings.ts
var atxHeading = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
var fenceStart = /^ {0,3}(`{3,}|~{3,})/;
function policyForHeadings(headings) {
  const fourth = /* @__PURE__ */ new Set();
  const fifth = /* @__PURE__ */ new Set();
  let hasOtherHeading = false;
  for (const { line, level } of headings) {
    if (level === 4) fourth.add(line);
    else if (level === 5) fifth.add(line);
    else hasOtherHeading = true;
  }
  if (fourth.size && fifth.size) return { keepOpen: fourth, startClosed: fifth };
  return { keepOpen: /* @__PURE__ */ new Set(), startClosed: hasOtherHeading ? /* @__PURE__ */ new Set() : fourth };
}
function headingPolicy(markdown) {
  var _a, _b, _c;
  const lines = markdown.split(/\r?\n/);
  const frontmatterEnd = ((_a = lines[0]) == null ? void 0 : _a.trim()) === "---" ? lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)[ \t]*$/.test(line)) : -1;
  const headings = [];
  let inFence;
  let commentEnd;
  let previousText = false;
  for (let index = frontmatterEnd + 1; index < lines.length; index++) {
    const raw = lines[index];
    const fence = (_b = raw.match(fenceStart)) == null ? void 0 : _b[1];
    if (inFence) {
      if (fence && fence[0] === inFence[0] && fence.length >= inFence.length && !raw.trim().slice(fence.length).trim()) {
        inFence = void 0;
      }
      continue;
    }
    if (!commentEnd && fence) {
      inFence = fence;
      previousText = false;
      continue;
    }
    let visible = "";
    let cursor = 0;
    while (cursor < raw.length) {
      if (commentEnd) {
        const close = raw.indexOf(commentEnd, cursor);
        if (close < 0) break;
        cursor = close + commentEnd.length;
        commentEnd = void 0;
      } else {
        const marker = /%%|<!--/g;
        marker.lastIndex = cursor;
        const open = marker.exec(raw);
        if (!open) {
          visible += raw.slice(cursor);
          break;
        }
        visible += raw.slice(cursor, open.index);
        cursor = open.index + open[0].length;
        commentEnd = open[0] === "%%" ? "%%" : "-->";
      }
    }
    const level = (_c = visible.match(atxHeading)) == null ? void 0 : _c[1].length;
    if (level) headings.push({ line: index, level });
    else if (previousText && /^ {0,3}(?:=+|-+)[ \t]*$/.test(visible)) {
      headings.push({ line: index - 1, level: 1 });
    }
    previousText = !level && /\S/.test(visible) && !/^ {0,3}(?:=+|-+)[ \t]*$/.test(visible);
  }
  return policyForHeadings(headings);
}

// src/main.ts
var CreasesPreview = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.active = false;
    this.notes = /* @__PURE__ */ new WeakMap();
    this.listening = /* @__PURE__ */ new WeakSet();
    this.clickListeners = new AbortController();
  }
  onload() {
    this.active = true;
    const plugin = this;
    const prototype = import_obsidian.MarkdownView.prototype;
    const loadFile = prototype.onLoadFile;
    const saveFolds = prototype.onMarkdownFold;
    const loadWithDefaults = async function(file) {
      await loadFile.call(this, file);
      if (plugin.active && this.file === file) plugin.openNote(this, file);
    };
    prototype.onLoadFile = loadWithDefaults;
    const saveWithoutLockedHeadings = function() {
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
        if (view instanceof import_obsidian.MarkdownView && view.file && !this.notes.has(view)) {
          this.openNote(view, view.file);
        }
      }
    });
  }
  openNote(view, file) {
    this.tryFolding(() => {
      var _a;
      const markdown = view.getViewData();
      const cache = this.app.metadataCache.getFileCache(file);
      const policy = cache ? policyForHeadings(((_a = cache.headings) != null ? _a : []).map(({ level, position }) => ({ level, line: position.start.line }))) : headingPolicy(markdown);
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
      if (mode.renderer) mode.renderer.onRendered(() => queueMicrotask(apply));
      else apply();
    });
  }
  getPolicy(view) {
    const session = this.notes.get(view);
    if (!session || view.file !== session.file) return;
    const markdown = view.getViewData();
    if (markdown !== session.markdown) {
      session.markdown = markdown;
      session.policy = headingPolicy(markdown);
    }
    return session.policy;
  }
  registerClickHandler(view) {
    if (this.listening.has(view)) return;
    this.listening.add(view);
    view.contentEl.addEventListener("click", (event) => this.tryFolding(() => {
      var _a, _b, _c;
      const target = event.target;
      const indicator = (_a = target == null ? void 0 : target.closest) == null ? void 0 : _a.call(target, ".heading-collapse-indicator, .cm-fold-indicator");
      if (!indicator) return;
      const policy = this.getPolicy(view);
      if (!(policy == null ? void 0 : policy.keepOpen.size)) return;
      const editor = (_b = view.currentMode) == null ? void 0 : _b.cm;
      const locked = indicator.matches(".heading-collapse-indicator") ? (_c = indicator.parentElement) == null ? void 0 : _c.matches("h4") : editor && policy.keepOpen.has(editor.state.doc.lineAt(editor.posAtDOM(indicator)).number - 1);
      if (!locked || indicator.closest(".is-collapsed")) return;
      event.preventDefault();
      event.stopPropagation();
    }), { capture: true, signal: this.clickListeners.signal });
  }
  enforceOpenHeadings(view) {
    this.tryFolding(() => {
      const mode = view.currentMode;
      const policy = this.getPolicy(view);
      if (mode && (policy == null ? void 0 : policy.keepOpen.size)) this.applyPolicy(view, mode, policy, false);
    });
  }
  applyPolicy(view, mode, policy, useDefaults) {
    var _a, _b, _c;
    if (!policy) return;
    const existing = mode.getFoldInfo();
    const folds = (_a = existing == null ? void 0 : existing.folds) != null ? _a : [];
    const next = folds.filter(({ from }) => !policy.keepOpen.has(from));
    if (useDefaults) {
      const alreadyFolded = new Set(next.map(({ from }) => from));
      const lines = (_b = existing == null ? void 0 : existing.lines) != null ? _b : view.editor.lineCount();
      for (const from of policy.startClosed) {
        if (from < lines - 1 && !alreadyFolded.has(from)) next.push({ from, to: from + 1 });
      }
    }
    if (next.length === folds.length && next.every((fold, index) => fold === folds[index])) return;
    next.sort((a, b) => a.from - b.from);
    mode.applyFoldInfo({ folds: next, lines: (_c = existing == null ? void 0 : existing.lines) != null ? _c : view.editor.lineCount() });
  }
  tryFolding(action) {
    try {
      action();
    } catch (error) {
      console.error("[Creases Preview] Could not update heading folds.", error);
    }
  }
};
