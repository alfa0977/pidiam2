/**
 * scripts/seed-pid.ts — insert the SEED_PID fixture (CW-LOOP-201) into the
 * database when the sandbox reset wipes it. Idempotent: skips when the
 * drawing number already exists.
 *
 * Run: bun scripts/seed-pid.ts
 */
import { db } from "@/lib/db";
import { EXTENTS } from "@/lib/pidiam/dexpi";
import { SEED_PID } from "@/lib/pidiam/seed-pid";

async function main(): Promise<void> {
  const existing = await db.pidDrawing.findUnique({
    where: { drawingNumber: SEED_PID.drawingNumber },
    select: { id: true },
  });
  if (existing) {
    console.log(`seed exists: ${SEED_PID.drawingNumber} (${existing.id}) — nothing to do`);
    return;
  }

  const id = `pid-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  await db.pidDrawing.create({
    data: {
      id,
      drawingNumber: SEED_PID.drawingNumber,
      title: SEED_PID.title,
      unit: SEED_PID.unit,
      area: SEED_PID.area,
      revision: SEED_PID.revision,
      status: "review",
      originalFilePath: "",
      metadata: JSON.stringify({
        source: "seed",
        canvas: { width: SEED_PID.canvas.width, height: SEED_PID.canvas.height, source: "image", pages: 1 },
        detection: { texts: [], processing_time_ms: 0, model_version: "seed-fixture-v1" },
      }),
    },
  });

  const idByTag = new Map<string, string>();
  for (const comp of SEED_PID.components) {
    const ext = EXTENTS[comp.type];
    const cx = Math.round(comp.position.x);
    const cy = Math.round(comp.position.y);
    const row = await db.pidComponent.create({
      data: {
        pidId: id,
        componentType: comp.type,
        tagNumber: comp.tag,
        description: comp.description,
        bboxX1: Math.round(cx - ext.w / 2),
        bboxY1: Math.round(cy - ext.h / 2),
        bboxX2: Math.round(cx + ext.w / 2),
        bboxY2: Math.round(cy + ext.h / 2),
        positionX: cx,
        positionY: cy,
        properties: JSON.stringify({
          position: { x: cx, y: cy },
          connection_points: [
            { x: cx - ext.w / 2, y: cy },
            { x: cx + ext.w / 2, y: cy },
            { x: cx, y: cy - ext.h / 2 },
            { x: cx, y: cy + ext.h / 2 },
          ],
        }),
        confidenceScore: comp.confidence,
        isVerified: comp.isVerified,
      },
    });
    idByTag.set(comp.tag, row.id);
  }

  let conns = 0;
  for (const conn of SEED_PID.connections) {
    const fromId = idByTag.get(conn.fromTag);
    const toId = idByTag.get(conn.toTag);
    if (!fromId || !toId) continue;
    await db.pidConnection.create({
      data: {
        pidId: id,
        fromComponentId: fromId,
        toComponentId: toId,
        connectionType: conn.type,
        lineSpec: conn.lineSpec,
        pathData: JSON.stringify(conn.path),
      },
    });
    conns += 1;
  }

  console.log(`seeded ${SEED_PID.drawingNumber}: ${SEED_PID.components.length} components, ${conns} connections (${id})`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
