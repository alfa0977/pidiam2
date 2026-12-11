import ZAI from "z-ai-web-dev-sdk";
import { readFileSync, writeFileSync } from "node:fs";
const b64 = readFileSync("/home/z/pidiam-test/user-page.png").toString("base64");
console.log("base64 length:", b64.length);
const zai = await ZAI.create();
const prompt = `You are the detection engine of a P&ID digitization system. The image is a Piping & Instrumentation Diagram rendered at 2400x1698 pixels (origin top-left).

TASK: detect every process/mechanical symbol and instrument bubble, and every connection line between them.

Return STRICT JSON only, no markdown fences, no commentary:
{"symbols":[{"symbol_type":"...","tag":"...","bbox":{"x1":0,"y1":0,"x2":0,"y2":0},"confidence":0.9}],
 "connections":[{"from_tag":"...","to_tag":"...","line_type":"process_pipe","path":[[0,0],[0,0]]}]}

symbol_type must be one of: centrifugal_pump|positive_displacement_pump|gate_valve|globe_valve|check_valve|ball_valve|butterfly_valve|control_valve|safety_valve|atmospheric_tank|pressure_vessel|reactor|separator|heat_exchanger|air_cooler|centrifugal_compressor|reciprocating_compressor|level_transmitter|flow_transmitter|pressure_transmitter|temperature_transmitter|controller|indicator|actuator|reducer|strainer|blind_flange|junction

Rules:
- bbox must enclose the SYMBOL GRAPHIC only (not its tag text), in image pixel coordinates.
- Attach the tag from the text label next to the symbol.
- connection path: 2-8 waypoints along the actually drawn line, in draw order. Dashed instrument wires use line_type "signal".
- Instrument circles: FIC/TIC/PIC/LIC -> controller; FT/PT/LT/TT -> *_transmitter; LA/LI/PA/GI -> indicator. A square (FO/FI) on a valve stem -> actuator.
- confidence: 0..1 certainty of type+tag. Detect ALL symbols, including small ones.`;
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
writeFileSync("/home/z/pidiam-test/user-vlm-raw.txt", content);
const m = content.match(/\{[\s\S]*\}/);
const parsed = JSON.parse(m ? m[0] : "{}");
console.log("symbols:", parsed.symbols?.length, "connections:", parsed.connections?.length);
for (const s of (parsed.symbols ?? []).slice(0, 25)) console.log(" ", s.tag, s.symbol_type, JSON.stringify(s.bbox), s.confidence);
