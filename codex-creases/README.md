# Creases Preview

Automatically folds Markdown headings when a note opens.

- Notes whose headings are all `####` start with those sections collapsed.
- Notes with both `####` and `#####` keep their level-four sections open and start with level-five sections collapsed.
- Manually expanded level-five sections stay expanded while their tab is open. Closing and reopening the note reapplies the defaults.

Works in Live Preview, Source mode, and Reading View on desktop and mobile. The plugin uses Obsidian's fold state and does not add crease markers to notes.

## Development

Run `npm install`, `npm run typecheck`, and `npm run build`. Copy `main.js` and `manifest.json` into the vault's `.obsidian/plugins/creases-preview/` folder, then enable Creases Preview in Community plugins.
