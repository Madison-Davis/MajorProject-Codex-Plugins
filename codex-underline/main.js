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
  default: () => UnderlinePreview
});
module.exports = __toCommonJS(main_exports);
var import_state = require("@codemirror/state");
var import_view = require("@codemirror/view");
var import_obsidian = require("obsidian");

// src/underline.ts
function sliceRuns(runs, from, to) {
  let offset = 0;
  const result = [];
  for (const run of runs) {
    const start = Math.max(from, offset);
    const end = Math.min(to, offset + run.text.length);
    if (start < end) {
      result.push({ text: run.text.slice(start - offset, end - offset), underlined: run.underlined });
    }
    offset += run.text.length;
  }
  return result;
}
function formatRuns(runs) {
  let output = "";
  let underlined = false;
  for (const run of runs) {
    if (!run.text) continue;
    if (run.underlined !== underlined) {
      underlined = run.underlined;
      output += underlined ? "<u>" : "</u>";
    }
    output += run.text;
  }
  return underlined ? output + "</u>" : output;
}
function getSelectedLine(text, lineStart, from, to) {
  var _a;
  const prefix = text.match(/^(?:[ \t]*>[ \t]?)*[ \t]*(?:(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX-]\][ \t]+)?|#{1,6}[ \t]+)?/);
  from = Math.max(from, (_a = prefix == null ? void 0 : prefix[0].length) != null ? _a : 0);
  if (from >= to) return;
  const tags = Array.from(text.matchAll(/<u>(.*?)<\/u>/gi)).filter(
    (match) => match.index < to && match.index + match[0].length > from
  );
  const start = tags.length ? Math.min(from, tags[0].index) : from;
  const lastTag = tags[tags.length - 1];
  const end = lastTag ? Math.max(to, lastTag.index + lastTag[0].length) : to;
  const runs = [];
  let visibleFrom = 0;
  let visibleTo = 0;
  let cursor = start;
  const append = (start2, end2, underlined) => {
    runs.push({ text: text.slice(start2, end2), underlined });
    visibleFrom += Math.max(0, Math.min(from, end2) - start2);
    visibleTo += Math.max(0, Math.min(to, end2) - start2);
  };
  for (const tag of tags) {
    const tagStart = tag.index;
    append(cursor, tagStart, false);
    append(tagStart + 3, tagStart + 3 + tag[1].length, true);
    cursor = tagStart + tag[0].length;
  }
  append(cursor, end, false);
  const selection = sliceRuns(runs, visibleFrom, visibleTo).map(({ text: text2 }) => text2).join("");
  if (!selection.trim()) return;
  visibleFrom += selection.length - selection.trimStart().length;
  visibleTo -= selection.length - selection.trimEnd().length;
  return {
    from: lineStart + start,
    to: lineStart + end,
    before: sliceRuns(runs, 0, visibleFrom),
    selected: sliceRuns(runs, visibleFrom, visibleTo),
    after: sliceRuns(runs, visibleTo, Infinity)
  };
}
function planUnderline(doc, from, to) {
  const lines = [];
  const lastLine = doc.lineAt(to).number;
  for (let number = doc.lineAt(from).number; number <= lastLine; number++) {
    const line = doc.line(number);
    const selected = getSelectedLine(line.text, line.from, Math.max(from - line.from, 0), Math.min(to - line.from, line.length));
    if (selected) lines.push(selected);
  }
  if (!lines.length) return;
  const remove = lines.every(({ selected }) => selected.every((run) => run.underlined || !run.text.trim()));
  const changes = lines.map(({ from: from2, to: to2, before, selected, after }) => ({
    from: from2,
    to: to2,
    insert: formatRuns([
      ...before,
      ...selected.map(({ text }) => ({ text, underlined: !remove })),
      ...after
    ])
  }));
  return { remove, changes };
}

// src/main.ts
function toggleUnderlineSelection(editor) {
  const selected = editor.getSelection();
  if (!selected) return;
  const text = import_state.Text.of(selected.split("\n"));
  const plan = planUnderline(text, 0, text.length);
  if (!plan) return;
  let replacement = selected;
  for (let index = plan.changes.length - 1; index >= 0; index--) {
    const change = plan.changes[index];
    replacement = replacement.slice(0, change.from) + change.insert + replacement.slice(change.to);
  }
  editor.replaceSelection(replacement, "input.underline");
}
var UnderlinePopover = class {
  constructor(view) {
    this.view = view;
    this.listeners = new AbortController();
    this.frame = 0;
    this.schedule = () => {
      if (this.frame) return;
      this.frame = this.ownerWindow.requestAnimationFrame(() => {
        this.frame = 0;
        this.position();
      });
    };
    var _a, _b;
    const doc = view.dom.ownerDocument;
    this.ownerWindow = doc.defaultView;
    this.button = doc.createElement("button");
    this.button.className = "underline-preview-action";
    this.button.type = "button";
    this.button.hidden = true;
    this.button.addEventListener("pointerdown", (event) => event.preventDefault());
    this.button.addEventListener("mousedown", (event) => event.preventDefault());
    this.button.addEventListener("click", () => this.toggle());
    doc.body.append(this.button);
    const options = { signal: this.listeners.signal };
    doc.addEventListener("selectionchange", this.schedule, options);
    this.ownerWindow.addEventListener("scroll", this.schedule, { ...options, capture: true });
    this.ownerWindow.addEventListener("resize", this.schedule, options);
    (_a = this.ownerWindow.visualViewport) == null ? void 0 : _a.addEventListener("scroll", this.schedule, options);
    (_b = this.ownerWindow.visualViewport) == null ? void 0 : _b.addEventListener("resize", this.schedule, options);
    this.schedule();
  }
  update(update) {
    if (update.selectionSet || update.docChanged || update.focusChanged || update.viewportChanged || update.geometryChanged) {
      this.schedule();
    }
  }
  destroy() {
    this.listeners.abort();
    this.ownerWindow.cancelAnimationFrame(this.frame);
    this.button.remove();
  }
  position() {
    var _a, _b, _c, _d;
    const { state } = this.view;
    const range = state.selection.main;
    if (!this.view.hasFocus || state.readOnly || range.empty) {
      this.button.hidden = true;
      return;
    }
    const plan = planUnderline(state.doc, range.from, range.to);
    const start = this.view.coordsAtPos(range.from, 1);
    const end = this.view.coordsAtPos(range.to, -1);
    if (!plan || !start || !end) {
      this.button.hidden = true;
      return;
    }
    const viewport = this.ownerWindow.visualViewport;
    const left = (_a = viewport == null ? void 0 : viewport.offsetLeft) != null ? _a : 0;
    const top = (_b = viewport == null ? void 0 : viewport.offsetTop) != null ? _b : 0;
    const right = left + ((_c = viewport == null ? void 0 : viewport.width) != null ? _c : this.ownerWindow.innerWidth);
    const bottom = top + ((_d = viewport == null ? void 0 : viewport.height) != null ? _d : this.ownerWindow.innerHeight);
    const editor = this.view.scrollDOM.getBoundingClientRect();
    if (end.bottom < Math.max(top, editor.top) || start.top > Math.min(bottom, editor.bottom)) {
      this.button.hidden = true;
      return;
    }
    const label = plan.remove ? "Remove underline" : "Underline";
    if (this.button.dataset.label !== label) {
      const icon = this.button.ownerDocument.createElement("span");
      icon.setAttribute("aria-hidden", "true");
      (0, import_obsidian.setIcon)(icon, "underline");
      this.button.replaceChildren(icon, label);
      this.button.dataset.label = label;
    }
    this.button.hidden = false;
    const { offsetWidth: width, offsetHeight: height } = this.button;
    const x = (start.left + end.left) / 2 - width / 2;
    const below = end.bottom + 28;
    const above = start.top - height - 58;
    const y = below + height <= bottom - 8 ? below : above;
    this.button.style.left = `${Math.max(left + 8, Math.min(x, right - width - 8))}px`;
    this.button.style.top = `${Math.max(top + 8, Math.min(y, bottom - height - 8))}px`;
  }
  toggle() {
    const { state } = this.view;
    const { from, to, empty } = state.selection.main;
    if (state.readOnly || empty) return;
    const plan = planUnderline(state.doc, from, to);
    if (!plan) return;
    const changes = state.changes(plan.changes);
    this.view.dispatch({
      changes,
      selection: { anchor: changes.mapPos(to, 1) },
      userEvent: "input.underline"
    });
    this.button.hidden = true;
  }
};
var UnderlinePreview = class extends import_obsidian.Plugin {
  onload() {
    this.addCommand({
      id: "toggle-underline",
      name: "Toggle underline",
      hotkeys: [{ modifiers: ["Mod"], key: "u" }],
      editorCallback: (editor) => toggleUnderlineSelection(editor)
    });
    if (import_obsidian.Platform.isIosApp) this.registerEditorExtension(import_view.ViewPlugin.fromClass(UnderlinePopover));
  }
};
