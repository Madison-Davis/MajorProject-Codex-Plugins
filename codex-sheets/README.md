# codex-sheets

Edit an Excel workbook in an embedded spreadsheet editor with formulas, multiple tabs, autosave, a dark neutral theme, and charcoal worksheet cells. Worksheets open at 84% zoom with gridlines hidden; explicit borders can still be applied. On iPhone, worksheet tabs are placed at the bottom of the sheet editor, and Obsidian's navigation bar is hidden while a spreadsheet file is open. The plugin also retains a visual preview for native Apple Numbers files.

## Edit a Numbers workbook

Numbers documents cannot be edited directly by an Obsidian plugin. In Numbers, export your workbook using **File → Export To → Excel**, and save the `.xlsx` file in your vault. Then add a `sheet-editor` code block:

````markdown
```sheet-editor
[[Spreadsheets/Budget.xlsx]]
```
````

The first open imports the workbook's sheets, cell values, and formulas into a neighboring `.univer` file (for example, `Budget.univer`). Edits and sheet changes autosave to that `.univer` file; the exported `.xlsx` and original `.numbers` remain unchanged. After import, the code block can point directly at the `.univer` file. Delete that file only if you want to import the Excel workbook again.

Formula compatibility depends on the formulas used; this is not a full Numbers or Excel engine.

## Create an Obsidian spreadsheet

Use the **Create Univer spreadsheet** command, the spreadsheet ribbon button, or the same action in a folder's context menu. Choose a name to create and open a blank `.univer` workbook. New workbooks open directly in the editor and autosave as you edit.

## Enter currency amounts

Enter amounts such as `$1,234.50` or `-$234.50` directly in a cell. codex-sheets stores them as numbers with currency formatting so formulas can use them. The same conversion applies to pasted amounts with a uniform font and to older saved cells containing those amounts.

## Open links in cells

Paste a web link into a cell. Select the cell and click **Open link** beside it. Links copied from Google Sheets, web pages, and other apps keep their display text when the clipboard includes the link. You can paste a single linked cell or a range containing links.

To link text you already have, select its cell and paste the URL, or edit the cell and highlight the words you want to link before pasting. You can also enter `[Link](https://example.com)` in a cell and press Enter.

## Paste images

Select a cell and paste a copied image to place it over the sheet. Select the image to move or resize it.

To fit an image inside a cell, right-click an empty cell and choose **Paste image in cell**. When clipboard access is unavailable, use **Insert → Image** to choose an image file. Images are saved with the workbook.

## Format borders and merge cells

Select a range and open **Borders**. Choose **Whole selection** to apply a border preset to the range's outer edges, or **Each cell** to apply it to every selected cell. Choose **None** to clear applied borders and hide the gridlines around and between the selected cells.

In **Merge cells**, choose **Merge horizontally** to merge each selected row or **Merge vertically** to merge each selected column.

## Save custom colors

Open the text, border, or fill color picker and enter a hex color under **Saved**, then click **Save**. Click a saved swatch to apply it. To remove a swatch, click **Edit** and then click the swatch. The three palettes are saved separately and shared across spreadsheets in the vault.

## Preview a `.numbers` file

To show the visual preview embedded in a Numbers file, use a `numbers-sheet` block:

````markdown
```numbers-sheet
[[Spreadsheets/Budget.numbers]]
```
````

This preview is a snapshot, not an editable sheet. Some Numbers documents do not contain a preview image.

## Development

- `npm install`
- `npm run dev` for a development build
- `npm run build` for a minified build
- `npm run typecheck` to check the TypeScript source

Copy `main.js`, `manifest.json`, and `styles.css` into `.obsidian/plugins/codex-sheets/`. Include `src/fonts/OFL.txt` as `EB-Garamond-OFL.txt` alongside the bundled stylesheet.
