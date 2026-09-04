/**
 * ISA-5.1 tag parser (agent-source.md Section 4, T-121).
 * Parses instrument loop tags (FT-101, LCV-205) and equipment tags (P-101A).
 */

export interface ParsedInstrumentTag {
  kind: "instrument";
  firstLetter: string; // F,P,L,T,A,S,V,W — measured variable
  firstMeaning: string;
  functionLetters: string; // T,I,R,C,V,S,A,Q
  functionMeanings: string[];
  loop: number;
  parallel: string | null;
  raw: string;
}

export interface ParsedEquipmentTag {
  kind: "equipment";
  prefix: string; // P,V,E,T,C
  prefixMeaning: string;
  loop: number;
  parallel: string | null;
  raw: string;
}

export type ParsedTag = ParsedInstrumentTag | ParsedEquipmentTag | null;

const FIRST_LETTERS: Record<string, string> = {
  F: "Flow", P: "Pressure", L: "Level", T: "Temperature", A: "Analysis",
  S: "Speed", V: "Vibration", W: "Weight",
};

const FUNCTION_LETTERS: Record<string, string> = {
  T: "Transmitter", I: "Indicator", R: "Recorder", C: "Controller",
  V: "Valve", S: "Switch", A: "Alarm", Q: "Totalizer",
};

const EQUIPMENT_PREFIXES: Record<string, string> = {
  P: "Pump", V: "Vessel", E: "Exchanger", T: "Tank", C: "Compressor",
};

/** Matches FT-101, LCV-205, FIC-201, PSV-201, TT-401, PI-501 */
const INSTRUMENT_RE = /^([FPLTASVW])([TI RC VSAQ]{1,4})-?(\d+)([A-Z])?$/;

/** Matches P-101A, E-201, T-101 */
const EQUIPMENT_RE = /^([PPECT])-?(\d+)([A-Z])?$/;

export function parseTag(raw: string): ParsedTag {
  const tag = raw.trim().toUpperCase();
  const im = INSTRUMENT_RE.exec(tag);
  if (im) {
    const functionLetters = im[2].replace(/\s/g, "");
    return {
      kind: "instrument",
      firstLetter: im[1],
      firstMeaning: FIRST_LETTERS[im[1]] ?? "Unknown",
      functionLetters,
      functionMeanings: functionLetters
        .split("")
        .map((l) => FUNCTION_LETTERS[l] ?? "?"),
      loop: parseInt(im[3], 10),
      parallel: im[4] ?? null,
      raw: tag,
    };
  }
  const em = EQUIPMENT_RE.exec(tag);
  if (em) {
    return {
      kind: "equipment",
      prefix: em[1],
      prefixMeaning: EQUIPMENT_PREFIXES[em[1]] ?? "Equipment",
      loop: parseInt(em[2], 10),
      parallel: em[3] ?? null,
      raw: tag,
    };
  }
  return null;
}

/** True when the tag looks like a valid ISA-5.1 or equipment tag. */
export function isTagLike(raw: string): boolean {
  return parseTag(raw) !== null;
}

/** Classify a detected text string into its TextDetection type (T-122). */
export function classifyText(text: string): string {
  const t = text.trim();
  if (/^\d{1,2}-\d{3}-[A-Z]{2}-[A-Z]?\d$/.test(t)) return "LINE_NUMBER";
  if (INSTRUMENT_RE.test(t)) return "INSTRUMENT_TAG";
  if (EQUIPMENT_RE.test(t)) return "EQUIPMENT_TAG";
  if (/^(REV|DWG|SHEET|NOTE|NOTE:)/i.test(t)) return "SPEC";
  if (t.length > 24) return "NOTE";
  return "OTHER";
}
