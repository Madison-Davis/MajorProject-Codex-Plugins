import { Text } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { ViewUpdate } from "@codemirror/view";
import { Platform, Plugin, setIcon } from "obsidian";
import type { Editor } from "obsidian";
import { planUnderline } from "./underline";

function toggleUnderlineSelection(editor: Editor): void {
  const selected = editor.getSelection();
  if (!selected) return;

  const text = Text.of(selected.split("\n"));
  const plan = planUnderline(text, 0, text.length);
  if (!plan) return;

  let replacement = selected;
  for (let index = plan.changes.length - 1; index >= 0; index--) {
    const change = plan.changes[index];
    replacement = replacement.slice(0, change.from) + change.insert + replacement.slice(change.to);
  }
  editor.replaceSelection(replacement, "input.underline");
}

class UnderlinePopover {
  private readonly button: HTMLButtonElement;
  private readonly ownerWindow: Window;
  private readonly listeners = new AbortController();
  private frame = 0;

  constructor(private readonly view: EditorView) {
    const doc = view.dom.ownerDocument;
    this.ownerWindow = doc.defaultView!;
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
    this.ownerWindow.visualViewport?.addEventListener("scroll", this.schedule, options);
    this.ownerWindow.visualViewport?.addEventListener("resize", this.schedule, options);
    this.schedule();
  }

  update(update: ViewUpdate): void {
    if (update.selectionSet || update.docChanged || update.focusChanged || update.viewportChanged || update.geometryChanged) {
      this.schedule();
    }
  }

  destroy(): void {
    this.listeners.abort();
    this.ownerWindow.cancelAnimationFrame(this.frame);
    this.button.remove();
  }

  private schedule = (): void => {
    if (this.frame) return;
    this.frame = this.ownerWindow.requestAnimationFrame(() => {
      this.frame = 0;
      this.position();
    });
  };

  private position(): void {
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
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? this.ownerWindow.innerWidth);
    const bottom = top + (viewport?.height ?? this.ownerWindow.innerHeight);
    const editor = this.view.scrollDOM.getBoundingClientRect();
    if (end.bottom < Math.max(top, editor.top) || start.top > Math.min(bottom, editor.bottom)) {
      this.button.hidden = true;
      return;
    }

    const label = plan.remove ? "Remove underline" : "Underline";
    if (this.button.dataset.label !== label) {
      const icon = this.button.ownerDocument.createElement("span");
      icon.setAttribute("aria-hidden", "true");
      setIcon(icon, "underline");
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

  private toggle(): void {
    const { state } = this.view;
    const { from, to, empty } = state.selection.main;
    if (state.readOnly || empty) return;
    const plan = planUnderline(state.doc, from, to);
    if (!plan) return;

    const changes = state.changes(plan.changes);
    this.view.dispatch({
      changes,
      selection: { anchor: changes.mapPos(to, 1) },
      userEvent: "input.underline",
    });
    this.button.hidden = true;
  }
}

export default class UnderlinePreview extends Plugin {
  onload(): void {
    this.addCommand({
      id: "toggle-underline",
      name: "Toggle underline",
      hotkeys: [{ modifiers: ["Mod"], key: "u" }],
      editorCallback: (editor) => toggleUnderlineSelection(editor),
    });
    if (Platform.isIosApp) this.registerEditorExtension(ViewPlugin.fromClass(UnderlinePopover));
  }
}
