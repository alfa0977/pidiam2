/**
 * Static schematic SVG builder — renders the synthetic model as an engineering
 * line drawing (server-side). Used for the "original" and "processed" raster
 * images via sharp (storage.ts), replacing the MinIO object pipeline.
 */

import type { SyntheticModel } from "./synthetic";
import { CANVAS } from "./templates";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function sym(cx: number, cy: number, w: number, h: number, type: string, tag: string | null): string {
  const parts: string[] = [];
  const stroke = `stroke="#1a1a1a" stroke-width="2" fill="none"`;
  switch (type) {
    case "centrifugal_pump": {
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${w / 2}" ${stroke}/>`);
      parts.push(`<path d="M ${cx - 14} ${cy - 12} L ${cx + 16} ${cy} L ${cx - 14} ${cy + 12} Z" ${stroke}/>`);
      break;
    }
    case "reciprocating_compressor": {
      parts.push(`<rect x="${cx - w / 2}" y="${cy - h / 2 + 10}" width="${w}" height="${h - 20}" ${stroke}/>`);
      parts.push(`<path d="M ${cx - w / 2} ${cy - h / 2 + 10} L ${cx} ${cy - h / 2 - 6} L ${cx + w / 2} ${cy - h / 2 + 10}" ${stroke}/>`);
      break;
    }
    case "gate_valve":
    case "globe_valve":
    case "ball_valve":
    case "butterfly_valve": {
      const s = w / 2;
      parts.push(`<path d="M ${cx - s} ${cy - s * 0.85} L ${cx - s} ${cy + s * 0.85} L ${cx + s} ${cy + s * 0.85} L ${cx + s} ${cy - s * 0.85} Z" ${stroke}/>`);
      parts.push(`<path d="M ${cx - s} ${cy - s * 0.85} L ${cx + s} ${cy + s * 0.85} M ${cx + s} ${cy - s * 0.85} L ${cx - s} ${cy + s * 0.85}" stroke="#1a1a1a" stroke-width="1.4" fill="none"/>`);
      parts.push(`<path d="M ${cx} ${cy - s * 0.85} L ${cx} ${cy - s * 1.5}" stroke="#1a1a1a" stroke-width="2" fill="none"/>`);
      if (type === "globe_valve") parts.push(`<circle cx="${cx}" cy="${cy - s * 1.5}" r="3" fill="#1a1a1a"/>`);
      break;
    }
    case "check_valve": {
      const s = w / 2;
      parts.push(`<path d="M ${cx - s} ${cy - s * 0.85} L ${cx - s} ${cy + s * 0.85} L ${cx + s} ${cy + s * 0.85} L ${cx + s} ${cy - s * 0.85} Z" ${stroke}/>`);
      parts.push(`<path d="M ${cx - s * 0.5} ${cy + s * 0.6} L ${cx + s * 0.4} ${cy} L ${cx - s * 0.5} ${cy - s * 0.6}" stroke="#1a1a1a" stroke-width="2.4" fill="none"/>`);
      break;
    }
    case "control_valve": {
      const s = w / 2;
      parts.push(`<path d="M ${cx - s} ${cy} L ${cx - s * 0.55} ${cy - s * 0.6} L ${cx - s * 0.55} ${cy + s * 0.6} L ${cx - s} ${cy} Z" ${stroke}/>`);
      parts.push(`<path d="M ${cx + s} ${cy} L ${cx + s * 0.55} ${cy - s * 0.6} L ${cx + s * 0.55} ${cy + s * 0.6} L ${cx + s} ${cy} Z" ${stroke}/>`);
      parts.push(`<path d="M ${cx} ${cy - s * 0.6} L ${cx} ${cy - s * 1.3}" stroke="#1a1a1a" stroke-width="2" fill="none"/>`);
      parts.push(`<path d="M ${cx - s * 0.5} ${cy - s * 1.3} L ${cx + s * 0.5} ${cy - s * 1.3}" stroke="#1a1a1a" stroke-width="2" fill="none"/>`);
      break;
    }
    case "safety_valve": {
      const s = w / 2;
      parts.push(`<path d="M ${cx - s} ${cy + s * 0.5} L ${cx} ${cy - s * 0.2} L ${cx + s} ${cy + s * 0.5}" ${stroke}/>`);
      parts.push(`<path d="M ${cx} ${cy - s * 0.2} L ${cx} ${cy - s}" stroke="#1a1a1a" stroke-width="2" fill="none"/>`);
      parts.push(`<path d="M ${cx - 8} ${cy - s} L ${cx - 8} ${cy - s - 8} L ${cx + 8} ${cy - s - 8} L ${cx + 8} ${cy - s}" stroke="#1a1a1a" stroke-width="1.6" fill="none"/>`);
      parts.push(`<path d="M ${cx - 8} ${cy - s - 4} l 4 -4 l 0 8 Z" fill="#1a1a1a"/>`);
      break;
    }
    case "atmospheric_tank": {
      parts.push(`<path d="M ${cx - w / 2} ${cy - h / 2 + 20} a ${w / 2} 20 0 0 1 ${w} 0 v ${h - 40} a ${w / 2} 20 0 0 1 -${w} 0 Z" ${stroke}/>`);
      break;
    }
    case "pressure_vessel": {
      parts.push(`<rect x="${cx - w / 2}" y="${cy - h / 2 + 12}" width="${w}" height="${h - 24}" rx="18" ${stroke}/>`);
      parts.push(`<line x1="${cx - w / 2 + 14}" y1="${cy}" x2="${cx + w / 2 - 14}" y2="${cy}" stroke="#555" stroke-width="1" stroke-dasharray="6 4"/>`);
      break;
    }
    case "heat_exchanger": {
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${h / 2}" ${stroke}/>`);
      parts.push(`<path d="M ${cx - h / 2 + 6} ${cy - 12} q 12 -18 24 0 q 12 18 24 0 q 12 -18 24 0" ${stroke}/>`);
      parts.push(`<line x1="${cx - w / 2}" y1="${cy - h / 2 - 4}" x2="${cx - h / 2 + 2}" y2="${cy - h / 2 - 4}" stroke="#1a1a1a" stroke-width="2"/>`);
      break;
    }
    case "air_cooler": {
      parts.push(`<rect x="${cx - w / 2 + 16}" y="${cy - h / 2 + 16}" width="${w - 32}" height="${h - 32}" ${stroke}/>`);
      parts.push(`<path d="M ${cx - 8} ${cy + 6} l 8 -14 l 8 14 m -8 -14 v 16" stroke="#1a1a1a" stroke-width="2" fill="none"/>`);
      break;
    }
    case "strainer": {
      parts.push(`<rect x="${cx - w / 2}" y="${cy - h / 2 + 8}" width="${w}" height="${h - 16}" ${stroke}/>`);
      parts.push(`<path d="M ${cx - 14} ${cy - 10} L ${cx + 14} ${cy + 10} M ${cx + 14} ${cy - 10} L ${cx - 14} ${cy + 10}" stroke="#1a1a1a" stroke-width="1.4"/>`);
      break;
    }
    case "reducer": {
      parts.push(`<path d="M ${cx - w / 2} ${cy - h / 2} L ${cx + w / 2} ${cy - h / 4} L ${cx + w / 2} ${cy + h / 4} L ${cx - w / 2} ${cy + h / 2} Z" ${stroke}/>`);
      break;
    }
    case "blind_flange": {
      parts.push(`<rect x="${cx - w / 2 + 6}" y="${cy - h / 2}" width="${w - 20}" height="${h}" ${stroke}/>`);
      parts.push(`<line x1="${cx + w / 2 - 14}" y1="${cy - h / 2 - 6}" x2="${cx + w / 2 - 14}" y2="${cy + h / 2 + 6}" stroke="#1a1a1a" stroke-width="3"/>`);
      break;
    }
    default: {
      // instruments: circles with tag
      const r = Math.max(w, h) / 2;
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" ${stroke}/>`);
      if (tag) {
        parts.push(
          `<text x="${cx}" y="${cy + 4}" font-family="monospace" font-size="11" text-anchor="middle" fill="#1a1a1a">${esc(tag)}</text>`
        );
      }
      break;
    }
  }
  // Instrument tag label beside non-default symbols
  if (tag && !["level_transmitter", "flow_transmitter", "pressure_transmitter", "temperature_transmitter", "controller", "indicator"].includes(type)) {
    parts.push(
      `<text x="${cx}" y="${cy - (h / 2) - 6}" font-family="monospace" font-size="11" font-weight="bold" text-anchor="middle" fill="#333">${esc(tag)}</text>`
    );
  }
  return parts.join("\n");
}

export function buildSchematicSvg(model: SyntheticModel): string {
  const { width, height } = CANVAS;
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<rect width="${width}" height="${height}" fill="#fdfdfb"/>`);
  // drawing border + grid dots
  parts.push(`<rect x="20" y="20" width="${width - 40}" height="${height - 40}" fill="none" stroke="#1a1a1a" stroke-width="3"/>`);
  parts.push(`<rect x="28" y="28" width="${width - 56}" height="${height - 56}" fill="none" stroke="#999" stroke-width="1"/>`);
  for (let gx = 60; gx < width - 60; gx += 100) {
    for (let gy = 60; gy < height - 60; gy += 100) {
      parts.push(`<circle cx="${gx}" cy="${gy}" r="0.8" fill="#c9c9c9"/>`);
    }
  }

  // connections first (lines under symbols)
  for (const c of model.connections) {
    const d = c.path.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
    if (c.type === "signal") {
      parts.push(`<path d="${d}" stroke="#555" stroke-width="1.4" fill="none" stroke-dasharray="8 4 2 4"/>`);
    } else {
      parts.push(`<path d="${d}" stroke="#1a1a1a" stroke-width="2.6" fill="none"/>`);
    }
    if (c.lineSpec && c.type === "process_pipe") {
      const mid = c.path[Math.floor(c.path.length / 2)] ?? c.path[0];
      parts.push(
        `<text x="${mid.x + 6}" y="${mid.y + 4}" font-family="monospace" font-size="10" fill="#666" transform="rotate(0 ${mid.x} ${mid.y})">${esc(c.lineSpec)}</text>`
      );
    }
  }

  for (const c of model.components) {
    const w = c.bbox.x2 - c.bbox.x1;
    const h = c.bbox.y2 - c.bbox.y1;
    parts.push(sym(c.position.x, c.position.y, w, h, c.type, c.tag));
  }

  // title block
  const tx = 1160;
  parts.push(`<rect x="${tx}" y="912" width="428" height="72" fill="#fff" stroke="#1a1a1a" stroke-width="2"/>`);
  parts.push(`<line x1="${tx}" y1="938" x2="${tx + 428}" y2="938" stroke="#1a1a1a" stroke-width="1"/>`);
  parts.push(`<line x1="${tx}" y1="962" x2="${tx + 428}" y2="962" stroke="#1a1a1a" stroke-width="1"/>`);
  parts.push(`<text x="${tx + 10}" y="930" font-family="monospace" font-size="14" font-weight="bold" fill="#111">${esc(model.meta.title)}</text>`);
  parts.push(`<text x="${tx + 10}" y="956" font-family="monospace" font-size="11" fill="#333">DWG ${esc(model.meta.drawingNumber)}    REV ${esc(model.meta.revision)}    SHEET 1 OF 1</text>`);
  parts.push(`<text x="${tx + 10}" y="978" font-family="monospace" font-size="10" fill="#555">${esc(model.meta.unit)} — ${esc(model.meta.area)}    PIDIAM SYNTHETIC TRAINING DRAWING</text>`);

  parts.push(`</svg>`);
  return parts.join("\n");
}
