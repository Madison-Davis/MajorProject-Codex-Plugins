import type { Spreadsheet, UniverRenderingContext2D } from "@univerjs/engine-render";
import {
  BorderStyleManagerService,
  SetBorderBasicCommand,
  SetBorderCommand,
  SetRangeValuesMutation,
  SetRangeValuesUndoMutationFactory,
} from "@univerjs/preset-sheets-core";
import type {
  ISetBorderBasicCommandParams,
  ISetRangeValuesMutationParams,
} from "@univerjs/preset-sheets-core";
import {
  BorderType,
  ICommandService,
  IUndoRedoService,
  ObjectMatrix,
} from "@univerjs/presets";
import type { ICellData, Injector, IRange, Worksheet } from "@univerjs/presets";

const hideGridlinesKey = "obsidian-sheets-preview:hide-gridlines";

export function removeBorders(
  injector: Injector,
  unitId: string,
  sheet: Worksheet,
  ranges: IRange[],
): void {
  if (!ranges.length) return;

  const commands = injector.get(ICommandService);
  const history = injector.get(IUndoRedoService);
  const borderInfo = injector.get(BorderStyleManagerService).getBorderInfo();
  // The border type clears the edges. Keep the current line style for subsequent edits.
  const clear = { ...borderInfo, type: BorderType.NONE };
  const target = { unitId, subUnitId: sheet.getSheetId() };
  const group = history.beginUndoRedoGroup(unitId, crypto.randomUUID(), "append");
  const cells = new ObjectMatrix<ICellData>();
  try {
    for (const range of ranges) {
      const cleared = commands.syncExecuteCommand<ISetBorderBasicCommandParams>(SetBorderBasicCommand.id, {
        ...target,
        ranges: [range],
        value: clear,
      });
      if (!cleared) continue;

      for (let row = range.startRow; row <= range.endRow; row++) {
        for (let column = range.startColumn; column <= range.endColumn; column++) {
          const custom = sheet.getCellRaw(row, column)?.custom;
          if (custom?.[hideGridlinesKey] !== true) {
            cells.setValue(row, column, { custom: { ...custom, [hideGridlinesKey]: true } });
          }
        }
      }
    }

    if (!cells.getSizeOf()) return;
    const redo: ISetRangeValuesMutationParams = {
      ...target,
      // A border-formatting edit leaves the formula engine's cell values intact.
      trigger: SetBorderCommand.id,
      cellValue: cells.getMatrix(),
    };
    const undo = injector.invoke(SetRangeValuesUndoMutationFactory, redo);
    if (commands.syncExecuteCommand(SetRangeValuesMutation.id, redo)) {
      history.pushUndoRedo({
        unitID: unitId,
        undoMutations: [{ id: SetRangeValuesMutation.id, params: undo }],
        redoMutations: [{ id: SetRangeValuesMutation.id, params: redo }],
      });
    }
  } finally {
    group.dispose();
  }
}

export function installGridlineMask(spreadsheet: Spreadsheet): void {
  // Univer 1.6.1 draws default gridlines in this pass, between fills and borders/text.
  const renderer = spreadsheet as unknown as {
    _drawAuxiliary(ctx: UniverRenderingContext2D, ...args: unknown[]): void;
  };
  const drawGridlines = renderer._drawAuxiliary;
  renderer._drawAuxiliary = function (ctx, ...args) {
    const skeleton = spreadsheet.getSkeleton();
    if (!skeleton || !skeleton.showGridlines || spreadsheet.forceDisableGridlines) {
      return drawGridlines.call(this, ctx, ...args);
    }

    const {
      worksheet, rowColumnSegment, rowHeightAccumulation, columnWidthAccumulation,
      rowTotalHeight, columnTotalWidth,
    } = skeleton;
    const { startRow, endRow, startColumn, endColumn } = rowColumnSegment;
    if (startRow < 0 || startColumn < 0 || !rowTotalHeight || !columnTotalWidth) {
      return drawGridlines.call(this, ctx, ...args);
    }

    // Match Univer's cached gridline area and include cells across its shared edges.
    const rowPadding = Math.ceil((endRow - startRow + 1) * 0.4) + 1;
    const columnPadding = Math.ceil((endColumn - startColumn + 1) * 0.4) + 1;
    const firstRow = Math.max(0, startRow - rowPadding);
    const lastRow = Math.min(rowHeightAccumulation.length - 1, endRow + rowPadding);
    const firstColumn = Math.max(0, startColumn - columnPadding);
    const lastColumn = Math.min(columnWidthAccumulation.length - 1, endColumn + columnPadding);
    const masks: IRange[] = [];
    const previousRuns = new Map<number, IRange>();
    for (let row = firstRow; row <= lastRow; row++) {
      let first = -1;
      for (let column = firstColumn; column <= lastColumn + 1; column++) {
        if (column <= lastColumn && worksheet.getCellRaw(row, column)?.custom?.[hideGridlinesKey] === true) {
          if (first < 0) first = column;
        } else if (first >= 0) {
          const previous = previousRuns.get(first);
          if (previous?.endRow === row - 1 && previous.endColumn === column - 1) {
            previous.endRow = row;
          } else {
            const range = { startRow: row, endRow: row, startColumn: first, endColumn: column - 1 };
            masks.push(range);
            previousRuns.set(first, range);
          }
          first = -1;
        }
      }
    }

    if (!masks.length) return drawGridlines.call(this, ctx, ...args);
    // Cover the full gridline stroke, including its half-pixel alignment at different zooms.
    const transform = ctx.getTransform();
    const padX = 2 / Math.abs(transform.a);
    const padY = 2 / Math.abs(transform.d);
    ctx.save();
    try {
      for (const range of masks) {
        const left = columnWidthAccumulation[range.startColumn - 1] ?? 0;
        const right = columnWidthAccumulation[range.endColumn];
        const top = rowHeightAccumulation[range.startRow - 1] ?? 0;
        const bottom = rowHeightAccumulation[range.endRow];
        if (left === right || top === bottom) continue;

        const clip = new Path2D();
        clip.rect(-padX, -padY, columnTotalWidth + 2 * padX, rowTotalHeight + 2 * padY);
        clip.rect(left - padX, top - padY, right - left + 2 * padX, bottom - top + 2 * padY);
        ctx.clip(clip, "evenodd");
      }
      drawGridlines.call(this, ctx, ...args);
    } finally {
      ctx.restore();
    }
  };
}
