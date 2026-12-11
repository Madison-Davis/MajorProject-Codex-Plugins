import {
  MarkdownPostProcessorContext,
  MarkdownRenderChild,
  Menu,
  Modal,
  Notice,
  Platform,
  Plugin,
  Setting,
  TFile,
  TFolder,
} from "obsidian";
import type { TextComponent } from "obsidian";
import JSZip from "jszip";
import { SavedColors } from "./saved-colors";
import { parseFilePath, resolveVaultFile } from "./paths";
import { createEmptyWorkbook, renderSheetEditor } from "./sheet-editor";
import { UniverFileView, UNIVER_VIEW_TYPE } from "./univer-view";

import "@univerjs/preset-sheets-core/lib/index.css";
import "@univerjs/preset-sheets-drawing/lib/index.css";
import "./styles.css";

const PREVIEW_NAMES = [
  "quicklook/thumbnail.jpg",
  "quicklook/thumbnail.jpeg",
  "quicklook/thumbnail.png",
  "preview.jpg",
  "preview.jpeg",
  "preview.png",
  "thumbnail.jpg",
  "thumbnail.jpeg",
  "thumbnail.png",
];

interface PreviewAsset {
  data: Blob;
}

export default class ObsidianSheetsPreviewPlugin extends Plugin {
  async onload(): Promise<void> {
    const data: unknown = await this.loadData();
    const settings = data && typeof data === "object" && !Array.isArray(data)
      ? data as Record<string, unknown>
      : {};
    const palettes = new SavedColors(settings.savedColors, (savedColors) =>
      this.saveData({ ...settings, savedColors }),
    );
    this.registerView(
      UNIVER_VIEW_TYPE,
      (leaf) => new UniverFileView(leaf, palettes),
    );
    this.registerExtensions(["univer"], UNIVER_VIEW_TYPE);
    const ownerDocument = this.app.workspace.containerEl.ownerDocument;
    let mobileNavbar: HTMLElement | null = null;
    let originalDisplay: { value: string; priority: string } | undefined;
    const restoreMobileNavbar = () => {
      if (!mobileNavbar || !originalDisplay) return;
      if (originalDisplay.value) {
        mobileNavbar.style.setProperty("display", originalDisplay.value, originalDisplay.priority);
      } else {
        mobileNavbar.style.removeProperty("display");
      }
      mobileNavbar = null;
      originalDisplay = undefined;
    };
    const syncMobileNavbar = () => {
      if (!Platform.isIosApp || !this.app.workspace.getActiveViewOfType(UniverFileView)) {
        restoreMobileNavbar();
        return;
      }

      const navbar = ownerDocument.querySelector<HTMLElement>(".mobile-navbar");
      if (!navbar) return;
      if (mobileNavbar !== navbar) {
        restoreMobileNavbar();
        mobileNavbar = navbar;
        originalDisplay = {
          value: navbar.style.getPropertyValue("display"),
          priority: navbar.style.getPropertyPriority("display"),
        };
      }
      navbar.style.setProperty("display", "none", "important");
    };
    this.registerEvent(this.app.workspace.on("active-leaf-change", syncMobileNavbar));
    this.register(restoreMobileNavbar);
    syncMobileNavbar();
    this.addCommand({
      id: "create-univer-spreadsheet",
      name: "Create Univer spreadsheet",
      callback: () => this.promptNewWorkbook(),
    });
    this.addRibbonIcon("table", "Create Univer spreadsheet", () =>
      this.promptNewWorkbook(),
    );
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFolder)) return;
        this.addCreateWorkbookMenuItem(menu, file);
      }),
    );

    this.registerMarkdownCodeBlockProcessor(
      "numbers-sheet",
      (source, element, context) => this.renderPreview(source, element, context),
    );
    this.registerMarkdownCodeBlockProcessor(
      "sheet-editor",
      (source, element, context) =>
        renderSheetEditor(this.app, source, element, context, palettes),
    );
  }

  private addCreateWorkbookMenuItem(menu: Menu, folder: TFolder): void {
    menu.addItem((item) =>
      item
        .setTitle("Create Univer spreadsheet")
        .setIcon("table")
        .onClick(() => this.promptNewWorkbook(folder)),
    );
  }

  private promptNewWorkbook(folder?: TFolder): void {
    new NewWorkbookModal(this.app, async (name) => {
      try {
        await this.createNewWorkbook(name, folder);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "The spreadsheet could not be created.";
        new Notice(message);
        console.error("Could not create a Univer spreadsheet.", error);
      }
    }).open();
  }

  private async createNewWorkbook(name: string, folder?: TFolder): Promise<void> {
    const activeFilePath = this.app.workspace.getActiveFile()?.path ?? "";
    const parent =
      folder ??
      this.app.fileManager.getNewFileParent(
        activeFilePath,
        `${name}.univer`,
      );
    let fileName = `${name}.univer`;
    let filePath = parent.path ? `${parent.path}/${fileName}` : fileName;
    let suffix = 2;
    while (this.app.vault.getAbstractFileByPath(filePath)) {
      fileName = `${name} ${suffix}.univer`;
      filePath = parent.path ? `${parent.path}/${fileName}` : fileName;
      suffix += 1;
    }

    const file = await this.app.vault.create(
      filePath,
      JSON.stringify(createEmptyWorkbook(name)),
    );
    await this.app.workspace.getLeaf(true).openFile(file);
  }

  private async renderPreview(
    source: string,
    container: HTMLElement,
    context: MarkdownPostProcessorContext,
  ): Promise<void> {
    container.empty();
    container.addClass("numbers-sheet-preview");

    const filePath = parseFilePath(source);
    if (!filePath) {
      this.showMessage(container, "Add a link or vault path to a .numbers file.");
      return;
    }

    const file = resolveVaultFile(this.app, filePath, context.sourcePath);
    if (!file || file.extension.toLowerCase() !== "numbers") {
      this.showMessage(container, `Could not find a .numbers file for "${filePath}".`);
      return;
    }

    container.createEl("p", {
      text: "Loading Numbers preview…",
      cls: "numbers-sheet-preview-status",
    });

    try {
      const archive = await JSZip.loadAsync(await this.app.vault.readBinary(file));
      const asset = await findPreviewAsset(archive);
      if (!asset) {
        throw new Error(
          "This document does not contain a supported QuickLook image. Export it from Numbers as a PDF or image to preview it in Obsidian.",
        );
      }

      container.empty();
      container.addClass("numbers-sheet-preview");
      this.renderImagePreview(container, file, context, asset);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "The Numbers preview could not be read.";
      this.showMessage(container, message);
    }
  }

  private renderImagePreview(
    container: HTMLElement,
    file: TFile,
    context: MarkdownPostProcessorContext,
    asset: PreviewAsset,
  ): void {
    const renderChild = new MarkdownRenderChild(container);
    context.addChild(renderChild);

    const frame = container.createDiv({ cls: "numbers-sheet-preview-frame" });
    const toolbar = frame.createDiv({ cls: "numbers-sheet-preview-toolbar" });
    toolbar.createSpan({ text: file.basename, cls: "numbers-sheet-preview-title" });
    const openButton = toolbar.createEl("button", {
      text: "Open source file",
      cls: "numbers-sheet-preview-open",
    });
    openButton.addEventListener("click", () => {
      void this.app.workspace.openLinkText(file.path, context.sourcePath, true);
    });

    const viewport = frame.createDiv({ cls: "numbers-sheet-preview-viewport" });
    const image = viewport.createEl("img", {
      cls: "numbers-sheet-preview-image",
      attr: { alt: `Visual preview of ${file.basename}` },
    });
    const objectUrl = URL.createObjectURL(asset.data);
    image.src = objectUrl;
    image.addEventListener("error", () => {
      image.replaceWith(
        createTextMessage("The embedded Numbers preview image could not be displayed."),
      );
    });
    renderChild.register(() => URL.revokeObjectURL(objectUrl));

    frame.createEl("p", {
      text: "Visual preview only · Content comes from the image embedded in the Numbers file.",
      cls: "numbers-sheet-preview-caption",
    });
  }

  private showMessage(container: HTMLElement, message: string): void {
    container.empty();
    container.addClass("numbers-sheet-preview");
    container.createEl("p", {
      text: message,
      cls: "numbers-sheet-preview-status numbers-sheet-preview-error",
    });
  }
}

class NewWorkbookModal extends Modal {
  private nameInput?: TextComponent;
  private errorEl?: HTMLElement;

  constructor(
    app: Plugin["app"],
    private readonly onCreate: (name: string) => Promise<void>,
  ) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.createEl("h2", { text: "Create Univer spreadsheet" });
    new Setting(this.contentEl)
      .setName("File name")
      .addText((text) => {
        this.nameInput = text;
        text.setValue("New Spreadsheet");
        text.setPlaceholder("Budget");
      });

    this.errorEl = this.contentEl.createEl("p", {
      cls: "sheet-editor-modal-error",
    });
    new Setting(this.contentEl).addButton((button) =>
      button
        .setButtonText("Create")
        .setCta()
        .onClick(() => {
          void this.submit();
        }),
    );
  }

  private async submit(): Promise<void> {
    const name = (this.nameInput?.getValue().trim() ?? "").replace(
      /\.univer$/i,
      "",
    );
    if (!name || name === "." || name === ".." || /[\\/]/.test(name)) {
      this.errorEl?.setText("Enter a name without slashes.");
      return;
    }

    this.close();
    await this.onCreate(name);
  }
}

async function findPreviewAsset(zip: JSZip): Promise<PreviewAsset | null> {
  const files = Object.values(zip.files).filter((entry) => !entry.dir);
  const byPath = new Map(
    files.map((entry) => [entry.name.replace(/\\/g, "/").toLowerCase(), entry]),
  );
  const candidates = [
    ...PREVIEW_NAMES,
    ...files
      .filter((entry) => /(?:^|\/)(?:thumbnail|preview)\.(?:jpe?g|png)$/i.test(entry.name))
      .map((entry) => entry.name.replace(/\\/g, "/").toLowerCase()),
  ];

  for (const candidate of candidates) {
    const entry = byPath.get(candidate);
    if (!entry) continue;

    const extension = candidate.split(".").pop();
    const mimeType =
      extension === "png" ? "image/png" : extension === "jpeg" ? "image/jpeg" : "image/jpeg";
    return {
      data: new Blob([await entry.async("arraybuffer")], { type: mimeType }),
    };
  }
  return null;
}

function createTextMessage(message: string): HTMLElement {
  const element = document.createElement("p");
  element.textContent = message;
  element.className = "numbers-sheet-preview-status numbers-sheet-preview-error";
  return element;
}
