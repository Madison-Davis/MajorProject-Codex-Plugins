import { App, TFile } from "obsidian";

export function parseFilePath(source: string): string {
  let value = source.trim();
  const wikiLink = value.match(/^\[\[([\s\S]+?)\]\]$/);
  if (wikiLink) {
    value = wikiLink[1].split("|", 1)[0].split("#", 1)[0].trim();
  }
  return value;
}

export function resolveVaultFile(
  app: App,
  filePath: string,
  sourcePath: string,
): TFile | null {
  const vaultPath = filePath.replace(/^\/+/, "");
  const exactMatch = app.vault.getAbstractFileByPath(vaultPath);
  if (exactMatch instanceof TFile) {
    return exactMatch;
  }
  return app.metadataCache.getFirstLinkpathDest(filePath, sourcePath);
}
