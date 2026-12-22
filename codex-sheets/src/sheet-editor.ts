import {
  MarkdownRenderChild,
  Platform,
  TFile,
} from "obsidian";
import type { App, MarkdownPostProcessorContext } from "obsidian";
import {
  Background,
  CanvasColorService,
  Documents,
  ICanvasColorService,
  IRenderManagerService,
  SHEET_EXTENSION_TYPE,
  Spreadsheet,
  UniverRenderEnginePlugin,
} from "@univerjs/engine-render";
import {
  CellValueType,
  createUniver,
  DateSystem,
  DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY,
  DOCS_NORMAL_EDITOR_UNIT_ID_KEY,
  LocaleType,
  ThemeService,
} from "@univerjs/presets";
import type {
  ICellData,
  IRange,
  IUnitRange,
  IWorkbookData,
  IWorksheetData,
} from "@univerjs/presets";
import type { IStyleData } from "@univerjs/presets";
import {
  AddWorksheetMergeHorizontalCommand,
  AddWorksheetMergeVerticalCommand,
  BorderStyleManagerService,
  InsertSheetMutation,
  ISheetClipboardService,
  SetActivateCellEditOperation,
  SetSelectionsOperation,
  SetTriggerFormulaCalculationStartMutation,
  SetWorksheetActiveOperation,
  UniverSheetsCorePreset,
  UniverUIPlugin,
} from "@univerjs/preset-sheets-core";
import type { IInsertSheetMutationParams } from "@univerjs/preset-sheets-core";
import SheetsCoreEnUS from "@univerjs/preset-sheets-core/locales/en-US";
import { UniverSheetsDrawingPreset } from "@univerjs/preset-sheets-drawing";
import SheetsDrawingEnUS from "@univerjs/preset-sheets-drawing/locales/en-US";
import { defaultTheme } from "@univerjs/themes";
import type { Theme } from "@univerjs/themes";
import JSZip from "jszip";
import { iosLayoutOverride, registerIosSheetGestures } from "./ios-touch-editing";
import { parseFilePath, resolveVaultFile } from "./paths";
import { applyBorderPreset, registerBordersMenu } from "./border-menu";
import { registerCellLinks } from "./cell-links";
import { imageMenuLocale, registerCellImagePaste } from "./cell-images";
import { normalizeSavedCurrencies, registerCurrencyInput } from "./currency";
import { installGridlineMask, removeBorders } from "./remove-borders";
import { registerSavedColorMenus } from "./saved-colors";
import type { SavedColors } from "./saved-colors";

const neutralAccent: Theme["gray"] = {
  0: "#1C1C1C",
  50: "#282828",
  100: "#303030",
  200: "#383838",
  300: "#484848",
  400: "#606060",
  500: "#808080",
  600: "#A0A0A0",
  700: "#C0C0C0",
  800: "#D8D8D8",
  900: "#EEEEEE",
  1000: "#FFFFFF",
};
const darkNeutralTheme: Theme = {
  ...defaultTheme,
  gray: {
    ...defaultTheme.gray,
    600: "#414141",
    700: "#323232",
    800: "#282828",
    900: "#252525",
  },
  primary: neutralAccent,
  blue: neutralAccent,
};
const darkCellFill = "#1C1C1C";
const darkCellText = "#FFFFFF";
const darkGridlineColor = "#555555";
const darkHeaderFill = "#1B1B1B";
const defaultZoomRatio = 0.84;
const defaultCellFont = "EB Garamond";
const selectionOperations = new Set([
  SetActivateCellEditOperation.id,
  SetSelectionsOperation.id,
  SetWorksheetActiveOperation.id,
]);
const scrollConfig = {
  thumbBackgroundColor: "#1F2124",
  thumbHoverBackgroundColor: "#414141",
  thumbActiveBackgroundColor: "#505050",
};
const darkCellStyle: IStyleData = {
  ff: defaultCellFont,
  bg: { rgb: darkCellFill },
  cl: { rgb: darkCellText },
};

class SheetCanvasColorService extends CanvasColorService {
  getRenderColor(color: string): string {
    // Univer uses this canvas token for the row, column, and corner headers.
    if (color === "gray.50") return darkHeaderFill;

    // Keep literal worksheet colors as entered. Univer still resolves theme tokens for its canvas UI.
    return /^[\w-]+\.[\w-]+$/.test(color) ? super.getRenderColor(color) : color;
  }
}

function useWhiteEditorText(documents: Documents): void {
  const draw = documents.draw;
  documents.draw = (ctx, bounds) => {
    const fillText = ctx.fillText;
    // Change the glyph paint only. Stored cell styles and formula reference outlines stay intact.
    ctx.fillText = (...args) => {
      const fill = ctx.fillStyle;
      ctx.fillStyle = darkCellText;
      try {
        fillText.call(ctx, ...args);
      } finally {
        ctx.fillStyle = fill;
      }
    };
    try {
      draw.call(documents, ctx, bounds);
    } finally {
      ctx.fillText = fillText;
    }
  };
}

class SheetRenderEnginePlugin extends UniverRenderEnginePlugin {
  onStarting(): void {
    super.onStarting();
    this._injector.replace([ICanvasColorService, {
      useFactory: (themeService: ThemeService) => new SheetCanvasColorService(themeService),
      deps: [ThemeService],
    }]);

    const renderManager = this._injector.get(IRenderManagerService);
    const renderListener = renderManager.created$.subscribe((render) => {
      const { mainComponent, unitId } = render;
      if (mainComponent instanceof Documents &&
        (unitId === DOCS_NORMAL_EDITOR_UNIT_ID_KEY || unitId === DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY)) {
        useWhiteEditorText(mainComponent);
      }
      if (!(mainComponent instanceof Spreadsheet)) return;
      installGridlineMask(mainComponent);
      if (Platform.isIosApp) {
        renderListener.add(registerIosSheetGestures(render, mainComponent, this._injector));
      }
      const background = mainComponent.getExtensionsByOrder().find((extension) => extension instanceof Background);
      if (!background) return;

      // Paint cell fills before the gridlines so they don't cover the lines.
      background.type = SHEET_EXTENSION_TYPE.BACKGROUND;
      mainComponent.makeForceDirty();
    });
    this.disposeWithMe(() => renderListener.unsubscribe());
  }
}

export async function renderSheetEditor(
  app: App,
  source: string,
  container: HTMLElement,
  context: MarkdownPostProcessorContext,
  palettes: SavedColors,
): Promise<void> {
  const filePath = parseFilePath(source);
  if (!filePath) {
    showEditorMessage(
      container,
      "Add a vault path or wiki link to an .xlsx or .univer file.",
    );
    return;
  }

  const file = resolveVaultFile(app, filePath, context.sourcePath);
  if (!file) {
    showEditorMessage(
      container,
      `Could not find a spreadsheet file for "${filePath}".`,
    );
    return;
  }

  let workbookData: IWorkbookData;
  let savePath: string;
  try {
    ({ workbookData, savePath } = await loadWorkbook(app, file));
  } catch (error) {
    showEditorMessage(
      container,
      error instanceof Error ? error.message : "The spreadsheet could not be opened.",
    );
    return;
  }

  const renderChild = new MarkdownRenderChild(container);
  context.addChild(renderChild);
  const dispose = await mountUniverEditor(
    container,
    workbookData,
    async (snapshot) => {
      const currentFile = app.vault.getAbstractFileByPath(savePath);
      if (currentFile instanceof TFile) {
        await app.vault.modify(currentFile, JSON.stringify(snapshot));
      } else if (currentFile) {
        throw new Error(`Cannot save spreadsheet because "${savePath}" is not a file.`);
      } else {
        await app.vault.create(savePath, JSON.stringify(snapshot));
      }
    },
    palettes,
    file.extension.toLowerCase() === "univer" ? "Autosaved" : "Imported from Excel",
  );
  renderChild.register(() => {
    void dispose();
  });
}

export async function mountUniverEditor(
  container: HTMLElement,
  workbookData: IWorkbookData,
  persist: (snapshot: IWorkbookData) => Promise<void>,
  palettes: SavedColors,
  initialStatus = "Autosaved",
): Promise<() => Promise<void>> {
  const { ownerDocument } = container;
  await Promise.allSettled([
    ownerDocument.fonts.load(`400 12px "${defaultCellFont}"`),
    ownerDocument.fonts.load(`italic 400 12px "${defaultCellFont}"`),
  ]);

  container.empty();
  const shell = container.createDiv({ cls: "sheet-editor-shell" });

  const searchToolbar = shell.createDiv({ cls: "sheet-editor-search-toolbar" });
  const searchInput = searchToolbar.createEl("input", {
    type: "text",
    placeholder: "Search in sheet...",
    cls: "sheet-editor-search-input",
  });
  const searchStatus = searchToolbar.createEl("span", {
    cls: "sheet-editor-search-status",
  });
  const searchPrevious = searchToolbar.createEl("button", {
    text: "Previous",
    cls: "sheet-editor-search-btn",
  });
  const searchNext = searchToolbar.createEl("button", {
    text: "Next",
    cls: "sheet-editor-search-btn",
  });
  const searchClear = searchToolbar.createEl("button", {
    text: "Close",
    cls: "sheet-editor-search-btn",
  });
  searchToolbar.hide();

  const editor = shell.createDiv({ cls: "sheet-editor-canvas" });
  if (Platform.isIosApp) editor.addClass("sheet-editor-ios");
  const status = shell.createEl("p", { text: initialStatus, cls: "sheet-editor-status" });
  const preset = UniverSheetsCorePreset({
    container: editor,
    menu: {
      [AddWorksheetMergeHorizontalCommand.id]: { order: 1 },
      [AddWorksheetMergeVerticalCommand.id]: { order: 2 },
    },
    disableAutoFocus: Platform.isIosApp ? true : undefined,
    customFontFamily: [{ value: defaultCellFont, label: defaultCellFont }],
    sheets: { scrollConfig },
  });
  const { univer, univerAPI } = createUniver({
    locale: LocaleType.EN_US,
    locales: {
      [LocaleType.EN_US]: {
        ...SheetsCoreEnUS,
        ...SheetsDrawingEnUS,
        "obsidian-sheet-images": imageMenuLocale,
        "sheets-ui": {
          ...SheetsCoreEnUS["sheets-ui"],
          merge: {
            ...SheetsCoreEnUS["sheets-ui"].merge,
            horizontal: "Merge horizontally",
            vertical: "Merge vertically",
          },
        },
      },
    },
    theme: darkNeutralTheme,
    darkMode: true,
    presets: [{
      ...preset,
      plugins: preset.plugins.map((plugin) => {
        if (plugin === UniverRenderEnginePlugin) return SheetRenderEnginePlugin;
        if (Platform.isIosApp && Array.isArray(plugin) && plugin[0] === UniverUIPlugin) {
          return [UniverUIPlugin, { ...plugin[1], override: iosLayoutOverride }];
        }
        return plugin;
      }),
    }, UniverSheetsDrawingPreset()],
  });
  const themedSheets: IWorkbookData["sheets"] = {};
  const dirtyCurrencyRanges: IUnitRange[] = [];
  for (const [sheetId, sheet] of Object.entries(workbookData.sheets)) {
    const { cells, changedRanges } = normalizeSavedCurrencies(sheet, workbookData);
    for (const range of changedRanges) dirtyCurrencyRanges.push({ unitId: workbookData.id, sheetId, range });
    themedSheets[sheetId] = {
      ...sheet,
      cellData: cells,
      defaultStyle: darkCellStyle,
      gridlinesColor: darkGridlineColor,
      showGridlines: 0,
      zoomRatio: defaultZoomRatio,
    };
  }
  const themedWorkbookData: IWorkbookData = {
    ...workbookData,
    defaultStyle: darkCellStyle,
    sheets: themedSheets,
  };
  const workbook = univerAPI.createWorkbook(themedWorkbookData);

  let searchMatches: IRange[] = [];
  let activeSearchIndex = -1;

  const selectSearchMatch = (index: number): void => {
    if (!searchMatches.length) return;
    activeSearchIndex = (index + searchMatches.length) % searchMatches.length;
    const activeSheet = workbook.getActiveSheet();
    activeSheet.setActiveRange(activeSheet.getRange(searchMatches[activeSearchIndex]));
    searchStatus.setText(`${activeSearchIndex + 1} / ${searchMatches.length}`);
  };

  const runSearch = (): void => {
    const term = searchInput.value.trim().toLocaleLowerCase();
    searchMatches = [];
    activeSearchIndex = -1;

    if (!term) {
      searchStatus.setText("");
      return;
    }

    const activeSheet = workbook.getActiveSheet();
    const dataRange = activeSheet.getDataRange();
    const dataBounds = dataRange.getRange();
    const displayValues = dataRange.getDisplayValues();

    for (let rowOffset = 0; rowOffset < displayValues.length; rowOffset++) {
      const row = displayValues[rowOffset];
      for (let columnOffset = 0; columnOffset < row.length; columnOffset++) {
        if (row[columnOffset]?.toLocaleLowerCase().includes(term)) {
          searchMatches.push({
            startRow: dataBounds.startRow + rowOffset,
            startColumn: dataBounds.startColumn + columnOffset,
            endRow: dataBounds.startRow + rowOffset,
            endColumn: dataBounds.startColumn + columnOffset,
          });
        }
      }
    }

    if (searchMatches.length) {
      selectSearchMatch(0);
    } else {
      searchStatus.setText("No matches");
    }
  };

  const openSearch = (): void => {
    searchToolbar.show();
    searchInput.focus();
    searchInput.select();
  };

  const closeSearch = (): void => {
    searchToolbar.hide();
    searchInput.value = "";
    searchMatches = [];
    activeSearchIndex = -1;
    searchStatus.setText("");
  };

  const handleSheetSearchKeyDown = (event: KeyboardEvent): void => {
    const target = event.target;
    if (!container.contains(target as Node) && !shell.contains(ownerDocument.activeElement)) return;

    if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === "f") {
      event.preventDefault();
      openSearch();
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === "g" && searchMatches.length) {
      event.preventDefault();
      selectSearchMatch(activeSearchIndex + (event.shiftKey ? -1 : 1));
      return;
    }

    if (event.key === "Escape" && searchToolbar.style.display !== "none") {
      event.preventDefault();
      closeSearch();
    }
  };

  const handleSearchInput = (): void => runSearch();
  const handleSearchPrevious = (): void => selectSearchMatch(activeSearchIndex - 1);
  const handleSearchNext = (): void => selectSearchMatch(activeSearchIndex + 1);
  const handleSearchClear = (): void => closeSearch();
  const handleSearchEnter = (event: KeyboardEvent): void => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    selectSearchMatch(activeSearchIndex + (event.shiftKey ? -1 : 1));
  };

  searchInput.addEventListener("input", handleSearchInput);
  searchPrevious.addEventListener("click", handleSearchPrevious);
  searchNext.addEventListener("click", handleSearchNext);
  searchClear.addEventListener("click", handleSearchClear);
  searchInput.addEventListener("keydown", handleSearchEnter);
  ownerDocument.addEventListener("keydown", handleSheetSearchKeyDown);

  const injector = univer.__getInjector();
  const currencyInput = registerCurrencyInput(injector);
  const cellImages = registerCellImagePaste(univerAPI, injector);
  // Give newly added borders a visible default on the dark worksheet.
  injector.get(BorderStyleManagerService).setColor(darkCellText);

  const clipboard = injector.get(ISheetClipboardService);
  const copyCache = clipboard.copyContentCache();
  let pastedCopyId: string | null = null;
  const dismissCopyOutline = () => {
    // Only dismiss the outline for the copy that was active when the paste succeeded.
    if (pastedCopyId === copyCache.getLastCopyId()) clipboard.removeMarkSelection();
    pastedCopyId = null;
  };
  const scheduleCopyOutlineDismissal = () => {
    pastedCopyId = copyCache.getLastCopyId();
    if (pastedCopyId) {
      ownerDocument.addEventListener("pointerdown", dismissCopyOutline, { capture: true, once: true });
    }
  };
  const pasteListener = clipboard.addClipboardHook({
    id: "obsidian-sheets-preview.dismiss-copy-outline",
    onAfterPaste(success) {
      if (success) scheduleCopyOutlineDismissal();
    },
  });
  const cellLinks = registerCellLinks(univerAPI, injector, editor, scheduleCopyOutlineDismissal);

  let saveTimer: number | undefined;
  let saveQueue = Promise.resolve();
  let isDisposed = false;

  const saveWorkbook = (): Promise<void> => {
    const snapshot = workbook.save();
    status.setText("Saving…");
    saveQueue = saveQueue.then(async () => {
      try {
        await persist(snapshot);
        status.setText("Autosaved");
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "An unexpected save error occurred.";
        status.setText(`Save failed: ${message}`);
        console.error("Could not autosave the spreadsheet.", error);
      }
    });
    return saveQueue;
  };

  const scheduleSave = (): void => {
    if (isDisposed) return;
    if (saveTimer !== undefined) {
      window.clearTimeout(saveTimer);
    }
    saveTimer = window.setTimeout(() => {
      saveTimer = undefined;
      void saveWorkbook();
    }, 700);
  };

  const insertSheetListener = workbook.onBeforeCommandExecute(({ id, params }) => {
    if (id !== InsertSheetMutation.id) return;

    const { sheet } = params as IInsertSheetMutationParams;
    sheet.defaultStyle ??= darkCellStyle;
    sheet.gridlinesColor ??= darkGridlineColor;
    sheet.showGridlines = 0;
    sheet.zoomRatio = defaultZoomRatio;
  });
  const commandListener = workbook.onCommandExecuted(({ id }) => {
    if (!selectionOperations.has(id)) scheduleSave();
    if (id === SetWorksheetActiveOperation.id && searchInput.value) {
      runSearch();
    }
  });
  const colorMenus = registerSavedColorMenus(injector, palettes);
  const bordersMenu = registerBordersMenu(injector, palettes, async (preset, scope, format) => {
    const sheet = workbook.getActiveSheet();
    const ranges = sheet.getSelection()?.getActiveRangeList().map((range) => range.getRange());
    if (!ranges?.length) return false;
    if (workbook.isCellEditing() && !await workbook.endEditingAsync(true)) return false;
    if (isDisposed) return false;

    const unitId = workbook.getId();
    if (!preset.sides.length && !format) {
      removeBorders(injector, unitId, sheet.getSheet(), ranges);
      return true;
    }
    return applyBorderPreset(injector, sheet.getSheet(), ranges, preset, scope, format);
  });
  if (dirtyCurrencyRanges.length) {
    scheduleSave();
    // Invalidate saved formula results that depended on the pre-conversion values.
    void univerAPI.executeCommand(SetTriggerFormulaCalculationStartMutation.id, {
      dirtyRanges: dirtyCurrencyRanges,
    }, { onlyLocal: true });
  }
  return async () => {
    isDisposed = true;
    ownerDocument.removeEventListener("keydown", handleSheetSearchKeyDown);
    searchInput.removeEventListener("input", handleSearchInput);
    searchInput.removeEventListener("keydown", handleSearchEnter);
    searchPrevious.removeEventListener("click", handleSearchPrevious);
    searchNext.removeEventListener("click", handleSearchNext);
    searchClear.removeEventListener("click", handleSearchClear);
    ownerDocument.removeEventListener("pointerdown", dismissCopyOutline, true);
    pasteListener.dispose();
    currencyInput.dispose();
    cellLinks.dispose();
    cellImages.dispose();
    if (saveTimer !== undefined) {
      window.clearTimeout(saveTimer);
      saveTimer = undefined;
      await saveWorkbook();
    }
    bordersMenu.dispose();
    colorMenus.dispose();
    commandListener.dispose();
    insertSheetListener.dispose();
    await saveQueue;
    univer.dispose();
  };
}

export function createEmptyWorkbook(name: string): IWorkbookData {
  const sheetId = crypto.randomUUID();
  const sheet: IWorksheetData = {
    id: sheetId,
    name: "Sheet 1",
    tabColor: "",
    hidden: 0,
    freeze: { xSplit: 0, ySplit: 0, startRow: 0, startColumn: 0 },
    rowCount: 1000,
    columnCount: 26,
    zoomRatio: defaultZoomRatio,
    scrollTop: 0,
    scrollLeft: 0,
    defaultColumnWidth: 100,
    defaultRowHeight: 24,
    mergeData: [],
    cellData: {},
    rowData: [],
    columnData: [],
    rowHeader: { width: 46 },
    columnHeader: { height: 20 },
    showGridlines: 0,
    rightToLeft: 0,
  };
  return {
    id: crypto.randomUUID(),
    name,
    appVersion: "1.6.1",
    locale: LocaleType.EN_US,
    dateSystem: DateSystem.Date1900,
    styles: {},
    sheetOrder: [sheetId],
    sheets: { [sheetId]: sheet },
    resources: [],
  };
}

async function loadWorkbook(
  app: App,
  file: TFile,
): Promise<{ workbookData: IWorkbookData; savePath: string }> {
  const extension = file.extension.toLowerCase();
  if (extension === "numbers") {
    throw new Error(
      "Apple Numbers files cannot be edited directly. Export this file from Numbers as an Excel (.xlsx) workbook, then open the exported file here.",
    );
  }

  if (extension === "univer") {
    return {
      workbookData: parseWorkbook(await app.vault.read(file)),
      savePath: file.path,
    };
  }

  if (extension !== "xlsx") {
    throw new Error("Use an Excel .xlsx file or an Obsidian .univer workbook.");
  }

  const savePath = file.path.replace(/\.[^.]+$/, ".univer");
  const savedWorkbook = app.vault.getAbstractFileByPath(savePath);
  if (savedWorkbook instanceof TFile) {
    return {
      workbookData: parseWorkbook(await app.vault.read(savedWorkbook)),
      savePath,
    };
  }
  if (savedWorkbook) {
    throw new Error(`Cannot create a workbook because "${savePath}" is not a file.`);
  }

  const arrayBuffer = await app.vault.readBinary(file);
  return {
    workbookData: await importExcelWorkbook(arrayBuffer, file.basename),
    savePath,
  };
}

async function importExcelWorkbook(
  arrayBuffer: ArrayBuffer,
  name: string,
): Promise<IWorkbookData> {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const workbookXml = await readXml(zip, "xl/workbook.xml");
  const relationshipsXml = await readXml(zip, "xl/_rels/workbook.xml.rels");
  const sharedStrings = await readSharedStrings(zip);
  const relationships = new Map(
    Array.from(relationshipsXml.getElementsByTagNameNS("*", "Relationship")).map(
      (relationship) => [
        relationship.getAttribute("Id") ?? "",
        relationship.getAttribute("Target") ?? "",
      ],
    ),
  );
  const sheetNodes = Array.from(workbookXml.getElementsByTagNameNS("*", "sheet"));
  if (sheetNodes.length === 0) {
    throw new Error("This Excel workbook does not contain any sheets.");
  }

  const sheetOrder: string[] = [];
  const sheets: IWorkbookData["sheets"] = {};

  for (const [index, sheetNode] of sheetNodes.entries()) {
    const sheetName = sheetNode.getAttribute("name") || `Sheet ${index + 1}`;
    const relationshipId =
      sheetNode.getAttribute("r:id") ??
      sheetNode.getAttributeNS(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "id",
      );
    const target = relationshipId ? relationships.get(relationshipId) : undefined;
    if (!target) {
      throw new Error(`Could not locate the Excel worksheet "${sheetName}".`);
    }

    const worksheetXml = await readXml(zip, resolveWorksheetPath(target));
    const id = `sheet-${index + 1}`;
    sheetOrder.push(id);
    const cellData: IWorksheetData["cellData"] = {};
    let maxRow = 999;
    let maxColumn = 25;

    for (const cell of Array.from(worksheetXml.getElementsByTagNameNS("*", "c"))) {
      const address = cell.getAttribute("r");
      const coordinates = address ? decodeCellAddress(address) : null;
      if (!coordinates) continue;

      const { row, column } = coordinates;
      maxRow = Math.max(maxRow, row);
      maxColumn = Math.max(maxColumn, column);

      const value = readCellValue(cell, sharedStrings);
      const formula = childText(cell, "f");
      if (value === undefined && !formula) continue;

      const rowCells = cellData[row] ?? {};
      const importedCell: ICellData = {};
      if (value !== undefined) {
        importedCell.v = value;
        importedCell.t =
          typeof value === "number"
            ? CellValueType.NUMBER
            : typeof value === "boolean"
              ? CellValueType.BOOLEAN
              : CellValueType.STRING;
      }
      if (formula) {
        importedCell.f = formula.startsWith("=") ? formula : `=${formula}`;
      }
      rowCells[column] = importedCell;
      cellData[row] = rowCells;
    }

    const sheet: IWorksheetData = {
      id,
      name: sheetName,
      tabColor: "",
      hidden: sheetNode.getAttribute("state") &&
        sheetNode.getAttribute("state") !== "visible"
        ? 1
        : 0,
      freeze: { xSplit: 0, ySplit: 0, startRow: 0, startColumn: 0 },
      rowCount: maxRow + 1,
      columnCount: maxColumn + 1,
      zoomRatio: defaultZoomRatio,
      scrollTop: 0,
      scrollLeft: 0,
      defaultColumnWidth: 100,
      defaultRowHeight: 24,
      mergeData: [],
      cellData,
      rowData: [],
      columnData: [],
      rowHeader: { width: 46 },
      columnHeader: { height: 20 },
      showGridlines: 0,
      rightToLeft: 0,
    };
    sheets[id] = sheet;
  }

  return {
    id: crypto.randomUUID(),
    name,
    appVersion: "1.6.1",
    locale: LocaleType.EN_US,
    dateSystem: DateSystem.Date1900,
    styles: {},
    sheetOrder,
    sheets,
    resources: [],
  };
}

async function readXml(zip: JSZip, path: string): Promise<Document> {
  const entry = zip.file(path);
  if (!entry) {
    throw new Error(`The Excel workbook is missing "${path}".`);
  }
  const document = new DOMParser().parseFromString(
    await entry.async("text"),
    "application/xml",
  );
  if (document.getElementsByTagName("parsererror").length > 0) {
    throw new Error(`Could not parse "${path}" in the Excel workbook.`);
  }
  return document;
}

async function readSharedStrings(zip: JSZip): Promise<string[]> {
  if (!zip.file("xl/sharedStrings.xml")) return [];
  const sharedStringsXml = await readXml(zip, "xl/sharedStrings.xml");
  return Array.from(sharedStringsXml.getElementsByTagNameNS("*", "si")).map(
    (item) =>
      Array.from(item.getElementsByTagNameNS("*", "t"))
        .map((text) => text.textContent ?? "")
        .join(""),
  );
}

function resolveWorksheetPath(target: string): string {
  const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "..") {
      segments.pop();
    } else if (segment !== "." && segment !== "") {
      segments.push(segment);
    }
  }
  return segments.join("/");
}

function decodeCellAddress(address: string): { row: number; column: number } | null {
  const match = address.match(/^([A-Z]+)(\d+)$/i);
  if (!match) return null;

  let column = 0;
  for (const letter of match[1].toUpperCase()) {
    column = column * 26 + letter.charCodeAt(0) - 64;
  }
  return { row: Number(match[2]) - 1, column: column - 1 };
}

function readCellValue(
  cell: Element,
  sharedStrings: string[],
): string | number | boolean | undefined {
  const type = cell.getAttribute("t");
  if (type === "inlineStr") {
    return Array.from(cell.getElementsByTagNameNS("*", "t"))
      .map((text) => text.textContent ?? "")
      .join("");
  }

  const rawValue = childText(cell, "v");
  if (rawValue === undefined || rawValue === "") return undefined;
  if (type === "s") {
    const sharedString = sharedStrings[Number(rawValue)];
    if (sharedString === undefined) {
      throw new Error("The Excel workbook contains an invalid shared string reference.");
    }
    return sharedString;
  }
  if (type === "b") return rawValue === "1";
  if (type === "str" || type === "e" || type === "d") return rawValue;

  const numericValue = Number(rawValue);
  return Number.isFinite(numericValue) ? numericValue : rawValue;
}

function childText(element: Element, localName: string): string | undefined {
  const child = element.getElementsByTagNameNS("*", localName).item(0);
  return child?.textContent ?? undefined;
}

export function parseWorkbook(text: string): IWorkbookData {
  const data: unknown = JSON.parse(text);
  if (
    typeof data !== "object" ||
    data === null ||
    !("id" in data) ||
    typeof data.id !== "string" ||
    !("name" in data) ||
    typeof data.name !== "string" ||
    !("sheetOrder" in data) ||
    !Array.isArray(data.sheetOrder) ||
    !("sheets" in data) ||
    typeof data.sheets !== "object" ||
    data.sheets === null
  ) {
    throw new Error("This .univer file is not a valid spreadsheet workbook.");
  }
  return data as IWorkbookData;
}

export function showEditorMessage(container: HTMLElement, message: string): void {
  container.empty();
  container.addClass("numbers-sheet-preview");
  container.createEl("p", {
    text: message,
    cls: "numbers-sheet-preview-status numbers-sheet-preview-error",
  });
}
