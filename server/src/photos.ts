import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

export const PHOTO_MAX_BYTES = 20 * 1024 * 1024;
const NAME_RE = /^[a-f0-9-]{36}(_t)?\.webp$/;

/**
 * Speichert ein Foto verkleinert als WebP (lange Kante 1600 px) plus
 * Vorschaubild (400 px). sharp dreht das Bild nach der EXIF-Ausrichtung und
 * schreibt keine Metadaten (EXIF, GPS, XMP, ICC) in die Ausgabe.
 */
export class PhotoStore {
  readonly dir: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "photos");
    fs.mkdirSync(this.dir, { recursive: true });
  }

  async save(input: Buffer): Promise<string> {
    const id = crypto.randomUUID();
    const base = sharp(input, { failOn: "error", limitInputPixels: 80_000_000 }).rotate();
    const full = await base
      .clone()
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    const thumb = await base
      .clone()
      .resize(400, 400, { fit: "cover", position: "attention" })
      .webp({ quality: 75 })
      .toBuffer();
    fs.writeFileSync(path.join(this.dir, `${id}.webp`), full);
    fs.writeFileSync(path.join(this.dir, `${id}_t.webp`), thumb);
    return id;
  }

  remove(id: string | null): void {
    if (!id) return;
    for (const f of [`${id}.webp`, `${id}_t.webp`]) {
      fs.rmSync(path.join(this.dir, f), { force: true });
    }
  }

  /** Pfad zu einer Datei oder null, wenn der Name ungültig ist oder fehlt. */
  resolve(file: string): string | null {
    if (!NAME_RE.test(file)) return null;
    const p = path.join(this.dir, file);
    return fs.existsSync(p) ? p : null;
  }
}
