import {
  BorderStyleManagerService,
  ColorPicker,
  ComponentManager,
  IMenuManagerService,
  SetBorderBasicCommand,
  SetBorderCommand,
  SetRangeValuesMutation,
  SetRangeValuesUndoMutationFactory,
} from "@univerjs/preset-sheets-core";
import type {
  IBorderInfo,
  IColorPickerProps,
  ICustomComponentProps,
  ISetBorderBasicCommandParams,
  ISetRangeValuesMutationParams,
} from "@univerjs/preset-sheets-core";
import { BorderType, CommandType, ICommandService, IUndoRedoService, ObjectMatrix } from "@univerjs/presets";
import type { IBorderData, Injector, IRange, Worksheet } from "@univerjs/presets";
import { createElement, useSyncExternalStore } from "react";
import type { ComponentType } from "react";
import { BehaviorSubject } from "rxjs";
import { withSavedColors } from "./saved-colors";
import type { SavedColors } from "./saved-colors";

const { TOP, RIGHT, BOTTOM, LEFT, OUTSIDE } = BorderType;

const edges = {
  [TOP]: { key: "t", opposite: "b", rowOffset: -1, columnOffset: 0 },
  [RIGHT]: { key: "r", opposite: "l", rowOffset: 0, columnOffset: 1 },
  [BOTTOM]: { key: "b", opposite: "t", rowOffset: 1, columnOffset: 0 },
  [LEFT]: { key: "l", opposite: "r", rowOffset: 0, columnOffset: -1 },
} as const;

const scopes = [
  { id: "selection", label: "Whole selection" },
  { id: "cell", label: "Each cell" },
] as const;
type BorderScope = typeof scopes[number]["id"];

export interface BorderPreset {
  label: string;
  sides: readonly (keyof typeof edges)[];
}

const noBorders: BorderPreset = { label: "None", sides: [] };
const allSides: BorderPreset = { label: "All sides", sides: [TOP, RIGHT, BOTTOM, LEFT] };
const presetGroups: { label: string; presets: BorderPreset[] }[] = [
  { label: "Outline", presets: [noBorders, allSides] },
  {
    label: "One side",
    presets: [
      { label: "Top", sides: [TOP] },
      { label: "Right", sides: [RIGHT] },
      { label: "Bottom", sides: [BOTTOM] },
      { label: "Left", sides: [LEFT] },
    ],
  },
  {
    label: "Two sides",
    presets: [
      { label: "Top and bottom", sides: [TOP, BOTTOM] },
      { label: "Left and right", sides: [LEFT, RIGHT] },
      { label: "Top and left", sides: [TOP, LEFT] },
      { label: "Top and right", sides: [TOP, RIGHT] },
      { label: "Bottom and right", sides: [BOTTOM, RIGHT] },
      { label: "Bottom and left", sides: [BOTTOM, LEFT] },
    ],
  },
  {
    label: "Three sides",
    presets: [
      { label: "Top, right and bottom", sides: [TOP, RIGHT, BOTTOM] },
      { label: "Right, bottom and left", sides: [RIGHT, BOTTOM, LEFT] },
      { label: "Bottom, left and top", sides: [BOTTOM, LEFT, TOP] },
      { label: "Left, top and right", sides: [LEFT, TOP, RIGHT] },
    ],
  },
];

// Univer 1.6.1 uses this component key for the Borders dropdown.
const borderPanelKey = "UI_PLUGIN_SHEETS_BORDER_PANEL_COMPONENT";
const applyPresetCommand = "obsidian-sheets-preview.command.apply-border-preset";

function renderPresetIcon(preset: BorderPreset) {
  const sideColor = (side: keyof typeof edges) => preset.sides.includes(side) ? "#fff" : undefined;
  return createElement("span", {
    className: "sheet-editor-border-icon",
    "aria-hidden": true,
    style: {
      borderTopColor: sideColor(TOP),
      borderRightColor: sideColor(RIGHT),
      borderBottomColor: sideColor(BOTTOM),
      borderLeftColor: sideColor(LEFT),
    },
  });
}

export function registerBordersMenu(
  injector: Injector,
  palettes: SavedColors,
  apply: (preset: BorderPreset, scope: BorderScope, format?: IBorderInfo) => Promise<boolean>,
) {
  const components = injector.get(ComponentManager);
  const NativeBorderPanel: ComponentType<ICustomComponentProps<IBorderInfo> & {
    ColorPickerComponent: ComponentType<IColorPickerProps>;
  }> = components.get(borderPanelKey);
  const BorderColorPicker = withSavedColors(ColorPicker, palettes, "border");
  const selected = new BehaviorSubject<{ preset: BorderPreset; scope: BorderScope }>({
    preset: allSides,
    scope: "selection",
  });
  const subscribe = (listener: () => void) => {
    const subscription = selected.subscribe(listener);
    return () => subscription.unsubscribe();
  };
  const getOptions = () => selected.getValue();

  const panel = components.register(borderPanelKey, function BordersMenu(props: ICustomComponentProps<IBorderInfo>) {
    const current = useSyncExternalStore(subscribe, getOptions);
    return createElement("div", { className: "sheet-editor-borders-menu" },
      createElement("div", { className: "sheet-editor-border-scope", role: "group", "aria-label": "Apply borders to" },
        scopes.map(({ id, label }) => createElement("button", {
          key: id,
          type: "button",
          "aria-pressed": current.scope === id,
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => selected.next({ ...getOptions(), scope: id }),
        }, label)),
      ),
      ...presetGroups.map(({ label, presets }) =>
        createElement("div", { key: label, className: "sheet-editor-border-presets", role: "group", "aria-label": label },
          presets.map((preset) => createElement("button", {
            key: preset.label,
            type: "button",
            title: preset.label,
            "aria-label": preset.label,
            "aria-pressed": current.preset === preset,
            onMouseDown: (event) => event.preventDefault(),
            onClick: (event) => {
              event.stopPropagation();
              const { scope } = getOptions();
              selected.next({ preset, scope });
              void apply(preset, scope);
            },
          }, renderPresetIcon(preset))),
        ),
      ),
      // Reuse Univer's color picker and line styles. The preset buttons above replace its edge controls.
      createElement("div", { className: "sheet-editor-border-controls" },
        createElement(NativeBorderPanel, {
          ...props,
          ColorPickerComponent: BorderColorPicker,
          onChange: (value) => {
            const { preset, scope } = getOptions();
            void apply(preset, scope, value);
          },
        }),
      ),
    );
  }, { override: true });
  const command = injector.get(ICommandService).registerCommand({
    id: applyPresetCommand,
    type: CommandType.COMMAND,
    handler: () => {
      const { preset, scope } = getOptions();
      return apply(preset, scope);
    },
  });
  injector.get(IMenuManagerService).mergeMenu({
    [SetBorderBasicCommand.id]: {
      customizeMenuItem: (_accessor, item) => ({ ...item, commandId: applyPresetCommand }),
    },
  });
  return {
    dispose() {
      command.dispose();
      panel.dispose();
      selected.complete();
    },
  };
}

export function applyBorderPreset(
  injector: Injector,
  sheet: Worksheet,
  ranges: IRange[],
  preset: BorderPreset,
  scope: BorderScope,
  format?: IBorderInfo,
): boolean {
  const borderStyle = injector.get(BorderStyleManagerService);
  const value = format ?? borderStyle.getBorderInfo();
  if (!preset.sides.length) {
    if (value.color) borderStyle.setColor(value.color);
    borderStyle.setStyle(value.style);
    return true;
  }

  if (scope === "cell") {
    const changed = applyCellBorders(injector, sheet, ranges, preset.sides, value);
    if (changed && format) {
      if (format.color) borderStyle.setColor(format.color);
      borderStyle.setStyle(format.style);
    }
    return changed;
  }

  const commands = injector.get(ICommandService);
  const target = { unitId: sheet.getUnitId(), subUnitId: sheet.getSheetId() };
  const group = injector.get(IUndoRedoService).beginUndoRedoGroup(target.unitId, crypto.randomUUID(), "append");
  const sides = preset === allSides ? [OUTSIDE] : preset.sides;
  let applied = false;
  try {
    for (const range of ranges) {
      for (const type of sides) {
        const changed = commands.syncExecuteCommand<ISetBorderBasicCommandParams>(SetBorderBasicCommand.id, {
          ...target,
          ranges: [range],
          value: { ...value, type },
        });
        applied ||= changed;
      }
    }
  } finally {
    group.dispose();
  }
  return applied;
}

function applyCellBorders(
  injector: Injector,
  sheet: Worksheet,
  ranges: IRange[],
  sides: BorderPreset["sides"],
  { style, color }: IBorderInfo,
): boolean {
  const cells = new ObjectMatrix<{ s: { bd: IBorderData } }>();
  const border = { s: style, cl: { rgb: color } };
  const rowCount = sheet.getRowCount();
  const columnCount = sheet.getColumnCount();
  const borderAt = (row: number, column: number): IBorderData => {
    const current = cells.getValue(row, column);
    if (current) return current.s.bd;
    const bd: IBorderData = {};
    cells.setValue(row, column, { s: { bd } });
    return bd;
  };

  for (const range of ranges) {
    for (let row = range.startRow; row <= range.endRow; row++) {
      for (let column = range.startColumn; column <= range.endColumn; column++) {
        // Use only the perimeter of a merged cell.
        const merge = sheet.getMergedCell(row, column);
        for (const side of sides) {
          if (merge && (
            (side === TOP && row !== merge.startRow) ||
            (side === BOTTOM && row !== merge.endRow) ||
            (side === LEFT && column !== merge.startColumn) ||
            (side === RIGHT && column !== merge.endColumn)
          )) continue;

          const { key, opposite, rowOffset, columnOffset } = edges[side];
          borderAt(row, column)[key] = border;

          // Remove competing colors on a shared edge while preserving sides applied by this action.
          const neighborRow = row + rowOffset;
          const neighborColumn = column + columnOffset;
          if (neighborRow < 0 || neighborRow >= rowCount || neighborColumn < 0 || neighborColumn >= columnCount) continue;
          if (sheet.getCellStyle(neighborRow, neighborColumn)?.bd?.[opposite]) {
            borderAt(neighborRow, neighborColumn)[opposite] ??= null;
          }
        }
      }
    }
  }

  if (!cells.getSizeOf()) return false;
  const redo: ISetRangeValuesMutationParams = {
    unitId: sheet.getUnitId(),
    subUnitId: sheet.getSheetId(),
    cellValue: cells.getMatrix(),
    trigger: SetBorderCommand.id,
  };
  const undo = injector.invoke(SetRangeValuesUndoMutationFactory, redo);
  if (!injector.get(ICommandService).syncExecuteCommand(SetRangeValuesMutation.id, redo)) return false;
  injector.get(IUndoRedoService).pushUndoRedo({
    unitID: redo.unitId,
    undoMutations: [{ id: SetRangeValuesMutation.id, params: undo }],
    redoMutations: [{ id: SetRangeValuesMutation.id, params: redo }],
  });
  return true;
}
