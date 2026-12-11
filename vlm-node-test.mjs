import ZAI from "z-ai-web-dev-sdk";
import { readFileSync } from "node:fs";
const b64 = readFileSync("/home/z/pidiam-test/page-1.png").toString("base64");
console.log("image base64 length:", b64.length);
const zai = await ZAI.create();
try {
  const res = await zai.chat.completions.createVision({
    messages: [{ role: "user", content: [
      { type: "text", text: "List the equipment tags visible in this P&ID drawing. Short answer." },
      { type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } },
    ]}],
    thinking: { type: "disabled" },
  });
  console.log("NODE OK:", (res.choices?.[0]?.message?.content ?? "").slice(0, 200));
} catch (e) {
  console.error("NODE FAILED:", e.message);
}
