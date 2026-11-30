import {
  DOCS_NORMAL_EDITOR_UNIT_ID_KEY,
  ICommandService,
  IContextService,
  IUniverInstanceService,
  Injector,
  UniverInstanceType,
} from "@univerjs/presets";
import type { ContextService } from "@univerjs/presets";
import {
  DesktopLayoutService,
  DocSelectionRenderService,
  IEditorBridgeService,
  ILayoutService,
  SetCellEditVisibleOperation,
  SetZoomRatioOperation,
} from "@univerjs/preset-sheets-core";
import type { IUniverUIConfig } from "@univerjs/preset-sheets-core";
import { DeviceInputEventType, DeviceType, IRenderManagerService, SHEET_VIEWPORT_KEY, Vector2 } from "@univerjs/engine-render";
import type { IRender, Spreadsheet } from "@univerjs/engine-render";
import { Subscription } from "rxjs";

class IosLayoutService extends DesktopLayoutService {
  constructor(
    contextService: ContextService,
    instanceService: IUniverInstanceService,
    private readonly injector: Injector,
  ) {
    super(contextService, instanceService);
  }

  registerFocusHandler(type: UniverInstanceType, handler: (unitId: string) => void) {
    if (type !== UniverInstanceType.UNIVER_SHEET) return super.registerFocusHandler(type, handler);

    // The default handler focuses a hidden text editor whenever the canvas gains focus.
    return super.registerFocusHandler(type, (unitId) => {
      if (this.injector.get(IEditorBridgeService).isVisible().visible) handler(unitId);
    });
  }
}

export const iosLayoutOverride: NonNullable<IUniverUIConfig["override"]> = [
  [ILayoutService, {
    useFactory: (context: ContextService, instance: IUniverInstanceService, injector: Injector) =>
      new IosLayoutService(context, instance, injector),
    deps: [IContextService, IUniverInstanceService, Injector],
  }],
];

const doubleTapDelay = 350;
const tapSlop = 8;
const selectionHoldDelay = 450;

interface Point {
  x: number;
  y: number;
}

function isNearby(a: Point, b: Point): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= tapSlop;
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

type Gesture = "pending" | "pan" | "pinch" | "selection";

export function registerIosSheetGestures(render: IRender, spreadsheet: Spreadsheet, injector: Injector): Subscription {
  const { scene, engine, unitId } = render;
  const canvas = engine.getCanvasElement();
  const viewport = scene.getViewport(SHEET_VIEWPORT_KEY.VIEW_MAIN);
  const subscription = new Subscription();
  if (!viewport) return subscription;

  const editorBridge = injector.get(IEditorBridgeService);
  const renderManager = injector.get(IRenderManagerService);
  const commands = injector.get(ICommandService);
  const listeners = new AbortController();
  const capture = { capture: true, signal: listeners.signal };
  const pointers = new Map<number, Point>();
  let gesture: Gesture | undefined;
  let firstDown: PointerEvent | undefined;
  let holdTimer: number | undefined;
  let lastTap: (Point & { cell: string; time: number }) | undefined;
  let tapRelease: number | undefined;
  let suppressClick = false;

  const clearHold = () => {
    window.clearTimeout(holdTimer);
    holdTimer = undefined;
  };

  const finishEditing = () => {
    if (!editorBridge.isVisible().visible) return;
    commands.syncExecuteCommand(SetCellEditVisibleOperation.id, {
      visible: false,
      unitId,
      eventType: DeviceInputEventType.PointerDown,
    });
  };

  const replay = (type: string, event: PointerEvent) => {
    canvas.dispatchEvent(new PointerEvent(type, event));
  };

  const startSelection = () => {
    if (!firstDown) return;
    canvas.focus({ preventScroll: true });
    // Give Univer the original touch once it is a tap or a deliberate range selection.
    replay("pointerdown", firstDown);
  };

  const consume = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const pointInCanvas = (point: Point): Point => {
    const rect = canvas.getBoundingClientRect();
    return { x: point.x - rect.left, y: point.y - rect.top };
  };

  const adjustPinch = (previous: Point[], current: Point[]) => {
    const skeleton = spreadsheet.getSkeleton();
    if (!skeleton || previous.length < 2 || current.length < 2) return;
    const [a, b] = previous;
    const [c, d] = current;
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    if (distance === 0) return;

    const oldZoom = scene.scaleX;
    const zoom = Math.min(2, Math.max(0.2, oldZoom * Math.hypot(c.x - d.x, c.y - d.y) / distance));
    const before = pointInCanvas(midpoint(a, b));
    const after = pointInCanvas(midpoint(c, d));
    const x = viewport.viewportScrollX + (before.x - viewport.left) / oldZoom;
    const y = viewport.viewportScrollY + (before.y - viewport.top) / oldZoom;
    if (zoom !== oldZoom) {
      commands.syncExecuteCommand(SetZoomRatioOperation.id, {
        unitId,
        subUnitId: skeleton.worksheet.getSheetId(),
        zoomRatio: zoom,
      });
    }
    viewport.scrollToViewportPos({
      viewportScrollX: x - (after.x - viewport.left) / zoom,
      viewportScrollY: y - (after.y - viewport.top) / zoom,
    });
  };

  const reset = () => {
    clearHold();
    if (gesture === "selection" && firstDown) replay("pointercancel", firstDown);
    pointers.clear();
    gesture = undefined;
    firstDown = undefined;
    lastTap = undefined;
    tapRelease = undefined;
    suppressClick = false;
  };

  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isTrusted) return;
    if (event.pointerType !== "touch") {
      suppressClick = false;
      return;
    }

    const point = { x: event.clientX, y: event.clientY };
    if (!gesture) {
      suppressClick = false;
      const local = pointInCanvas(point);
      if (scene.pick(Vector2.FromArray([local.x, local.y]), DeviceType.Touch) !== spreadsheet) {
        lastTap = undefined;
        return;
      }
      firstDown = event;
      gesture = "pending";
      holdTimer = window.setTimeout(() => {
        gesture = "selection";
        lastTap = undefined;
        startSelection();
      }, selectionHoldDelay);
    } else if (gesture !== "pinch") {
      clearHold();
      if (gesture === "selection" && firstDown) replay("pointerup", firstDown);
      gesture = "pinch";
      lastTap = undefined;
      suppressClick = true;
      finishEditing();
    }
    pointers.set(event.pointerId, point);
    consume(event);
  }, capture);

  canvas.addEventListener("pointermove", (event) => {
    const previous = pointers.get(event.pointerId);
    if (!event.isTrusted || !previous || gesture === "selection") return;
    const point = { x: event.clientX, y: event.clientY };
    const previousPoints = [...pointers.values()];
    pointers.set(event.pointerId, point);
    if (gesture === "pinch") {
      adjustPinch(previousPoints, [...pointers.values()]);
    } else if (gesture === "pan" || (firstDown && !isNearby(point, { x: firstDown.clientX, y: firstDown.clientY }))) {
      const from = gesture === "pending" && firstDown
        ? { x: firstDown.clientX, y: firstDown.clientY }
        : previous;
      if (gesture === "pending") finishEditing();
      clearHold();
      gesture = "pan";
      lastTap = undefined;
      suppressClick = true;
      viewport.scrollByViewportDeltaVal({
        viewportScrollX: (from.x - point.x) / scene.scaleX,
        viewportScrollY: (from.y - point.y) / scene.scaleY,
      });
    }
    consume(event);
  }, capture);

  const endPointer = (event: PointerEvent) => {
    if (!event.isTrusted || !pointers.delete(event.pointerId)) return;
    clearHold();
    if (event.type === "pointercancel") lastTap = undefined;
    if (gesture === "pending" && event.type === "pointerup") {
      tapRelease = event.pointerId;
      startSelection();
    } else if (gesture !== "selection") {
      consume(event);
    } else {
      suppressClick = true;
    }
    if (pointers.size === 0) {
      gesture = undefined;
      firstDown = undefined;
    }
  };

  canvas.addEventListener("pointerup", endPointer, capture);
  canvas.addEventListener("pointercancel", endPointer, capture);
  subscription.add(spreadsheet.onPointerUp$.subscribeEvent({
    priority: -2,
    next: ([event]) => {
      if (!("pointerId" in event) || tapRelease !== event.pointerId) return;
      tapRelease = undefined;
      const cell = editorBridge.getEditLocation();
      if (cell?.unitId !== unitId || editorBridge.isVisible().visible) {
        lastTap = undefined;
        return;
      }

      const tap = {
        x: event.clientX,
        y: event.clientY,
        cell: `${cell.sheetId}:${cell.row}:${cell.column}`,
        time: event.timeStamp,
      };
      const previousTap = lastTap;
      lastTap = tap;
      if (previousTap?.cell !== tap.cell || tap.time - previousTap.time > doubleTapDelay
        || !isNearby(previousTap, tap)) return;

      lastTap = undefined;
      spreadsheet.triggerDblclick(event);
    },
  }));

  const suppressGestureMenu = (event: Event) => {
    if (gesture || suppressClick) consume(event);
  };
  canvas.addEventListener("click", suppressGestureMenu, capture);
  canvas.addEventListener("contextmenu", suppressGestureMenu, capture);
  window.addEventListener("blur", reset, { signal: listeners.signal });
  subscription.add(() => {
    listeners.abort();
    reset();
  });
  subscription.add(editorBridge.visible$.subscribe(({ visible }) => {
    if (visible) return;
    const editor = renderManager.getRenderUnitById(DOCS_NORMAL_EDITOR_UNIT_ID_KEY)?.with(DocSelectionRenderService);
    if (editor?.isFocusing) editor.blur();
  }));
  subscription.add(renderManager.disposed$.subscribe((disposedUnitId) => {
    if (disposedUnitId === unitId) subscription.unsubscribe();
  }));
  return subscription;
}
