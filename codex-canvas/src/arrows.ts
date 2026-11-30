import { Component } from "obsidian";
import type { App, ItemView } from "obsidian";
import { roundedRoute } from "./route";
import type { Box, Point, Side } from "./route";

type Endpoint = { side: Side; node: { getBBox(): Box } };

interface CanvasEdge {
  from: Endpoint;
  to: Endpoint;
  bezier?: { from: Point; to: Point; path: string };
  path?: { display: SVGPathElement; interaction: SVGPathElement };
  updatePath(): void;
  getCenter(): Point;
  render(): void;
}

type CanvasView = ItemView & { canvas?: { edges: Map<string, CanvasEdge> } };

export class CanvasArrows extends Component {
  constructor(private readonly app: App) { super(); }
  private readonly observers = new Map<CanvasView, MutationObserver>();
  private readonly restore = new Map<CanvasEdge, () => void>();
  private readonly routedEdges = new WeakMap<CanvasEdge, SVGPathElement>();

  private active = false;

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

  private canvasViews(): CanvasView[] {
    return this.app.workspace.getLeavesOfType("canvas").map((leaf) => leaf.view as CanvasView);
  }

  private scanViews() {
    if (!this.active) return;
    const views = new Set(this.canvasViews());
    for (const [view, observer] of this.observers) {
      if (views.has(view)) continue;
      observer.disconnect();
      this.observers.delete(view);
    }
    for (const view of views) {
      if (this.watchEdges(view) || this.observers.has(view)) continue;
      const Observer = view.contentEl.ownerDocument.defaultView?.MutationObserver;
      if (!Observer) continue;
      const observer = new Observer(() => this.watchEdges(view));
      observer.observe(view.contentEl, { childList: true, subtree: true });
      this.observers.set(view, observer);
    }
  }

  private watchEdges(view: CanvasView): boolean {
    const edge = view.canvas?.edges?.values().next().value;
    if (!edge) return false;
    const prototype: CanvasEdge = Object.getPrototypeOf(edge);
    if (typeof prototype.updatePath !== "function" || typeof prototype.getCenter !== "function") return false;
    if (!this.restore.has(prototype)) {
      this.patch(prototype);
      for (const canvasView of this.canvasViews()) this.refresh(canvasView);
    }
    this.observers.get(view)?.disconnect();
    this.observers.delete(view);
    return true;
  }

  private refresh(view: CanvasView) {
    for (const edge of view.canvas?.edges?.values() ?? []) {
      if (edge.path) edge.render();
    }
  }

  private patch(prototype: CanvasEdge) {
    const originalUpdate = prototype.updatePath;
    const originalCenter = prototype.getCenter;
    const routed = this.routedEdges;

    function updatePath(this: CanvasEdge) {
      originalUpdate.call(this);
      routed.delete(this);
      const { bezier, path } = this;
      if (!bezier || !path) return;
      const nativePath = path.display.getAttribute("d");
      if (!nativePath?.includes(bezier.path) || path.interaction.getAttribute("d") !== nativePath) return;
      const route = roundedRoute(bezier.from, bezier.to, this.from.side, this.to.side, [
        this.from.node.getBBox(),
        this.to.node.getBBox(),
      ]);
      if (!route) return;

      const value = nativePath.replace(bezier.path, route);
      path.display.setAttribute("d", value);
      path.interaction.setAttribute("d", value);
      routed.set(this, path.display);
    }

    function getCenter(this: CanvasEdge): Point {
      const path = routed.get(this);
      if (!path?.isConnected) return originalCenter.call(this);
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
}
