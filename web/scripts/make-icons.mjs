// Erzeugt die App-Icons aus einem SVG. Aufruf: node web/scripts/make-icons.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
fs.mkdirSync(out, { recursive: true });

// Blatt auf grünem Grund; "pad" = Abstand für maskierbare Icons
const svg = (pad, bg = true) => {
  const s = 512, inner = s - pad * 2, k = inner / 512;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
  ${bg ? `<rect width="${s}" height="${s}" fill="#2f6b4f"/>` : ""}
  <g transform="translate(${pad} ${pad}) scale(${k})">
    <path d="M256 92c-96 40-150 120-150 206 0 62 40 112 102 124 18-80 52-140 106-190-44 58-70 118-80 192 98-6 168-80 168-176 0-66-40-120-146-156z" fill="#e8f3ec"/>
    <path d="M226 420c4-38 12-70 24-98" stroke="#e8f3ec" stroke-width="18" stroke-linecap="round" fill="none"/>
  </g>
</svg>`;
};

const jobs = [
  ["icon-192.png", 192, 40],
  ["icon-512.png", 512, 40],
  ["maskable-512.png", 512, 96],
  ["apple-touch-icon.png", 180, 60],
  ["badge-96.png", 96, 0, false], // Android: einfarbig auf transparent
];
for (const [name, size, pad, bg = true] of jobs) {
  await sharp(Buffer.from(svg(pad, bg))).resize(size, size).png().toFile(path.join(out, name));
}
fs.writeFileSync(path.join(out, "favicon.svg"), svg(40));
console.log("Icons erstellt in", out);
