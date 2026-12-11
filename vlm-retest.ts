import ZAI from "z-ai-web-dev-sdk";
import { readFileSync, writeFileSync } from "node:fs";

const b64 = readFileSync("/home/z/pidiam-test/page-1.png").toString("base64");
const zai = await ZAI.create();

const prompt = `You are the detection engine of a P&ID digitization system. The image is a Piping & Instrumentation Diagram rendered at 2382x1684 pixels (origin top-left).

TASK: detect every process/mechanical symbol and instrument bubble, and every process connection line between them.

Return STRICT JSON only, no markdown fences, no commentary:
{"symbols":[{"symbol_type":"...","tag":"...","bbox":{"x1":0,"y1":0,"x2":0,"y2":0},"confidence":0.9}],
 "connections":[{"from_tag":"...","to_tag":"...","line_type":"process_pipe","path":[[0,0],[0,0]]}]}

symbol_type must be one of: centrifugal_pump|positive_displacement_pump|gate_valve|globe_valve|check_valve|ball_valve|butterfly_valve|control_valve|safety_valve|atmospheric_tank|pressure_vessel|reactor|separator|heat_exchanger|air_cooler|centrifugal_compressor|reciprocating_compressor|level_transmitter|flow_transmitter|pressure_transmitter|temperature_transmitter|controller|indicator|actuator|reducer|strainer|blind_flange|junction

Rules:
- bbox must enclose the SYMBOL GRAPHIC only (not its tag text), pixel coordinates.
- Attach the tag from the text label next to the symbol.
- connection path: 2-6 waypoints along the actual drawn line, in draw order.
- Instrument circles are controller (FIC/TIC/PIC/LIC) or *_transmitter (FT/PT/LT/TT) or indicator (LA/LI/PA). Dashed wires from instruments are "signal" connections.
- Circle with a triangle inside = centrifugal_pump. Bowtie = valve (control_valve when it has a square actuator on top). Rectangle with zigzag = heat_exchanger. Two triangles meeting at a point with a square on a stem = control valve.
- Detect ALL symbols including small ones.`;

const t0 = Date.now();
const res = await zai.chat.completions.createVision({
  messages: [{ role: "user", content: [
    { type: "text", text: prompt },
    { type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } },
  ]}],
  thinking: { type: "disabled" },
});
const content = res.choices?.[0]?.message?.content ?? "";
console.log("elapsed:", Date.now() - t0, "ms");
writeFileSync("/home/z/pidiam-test/vlm-raw.txt", content);
const m = content.match(/\{[\s\S]*\}/);
const parsed = JSON.parse(m ? m[0] : "{}");
console.log("symbols:", parsed.symbols?.length, "connections:", parsed.connections?.length);
for (const s of parsed.symbols ?? []) console.log(" ", s.tag, s.symbol_type, JSON.stringify(s.bbox), s.confidence);
for (const c of (parsed.connections ?? []).slice(0, 12)) console.log(" conn:", c.from_tag, "->", c.to_tag, c.line_type, "pts:", c.path?.length);
