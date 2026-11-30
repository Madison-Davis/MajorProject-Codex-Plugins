import {
  addCustomRangeBySelectionFactory,
  ComponentManager,
  DocSelectionManagerService,
  IEditorBridgeService,
  ISheetClipboardService,
  ReplaceSelectionCommand,
  SheetCanvasPopManagerService,
  SetRangeValuesCommand,
  SetRangeValuesMutation,
  SetWorksheetActiveOperation,
} from "@univerjs/preset-sheets-core";
import type { FWorksheet, IReplaceSelectionCommandParams, ISetRangeValuesCommandParams, ISetRangeValuesMutationParams, IPopup } from "@univerjs/preset-sheets-core";
import { CellValueType, CustomRangeType, DOCS_NORMAL_EDITOR_UNIT_ID_KEY, ICommandService, IUniverInstanceService } from "@univerjs/presets";
import type { DocumentDataModel, FUniver, ICellData, IDisposable, Injector, Nullable } from "@univerjs/presets";
import { createElement } from "react";

const popupKey = "obsidian-sheets-preview.cell-links";

function parseCellUrl(value: string): string | undefined {
  const text = value.trim();
  if (!text || /\s/.test(text)) return;
  const url = /^www\./i.test(text) ? `https://${text}` : text;
  if (!/^(https?:\/\/|mailto:)/i.test(url)) return;

  try {
    const parsed = new URL(url);
    return parsed.href;
  } catch {
    return;
  }
}

function parseNamedLink(value: string): { label: string; url: string } | undefined {
  const match = /^\[([^\]\r\n]+)\]\((.+)\)$/.exec(value.trim());
  if (!match) return;
  const label = match[1];
  const url = parseCellUrl(match[2].replace(/^<(.+)>$/, "$1"));
  if (label.trim() && url) return { label, url };
}

function getCellText(cell: Nullable<ICellData>): string | undefined {
  return cell?.p?.body?.dataStream.replace(/\r\n$/, "") ??
    (typeof cell?.v === "string" ? cell.v : undefined);
}

function readCellLinks(cell: Nullable<ICellData>): string[] {
  const links = new Set<string>();
  const body = cell?.p?.body;
  for (const range of body?.customRanges ?? []) {
    if (range.rangeType !== CustomRangeType.HYPERLINK || typeof range.properties?.url !== "string") continue;
    const url = parseCellUrl(range.properties.url);
    if (url) links.add(url);
  }
  if (!links.size) {
    const text = getCellText(cell);
    const url = text && (parseCellUrl(text) ?? parseNamedLink(text)?.url);
    if (url) links.add(url);
  }
  return [...links];
}

function CellLinksPopup({ popup }: { popup: IPopup<{ links: string[] }> }) {
  return createElement("div", { className: "sheet-editor-cell-links" },
    popup.extraProps?.links.map((url) => createElement("a", {
      key: url,
      href: url,
      target: "_blank",
      rel: "noopener noreferrer",
      title: url,
      "aria-label": `Open link: ${url}`,
    },
    createElement("span", null, "Open link"),
    createElement("span", { className: "sheet-editor-cell-link-address" }, url),
    )),
  );
}

export function registerCellLinks(
  univerAPI: FUniver,
  injector: Injector,
  editor: HTMLElement,
  onLinkedPaste: () => void,
): IDisposable {
  const components = injector.get(ComponentManager);
  const popups = injector.get(SheetCanvasPopManagerService);
  const component = components.register(popupKey, CellLinksPopup);
  let current: { popup: IDisposable; unitId: string; sheetId: string; row: number; column: number } | undefined;

  function hide() {
    const previous = current;
    current = undefined;
    previous?.popup.dispose();
  }

  function show(worksheet: FWorksheet, row: number, column: number) {
    const sheet = worksheet.getSheet();
    const unitId = sheet.getUnitId();
    const sheetId = sheet.getSheetId();
    const merged = sheet.getMergedCell(row, column);
    row = merged?.startRow ?? row;
    column = merged?.startColumn ?? column;
    if (current?.unitId === unitId && current.sheetId === sheetId && current.row === row && current.column === column) return;

    hide();
    const links = readCellLinks(sheet.getCellRaw(row, column));
    if (!links.length) return;
    const popup = popups.attachPopupToCell(row, column, {
      componentKey: popupKey,
      direction: "bottom",
      offset: [0, 4],
      extraProps: { links },
      onClickOutside: hide,
      constrainToCanvas: true,
      hideOnInvisible: true,
      showOnSelectionMoving: true,
    }, unitId, sheetId);
    if (popup) current = { popup, unitId, sheetId, row, column };
  }

  const listeners = [
    univerAPI.addEvent(univerAPI.Event.CellClicked, ({ worksheet, row, column, workbook }) => {
      if (!workbook.isCellEditing()) show(worksheet, row, column);
    }),
    univerAPI.addEvent(univerAPI.Event.SelectionMoveEnd, ({ worksheet, selections, workbook }) => {
      const range = selections[0];
      if (!workbook.isCellEditing() && selections.length === 1 && range.startRow === range.endRow && range.startColumn === range.endColumn) {
        show(worksheet, range.startRow, range.startColumn);
      } else {
        hide();
      }
    }),
    univerAPI.addEvent(univerAPI.Event.SheetEditStarted, hide),
    registerLinkEditing(univerAPI, injector, editor, onLinkedPaste),
    injector.get(ICommandService).onCommandExecuted(({ id, params }) => {
      if (id === SetWorksheetActiveOperation.id) hide();
      if (id !== SetRangeValuesMutation.id || !current) return;
      const { unitId, subUnitId, cellValue } = params as ISetRangeValuesMutationParams;
      if (unitId === current.unitId && subUnitId === current.sheetId && cellValue?.[current.row]?.[current.column] !== undefined) hide();
    }),
  ];

  return {
    dispose() {
      listeners.forEach((listener) => listener.dispose());
      hide();
      component.dispose();
    },
  };
}

function registerLinkEditing(
  univerAPI: FUniver,
  injector: Injector,
  editor: HTMLElement,
  onLinkedPaste: () => void,
): IDisposable {
  const commands = injector.get(ICommandService);
  const clipboard = injector.get(ISheetClipboardService);
  const bridge = injector.get(IEditorBridgeService);
  const selection = injector.get(DocSelectionManagerService);
  const instances = injector.get(IUniverInstanceService);

  function addLinkToSelectedText(unitId: string, url: string): boolean {
    const ranges = selection.getTextRanges({ unitId, subUnitId: unitId });
    if (ranges?.length !== 1 || ranges[0].collapsed) return false;

    const mutation = injector.invoke(addCustomRangeBySelectionFactory, {
      unitId,
      rangeId: crypto.randomUUID(),
      rangeType: CustomRangeType.HYPERLINK,
      properties: { url },
      selections: [ranges[0]],
    });
    if (!mutation || !commands.syncExecuteCommand(mutation.id, mutation.params)) return false;
    bridge.changeEditorDirty(true);
    return true;
  }

  function linkSelectedCell(text: string): boolean {
    const target = clipboard.capturePasteTarget();
    const sheet = univerAPI.getActiveWorkbook()?.getActiveSheet().getSheet();
    if (!target || !sheet || target.unitId !== sheet.getUnitId() || target.subUnitId !== sheet.getSheetId()) return false;
    const { startRow, endRow, startColumn, endColumn } = target.range;
    if (startRow !== endRow || startColumn !== endColumn) return false;

    const cell = sheet.getCellRaw(startRow, startColumn);
    const named = parseNamedLink(text);
    const url = named?.url ?? parseCellUrl(text);
    const label = named?.label ?? getCellText(cell);
    if (!url || !label?.trim() || (!named && (cell?.f || parseCellUrl(label)))) return false;

    const linkedText = univerAPI.newRichText().link(label, url).getData();
    const previous = !named && cell?.p?.body ? cell.p : undefined;
    const value = previous?.body && linkedText.body ? {
      ...previous,
      body: {
        ...previous.body,
        customRanges: [
          ...(previous.body.customRanges ?? []).filter((range) => range.rangeType !== CustomRangeType.HYPERLINK),
          ...(linkedText.body.customRanges ?? []),
        ],
      },
    } : linkedText;
    return commands.syncExecuteCommand<ISetRangeValuesCommandParams>(SetRangeValuesCommand.id, {
      unitId: target.unitId,
      subUnitId: target.subUnitId,
      range: target.range,
      value: { p: value, t: CellValueType.STRING, v: null, f: null },
    });
  }

  const paste = (event: ClipboardEvent) => {
    const target = event.target as HTMLElement | null;
    const unitId = bridge.getCurrentEditorId();
    if (target?.id !== `__editor_${unitId}` || !editor.contains(target)) return;
    if (Array.from(event.clipboardData?.files ?? []).some((file) => file.type.startsWith("image/"))) return;
    const text = event.clipboardData?.getData("text/plain");
    if (!text) return;
    // The HTML paste path keeps the source labels and cell layout.
    const html = event.clipboardData?.getData("text/html");
    if (html && /<a\b[^>]*\bhref\s*=|\bdata-sheets-hyperlink\s*=/i.test(html)) return;

    const url = parseCellUrl(text);
    const applied = bridge.isVisible().visible
      ? Boolean(url && addLinkToSelectedText(unitId, url))
      : linkSelectedCell(text);
    if (applied) {
      event.preventDefault();
      event.stopImmediatePropagation();
      onLinkedPaste();
    }
  };
  editor.addEventListener("paste", paste, true);

  const beforeEditEnd = univerAPI.addEvent(univerAPI.Event.BeforeSheetEditEnd, ({ isConfirm }) => {
    if (!isConfirm || !bridge.getEditorDirty()) return;
    const unitId = DOCS_NORMAL_EDITOR_UNIT_ID_KEY;
    const body = instances.getUnit<DocumentDataModel>(unitId)?.getBody();
    const named = body && parseNamedLink(body.dataStream);
    if (!body || !named) return;

    const linked = univerAPI.newRichText().link(named.label, named.url).getData().body;
    if (!linked) return;
    commands.syncExecuteCommand<IReplaceSelectionCommandParams>(ReplaceSelectionCommand.id, {
      unitId,
      selection: { startOffset: 0, endOffset: body.dataStream.replace(/\r\n$/, "").length, collapsed: false },
      body: { dataStream: named.label, customRanges: linked.customRanges, textRuns: linked.textRuns },
    });
  });

  return {
    dispose() {
      editor.removeEventListener("paste", paste, true);
      beforeEditEnd.dispose();
    },
  };
}
