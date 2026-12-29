import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { logoData } from "./receipt-brand.ts";

// The shop's logo, in every size the browser and the installed app need.
const sizes = { "logo.png": 0, "favicon.png": 64, "icon-192.png": 192, "icon-512.png": 512, "icon-maskable-512.png": 512, "apple-touch-icon.png": 180 } as const;
export type BrandImage = keyof typeof sizes;
export const isBrandImage = (name: string): name is BrandImage => Object.hasOwn(sizes, name);

const publicFile = (name: string) => ["dist/public", "client/public"].map(dir => path.resolve(dir, name)).find(file => fs.existsSync(file));
const original: Record<BrandImage, string> = { "logo.png": "logo.png", "favicon.png": "favicon.png", "icon-192.png": "app/icon-192.png", "icon-512.png": "app/icon-512.png", "icon-maskable-512.png": "app/icon-maskable-512.png", "apple-touch-icon.png": "app/apple-touch-icon.png" };

/** Centres the logo on a white square. Each result pixel averages the source pixels it covers. */
function square(source: PNG, size: number, share: number) {
  const out = new PNG({ width: size, height: size }), ratio = size * share / Math.max(source.width, source.height);
  const width = Math.max(1, Math.round(source.width * ratio)), height = Math.max(1, Math.round(source.height * ratio)), left = (size - width) >> 1, top = (size - height) >> 1;
  out.data.fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.floor(x / width * source.width), x1 = Math.max(x0 + 1, Math.ceil((x + 1) / width * source.width));
    const y0 = Math.floor(y / height * source.height), y1 = Math.max(y0 + 1, Math.ceil((y + 1) / height * source.height));
    const sum = [0, 0, 0]; let count = 0;
    for (let sy = y0; sy < Math.min(y1, source.height); sy++) for (let sx = x0; sx < Math.min(x1, source.width); sx++) {
      const at = (sy * source.width + sx) * 4, alpha = source.data[at + 3] / 255;
      for (let c = 0; c < 3; c++) sum[c] += source.data[at + c] * alpha + 255 * (1 - alpha);
      count++;
    }
    const to = ((y + top) * size + x + left) * 4;
    for (let c = 0; c < 3; c++) out.data[to + c] = Math.round(sum[c] / count);
  }
  return PNG.sync.write(out);
}

let made = { key: "", images: new Map<BrandImage, Buffer>() };
export const brandVersion = (value?: string) => logoData(value) ? crypto.createHash("sha256").update(value!).digest("hex").slice(0, 12) : "";

export function brandImage(name: BrandImage, value?: string): Buffer | undefined {
  const logo = logoData(value);
  if (!logo) { const file = publicFile(original[name]); return file ? fs.readFileSync(file) : undefined; }
  const key = brandVersion(logo);
  if (made.key !== key) made = { key, images: new Map() };
  let image = made.images.get(name);
  if (!image) {
    const bytes = Buffer.from(logo.slice(logo.indexOf(",") + 1), "base64");
    // Android crops a maskable icon to a circle, so the logo stays in its centre.
    image = sizes[name] ? square(PNG.sync.read(bytes), sizes[name], name.includes("maskable") ? 0.62 : name === "favicon.png" ? 1 : 0.86) : bytes;
    made.images.set(name, image);
  }
  return image;
}

/** A new address for each logo tells an installed app that its icon changed. */
export function brandManifest(name: "staff" | "shop", value?: string) {
  const file = publicFile(name + ".webmanifest");
  if (!file) return;
  const version = brandVersion(value), text = fs.readFileSync(file, "utf8");
  return version ? text.replace(/"\/app\/([\w-]+\.png)"/g, `"/brand/$1?v=${version}"`).replaceAll('"#174d85"', '"#ffffff"') : text;
}
