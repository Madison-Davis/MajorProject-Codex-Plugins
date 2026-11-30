import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "@codemirror/view"],
  format: "cjs",
  target: "es2018",
  outfile: "main.js",
});
