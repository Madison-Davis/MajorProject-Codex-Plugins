# Canvas Preview

Canvas Preview gives Obsidian Canvas connections straight runs and small rounded turns. It also adds **Open card details** to the floating toolbar when one card is selected.

The details panel opens in the right sidebar and follows the selected card while the panel is open. Write Markdown in **Edit** mode, then choose **Preview** to see it formatted. Use **Add image**, paste an image, or drop an image file into the editor. The Canvas saves the notes with their card. Images are saved to the vault using Obsidian’s attachment location. On Mac, new HEIC and HEIF images are saved as JPEG copies. Existing HEIC and HEIF attachments are converted only for display in the panel.

The installed plugin ID remains `canvas-arrows-preview` so existing installations stay enabled when updated.

## Build

Run `npm install` and `npm run build`. Copy `main.js`, `manifest.json`, and `styles.css` to `.obsidian/plugins/canvas-arrows-preview/` in your vault. The plugin appears as **Canvas Preview** under **Settings → Community plugins**.

The card toolbar and arrow drawing use Canvas internals verified on Obsidian 1.12.7.
