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
  default: () => CanvasPreview
});
module.exports = __toCommonJS(main_exports);
var import_obsidian4 = require("obsidian");

// src/arrows.ts
var import_obsidian = require("obsidian");

// src/route.ts
var outward = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 }
};
var cornerRadius = 16;
var sameSideClearance = 24;
var distance = (first, second) => Math.abs(first.x - second.x) + Math.abs(first.y - second.y);
var towards = (start, end, length) => {
  const fraction = length / distance(start, end);
  return { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
};
var coordinate = ({ x, y }) => `${x},${y}`;
function bendPoints(start, end, from, to) {
  const first = outward[from];
  const last = outward[to];
  if (!first || !last) return;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const forward = dx * first.x + dy * first.y;
  const backward = -(dx * last.x + dy * last.y);
  if (from === to) {
    if (first.y && dx !== 0) {
      const y = (first.y > 0 ? Math.max(start.y, end.y) : Math.min(start.y, end.y)) + first.y * sameSideClearance;
      return [{ x: start.x, y }, { x: end.x, y }];
    }
    if (first.x && dy !== 0) {
      const x = (first.x > 0 ? Math.max(start.x, end.x) : Math.min(start.x, end.x)) + first.x * sameSideClearance;
      return [{ x, y: start.y }, { x, y: end.y }];
    }
    return;
  }
  if (forward <= 0 || backward <= 0) return;
  if (first.y && last.y) {
    if (!dx) return [];
    const offset = Math.round(Math.min(30, Math.abs(dy) / 3) * Math.abs(dx) / (Math.abs(dx) + 180));
    const y = (start.y + end.y) / 2 + offset;
    return [{ x: start.x, y }, { x: end.x, y }];
  }
  if (first.x && last.x) {
    if (!dy) return [];
    const x = (start.x + end.x) / 2;
    return [{ x, y: start.y }, { x, y: end.y }];
  }
  return [first.y ? { x: start.x, y: end.y } : { x: end.x, y: start.y }];
}
function crossesCard(start, end, card) {
  if (start.x === end.x) {
    return start.x > card.minX && start.x < card.maxX && Math.max(start.y, end.y) > card.minY && Math.min(start.y, end.y) < card.maxY;
  }
  return start.y > card.minY && start.y < card.maxY && Math.max(start.x, end.x) > card.minX && Math.min(start.x, end.x) < card.maxX;
}
function roundedRoute(start, end, from, to, cards) {
  const bends = bendPoints(start, end, from, to);
  if (!bends) return;
  const points = [start, ...bends, end];
  if (points.some((point, index) => index > 0 && cards.some((card) => crossesCard(points[index - 1], point, card)))) return;
  let path = `M${coordinate(start)}`;
  for (let index = 1; index < points.length - 1; index++) {
    const [previous, corner, next] = points.slice(index - 1, index + 2);
    const radius = Math.min(cornerRadius, distance(corner, previous) / 3, distance(corner, next) / 3);
    path += ` L${coordinate(towards(corner, previous, radius))} Q${coordinate(corner)} ${coordinate(towards(corner, next, radius))}`;
  }
  return `${path} L${coordinate(end)}`;
}

// src/arrows.ts
var CanvasArrows = class extends import_obsidian.Component {
  constructor(app) {
    super();
    this.app = app;
    this.observers = /* @__PURE__ */ new Map();
    this.restore = /* @__PURE__ */ new Map();
    this.routedEdges = /* @__PURE__ */ new WeakMap();
    this.active = false;
  }
  onload() {
    this.active = true;
    const scan = () => this.scanViews();
    this.registerEvent(this.app.workspace.on("layout-change", scan));
    this.registerEvent(this.app.workspace.on("active-leaf-change", scan));
    this.app.workspace.onLayoutReady(scan);
  }
  onunload() {
    this.active = false;
    for (const observer of this.observers.values()) observer.disconnect();
    this.observers.clear();
    for (const restore of this.restore.values()) restore();
    this.restore.clear();
    for (const view of this.canvasViews()) this.refresh(view);
  }
  canvasViews() {
    return this.app.workspace.getLeavesOfType("canvas").map((leaf) => leaf.view);
  }
  scanViews() {
    var _a;
    if (!this.active) return;
    const views2 = new Set(this.canvasViews());
    for (const [view, observer] of this.observers) {
      if (views2.has(view)) continue;
      observer.disconnect();
      this.observers.delete(view);
    }
    for (const view of views2) {
      if (this.watchEdges(view) || this.observers.has(view)) continue;
      const Observer = (_a = view.contentEl.ownerDocument.defaultView) == null ? void 0 : _a.MutationObserver;
      if (!Observer) continue;
      const observer = new Observer(() => this.watchEdges(view));
      observer.observe(view.contentEl, { childList: true, subtree: true });
      this.observers.set(view, observer);
    }
  }
  watchEdges(view) {
    var _a, _b, _c;
    const edge = (_b = (_a = view.canvas) == null ? void 0 : _a.edges) == null ? void 0 : _b.values().next().value;
    if (!edge) return false;
    const prototype = Object.getPrototypeOf(edge);
    if (typeof prototype.updatePath !== "function" || typeof prototype.getCenter !== "function") return false;
    if (!this.restore.has(prototype)) {
      this.patch(prototype);
      for (const canvasView of this.canvasViews()) this.refresh(canvasView);
    }
    (_c = this.observers.get(view)) == null ? void 0 : _c.disconnect();
    this.observers.delete(view);
    return true;
  }
  refresh(view) {
    var _a, _b, _c;
    for (const edge of (_c = (_b = (_a = view.canvas) == null ? void 0 : _a.edges) == null ? void 0 : _b.values()) != null ? _c : []) {
      if (edge.path) edge.render();
    }
  }
  patch(prototype) {
    const originalUpdate = prototype.updatePath;
    const originalCenter = prototype.getCenter;
    const routed = this.routedEdges;
    function updatePath() {
      originalUpdate.call(this);
      routed.delete(this);
      const { bezier, path } = this;
      if (!bezier || !path) return;
      const nativePath = path.display.getAttribute("d");
      if (!(nativePath == null ? void 0 : nativePath.includes(bezier.path)) || path.interaction.getAttribute("d") !== nativePath) return;
      const route = roundedRoute(bezier.from, bezier.to, this.from.side, this.to.side, [
        this.from.node.getBBox(),
        this.to.node.getBBox()
      ]);
      if (!route) return;
      const value = nativePath.replace(bezier.path, route);
      path.display.setAttribute("d", value);
      path.interaction.setAttribute("d", value);
      routed.set(this, path.display);
    }
    function getCenter() {
      const path = routed.get(this);
      if (!(path == null ? void 0 : path.isConnected)) return originalCenter.call(this);
      const { x, y } = path.getPointAtLength(path.getTotalLength() / 2);
      return { x, y };
    }
    prototype.updatePath = updatePath;
    prototype.getCenter = getCenter;
    this.restore.set(prototype, () => {
      if (prototype.updatePath === updatePath) prototype.updatePath = originalUpdate;
      if (prototype.getCenter === getCenter) prototype.getCenter = originalCenter;
    });
  }
};

// src/card-details.ts
var import_obsidian3 = require("obsidian");

// src/heic.ts
var import_obsidian2 = require("obsidian");
var heicExtension = /\.hei[cf]$/i;
function isHeic(name, mime = "") {
  return heicExtension.test(name) || /^image\/hei[cf](?:-sequence)?$/i.test(mime);
}
function jpegName(name) {
  return (name.replace(/\.[^./]+$/, "") || "Image") + ".jpg";
}
async function heicToJpeg(data, doc) {
  if (import_obsidian2.Platform.isDesktopApp && import_obsidian2.Platform.isMacOS) return convertOnMac(data);
  const type = "image/heic";
  const images = doc.defaultView;
  if (!images) throw new Error("Image conversion is unavailable.");
  const bitmap = await images.createImageBitmap(new Blob([data], { type }));
  try {
    const canvas = doc.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image conversion is unavailable.");
    context.drawImage(bitmap, 0, 0);
    const jpeg = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("Could not encode this image."));
      }, "image/jpeg", 0.92);
    });
    return jpeg.arrayBuffer();
  } finally {
    bitmap.close();
  }
}
async function convertOnMac(data) {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const os = require("node:os");
  const { execFile } = require("node:child_process");
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-preview-"));
  try {
    const input = path.join(folder, "source.heic");
    const output = path.join(folder, "preview.jpg");
    await fs.writeFile(input, new Uint8Array(data));
    await new Promise((resolve, reject) => {
      execFile(
        "/usr/bin/sips",
        ["-s", "format", "jpeg", "-s", "formatOptions", "92", input, "--out", output],
        { timeout: 3e4 },
        (error) => error ? reject(error) : resolve()
      );
    });
    return Uint8Array.from(await fs.readFile(output)).buffer;
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}
async function renderHeicEmbeds(app, preview, sourcePath, lifetime) {
  var _a, _b;
  let active = true;
  lifetime.register(() => {
    active = false;
  });
  for (const embed of preview.querySelectorAll(".internal-embed[src], img[src]")) {
    if (embed.matches("img") && embed.closest(".internal-embed")) continue;
    const source = embed.getAttribute("src");
    if (!source || /^[a-z][a-z\d+.-]*:/i.test(source)) continue;
    let link = source;
    if (embed.matches("img")) {
      try {
        link = decodeURI(source);
      } catch (e) {
      }
    }
    if (!isHeic(link)) continue;
    const file = (_a = app.metadataCache.getFirstLinkpathDest(link, sourcePath)) != null ? _a : app.vault.getFileByPath(link);
    if (!file || !active) continue;
    try {
      const jpeg = await heicToJpeg(await app.vault.readBinary(file), preview.ownerDocument);
      if (!active || !preview.contains(embed)) return;
      const url = URL.createObjectURL(new Blob([jpeg], { type: "image/jpeg" }));
      lifetime.register(() => URL.revokeObjectURL(url));
      const image = preview.ownerDocument.createElement("img");
      image.src = url;
      image.alt = (_b = embed.getAttribute("alt")) != null ? _b : file.basename;
      for (const dimension of ["width", "height"]) {
        const value = embed.getAttribute(dimension);
        if (value) image.setAttribute(dimension, value);
      }
      embed.replaceWith(image);
    } catch (error) {
      console.warn("Canvas Preview could not display a HEIC image", error);
    }
  }
}

// src/card-details.ts
var CARD_DETAILS_VIEW = "canvas-preview-card-details";
var detailsKey = "canvasPreviewDetails";
var panelIcon = "panel-right-open";
function views(app) {
  return app.workspace.getLeavesOfType("canvas").map((leaf) => leaf.view);
}
function resolveTarget(app, target) {
  for (const view of views(app)) {
    if (view.file !== target.file) continue;
    const canvas = view.canvas;
    const node = canvas == null ? void 0 : canvas.nodes.get(target.id);
    if (canvas && node) return { canvas, node };
  }
}
function selectedNode(view) {
  const canvas = view.canvas;
  if ((canvas == null ? void 0 : canvas.selection.size) !== 1) return;
  const item = canvas.selection.values().next().value;
  if (canvas.nodes.get(item.id) === item) return item;
}
function cardTitle(data) {
  var _a, _b, _c;
  const label = data.label || ((_b = (_a = data.text) == null ? void 0 : _a.trim().split(/\r?\n/, 1)[0]) == null ? void 0 : _b.replace(/^#{1,6}\s+/, "")) || ((_c = data.file) == null ? void 0 : _c.split("/").pop()) || data.url;
  return (label == null ? void 0 : label.slice(0, 100)) || "Card details";
}
var CanvasDetails = class extends import_obsidian3.Component {
  constructor(app) {
    super();
    this.app = app;
    this.menus = /* @__PURE__ */ new Map();
    this.active = false;
  }
  onload() {
    this.active = true;
    this.registerEvent(this.app.workspace.on("layout-change", () => this.scan()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
      this.scan();
      if ((leaf == null ? void 0 : leaf.view.getViewType()) === "canvas") this.followSelection(leaf.view);
    }));
    this.app.workspace.onLayoutReady(() => {
      if (this.active) this.scan();
    });
    this.scan();
  }
  onunload() {
    this.active = false;
    for (const view of this.menus.keys()) this.removeMenu(view);
  }
  removeMenu(view) {
    var _a;
    const menu = this.menus.get(view);
    menu == null ? void 0 : menu.observer.disconnect();
    (_a = menu == null ? void 0 : menu.element.querySelector(".canvas-preview-details-button")) == null ? void 0 : _a.remove();
    this.menus.delete(view);
  }
  scan() {
    var _a, _b, _c, _d, _e;
    const open = new Set(views(this.app));
    for (const [view, menu] of this.menus) {
      if (!open.has(view) || ((_b = (_a = view.canvas) == null ? void 0 : _a.menu) == null ? void 0 : _b.menuEl) !== menu.element) this.removeMenu(view);
    }
    for (const view of open) {
      const element = (_d = (_c = view.canvas) == null ? void 0 : _c.menu) == null ? void 0 : _d.menuEl;
      if (!element || this.menus.has(view)) continue;
      const Observer = (_e = element.ownerDocument.defaultView) == null ? void 0 : _e.MutationObserver;
      if (!Observer) continue;
      const observer = new Observer(() => {
        this.updateButton(view, element);
        if (this.app.workspace.getActiveViewOfType(import_obsidian3.ItemView) === view) this.followSelection(view);
      });
      observer.observe(element, { childList: true });
      this.menus.set(view, { element, observer });
      this.updateButton(view, element);
    }
  }
  followSelection(view) {
    var _a;
    const item = selectedNode(view);
    if (!item || !view.file) return;
    const panel = (_a = this.app.workspace.getLeavesOfType(CARD_DETAILS_VIEW)[0]) == null ? void 0 : _a.view;
    if (panel instanceof CardDetailsView) panel.show({ file: view.file, id: item.id });
  }
  updateButton(view, menu) {
    const present = menu.querySelector(".canvas-preview-details-button");
    if (!selectedNode(view) || !view.file || !menu.firstElementChild) {
      present == null ? void 0 : present.remove();
      return;
    }
    if (present) return;
    const button = menu.createEl("button", {
      cls: "clickable-icon canvas-preview-details-button",
      attr: { type: "button", "aria-label": "Open card details" }
    });
    (0, import_obsidian3.setTooltip)(button, "Open card details", { placement: "top" });
    (0, import_obsidian3.setIcon)(button, panelIcon);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const item = selectedNode(view);
      if (!item || !view.file) return;
      void this.open({ file: view.file, id: item.id }).catch((error) => {
        console.error("Canvas Preview could not open card details", error);
        new import_obsidian3.Notice("Could not open card details.");
      });
    });
  }
  async open(target) {
    var _a, _b;
    const workspace = this.app.workspace;
    const leaf = (_b = (_a = workspace.getLeavesOfType(CARD_DETAILS_VIEW)[0]) != null ? _a : workspace.getRightLeaf(true)) != null ? _b : workspace.getLeaf("split");
    if (!(leaf.view instanceof CardDetailsView)) await leaf.setViewState({ type: CARD_DETAILS_VIEW });
    if (leaf.view instanceof CardDetailsView) {
      leaf.view.show(target);
      await workspace.revealLeaf(leaf);
    }
  }
};
var CardDetailsView = class extends import_obsidian3.ItemView {
  getViewType() {
    return CARD_DETAILS_VIEW;
  }
  getDisplayText() {
    return "Card details";
  }
  getIcon() {
    return panelIcon;
  }
  async onOpen() {
    this.contentEl.addClass("canvas-preview-details");
    this.contentEl.setText("Select a Canvas card and open its details.");
  }
  async onClose() {
    this.clearPreview();
  }
  show(target) {
    var _a;
    const resolved = resolveTarget(this.app, target);
    if (!resolved) return;
    if (((_a = this.target) == null ? void 0 : _a.file) === target.file && this.target.id === target.id && this.targetNode === resolved.node) return;
    this.target = target;
    this.targetNode = resolved.node;
    const data = resolved.node.getData();
    const markdown = typeof data[detailsKey] === "string" ? data[detailsKey] : "";
    this.draw(cardTitle(data), markdown, !markdown && !resolved.canvas.readonly);
  }
  draw(title, markdown, editing) {
    var _a;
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
        attr: { placeholder: "Write notes or paste an image\u2026", "aria-label": "Card details", spellcheck: "true" }
      });
      field.value = markdown;
      field.addEventListener("input", () => this.save(target, field.value));
      toggle.addEventListener("click", () => this.draw(title, field.value, false));
      addImage.addEventListener("click", () => picker.click());
      const insert = (files) => {
        if (!files.length) return;
        void this.insertImages(target, field, files).catch((error) => {
          console.error("Canvas Preview could not insert an image", error);
          new import_obsidian3.Notice("Could not add an image to this card.");
        });
      };
      picker.addEventListener("change", () => {
        var _a2;
        insert(Array.from((_a2 = picker.files) != null ? _a2 : []));
        picker.value = "";
      });
      field.addEventListener("paste", (event) => {
        var _a2, _b;
        const files = Array.from((_b = (_a2 = event.clipboardData) == null ? void 0 : _a2.files) != null ? _b : []).filter(isImage);
        if (!files.length) return;
        event.preventDefault();
        insert(files);
      });
      field.addEventListener("dragover", (event) => {
        var _a2;
        if ((_a2 = event.dataTransfer) == null ? void 0 : _a2.types.includes("Files")) event.preventDefault();
      });
      field.addEventListener("drop", (event) => {
        var _a2, _b;
        const files = Array.from((_b = (_a2 = event.dataTransfer) == null ? void 0 : _a2.files) != null ? _b : []).filter(isImage);
        if (!files.length) return;
        event.preventDefault();
        insert(files);
      });
      return;
    }
    toggle.disabled = Boolean((_a = resolveTarget(this.app, target)) == null ? void 0 : _a.canvas.readonly);
    toggle.addEventListener("click", () => {
      var _a2;
      const current = resolveTarget(this.app, target);
      if (!current || current.canvas.readonly) {
        new import_obsidian3.Notice("Open this Canvas in edit mode to change its card details.");
        return;
      }
      this.draw(title, (_a2 = current.node.getData()[detailsKey]) != null ? _a2 : "", true);
    });
    const preview = this.contentEl.createDiv("canvas-preview-details-markdown markdown-rendered");
    if (!markdown) {
      preview.createEl("p", { text: "No details yet." });
      return;
    }
    const component = this.addChild(new import_obsidian3.Component());
    this.previewComponent = component;
    const sourcePath = target.file.path;
    void (async () => {
      await import_obsidian3.MarkdownRenderer.render(this.app, markdown, preview, sourcePath, component);
      if (this.previewComponent === component) await renderHeicEmbeds(this.app, preview, sourcePath, component);
    })().catch((error) => {
      console.error("Canvas Preview could not render card details", error);
      if (preview.isConnected) preview.setText(markdown);
    });
    component.registerDomEvent(preview, "click", (event) => {
      var _a2, _b;
      const link = (_b = (_a2 = event.target) == null ? void 0 : _a2.closest) == null ? void 0 : _b.call(_a2, "a.internal-link");
      const destination = link == null ? void 0 : link.getAttribute("data-href");
      if (!destination) return;
      event.preventDefault();
      void this.app.workspace.openLinkText(destination, target.file.path, event.metaKey || event.ctrlKey);
    });
  }
  clearPreview() {
    if (this.previewComponent) this.removeChild(this.previewComponent);
    this.previewComponent = void 0;
  }
  save(target, markdown) {
    var _a;
    const current = resolveTarget(this.app, target);
    if (!current || current.canvas.readonly) return false;
    const data = current.node.getData();
    if (((_a = data[detailsKey]) != null ? _a : "") === markdown) return true;
    if (markdown) data[detailsKey] = markdown;
    else delete data[detailsKey];
    current.node.setData(data);
    current.canvas.requestSave();
    return true;
  }
  async insertImages(target, field, files) {
    var _a, _b;
    for (const file of files.filter(isImage)) {
      let binary = await file.arrayBuffer();
      let filename = file.name;
      if (isHeic(filename, file.type)) {
        try {
          binary = await heicToJpeg(binary, field.ownerDocument);
          filename = jpegName(filename);
        } catch (error) {
          console.warn("Canvas Preview could not convert a HEIC image", error);
          new import_obsidian3.Notice(`Could not convert ${filename || "the HEIC image"}. Try adding it as a JPEG or PNG.`);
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
        const latest = (_b = (_a = resolveTarget(this.app, target)) == null ? void 0 : _a.node.getData()[detailsKey]) != null ? _b : "";
        this.save(target, latest + "\n\n" + link + "\n");
      }
    }
  }
};
function isImage(file) {
  return isHeic(file.name, file.type) || file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(file.name);
}

// src/main.ts
var CanvasPreview = class extends import_obsidian4.Plugin {
  onload() {
    this.registerView(CARD_DETAILS_VIEW, (leaf) => new CardDetailsView(leaf));
    this.addChild(new CanvasArrows(this.app));
    this.addChild(new CanvasDetails(this.app));
  }
  onunload() {
    this.app.workspace.detachLeavesOfType(CARD_DETAILS_VIEW);
  }
};
