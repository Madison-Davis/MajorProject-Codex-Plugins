import { Component, ItemView, MarkdownRenderer, Notice, setIcon, setTooltip } from "obsidian";
import type { App, TFile } from "obsidian";
import { heicToJpeg, isHeic, jpegName, renderHeicEmbeds } from "./heic";

export const CARD_DETAILS_VIEW = "canvas-preview-card-details";
const detailsKey = "canvasPreviewDetails";
const panelIcon = "panel-right-open";

interface CardData {
  type: string;
  text?: string;
  file?: string;
  url?: string;
  label?: string;
  [detailsKey]?: string;
}

interface CanvasCard {
  id: string;
  getData(): CardData;
  setData(data: CardData): void;
}

interface CanvasView extends ItemView {
  file: TFile | null;
  canvas?: {
    selection: Set<unknown>;
    nodes: Map<string, CanvasCard>;
    readonly: boolean;
    menu: { menuEl: HTMLElement };
    requestSave(): void;
  };
}

type CardTarget = { file: TFile; id: string };

function views(app: App): CanvasView[] {
  return app.workspace.getLeavesOfType("canvas").map((leaf) => leaf.view as CanvasView);
}

function resolveTarget(app: App, target: CardTarget) {
  for (const view of views(app)) {
    if (view.file !== target.file) continue;
    const canvas = view.canvas;
    const node = canvas?.nodes.get(target.id);
    if (canvas && node) return { canvas, node };
  }
}

function selectedNode(view: CanvasView): CanvasCard | undefined {
  const canvas = view.canvas;
  if (canvas?.selection.size !== 1) return;
  const item = canvas.selection.values().next().value as CanvasCard;
  if (canvas.nodes.get(item.id) === item) return item;
}

function cardTitle(data: CardData): string {
  const label = data.label || data.text?.trim().split(/\r?\n/, 1)[0]?.replace(/^#{1,6}\s+/, "") ||
    data.file?.split("/").pop() || data.url;
  return label?.slice(0, 100) || "Card details";
}

export class CanvasDetails extends Component {
  private readonly menus = new Map<CanvasView, { element: HTMLElement; observer: MutationObserver }>();

  constructor(private readonly app: App) { super(); }

  onload() {
    this.active = true;
    this.registerEvent(this.app.workspace.on("layout-change", () => this.scan()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
      this.scan();
      if (leaf?.view.getViewType() === "canvas") this.followSelection(leaf.view as CanvasView);
    }));
    this.app.workspace.onLayoutReady(() => {
      if (this.active) this.scan();
    });
    this.scan();
  }

  private active = false;

  onunload() {
    this.active = false;
    for (const view of this.menus.keys()) this.removeMenu(view);
  }

  private removeMenu(view: CanvasView) {
    const menu = this.menus.get(view);
    menu?.observer.disconnect();
    menu?.element.querySelector(".canvas-preview-details-button")?.remove();
    this.menus.delete(view);
  }

  private scan() {
    const open = new Set(views(this.app));
    for (const [view, menu] of this.menus) {
      if (!open.has(view) || view.canvas?.menu?.menuEl !== menu.element) this.removeMenu(view);
    }

    for (const view of open) {
      const element = view.canvas?.menu?.menuEl;
      if (!element || this.menus.has(view)) continue;
      const Observer = element.ownerDocument.defaultView?.MutationObserver;
      if (!Observer) continue;
      const observer = new Observer(() => {
        this.updateButton(view, element);
        if (this.app.workspace.getActiveViewOfType(ItemView) === view) this.followSelection(view);
      });
      observer.observe(element, { childList: true });
      this.menus.set(view, { element, observer });
      this.updateButton(view, element);
    }
  }

  private followSelection(view: CanvasView) {
    const item = selectedNode(view);
    if (!item || !view.file) return;
    const panel = this.app.workspace.getLeavesOfType(CARD_DETAILS_VIEW)[0]?.view;
    if (panel instanceof CardDetailsView) panel.show({ file: view.file, id: item.id });
  }

  private updateButton(view: CanvasView, menu: HTMLElement) {
    const present = menu.querySelector(".canvas-preview-details-button");
    if (!selectedNode(view) || !view.file || !menu.firstElementChild) {
      present?.remove();
      return;
    }
    if (present) return;
    const button = menu.createEl("button", {
      cls: "clickable-icon canvas-preview-details-button",
      attr: { type: "button", "aria-label": "Open card details" },
    });
    setTooltip(button, "Open card details", { placement: "top" });
    setIcon(button, panelIcon);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const item = selectedNode(view);
      if (!item || !view.file) return;
      void this.open({ file: view.file, id: item.id }).catch((error: unknown) => {
        console.error("Canvas Preview could not open card details", error);
        new Notice("Could not open card details.");
      });
    });
  }

  private async open(target: CardTarget) {
    const workspace = this.app.workspace;
    const leaf = workspace.getLeavesOfType(CARD_DETAILS_VIEW)[0] ?? workspace.getRightLeaf(true) ??
      workspace.getLeaf("split");
    if (!(leaf.view instanceof CardDetailsView)) await leaf.setViewState({ type: CARD_DETAILS_VIEW });
    if (leaf.view instanceof CardDetailsView) {
      leaf.view.show(target);
      await workspace.revealLeaf(leaf);
    }
  }
}

export class CardDetailsView extends ItemView {
  private target?: CardTarget;
  private targetNode?: CanvasCard;
  private previewComponent?: Component;

  getViewType() { return CARD_DETAILS_VIEW; }
  getDisplayText() { return "Card details"; }
  getIcon() { return panelIcon; }

  async onOpen() {
    this.contentEl.addClass("canvas-preview-details");
    this.contentEl.setText("Select a Canvas card and open its details.");
  }

  async onClose() {
    this.clearPreview();
  }

  show(target: CardTarget) {
    const resolved = resolveTarget(this.app, target);
    if (!resolved) return;
    if (this.target?.file === target.file && this.target.id === target.id && this.targetNode === resolved.node) return;
    this.target = target;
    this.targetNode = resolved.node;
    const data = resolved.node.getData();
    const markdown = typeof data[detailsKey] === "string" ? data[detailsKey] : "";
    this.draw(cardTitle(data), markdown, !markdown && !resolved.canvas.readonly);
  }

  private draw(title: string, markdown: string, editing: boolean) {
    this.clearPreview();
    this.contentEl.empty();
    const target = this.target;
    if (!target) return;
    const heading = this.contentEl.createDiv("canvas-preview-details-heading");
    heading.createEl("h2", { text: title });
    const controls = heading.createDiv("canvas-preview-details-controls");
    const toggle = controls.createEl("button", { text: editing ? "Preview" : "Edit", attr: { type: "button" } });

    if (editing) {
      const addImage = controls.createEl("button", { text: "Add image", attr: { type: "button" } });
      const picker = controls.createEl("input", { attr: { type: "file", accept: "image/*,.heic,.heif", multiple: "" } });
      picker.hidden = true;
      const field = this.contentEl.createEl("textarea", {
        attr: { placeholder: "Write notes or paste an image…", "aria-label": "Card details", spellcheck: "true" },
      });
      field.value = markdown;
      field.addEventListener("input", () => this.save(target, field.value));
      toggle.addEventListener("click", () => this.draw(title, field.value, false));
      addImage.addEventListener("click", () => picker.click());
      const insert = (files: File[]) => {
        if (!files.length) return;
        void this.insertImages(target, field, files).catch((error: unknown) => {
          console.error("Canvas Preview could not insert an image", error);
          new Notice("Could not add an image to this card.");
        });
      };
      picker.addEventListener("change", () => {
        insert(Array.from(picker.files ?? []));
        picker.value = "";
      });
      field.addEventListener("paste", (event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter(isImage);
        if (!files.length) return;
        event.preventDefault();
        insert(files);
      });
      field.addEventListener("dragover", (event) => {
        if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
      });
      field.addEventListener("drop", (event) => {
        const files = Array.from(event.dataTransfer?.files ?? []).filter(isImage);
        if (!files.length) return;
        event.preventDefault();
        insert(files);
      });
      return;
    }

    toggle.disabled = Boolean(resolveTarget(this.app, target)?.canvas.readonly);
    toggle.addEventListener("click", () => {
      const current = resolveTarget(this.app, target);
      if (!current || current.canvas.readonly) {
        new Notice("Open this Canvas in edit mode to change its card details.");
        return;
      }
      this.draw(title, current.node.getData()[detailsKey] ?? "", true);
    });
    const preview = this.contentEl.createDiv("canvas-preview-details-markdown markdown-rendered");
    if (!markdown) {
      preview.createEl("p", { text: "No details yet." });
      return;
    }
    const component = this.addChild(new Component());
    this.previewComponent = component;
    const sourcePath = target.file.path;
    void (async () => {
      await MarkdownRenderer.render(this.app, markdown, preview, sourcePath, component);
      if (this.previewComponent === component) await renderHeicEmbeds(this.app, preview, sourcePath, component);
    })().catch((error: unknown) => {
      console.error("Canvas Preview could not render card details", error);
      if (preview.isConnected) preview.setText(markdown);
    });
    component.registerDomEvent(preview, "click", (event) => {
      const link = (event.target as Element | null)?.closest?.("a.internal-link");
      const destination = link?.getAttribute("data-href");
      if (!destination) return;
      event.preventDefault();
      void this.app.workspace.openLinkText(destination, target.file.path, event.metaKey || event.ctrlKey);
    });
  }

  private clearPreview() {
    if (this.previewComponent) this.removeChild(this.previewComponent);
    this.previewComponent = undefined;
  }

  private save(target: CardTarget, markdown: string): boolean {
    const current = resolveTarget(this.app, target);
    if (!current || current.canvas.readonly) return false;
    const data = current.node.getData();
    if ((data[detailsKey] ?? "") === markdown) return true;
    if (markdown) data[detailsKey] = markdown;
    else delete data[detailsKey];
    current.node.setData(data);
    current.canvas.requestSave();
    return true;
  }

  private async insertImages(target: CardTarget, field: HTMLTextAreaElement, files: File[]) {
    for (const file of files.filter(isImage)) {
      let binary = await file.arrayBuffer();
      let filename = file.name;
      if (isHeic(filename, file.type)) {
        try {
          binary = await heicToJpeg(binary, field.ownerDocument);
          filename = jpegName(filename);
        } catch (error) {
          console.warn("Canvas Preview could not convert a HEIC image", error);
          new Notice(`Could not convert ${filename || "the HEIC image"}. Try adding it as a JPEG or PNG.`);
          continue;
        }
      }
      const current = resolveTarget(this.app, target);
      if (this.target !== target || !field.isConnected || !current || current.canvas.readonly) return;
      const path = await this.app.fileManager.getAvailablePathForAttachment(filename, target.file.path);
      const image = await this.app.vault.createBinary(path, binary);
      const link = "!" + this.app.fileManager.generateMarkdownLink(image, target.file.path);
      if (this.target === target && field.isConnected) {
        field.setRangeText("\n\n" + link + "\n", field.selectionStart, field.selectionEnd, "end");
        this.save(target, field.value);
      } else {
        const latest = resolveTarget(this.app, target)?.node.getData()[detailsKey] ?? "";
        this.save(target, latest + "\n\n" + link + "\n");
      }
    }
  }
}

function isImage(file: File): boolean {
  return isHeic(file.name, file.type) || file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(file.name);
}
