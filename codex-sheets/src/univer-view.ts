import { FileView, TFile, WorkspaceLeaf } from "obsidian";
import {
  mountUniverEditor,
  parseWorkbook,
  showEditorMessage,
} from "./sheet-editor";

import type { SavedColors } from "./saved-colors";

export const UNIVER_VIEW_TYPE = "obsidian-sheets-preview-univer";

export class UniverFileView extends FileView {
  private disposeEditor?: () => Promise<void>;

  constructor(leaf: WorkspaceLeaf, private readonly palettes: SavedColors) {
    super(leaf);
    this.contentEl.addClass("sheet-editor-file-view");
  }

  getViewType(): string {
    return UNIVER_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.file?.basename ?? "Univer Spreadsheet";
  }

  getIcon(): string {
    return "table";
  }

  canAcceptExtension(extension: string): boolean {
    return extension.toLowerCase() === "univer";
  }

  async onLoadFile(file: TFile): Promise<void> {
    await this.disposeEditor?.();
    this.disposeEditor = undefined;

    try {
      const workbook = parseWorkbook(await this.app.vault.read(file));
      this.disposeEditor = await mountUniverEditor(
        this.contentEl,
        workbook,
        async (snapshot) => {
          await this.app.vault.modify(file, JSON.stringify(snapshot));
        },
        this.palettes,
      );
    } catch (error) {
      showEditorMessage(
        this.contentEl,
        error instanceof Error ? error.message : "The spreadsheet could not be opened.",
      );
    }
  }

  async onUnloadFile(): Promise<void> {
    await this.disposeEditor?.();
    this.disposeEditor = undefined;
    this.contentEl.empty();
  }
}
