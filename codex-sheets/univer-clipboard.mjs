import { readFile } from "node:fs/promises";

function replaceClipboardCode(source, original, updated) {
  if (!source.includes(original)) throw new Error("Review the Univer clipboard patch after updating Univer.");
  return source.replace(original, updated);
}

// Univer 1.6.1 preserves links in free-form HTML, but its table parser drops them.
export const preserveClipboardLinks = {
  name: "preserve-clipboard-links",
  setup(build) {
    build.onLoad({ filter: /@univerjs\/sheets-ui\/lib\/es\/index\.js$/ }, async ({ path }) => {
      let contents = await readFile(path, "utf8");
      const replace = (original, updated) => {
        contents = replaceClipboardCode(contents, original, updated);
      };

      replace(
        "const childHasTrailingPluginParagraph = this._parseCellHtml(node, childNodes, doc, styleCache, currentNodeStyle);",
        `const linkStart = doc.dataStream.length;
			const childHasTrailingPluginParagraph = this._parseCellHtml(node, childNodes, doc, styleCache, currentNodeStyle);
			this._processAfterLink(node, { body: doc }, linkStart);`,
      );
      replace(
        "if (cell.childElementCount === 0) return {",
        'if (cell.childElementCount === 0 && !cell.hasAttribute("data-sheets-hyperlink")) return {',
      );
      replace(
        "if (/<[^>]+>/.test(cellHtml) && skeleton) {",
        'if (skeleton && (/<[^>]+>/.test(cellHtml) || cell.hasAttribute("data-sheets-hyperlink"))) {',
      );
      replace(
        'const documentModel = createDocumentModelWithStyle("", {});\n\t\t\tconst p =',
        `this._processAfterLink(cell, { body: newDocBody }, 0);
			const documentModel = createDocumentModelWithStyle("", {});
			const p =`,
      );
      replace(
        "textRuns: newDocBody.textRuns,\n\t\t\t\t\tparagraphs:",
        "textRuns: newDocBody.textRuns,\n\t\t\t\t\tcustomRanges: newDocBody.customRanges,\n\t\t\t\t\tparagraphs:",
      );
      replace(
        "_value$richTextParma6.length) === 0) {\n\t\t\t\t\tvar _value$richTextParma7;",
        "_value$richTextParma6.length) === 0 && !value.richTextParma.p.body.customRanges?.length) {\n\t\t\t\t\tvar _value$richTextParma7;",
      );

      // Some clipboard data marks the linked text with a data attribute. Prefer nested links when present.
      replace(
        `if (element.tagName.toUpperCase() === "A") {
			const href = element.href;
			if (!isSafeUrl(href)) return;`,
        `const href = element.tagName.toUpperCase() === "A"
			? element.href || element.getAttribute("data-sheets-hyperlink")?.trim()
			: element.getAttribute("data-sheets-hyperlink")?.trim();
		if (href && /^(https?:\\/\\/|mailto:)/i.test(href) && isSafeUrl(href)
			&& start < body.dataStream.length
			&& !body.customRanges?.some((range) => range.endIndex >= start)) {`,
      );
      return { contents, loader: "js" };
    });

    build.onLoad({ filter: /@univerjs\/sheets-formula-ui\/lib\/es\/index\.js$/ }, async ({ path }) => {
      let contents = await readFile(path, "utf8");
      // The formula hook runs after the normal paste and can overwrite a link when clearing a formula.
      const start = "function getValueMatrixOfPasteFromIsNull(";
      const end = "function getSpecialPasteValueValueMatrix(";
      const before = contents.indexOf(start);
      const after = contents.indexOf(end, before);
      if (before < 0 || after < 0) throw new Error("Review the Univer formula clipboard patch after updating Univer.");
      let externalPaste = contents.slice(before, after);
      externalPaste = replaceClipboardCode(
        externalPaste,
        "if (isFormulaString(value.v)) {",
        `const hasLink = value.p?.body?.customRanges?.some((range) => range.rangeType === CustomRangeType.HYPERLINK);
		if (!hasLink && isFormulaString(value.v)) {`,
      );
      externalPaste = replaceClipboardCode(
        externalPaste,
        "valueObject.v = value.v;\n\t\t\tvalueObject.f = null;\n\t\t\tvalueObject.si = null;\n\t\t\tvalueObject.p = null;",
        `valueObject.v = value.v;
			valueObject.f = null;
			valueObject.si = null;
			if (!hasLink) valueObject.p = null;`,
      );
      contents = 'import { CustomRangeType } from "@univerjs/core";\n' +
        contents.slice(0, before) + externalPaste + contents.slice(after);
      return { contents, loader: "js" };
    });
  },
};
