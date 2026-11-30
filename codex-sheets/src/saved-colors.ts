import {
  ComponentManager,
  EditorColorPicker,
  IMenuManagerService,
  SetBackgroundColorCommand,
  SetRangeTextColorCommand,
} from "@univerjs/preset-sheets-core";
import type { IColorPickerProps, IMenuItem } from "@univerjs/preset-sheets-core";
import type { Injector } from "@univerjs/presets";
import { createElement, useState, useSyncExternalStore } from "react";
import type { ComponentType, FormEvent, MouseEvent } from "react";
import { BehaviorSubject } from "rxjs";

const paletteKinds = ["text", "border", "fill"] as const;
type PaletteKind = (typeof paletteKinds)[number];
type Palettes = Record<PaletteKind, readonly string[]>;

function normalizeHex(input: string): string | undefined {
  const digits = input.trim().replace(/^#/, "").toUpperCase();
  if (/^[0-9A-F]{6}$/.test(digits)) return "#" + digits;
  if (/^[0-9A-F]{3}$/.test(digits)) return "#" + [...digits].map((digit) => digit.repeat(2)).join("");
}

function readPalette(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const colors = new Set<string>();
  for (const entry of value) {
    const color = typeof entry === "string" ? normalizeHex(entry) : undefined;
    if (color) colors.add(color);
  }
  return [...colors];
}

export class SavedColors {
  private readonly state: BehaviorSubject<Palettes>;
  private pending = Promise.resolve();

  constructor(saved: unknown, private readonly persist: (palettes: Palettes) => Promise<void>) {
    const palettes = saved && typeof saved === "object" ? saved as Partial<Record<PaletteKind, unknown>> : {};
    this.state = new BehaviorSubject<Palettes>({
      text: readPalette(palettes.text),
      border: readPalette(palettes.border),
      fill: readPalette(palettes.fill),
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    const subscription = this.state.subscribe(listener);
    return () => subscription.unsubscribe();
  };

  get(kind: PaletteKind): readonly string[] {
    return this.state.getValue()[kind];
  }

  set(kind: PaletteKind, color: string, saved: boolean): Promise<void> {
    const pending = this.pending.then(async () => {
      const previous = this.state.getValue();
      const colors = previous[kind];
      if (colors.includes(color) === saved) return;

      const next = {
        ...previous,
        [kind]: saved ? [...colors, color] : colors.filter((entry) => entry !== color),
      };
      await this.persist(next);
      this.state.next(next);
    });
    this.pending = pending.catch(() => {});
    return pending;
  }
}

export function withSavedColors(
  Picker: ComponentType<IColorPickerProps>,
  palettes: SavedColors,
  kind: PaletteKind,
): (props: IColorPickerProps) => ReturnType<typeof createElement> {
  const getColors = () => palettes.get(kind);
  return function PaletteColorPicker(props: IColorPickerProps) {
    const colors = useSyncExternalStore(palettes.subscribe, getColors);
    const [draft, setDraft] = useState<string>();
    const [editing, setEditing] = useState(false);
    const [status, setStatus] = useState("");
    const input = draft ?? normalizeHex(props.value ?? "") ?? "";

    async function save(event: FormEvent<HTMLElement>) {
      event.preventDefault();
      const color = normalizeHex(input);
      if (!color) {
        setStatus("Enter a hex color, such as #1B1B1B.");
        return;
      }
      try {
        await palettes.set(kind, color, true);
        setDraft(color);
        setEditing(false);
        setStatus("");
      } catch {
        setStatus("Could not save this color.");
      }
    }

    async function remove(color: string) {
      try {
        await palettes.set(kind, color, false);
        if (!palettes.get(kind).length) setEditing(false);
        setStatus("");
      } catch {
        setStatus("Could not remove this color.");
      }
    }

    return createElement("div", { onClick: (event: MouseEvent<HTMLElement>) => event.stopPropagation() },
      createElement("section", { className: "sheet-editor-saved-colors", "aria-label": `Saved ${kind} colors` },
        createElement("div", { className: "sheet-editor-saved-colors-header" },
          createElement("strong", null, "Saved"),
          colors.length > 0 && createElement("button", {
            type: "button",
            "aria-label": editing ? "Done editing saved colors" : "Edit saved colors",
            onClick: () => { setEditing(!editing); setStatus(""); },
          }, editing ? "Done" : "Edit"),
        ),
        colors.length > 0 && createElement("div", { className: "sheet-editor-saved-swatches" },
          colors.map((color) => createElement("button", {
            key: color,
            type: "button",
            className: "sheet-editor-saved-swatch",
            style: { backgroundColor: color },
            "aria-label": editing ? `Remove saved color ${color}` : `Apply saved color ${color}`,
            title: editing ? `Remove ${color}` : color,
            onClick: () => editing ? void remove(color) : props.onChange?.(color),
          }, editing ? "×" : null)),
        ),
        createElement("form", { className: "sheet-editor-saved-color-form", onSubmit: (event) => void save(event) },
          createElement("input", {
            type: "text",
            "aria-label": "Hex color to save",
            placeholder: "#RRGGBB",
            value: input,
            autoComplete: "off",
            spellCheck: false,
            onChange: (event) => { setDraft(event.target.value); setStatus(""); },
            onKeyDown: (event) => {
              if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();
            },
          }),
          createElement("button", { type: "submit" }, "Save"),
        ),
        status && createElement("div", { role: "status", className: "sheet-editor-saved-color-status" }, status),
      ),
      createElement(Picker, props),
    );
  };
}

export function registerSavedColorMenus(injector: Injector, palettes: SavedColors) {
  const components = injector.get(ComponentManager);
  const textPicker = "obsidian-sheets-preview.saved-text-picker";
  const fillPicker = "obsidian-sheets-preview.saved-fill-picker";
  const registrations = [
    components.register(textPicker, withSavedColors(EditorColorPicker, palettes, "text")),
    components.register(fillPicker, withSavedColors(EditorColorPicker, palettes, "fill")),
  ];
  injector.get(IMenuManagerService).mergeMenu({
    [SetRangeTextColorCommand.id]: { customizeMenuItem: (_accessor, item) => changePicker(item, textPicker) },
    [SetBackgroundColorCommand.id]: { customizeMenuItem: (_accessor, item) => changePicker(item, fillPicker) },
  });
  return { dispose: () => registrations.forEach((registration) => registration.dispose()) };
}

function changePicker(item: IMenuItem, pickerKey: string) {
  if (!("selections" in item) || !Array.isArray(item.selections)) return item;
  return {
    ...item,
    selections: item.selections.map((option) => {
      if (typeof option.label !== "object" || option.label.name !== EditorColorPicker.componentKey) return option;
      return { ...option, label: { ...option.label, name: pickerKey } };
    }),
  };
}
