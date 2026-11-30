import { SetRangeValuesMutation } from "@univerjs/preset-sheets-core";
import type { ISetRangeValuesMutationParams } from "@univerjs/preset-sheets-core";
import {
  CellValueType,
  getNumfmtLocaleTag,
  ICommandService,
  IUniverInstanceService,
  isDefaultFormat,
  isTextFormat,
  Tools,
  UniverInstanceType,
  willLoseNumericPrecision,
} from "@univerjs/presets";
import type { ICellData, IRange, IStyleData, ITextStyle, IWorkbookData, IWorksheetData, Injector, Nullable, Workbook } from "@univerjs/presets";

const currencyToken = /(?:(?:US|CA|AU|NZ|HK|NT|[RCA])\$|USD|EUR|GBP|CAD|AUD|NZD|JPY|CNY|CHF|INR|MXN|BRL|HKD|zł|Rp|\p{Sc})/iu;
const currencyPrefix = new RegExp("^" + currencyToken.source, currencyToken.flags);
const currencySuffix = new RegExp(currencyToken.source + "$", currencyToken.flags);
const englishNumber = /^(?:\d+|\d{1,3}(?:[, ]\d{3})+)(?:\.\d+)?$/;
const basicCurrencyBodyFields = new Set(["dataStream", "textRuns", "paragraphs"]);
const decimalCommaNumber = /^(?:\d+|\d{1,3}(?:[. ]\d{3})+)(?:,\d+)?$/;

function parseCurrency(textValue: string, preferDecimalComma: boolean) {
  let text = textValue.trim().replace(/[\u00A0\u202F]/g, " ").replace(/\u2212/g, "-");
  const accounting = text.startsWith("(") && text.endsWith(")");
  if (accounting) text = text.slice(1, -1).trim();
  const leadingSign = /^[+-]/.test(text) ? text[0] : "";
  if (leadingSign) text = text.slice(1).trimStart();

  const prefix = currencyPrefix.exec(text)?.[0];
  const suffix = prefix ? undefined : currencySuffix.exec(text)?.[0];
  const currency = prefix ?? suffix;
  if (!currency) return;
  let amount = (prefix ? text.slice(currency.length) : text.slice(0, -currency.length)).trim();
  const innerSign = /^[+-]/.test(amount) ? amount[0] : "";
  if (innerSign) amount = amount.slice(1).trimStart();
  if ((leadingSign && innerSign) || (accounting && (leadingSign || innerSign))) return;

  const hasDecimalPointFormat = englishNumber.test(amount);
  const hasDecimalCommaFormat = decimalCommaNumber.test(amount);
  if (!hasDecimalPointFormat && !hasDecimalCommaFormat) return;
  const useComma = hasDecimalCommaFormat && (!hasDecimalPointFormat || preferDecimalComma);
  const digits = useComma ? amount.replace(/[. ]/g, "").replace(",", ".") : amount.replace(/[, ]/g, "");
  if (willLoseNumericPrecision(digits)) return;
  const value = Number(digits);
  if (!Number.isFinite(value)) return;

  const decimals = digits.split(".")[1]?.length ?? 0;
  const number = "#,##0" + (decimals ? "." + "0".repeat(decimals) : "");
  const literal = '"' + currency + '"';
  const space = ((prefix ? text.slice(currency.length, currency.length + 1) : text.slice(-currency.length - 1, -currency.length)) === " ") ? '" "' : "";
  return {
    value: accounting || leadingSign === "-" || innerSign === "-" ? -value : value,
    pattern: prefix ? literal + space + number : number + space + literal,
  };
}

function hasCurrencyContent(cell: Nullable<ICellData>): cell is ICellData {
  return Boolean(cell && (typeof cell.v === "string" || cell.p?.body));
}

function uniformCurrencyTextStyle(cell: ICellData): IStyleData | undefined {
  const document = cell.p;
  const body = document?.body;
  if (!body) return;
  const hasOtherContent = Object.entries(body).some(([key, value]) =>
    !basicCurrencyBodyFields.has(key) && value && Object.keys(value).length > 0,
  );
  if (hasOtherContent || document.drawingsOrder?.length || (body.paragraphs?.length ?? 0) > 1 ||
    body.paragraphs?.some((paragraph) => paragraph.bullet)) return;

  // A currency amount can keep a single font style when it becomes a numeric cell.
  const text = body.dataStream.replace(/\r\n$/, "");
  const start = text.length - text.trimStart().length;
  const end = text.trimEnd().length;
  const runs = body.textRuns?.filter((run) => run.st < end && run.ed > start) ?? [];
  if (!runs.length) return {};
  const textStyle: ITextStyle = runs[0].ts ?? {};
  let coveredEnd = start;
  for (const run of runs) {
    if (run.sId || !Tools.diffValue(textStyle, run.ts ?? {}) ||
      (run.st > coveredEnd && text.slice(coveredEnd, run.st).trim())) return;
    coveredEnd = Math.max(coveredEnd, run.ed);
  }
  if (coveredEnd < end) return;

  const fontStyle: IStyleData = {};
  for (const key of ["ff", "fs", "bl", "it", "ul", "st", "ol", "cl", "va"] as const) {
    if (textStyle[key] !== undefined) Object.assign(fontStyle, { [key]: textStyle[key] });
  }
  return fontStyle;
}

function currencyCell(
  cell: Nullable<ICellData>,
  style: Nullable<IStyleData>,
  existingPattern: string | undefined,
  decimalComma: boolean,
): ICellData | undefined {
  if (!hasCurrencyContent(cell) || cell.f || cell.si || cell.t === CellValueType.FORCE_STRING) return;
  const pattern = style?.n?.pattern ?? existingPattern;
  if (isTextFormat(pattern)) return;

  const body = cell.p?.body;
  if (cell.p && !body) return;
  const text = body?.dataStream ?? cell.v;
  const currency = typeof text === "string" ? parseCurrency(text, decimalComma) : undefined;
  if (!currency) return;
  const fontStyle = body ? uniformCurrencyTextStyle(cell) : undefined;
  if (body && !fontStyle) return;

  const format = !pattern || isDefaultFormat(pattern) ? { n: { pattern: currency.pattern } } : undefined;
  const value = typeof cell.v === "number" && Number.isFinite(cell.v) ? cell.v : currency.value;
  return {
    ...cell,
    v: value,
    t: CellValueType.NUMBER,
    // The formula engine reads a rich-text body before the stored numeric value.
    ...(body ? { p: null } : {}),
    ...(fontStyle || format ? { s: { ...fontStyle, ...style, ...format } } : {}),
  };
}

function decimalComma(locale: IWorkbookData["locale"]): boolean {
  return new Intl.NumberFormat(getNumfmtLocaleTag(locale)).formatToParts(1.1)
    .some((part) => part.type === "decimal" && part.value === ",");
}

export function normalizeSavedCurrencies(sheet: Partial<IWorksheetData>, workbook: IWorkbookData) {
  const useDecimalComma = decimalComma(workbook.locale);
  const resolveStyle = (style: ICellData["s"]) => typeof style === "string" ? workbook.styles?.[style] : style;
  const original = sheet.cellData ?? {};
  let cells = original;
  const changedRanges: IRange[] = [];
  for (const [row, values] of Object.entries(original)) {
    let updatedRow = values;
    for (const [column, cell] of Object.entries<Nullable<ICellData>>(values)) {
      if (!hasCurrencyContent(cell)) continue;
      const inherited = resolveStyle(sheet.rowData?.[Number(row)]?.s)?.n?.pattern ??
        resolveStyle(sheet.columnData?.[Number(column)]?.s)?.n?.pattern ??
        resolveStyle(sheet.defaultStyle)?.n?.pattern ??
        resolveStyle(workbook.defaultStyle)?.n?.pattern;
      const normalized = currencyCell(cell, resolveStyle(cell.s), inherited, useDecimalComma);
      if (!normalized) continue;
      if (cells === original) cells = { ...cells };
      if (updatedRow === values) updatedRow = cells[Number(row)] = { ...values };
      updatedRow[Number(column)] = normalized;
      changedRanges.push({
        startRow: Number(row), endRow: Number(row),
        startColumn: Number(column), endColumn: Number(column),
      });
    }
  }
  return { cells, changedRanges };
}

export function registerCurrencyInput(injector: Injector) {
  const instances = injector.get(IUniverInstanceService);
  return injector.get(ICommandService).beforeCommandExecuted(({ id, params }) => {
    if (id !== SetRangeValuesMutation.id) return;
    const { unitId, subUnitId, cellValue, sourceFormulaData } = params as ISetRangeValuesMutationParams;
    if (!cellValue || sourceFormulaData) return;
    const workbook = instances.getUnit<Workbook>(unitId, UniverInstanceType.UNIVER_SHEET);
    const sheet = workbook?.getSheetBySheetId(subUnitId);
    if (!workbook || !sheet) return;
    const useDecimalComma = decimalComma(workbook.getSnapshot().locale);
    const styles = workbook.getStyles();
    for (const [row, values] of Object.entries(cellValue)) {
      for (const [column, cell] of Object.entries<Nullable<ICellData>>(values)) {
        if (!hasCurrencyContent(cell)) continue;
        const r = Number(row);
        const c = Number(column);
        const previous = sheet.getCellRaw(r, c);
        if (cell.f === undefined && (previous?.f || previous?.si)) continue;
        const normalized = currencyCell(cell, styles.getStyleByCell(cell), sheet.getCellStyle(r, c)?.n?.pattern, useDecimalComma);
        if (normalized) values[c] = normalized;
      }
    }
  });
}
