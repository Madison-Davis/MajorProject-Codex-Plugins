import { readFile } from "node:fs/promises";

// Univer 1.6.1 rasterizes rich cell text into temporary canvases at fractional zoom.
export const useNativeMacSheetText = {
  name: "use-native-mac-sheet-text",
  setup(build) {
    build.onLoad({ filter: /@univerjs\/engine-render\/lib\/es\/index\.js$/ }, async ({ path }) => {
      const source = await readFile(path, "utf8");
      const original = 'const cacheDocumentGlyphs = this.constructor !== Font || parentScale.scaleX !== 1 || parentScale.scaleY !== 1 || moreBoundsInfo.viewportKey === "viewMainTop";';
      if (!source.includes(original)) throw new Error("Review the worksheet text rendering patch after updating Univer.");
      const updated = `const canPaintNatively = ctx.getSystemType() === "Mac" && !moreBoundsInfo.textClipBound;
		const cacheDocumentGlyphs = this.constructor !== Font || moreBoundsInfo.viewportKey === "viewMainTop" ||
			!canPaintNatively && (parentScale.scaleX !== 1 || parentScale.scaleY !== 1);`;
      return { contents: source.replace(original, updated), loader: "js" };
    });
  },
};
