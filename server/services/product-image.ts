import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const imageExtensions: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
};
export function imageExtension(mime: unknown): string | undefined {
  const key = String(mime ?? '').split(';')[0].trim().toLowerCase();
  return Object.hasOwn(imageExtensions, key) ? imageExtensions[key] : undefined;
}
// Signature and container checks only; not a complete image decoder or malware scan.
export function validImage(data: unknown, mime: unknown): data is Buffer {
  if (!Buffer.isBuffer(data) || data.length < 24 || data.length > MAX_IMAGE_BYTES) return false;
  switch (imageExtension(mime)) {
    case 'jpg': return data[0] === 255 && data[1] === 216 && data[2] === 255 && data.at(-2) === 255 && data.at(-1) === 217;
    case 'png': return data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && data.readUInt32BE(8) === 13 && data.toString('ascii',12,16) === 'IHDR' && data.length >= 45 && data.toString('ascii',data.length-8,data.length-4) === 'IEND';
    case 'webp': return data.toString('ascii',0,4) === 'RIFF' && data.readUInt32LE(4) + 8 === data.length && data.toString('ascii',8,12) === 'WEBP' && ['VP8 ','VP8L','VP8X'].includes(data.toString('ascii',12,16));
    default: return false;
  }
}
export function isPublicImageName(name: string): boolean {
  return /^[a-zA-Z0-9_-]{1,120}\.(?:png|jpe?g|webp|gif)$/i.test(name);
}
export async function storeProductImage(directory: string, data: unknown, mime: unknown): Promise<string> {
  if (!validImage(data, mime)) throw new Error('Invalid or unsupported image');
  const name = `${randomUUID()}.${imageExtension(mime)}`;
  await mkdir(directory, {recursive:true});
  await writeFile(path.join(directory,name),data,{flag:'wx',mode:0o640});
  return `/objects/uploads/${name}`;
}
