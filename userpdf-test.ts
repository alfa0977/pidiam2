import * as mupdf from "mupdf";
import { readFileSync, writeFileSync } from "node:fs";
const bytes = readFileSync("db/storage/pid-126a837e293e/original.pdf");
const doc = mupdf.Document.openDocument(new Uint8Array(bytes), "application/pdf");
const page = doc.loadPage(0);
const raw = page.getBounds() as unknown as [number, number, number, number];
const pageW = raw[2] - raw[0], pageH = raw[3] - raw[1];
const scale = Math.min(2400 / Math.max(pageW, pageH), 4);
const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
const png = Buffer.from(pix.asPNG());
console.log("page:", pageW, "x", pageH, "pt -> scale", scale.toFixed(3), "->", pix.getWidth(), "x", pix.getHeight(), "px, png", png.byteLength, "bytes");
writeFileSync("/home/z/pidiam-test/user-page.png", png);
const stext = JSON.parse(page.toStructuredText({}).asJSON());
let n = 0;
for (const b of stext.blocks ?? []) if (b.type === "text") for (const l of b.lines ?? []) { if (n < 6) console.log("text:", JSON.stringify(l.text)); n++; }
console.log("total text lines:", n);
