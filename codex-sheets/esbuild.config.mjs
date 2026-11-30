import esbuild from "esbuild";
import { writeFile } from "node:fs/promises";
import process from "node:process";
import { preserveClipboardLinks } from "./univer-clipboard.mjs";
import { useNativeMacSheetText } from "./univer-rendering.mjs";

const isProduction = process.argv[2] === "production";

const result = await esbuild.build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  plugins: [useNativeMacSheetText, preserveClipboardLinks],
  external: ["obsidian"],
  loader: { ".ttf": "dataurl" },
  format: "cjs",
  target: "es2018",
  sourcemap: isProduction ? false : "inline",
  logLevel: "info",
  outfile: "main.js",
  minify: isProduction,
  write: false,
});

for (const outputFile of result.outputFiles) {
  if (outputFile.path.endsWith("main.js")) {
    await writeFile("main.js", outputFile.contents);
  } else if (outputFile.path.endsWith("main.css")) {
    await writeFile("styles.css", outputFile.contents);
  }
}
