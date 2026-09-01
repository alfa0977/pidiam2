import { db } from "@/lib/db";
import { internalError, notFound } from "@/lib/pidiam/http";
import { scenarioDocFromRow } from "@/lib/pidiam/repo";
import { buildScormPackage } from "@/lib/pidiam/scorm";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/scenarios/[id]/scorm — export the scenario as a zero-dependency
 * SCORM 1.2 package (stored ZIP: imsmanifest.xml + sco.html + DTD stub).
 * TS 5.9 BodyInit requires a Blob, not a raw Uint8Array.
 */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const row = await db.scenario.findUnique({ where: { id } });
    if (!row) return notFound(`scenario ${id} not found`);

    const doc = scenarioDocFromRow(row);
    const zip = buildScormPackage(doc, doc.quizzes);
    const blob = new Blob([zip], { type: "application/zip" });
    return new Response(blob, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="scenario-${id}-scorm.zip"`,
        "Content-Length": String(zip.byteLength),
      },
    });
  } catch (err) {
    return internalError(err);
  }
}
