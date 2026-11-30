import { Platform } from "obsidian";
import type { App, Component } from "obsidian";

const heicExtension = /\.hei[cf]$/i;

export function isHeic(name: string, mime = ""): boolean {
  return heicExtension.test(name) || /^image\/hei[cf](?:-sequence)?$/i.test(mime);
}

export function jpegName(name: string): string {
  return (name.replace(/\.[^./]+$/, "") || "Image") + ".jpg";
}

export async function heicToJpeg(data: ArrayBuffer, doc: Document): Promise<ArrayBuffer> {
  if (Platform.isDesktopApp && Platform.isMacOS) return convertOnMac(data);

  const type = "image/heic";
  const images = doc.defaultView;
  if (!images) throw new Error("Image conversion is unavailable.");
  const bitmap = await images.createImageBitmap(new Blob([data], { type }));
  try {
    const canvas = doc.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image conversion is unavailable.");
    context.drawImage(bitmap, 0, 0);
    const jpeg = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("Could not encode this image."));
      }, "image/jpeg", 0.92);
    });
    return jpeg.arrayBuffer();
  } finally {
    bitmap.close();
  }
}

async function convertOnMac(data: ArrayBuffer): Promise<ArrayBuffer> {
  const fs: typeof import("node:fs/promises") = require("node:fs/promises");
  const path: typeof import("node:path") = require("node:path");
  const os: typeof import("node:os") = require("node:os");
  const { execFile }: typeof import("node:child_process") = require("node:child_process");
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-preview-"));
  try {
    const input = path.join(folder, "source.heic");
    const output = path.join(folder, "preview.jpg");
    await fs.writeFile(input, new Uint8Array(data));
    await new Promise<void>((resolve, reject) => {
      execFile("/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "92", input, "--out", output],
        { timeout: 30_000 },
        (error) => error ? reject(error) : resolve());
    });
    return Uint8Array.from(await fs.readFile(output)).buffer;
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

export async function renderHeicEmbeds(app: App, preview: HTMLElement, sourcePath: string, lifetime: Component) {
  let active = true;
  lifetime.register(() => { active = false; });

  for (const embed of preview.querySelectorAll<HTMLElement>(".internal-embed[src], img[src]")) {
    if (embed.matches("img") && embed.closest(".internal-embed")) continue;
    const source = embed.getAttribute("src");
    if (!source || /^[a-z][a-z\d+.-]*:/i.test(source)) continue;
    let link = source;
    if (embed.matches("img")) {
      try {
        link = decodeURI(source);
      } catch {
        // A vault filename can contain literal percent characters.
      }
    }
    if (!isHeic(link)) continue;
    const file = app.metadataCache.getFirstLinkpathDest(link, sourcePath) ?? app.vault.getFileByPath(link);
    if (!file || !active) continue;
    try {
      const jpeg = await heicToJpeg(await app.vault.readBinary(file), preview.ownerDocument);
      if (!active || !preview.contains(embed)) return;
      const url = URL.createObjectURL(new Blob([jpeg], { type: "image/jpeg" }));
      lifetime.register(() => URL.revokeObjectURL(url));
      const image = preview.ownerDocument.createElement("img");
      image.src = url;
      image.alt = embed.getAttribute("alt") ?? file.basename;
      for (const dimension of ["width", "height"]) {
        const value = embed.getAttribute(dimension);
        if (value) image.setAttribute(dimension, value);
      }
      embed.replaceWith(image);
    } catch (error) {
      console.warn("Canvas Preview could not display a HEIC image", error);
    }
  }
}
