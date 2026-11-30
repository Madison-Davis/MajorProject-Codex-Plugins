import { IRenderManagerService } from "@univerjs/engine-render";
import {
  ContextMenuGroup,
  ContextMenuPosition,
  IClipboardInterfaceService,
  IMenuManagerService,
  ISheetClipboardService,
  MenuItemType,
} from "@univerjs/preset-sheets-core";
import {
  DRAWING_IMAGE_ALLOW_IMAGE_LIST,
  SheetDrawingUpdateController,
} from "@univerjs/preset-sheets-drawing";
import { CommandType, ICommandService } from "@univerjs/presets";
import type { FUniver, Injector } from "@univerjs/presets";
import { Notice } from "obsidian";

const pasteImageInCell = "obsidian-sheets-preview.command.paste-image-in-cell";
export const imageMenuLocale = { pasteImageInCell: "Paste image in cell" };

export function registerCellImagePaste(univerAPI: FUniver, injector: Injector) {
  const clipboard = injector.get(IClipboardInterfaceService);
  const sheetClipboard = injector.get(ISheetClipboardService);
  const renderer = injector.get(IRenderManagerService);

  const command = injector.get(ICommandService).registerCommand({
    id: pasteImageInCell,
    type: CommandType.COMMAND,
    handler: async () => {
      const workbook = univerAPI.getActiveWorkbook();
      if (!workbook || workbook.isCellEditing()) return false;
      const sheet = workbook.getActiveSheet().getSheet();
      const target = sheetClipboard.capturePasteTarget();
      if (!target || target.unitId !== sheet.getUnitId() || target.subUnitId !== sheet.getSheetId()) return false;

      const { startRow, startColumn } = target.range;
      const merged = sheet.getMergedCell(startRow, startColumn);
      const row = merged?.startRow ?? startRow;
      const col = merged?.startColumn ?? startColumn;
      const isFilled = () => {
        const cell = sheet.getCellRaw(row, col);
        return Boolean(cell?.p || cell?.f || cell?.si || (cell?.v != null && cell.v !== ""));
      };
      if (isFilled()) {
        new Notice("Select an empty cell to paste an image inside it.");
        return false;
      }

      if (!clipboard.supportClipboard) {
        new Notice("Clipboard image access is unavailable. Use Insert → Image → Cell Image.");
        return false;
      }

      try {
        const items = await clipboard.read();
        for (const item of items) {
          const type = item.types.find((mime) => DRAWING_IMAGE_ALLOW_IMAGE_LIST.includes(mime));
          if (!type) continue;
          const blob = await item.getType(type);
          if (workbook.getActiveSheet().getSheet() !== sheet || isFilled()) return false;
          const render = renderer.getRenderUnitById(target.unitId);
          const drawing = render?.with(SheetDrawingUpdateController);
          if (!drawing) return false;
          return await drawing.insertCellImageByFile(new File([blob], "Clipboard image", { type }), {
            unitId: target.unitId,
            subUnitId: target.subUnitId,
            row,
            col,
          });
        }
        new Notice("Copy an image first, then choose Paste image in cell.");
      } catch {
        new Notice("Could not read a clipboard image. Use Insert → Image → Cell Image.");
      }
      return false;
    },
  });

  injector.get(IMenuManagerService).mergeMenu({
    [ContextMenuPosition.MAIN_AREA]: {
      [ContextMenuGroup.OTHERS]: {
        [pasteImageInCell]: {
          order: 0,
          menuItemFactory: () => ({
            id: pasteImageInCell,
            type: MenuItemType.BUTTON,
            title: "obsidian-sheet-images.pasteImageInCell",
          }),
        },
      },
    },
  });
  return command;
}
