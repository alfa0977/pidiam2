/**
 * Zero-dependency SCORM 1.2 package builder.
 *
 * Hand-rolled ZIP writer (local file headers + central directory + EOCD,
 * "store" method, UTF-8 flag 0x0800, little-endian via DataView) and three
 * package files: imsmanifest.xml, the self-contained sco.html and a minimal
 * adlcp_rootv1p2.dtd stub. Sizes and CRCs are exact — verified with
 * `python3 -m zipfile -t`. R12: contracts are law.
 */
import { SCENARIO_PASS_MARK } from "./seed-pid";
import type { QuizQuestion, ScenarioDoc } from "./types";

// ─── CRC32 (reflected polynomial 0xEDB88320) ───────────────────────

let CRC_TABLE: number[] | null = null;

function crcTable(): number[] {
  if (CRC_TABLE) return CRC_TABLE;
  const table: number[] = new Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  CRC_TABLE = table;
  return table;
}

/** CRC-32 of a buffer (init/final XOR 0xFFFFFFFF, reflected 0xEDB88320). */
export function crc32(buf: Uint8Array): number {
  const table = crcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ─── Little-endian byte writer ─────────────────────────────────────

/** Fixed-size little-endian writer over a single ArrayBuffer. */
class ByteWriter {
  private readonly buf: Uint8Array<ArrayBuffer>;
  private readonly view: DataView;
  private pos = 0;

  constructor(size: number) {
    const ab = new ArrayBuffer(size);
    this.buf = new Uint8Array(ab);
    this.view = new DataView(ab);
  }

  u16(v: number): void {
    this.view.setUint16(this.pos, v, true);
    this.pos += 2;
  }

  u32(v: number): void {
    this.view.setUint32(this.pos, v, true);
    this.pos += 4;
  }

  bytes(b: Uint8Array): void {
    this.buf.set(b, this.pos);
    this.pos += b.length;
  }

  ascii(s: string): void {
    for (let i = 0; i < s.length; i += 1) {
      this.buf[this.pos + i] = s.charCodeAt(i) & 0xff;
    }
    this.pos += s.length;
  }

  get offset(): number {
    return this.pos;
  }

  result(): Uint8Array<ArrayBuffer> {
    return this.buf.subarray(0, this.pos);
  }
}

const DOS_DATE_2026_01_01 = ((2026 - 1980) << 9) | (1 << 5) | 1; // 23585
const DOS_TIME = 0;

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** Build a stored (uncompressed) ZIP archive from entries. */
function buildZip(entries: readonly ZipEntry[]): Uint8Array<ArrayBuffer> {
  const encoded = entries.map((e) => ({
    name: new TextEncoder().encode(e.name),
    data: e.data,
    crc: crc32(e.data),
  }));

  const localSize = encoded.reduce(
    (acc, e) => acc + 30 + e.name.length + e.data.length,
    0,
  );
  const centralSize = encoded.reduce((acc, e) => acc + 46 + e.name.length, 0);
  const total = localSize + centralSize + 22;

  const zip = new ByteWriter(total);
  const offsets: number[] = [];

  for (const e of encoded) {
    offsets.push(zip.offset);
    zip.u32(0x04034b50); // local file header signature
    zip.u16(20); // version needed
    zip.u16(0x0800); // flags: UTF-8 names
    zip.u16(0); // method: store
    zip.u16(DOS_TIME);
    zip.u16(DOS_DATE_2026_01_01);
    zip.u32(e.crc);
    zip.u32(e.data.length); // compressed size
    zip.u32(e.data.length); // uncompressed size
    zip.u16(e.name.length);
    zip.u16(0); // extra length
    zip.bytes(e.name);
    zip.bytes(e.data);
  }

  const centralStart = zip.offset;
  encoded.forEach((e, i) => {
    zip.u32(0x02014b50); // central directory signature
    zip.u16(20); // version made by
    zip.u16(20); // version needed
    zip.u16(0x0800); // flags: UTF-8
    zip.u16(0); // method: store
    zip.u16(DOS_TIME);
    zip.u16(DOS_DATE_2026_01_01);
    zip.u32(e.crc);
    zip.u32(e.data.length);
    zip.u32(e.data.length);
    zip.u16(e.name.length);
    zip.u16(0); // extra
    zip.u16(0); // comment
    zip.u16(0); // disk start
    zip.u16(0); // internal attrs
    zip.u32(0); // external attrs
    zip.u32(offsets[i]);
    zip.bytes(e.name);
  });

  const centralDirSize = zip.offset - centralStart;
  zip.u32(0x06054b50); // EOCD signature
  zip.u16(0); // this disk
  zip.u16(0); // cd start disk
  zip.u16(entries.length);
  zip.u16(entries.length);
  zip.u32(centralDirSize); // central directory size
  zip.u32(centralStart);
  zip.u16(0); // comment length

  return zip.result();
}

// ─── XML helpers ───────────────────────────────────────────────────

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function manifestXml(scenario: ScenarioDoc): string {
  const identifier = `PIDIAM-SCENARIO-${scenario.id}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="${xmlEscape(identifier)}" version="1.2"
    xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
    xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xsi:schemaLocation="http://www.imsproject.org/xsd/imscp_rootv1p1p2 imscp_rootv1p1p2.xsd http://www.adlnet.org/xsd/adlcp_rootv1p2 adlcp_rootv1p2.xsd">
  <metadata>
    <schema>ADL SCORM</schema>
    <schemaversion>1.2</schemaversion>
  </metadata>
  <organizations default="ORG-PIDIAM">
    <organization identifier="ORG-PIDIAM">
      <title>${xmlEscape(scenario.name)}</title>
      <item identifier="ITEM-SCO" identifierref="RES-SCO">
        <title>${xmlEscape(scenario.name)}</title>
      </item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="RES-SCO" type="webcontent" adlcp:scormtype="sco" href="sco.html">
      <file href="sco.html"/>
      <file href="imsmanifest.xml"/>
      <file href="adlcp_rootv1p2.dtd"/>
    </resource>
  </resources>
</manifest>
`;
}

const ADLCP_DTD = `<!-- PIDIAM minimal ADL content packaging root DTD stub (SCORM 1.2) -->
<!ELEMENT manifest (metadata?, organizations?, resources?)>
<!ELEMENT metadata (schema?, schemaversion?)>
<!ELEMENT schema (#PCDATA)>
<!ELEMENT schemaversion (#PCDATA)>
<!ELEMENT organizations (organization+)>
<!ELEMENT organization (title, item+)>
<!ELEMENT title (#PCDATA)>
<!ELEMENT item (title?)>
<!ELEMENT resources (resource+)>
<!ELEMENT resource (file+)>
<!ELEMENT file EMPTY>
<!ATTLIST manifest identifier CDATA #REQUIRED version CDATA #IMPLIED>
<!ATTLIST item identifier CDATA #REQUIRED identifierref CDATA #IMPLIED>
<!ATTLIST resource identifier CDATA #REQUIRED type CDATA #REQUIRED href CDATA #IMPLIED>
<!ATTLIST file href CDATA #REQUIRED>
`;

// ─── sco.html (self-contained, dark + amber) ───────────────────────

/** Serialize the scenario for embedding; guards against `</script>`. */
function scenarioPayloadJson(
  scenario: ScenarioDoc,
  quizzes: readonly QuizQuestion[],
): string {
  const payload = {
    id: scenario.id,
    name: scenario.name,
    description: scenario.description,
    difficultyLevel: scenario.difficultyLevel,
    passMark: SCENARIO_PASS_MARK,
    duration_s: 30,
    events: scenario.events.map((e) => ({
      id: e.id,
      type: e.type,
      at_s: e.at_s,
      targetTag: e.targetTag ?? null,
      payload: e.payload,
    })),
    quizzes,
  };
  return JSON.stringify(payload).replace(/<\//g, "<\\/");
}

function scoHtml(scenario: ScenarioDoc, quizzes: readonly QuizQuestion[]): string {
  const payload = scenarioPayloadJson(scenario, quizzes);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${xmlEscape(scenario.name)} — PIDIAM SCO</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #0b1220; color: #e2e8f0;
    font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; }
  header { padding: 20px 24px; border-bottom: 1px solid #1e293b; }
  header h1 { margin: 0; font-size: 20px; color: #fbbf24; letter-spacing: 1px; }
  header p { margin: 6px 0 0; color: #94a3b8; font-size: 13px; max-width: 70ch; }
  main { padding: 20px 24px; display: grid; gap: 16px; max-width: 900px; margin: 0 auto; }
  .panel { background: #111c30; border: 1px solid #1e293b; border-radius: 10px; padding: 16px; }
  .row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .clock { font-size: 26px; color: #fbbf24; font-weight: 700; }
  button { background: #b45309; color: #0b1220; border: none; border-radius: 8px;
    padding: 10px 16px; font: inherit; font-weight: 700; cursor: pointer; }
  button:hover { background: #d97706; }
  button:disabled { opacity: 0.4; cursor: default; }
  button.ghost { background: transparent; color: #94a3b8; border: 1px solid #334155; }
  .alarm { border-color: #ef4444; background: #1f1113; }
  .alarm h3 { margin: 0 0 8px; color: #f87171; font-size: 14px; letter-spacing: 1px; }
  .info { border-color: #64748b; }
  .info h3 { margin: 0 0 8px; color: #94a3b8; font-size: 13px; }
  .quiz h3 { margin: 0 0 12px; color: #fbbf24; font-size: 14px; }
  .opt { display: block; width: 100%; text-align: left; margin: 6px 0;
    background: #0b1220; color: #e2e8f0; border: 1px solid #334155;
    border-radius: 8px; padding: 10px 12px; font: inherit; }
  .opt:hover:enabled { border-color: #d97706; }
  .opt.correct { border-color: #10b981; background: #0d2018; }
  .opt.wrong { border-color: #ef4444; background: #1f1113; }
  .explanation { margin: 10px 0 0; font-size: 13px; color: #94a3b8; }
  .feed { list-style: none; margin: 0; padding: 0; max-height: 260px; overflow-y: auto; }
  .feed li { padding: 8px 10px; border-left: 3px solid #334155; margin: 6px 0;
    background: #0b1220; font-size: 13px; }
  .feed li.alarm { border-color: #ef4444; }
  .feed li.quiz { border-color: #fbbf24; }
  .feed li.info { border-color: #64748b; }
  .t { color: #64748b; margin-right: 8px; }
  .final { text-align: center; padding: 28px 16px; }
  .final .score { font-size: 48px; font-weight: 800; color: #fbbf24; }
  .final .pass { color: #10b981; }
  .final .fail { color: #ef4444; }
  .muted { color: #64748b; font-size: 12px; }
  .hidden { display: none; }
  .badge { display: inline-block; padding: 2px 10px; border-radius: 999px;
    border: 1px solid #334155; color: #94a3b8; font-size: 11px; margin-right: 6px; }
</style>
</head>
<body>
<header>
  <h1>${xmlEscape(scenario.name)}</h1>
  <p>${xmlEscape(scenario.description ?? "PIDIAM animated learning scenario")}</p>
  <p><span class="badge">${xmlEscape(scenario.difficultyLevel)}</span>
     <span class="badge">SCORM 1.2 SCO</span></p>
</header>
<main>
  <div class="panel row">
    <div><div class="clock" id="clock">0</div><div class="muted">scenario seconds</div></div>
    <div style="flex:1"></div>
    <button id="btn-finish">Finish &amp; score</button>
  </div>
  <div class="panel" id="interactive"></div>
  <div class="panel">
    <h3 class="muted" style="margin:0 0 10px">EVENT FEED</h3>
    <ul class="feed" id="feed"></ul>
  </div>
  <div class="panel final hidden" id="final"></div>
</main>
<script>
"use strict";
var SCENARIO = ${payload};
var state = { t: 0, running: true, fired: {}, acked: {}, answered: {}, finished: false };

function el(id) { return document.getElementById(id); }
function label(type) {
  if (type === "Alarm") return "ALARM";
  if (type === "Quiz") return "QUIZ";
  return "INFO";
}
function feed(type, text) {
  var li = document.createElement("li");
  li.className = type.toLowerCase();
  li.innerHTML = '<span class="t">[' + state.t + ' s]</span><strong>' + label(type) +
    '</strong> ' + text;
  el("feed").insertBefore(li, el("feed").firstChild);
}
function message(ev) {
  var p = ev.payload || {};
  if (typeof p.message === "string") return p.message;
  if (ev.type === "ValveAction") return "Valve " + (ev.targetTag || "") + " demand → " + p.to;
  return label(ev.type);
}

function renderQuiz(ev) {
  var q = null, i, k;
  var pid = ev.payload && (ev.payload.quiz_id || ev.payload.quizId);
  for (i = 0; i < SCENARIO.quizzes.length; i += 1) {
    if (SCENARIO.quizzes[i].id === pid) { q = SCENARIO.quizzes[i]; break; }
  }
  if (!q) { feed("Info", message(ev)); return; }
  var box = document.createElement("div");
  box.className = "panel quiz";
  box.id = "quiz-" + q.id;
  var h = document.createElement("h3");
  h.textContent = "QUIZ — " + (ev.payload && ev.payload.message ? ev.payload.message : q.prompt);
  box.appendChild(h);
  for (k = 0; k < q.options.length; k += 1) {
    (function (idx) {
      var b = document.createElement("button");
      b.className = "opt";
      b.textContent = q.options[idx];
      b.onclick = function () { answer(q, idx, box); };
      box.appendChild(b);
    })(k);
  }
  el("interactive").appendChild(box);
}

function answer(q, idx, box) {
  if (state.answered[q.id] !== undefined) return;
  var buttons = box.getElementsByTagName("button");
  var correct = idx === q.correct_index;
  state.answered[q.id] = { correct: correct, weight: q.weight };
  buttons[q.correct_index].className = "opt correct";
  if (!correct) { buttons[idx].className = "opt wrong"; }
  var i;
  for (i = 0; i < buttons.length; i += 1) { buttons[i].disabled = true; }
  var ex = document.createElement("p");
  ex.className = "explanation";
  ex.textContent = (correct ? "✔ Correct. " : "✘ Incorrect. ") + q.explanation;
  box.appendChild(ex);
  feed("Quiz", "answered " + q.id + (correct ? " correctly" : " incorrectly"));
}

function renderAlarm(ev) {
  var box = document.createElement("div");
  box.className = "panel alarm";
  box.id = "alarm-" + ev.id;
  var h = document.createElement("h3");
  h.textContent = "⚠ ALARM — " + (ev.targetTag || "");
  box.appendChild(h);
  var p = document.createElement("p");
  p.textContent = message(ev);
  box.appendChild(p);
  var b = document.createElement("button");
  b.textContent = "ACK";
  b.onclick = function () {
    state.acked[ev.id] = true;
    box.parentNode.removeChild(box);
    feed("Info", "alarm acknowledged (" + ev.targetTag + ")");
  };
  box.appendChild(b);
  el("interactive").appendChild(box);
}

function fire(ev) {
  if (state.fired[ev.id]) return;
  state.fired[ev.id] = true;
  if (ev.type === "Quiz") { renderQuiz(ev); return; }
  if (ev.type === "Alarm") { renderAlarm(ev); return; }
  feed(ev.type, message(ev));
}

function tick() {
  if (!state.running || state.finished) return;
  state.t += 1;
  el("clock").textContent = String(state.t);
  var i;
  for (i = 0; i < SCENARIO.events.length; i += 1) {
    if (SCENARIO.events[i].at_s <= state.t) { fire(SCENARIO.events[i]); }
  }
  if (state.t >= SCENARIO.duration_s) { finish(); }
}

function quizScore() {
  var earned = 0, total = 0, id;
  for (var i = 0; i < SCENARIO.quizzes.length; i += 1) {
    total += SCENARIO.quizzes[i].weight;
    id = SCENARIO.quizzes[i].id;
    if (state.answered[id] && state.answered[id].correct) { earned += SCENARIO.quizzes[i].weight; }
  }
  return total === 0 ? 0 : Math.round((earned / total) * 100);
}
function ackScore() {
  var alarms = 0, acked = 0, i;
  for (i = 0; i < SCENARIO.events.length; i += 1) {
    if (SCENARIO.events[i].type === "Alarm") {
      alarms += 1;
      if (state.acked[SCENARIO.events[i].id]) { acked += 1; }
    }
  }
  return alarms === 0 ? 100 : Math.round((acked / alarms) * 100);
}

// ── SCORM 1.2 API with standalone fallback ──
function findAPI(win) {
  var tries = 0;
  while (win && tries < 500) {
    if (win.API) { return win.API; }
    if (!win.parent || win.parent === win) { break; }
    win = win.parent;
    tries += 1;
  }
  if (window.opener) {
    try { if (window.opener.API) { return window.opener.API; } } catch (e) { /* cross-origin */ }
  }
  return null;
}
function reportToLms(score, passed) {
  var api = findAPI(window);
  if (!api) { return false; }
  try {
    api.LMSInitialize("");
    api.LMSSetValue("cmi.core.score.raw", String(score));
    api.LMSSetValue("cmi.core.score.min", "0");
    api.LMSSetValue("cmi.core.score.max", "100");
    api.LMSSetValue("cmi.core.lesson_status", passed ? "passed" : "failed");
    api.LMSCommit("");
    api.LMSFinish("");
    return true;
  } catch (e) { return false; }
}

function finish() {
  if (state.finished) return;
  state.finished = true;
  state.running = false;
  var quiz = quizScore();
  var ack = ackScore();
  var final = Math.round(quiz * 0.6 + ack * 0.4);
  var passed = final >= SCENARIO.passMark;
  var reported = reportToLms(final, passed);
  var box = el("final");
  box.classList.remove("hidden");
  box.innerHTML = '<div class="score">' + final + '</div>' +
    '<div class="' + (passed ? "pass" : "fail") + '">' +
    (passed ? "PASSED" : "FAILED") + ' (pass mark ' + SCENARIO.passMark + ')</div>' +
    '<p class="muted">quiz ' + quiz + '% × 0.6 + alarm acknowledgement ' + ack +
    '% × 0.4</p>' +
    (reported
      ? '<p class="muted">Reported to LMS via SCORM 1.2 (cmi.core.score.raw).</p>'
      : '<p class="muted">Standalone mode — no SCORM API found, final score shown above.</p>');
  el("btn-finish").disabled = true;
}

el("btn-finish").onclick = finish;
setInterval(tick, 1000);
</script>
</body>
</html>
`;
}

/**
 * Build the complete SCORM 1.2 package (imsmanifest.xml + sco.html +
 * adlcp_rootv1p2.dtd) as a stored ZIP archive.
 * @param scenario scenario document
 * @param quizzes quiz bank embedded in the SCO
 */
export function buildScormPackage(
  scenario: ScenarioDoc,
  quizzes: readonly QuizQuestion[],
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const entries: ZipEntry[] = [
    { name: "imsmanifest.xml", data: encoder.encode(manifestXml(scenario)) },
    { name: "sco.html", data: encoder.encode(scoHtml(scenario, quizzes)) },
    { name: "adlcp_rootv1p2.dtd", data: encoder.encode(ADLCP_DTD) },
  ];
  return buildZip(entries);
}
