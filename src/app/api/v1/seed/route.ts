/** POST /api/v1/seed — initialize demo data (idempotent). */

import { NextResponse } from "next/server";
import { seedDemoData } from "@/lib/pidiam/seed";

export async function POST() {
  try {
    const summary = await seedDemoData();
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
