import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError } from "@/lib/pidiam/http";
import { runDocFromRow } from "@/lib/pidiam/repo";
import type { AnalyticsDashboard, SymbolType } from "@/lib/pidiam/types";

export const dynamic = "force-dynamic";

const TOP_TYPES = 8;
const RECENT_RUNS = 8;
const PASS_MARK = 60;

/** GET /api/v1/analytics/dashboard — the AnalyticsDashboard contract. */
export async function GET() {
  try {
    const [drawings, components, flowRows, runs] = await Promise.all([
      db.pidDrawing.findMany({ select: { status: true } }),
      db.pidComponent.findMany({
        select: { componentType: true, isVerified: true, confidenceScore: true },
      }),
      db.flowResult.findMany({
        select: {
          pidId: true,
          convergenceAchieved: true,
          iterations: true,
          calculationTimestamp: true,
        },
        orderBy: { calculationTimestamp: "asc" },
      }),
      db.scenarioRun.findMany({ orderBy: { startedAt: "desc" } }),
    ]);

    // ── digitization ──
    const totalPids = drawings.length;
    const approved = drawings.filter((d) => d.status === "approved").length;
    const inReview = drawings.filter((d) => d.status === "review").length;
    const uploaded = drawings.filter((d) => d.status === "uploaded").length;
    const approvalRate =
      totalPids > 0 ? Number(((approved / totalPids) * 100).toFixed(1)) : 0;

    // ── components ──
    const confidences = components
      .map((c) => c.confidenceScore)
      .filter((c): c is number => c !== null);
    const typeCounts = new Map<string, number>();
    for (const c of components) {
      typeCounts.set(c.componentType, (typeCounts.get(c.componentType) ?? 0) + 1);
    }
    const byType = [...typeCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_TYPES)
      .map(([type, count]) => ({ type: type as SymbolType, count }));

    // ── learning ──
    const scored = runs.filter((r) => r.score !== null);
    const avgScore =
      scored.length > 0
        ? Number((scored.reduce((a, r) => a + (r.score ?? 0), 0) / scored.length).toFixed(1))
        : 0;
    const passRate =
      scored.length > 0
        ? Number(
            (
              (scored.filter((r) => (r.score ?? 0) >= PASS_MARK).length / scored.length) *
              100
            ).toFixed(1),
          )
        : 0;
    const recentRuns = runs.slice(0, RECENT_RUNS).map(runDocFromRow);

    // ── flow (latest result per drawing) ──
    const latestByPid = new Map<
      string,
      { convergenceAchieved: boolean; iterations: number }
    >();
    for (const f of flowRows) {
      latestByPid.set(f.pidId, {
        convergenceAchieved: f.convergenceAchieved,
        iterations: f.iterations,
      });
    }
    const solvedPids = latestByPid.size;
    const convergedPids = [...latestByPid.values()].filter((f) => f.convergenceAchieved)
      .length;
    const avgIterations =
      solvedPids > 0
        ? Number(
            (
              [...latestByPid.values()].reduce((a, f) => a + f.iterations, 0) / solvedPids
            ).toFixed(1),
          )
        : 0;

    const dashboard: AnalyticsDashboard = {
      digitization: { totalPids, approved, inReview, uploaded, approvalRate },
      components: {
        total: components.length,
        verified: components.filter((c) => c.isVerified).length,
        avgConfidence:
          confidences.length > 0
            ? Number(
                (confidences.reduce((a, b) => a + b, 0) / confidences.length).toFixed(3),
              )
            : 0,
        byType,
      },
      learning: { totalRuns: runs.length, avgScore, passRate, recentRuns },
      flow: { solvedPids, convergedPids, avgIterations },
    };
    return NextResponse.json(dashboard);
  } catch (err) {
    return internalError(err);
  }
}
