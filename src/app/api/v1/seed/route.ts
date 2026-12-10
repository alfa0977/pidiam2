/**
 * POST /api/v1/seed — initialize demo data (idempotent).
 * If any drawing exists → no-op (created=false). Otherwise runs the proven
 * prisma/seed.ts script in a child process (same DB, its own client) and
 * returns the resulting drawing list.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError } from "@/lib/pidiam/http";
import { toSummary } from "@/lib/pidiam/repo";
import type { PidSummary } from "@/lib/pidiam/types";

export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

export async function POST() {
  try {
    const existing = await db.pidDrawing.count();
    let created = false;
    if (existing === 0) {
      await execFileAsync("bun", ["prisma/seed.ts"], {
        cwd: process.cwd(),
        timeout: 90_000,
        maxBuffer: 4 * 1024 * 1024,
      });
      created = true;
    }

    const drawings = await db.pidDrawing.findMany({
      orderBy: { createdAt: "asc" },
      include: {
        _count: { select: { components: true, connections: true } },
        dexpiModel: { select: { id: true } },
        flowResults: { select: { id: true } },
      },
    });
    const list: PidSummary[] = drawings.map((d) =>
      toSummary(
        {
          id: d.id,
          drawingNumber: d.drawingNumber,
          title: d.title,
          unit: d.unit,
          area: d.area,
          revision: d.revision,
          status: d.status,
          qualityScore: d.qualityScore,
          metadata: d.metadata,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        },
        {
          components: d._count.components,
          connections: d._count.connections,
          hasDexpi: d.dexpiModel !== null,
          hasFlow: d.flowResults.length > 0,
        },
      ),
    );
    return NextResponse.json({ created, drawings: list });
  } catch (err) {
    return internalError(err);
  }
}
