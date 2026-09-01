/**
 * Hand-rolled 1200×800 blueprint-style SVG builder for the seed "originals".
 * Dark background, tank rectangle, pump circles with impeller triangles,
 * valve bowties, instrument circles with tags, orthogonal polylines and a
 * title block — no external dependencies, deterministic output.
 */
import type { SeedComponent, SeedConnection } from "./seed-pid";
import type { Point, SymbolType } from "./types";

const BG = "#0b1220";
const GRID = "#1e293b";
const LINE = "#7dd3fc";
const LINE_DARK = "#38bdf8";
const SIGNAL = "#f59e0b";
const SYM = "#e2e8f0";
const TAG = "#e2e8f0";
const TITLE_BG = "#111c30";
const TITLE_FG = "#fbbf24";

const INSTRUMENT_TYPES: ReadonlySet<string> = new Set([
  "level_transmitter",
  "flow_transmitter",
  "pressure_transmitter",
  "temperature_transmitter",
  "controller",
  "indicator",
]);

function pt(p: Point): string {
  return `${p.x},${p.y}`;
}

function polyline(points: readonly Point[], cls: string): string {
  return `<polyline points="${points.map(pt).join(" ")}" class="${cls}"/>`;
}

function tagText(x: number, y: number, text: string): string {
  return `<text x="${x}" y="${y}" class="tag" text-anchor="middle">${escapeXml(text)}</text>`;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Draw one P&ID symbol centred at its position. */
function symbol(c: SeedComponent): string {
  const { x, y } = c.position;
  const t = c.type;
  const out: string[] = [];
  if (INSTRUMENT_TYPES.has(t)) {
    // instrument bubble (controller gets a nested square per ISA faceplate)
    out.push(`<circle cx="${x}" cy="${y}" r="18" class="sym"/>`);
    if (t === "controller") {
      out.push(`<rect x="${x - 9}" y="${y - 9}" width="18" height="18" class="sym thin"/>`);
    }
    out.push(tagText(x, y + 34, c.tag));
    return out.join("");
  }
  switch (t) {
    case "atmospheric_tank": {
      // tank body with atmospheric vent + level indication line
      const w = 110;
      const h = 150;
      const x1 = x - w / 2;
      const y1 = y - h / 2;
      const level = 62; // seed level hint
      const yLevel = y1 + h * (1 - level / 100);
      out.push(`<rect x="${x1}" y="${y1}" width="${w}" height="${h}" class="sym"/>`);
      out.push(`<line x1="${x}" y1="${y1}" x2="${x}" y2="${y1 - 18}" class="sym thin"/>`);
      out.push(`<line x1="${x - 7}" y1="${y1 - 18}" x2="${x + 7}" y2="${y1 - 18}" class="sym thin"/>`);
      out.push(`<line x1="${x1 + 4}" y1="${yLevel}" x2="${x1 + w - 4}" y2="${yLevel}" class="level"/>`);
      out.push(tagText(x, y1 + h + 16, c.tag));
      break;
    }
    case "centrifugal_pump": {
      // pump circle with discharge triangle nozzle
      out.push(`<circle cx="${x}" cy="${y}" r="24" class="sym"/>`);
      out.push(`<path d="M ${x - 10} ${y + 9} L ${x + 10} ${y + 9} L ${x} ${y - 12} Z" class="sym fill"/>`);
      out.push(`<line x1="${x + 24}" y1="${y}" x2="${x + 40}" y2="${y}" class="sym"/>`);
      out.push(`<line x1="${x}" y1="${y + 24}" x2="${x}" y2="${y + 40}" class="sym"/>`);
      out.push(tagText(x, y + 54, c.tag));
      break;
    }
    case "heat_exchanger": {
      // shell circle with internal tube zigzag
      out.push(`<circle cx="${x}" cy="${y}" r="28" class="sym"/>`);
      out.push(
        `<path d="M ${x - 18} ${y - 8} l 6 16 l 6 -16 l 6 16 l 6 -16 l 6 16" class="sym thin"/>`,
      );
      out.push(`<line x1="${x - 28}" y1="${y}" x2="${x - 46}" y2="${y}" class="sym"/>`);
      out.push(`<line x1="${x}" y1="${y + 28}" x2="${x}" y2="${y + 46}" class="sym"/>`);
      out.push(tagText(x, y - 38, c.tag));
      break;
    }
    case "junction": {
      out.push(`<circle cx="${x}" cy="${y}" r="6" class="sym fill"/>`);
      break;
    }
    default: {
      // valves: bowtie (+ actuator/trim details per family)
      out.push(
        `<path d="M ${x - 18} ${y - 12} L ${x - 18} ${y + 12} L ${x + 18} ${y - 12} L ${x + 18} ${y + 12} Z" class="sym"/>`,
      );
      if (t === "gate_valve") {
        out.push(`<line x1="${x}" y1="${y - 12}" x2="${x}" y2="${y - 26}" class="sym thin"/>`);
        out.push(`<line x1="${x - 8}" y1="${y - 26}" x2="${x + 8}" y2="${y - 26}" class="sym thin"/>`);
      }
      if (t === "control_valve") {
        out.push(`<line x1="${x}" y1="${y - 12}" x2="${x}" y2="${y - 22}" class="sym thin"/>`);
        out.push(`<circle cx="${x}" cy="${y - 30}" r="9" class="sym thin"/>`);
      }
      if (t === "safety_valve") {
        out.push(`<line x1="${x}" y1="${y - 12}" x2="${x}" y2="${y - 20}" class="sym thin"/>`);
        out.push(
          `<path d="M ${x - 8} ${y - 20} q 4 -7 0 -13 q -5 -6 1 -12" class="sym thin"/>`,
        );
        out.push(`<path d="M ${x - 5} ${y - 47} L ${x} ${y - 41} L ${x + 5} ${y - 47}" class="sym thin"/>`);
      }
      if (t === "check_valve") {
        out.push(`<path d="M ${x - 10} ${y - 6} L ${x + 8} ${y} L ${x - 10} ${y + 6} Z" class="sym fill"/>`);
      }
      out.push(tagText(x, y + 32, c.tag));
    }
  }
  return out.join("\n    ");
}

/**
 * Build the blueprint-style original SVG for a fixture drawing.
 * @param drawingNumber drawing number for the title block
 * @param title drawing title
 */
export function buildSeedSvg(
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
  drawingNumber: string,
  title: string,
  revision = "A",
): string {
  const processLines = connections
    .filter((c) => c.type === "process_pipe")
    .map((c) => polyline(c.path, c.lineSpec === "200-REL-301-X1" ? "pipe thin" : "pipe"));
  const signalLines = connections
    .filter((c) => c.type === "signal")
    .map((c) => polyline(c.path, "signal"));

  const grid: string[] = [];
  for (let gx = 0; gx <= 1200; gx += 50) {
    grid.push(`<line x1="${gx}" y1="0" x2="${gx}" y2="800" class="grid"/>`);
  }
  for (let gy = 0; gy <= 800; gy += 50) {
    grid.push(`<line x1="0" y1="${gy}" x2="1200" y2="${gy}" class="grid"/>`);
  }

  const lineNumbers: string[] = [
    `<text x="240" y="285" class="lineno" text-anchor="middle">200-CSG-101-B1</text>`,
    `<text x="660" y="362" class="lineno" text-anchor="middle">200-CSG-101-B2</text>`,
    `<text x="510" y="625" class="lineno" text-anchor="middle">200-CSG-101-R1</text>`,
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <style>
    .bg { fill: ${BG}; }
    .grid { stroke: ${GRID}; stroke-width: 0.5; opacity: 0.35; }
    .pipe { fill: none; stroke: ${LINE}; stroke-width: 2.4; }
    .pipe.thin { fill: none; stroke: ${LINE_DARK}; stroke-width: 1.6; }
    .signal { fill: none; stroke: ${SIGNAL}; stroke-width: 1.3; stroke-dasharray: 8 4; }
    .sym { fill: none; stroke: ${SYM}; stroke-width: 2; }
    .sym.thin { stroke-width: 1.2; }
    .sym.fill { fill: ${SYM}; stroke: ${SYM}; }
    .level { stroke: ${SIGNAL}; stroke-width: 1.5; stroke-dasharray: 4 3; }
    .tag { fill: ${TAG}; font-family: "Consolas", "Courier New", monospace; font-size: 13px; }
    .lineno { fill: ${LINE}; font-family: "Consolas", "Courier New", monospace; font-size: 11px; }
    .titlebox { fill: ${TITLE_BG}; stroke: ${SIGNAL}; stroke-width: 1.2; }
    .title { fill: ${TITLE_FG}; font-family: "Consolas", "Courier New", monospace; font-size: 16px; font-weight: bold; }
    .subtitle { fill: ${SYM}; font-family: "Consolas", "Courier New", monospace; font-size: 11px; letter-spacing: 1px; }
    .heading { fill: ${SYM}; font-family: "Consolas", "Courier New", monospace; font-size: 20px; letter-spacing: 2px; }
  </style>
  <rect x="0" y="0" width="1200" height="800" class="bg"/>
  ${grid.join("\n  ")}
  <text x="30" y="40" class="heading">P&amp;ID — ${escapeXml(title.toUpperCase())}</text>
  <text x="30" y="62" class="subtitle">UNIT-200 · AREA A · SHEET 1 OF 1</text>
  ${processLines.join("\n  ")}
  ${signalLines.join("\n  ")}
  ${lineNumbers.join("\n  ")}
  ${components.map((c) => `    ${symbol(c)}`).join("\n")}
  <g>
    <rect x="880" y="700" width="280" height="72" class="titlebox"/>
    <text x="900" y="728" class="title">${escapeXml(drawingNumber)} REV ${escapeXml(revision)}</text>
    <text x="900" y="750" class="subtitle">${escapeXml(title.toUpperCase())}</text>
    <text x="900" y="764" class="subtitle">PIDIAM DIGITALIZATION FIXTURE</text>
  </g>
</svg>
`;
}

/**
 * Minimal placeholder SVG for drawings that have no fixture topology
 * (e.g. the "uploaded-only" AIR-DRY-301 seed drawing).
 */
export function buildPlaceholderSvg(drawingNumber: string, title: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <style>
    .bg { fill: ${BG}; }
    .grid { stroke: ${GRID}; stroke-width: 0.5; opacity: 0.35; }
    .pipe { fill: none; stroke: ${LINE}; stroke-width: 2.4; }
    .sym { fill: none; stroke: ${SYM}; stroke-width: 2; }
    .tag { fill: ${TAG}; font-family: "Consolas", "Courier New", monospace; font-size: 13px; }
    .title { fill: ${TITLE_FG}; font-family: "Consolas", "Courier New", monospace; font-size: 16px; font-weight: bold; }
    .subtitle { fill: ${SYM}; font-family: "Consolas", "Courier New", monospace; font-size: 11px; letter-spacing: 1px; }
    .titlebox { fill: ${TITLE_BG}; stroke: ${SIGNAL}; stroke-width: 1.2; }
  </style>
  <rect x="0" y="0" width="1200" height="800" class="bg"/>
  ${Array.from({ length: 25 }, (_, i) => `<line x1="${i * 50}" y1="0" x2="${i * 50}" y2="800" class="grid"/>`).join("\n  ")}
  ${Array.from({ length: 17 }, (_, i) => `<line x1="0" y1="${i * 50}" x2="1200" y2="${i * 50}" class="grid"/>`).join("\n  ")}
  <text x="30" y="40" class="subtitle">P&amp;ID — ${escapeXml(title.toUpperCase())}</text>
  <rect x="380" y="330" width="150" height="140" class="sym"/>
  <circle cx="640" cy="400" r="26" class="sym"/>
  <path d="M 630 410 L 650 410 L 640 386 Z" class="sym"/>
  <polyline points="530,400 614,400" class="pipe"/>
  <polyline points="666,400 820,400" class="pipe"/>
  <text x="455" y="500" class="tag" text-anchor="middle">DR-401</text>
  <text x="640" y="452" class="tag" text-anchor="middle">C-401</text>
  <g>
    <rect x="880" y="700" width="280" height="72" class="titlebox"/>
    <text x="900" y="728" class="title">${escapeXml(drawingNumber)} REV A</text>
    <text x="900" y="750" class="subtitle">${escapeXml(title.toUpperCase())}</text>
  </g>
</svg>
`;
}
