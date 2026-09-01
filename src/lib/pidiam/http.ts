/**
 * Shared HTTP helpers for the PIDIAM API routes.
 * Error envelope: {error, detail?} with proper status codes; unexpected
 * failures map to 500 {error: "internal_error"}. R12: contracts are law.
 */
import { NextResponse } from "next/server";
import type { ApiError } from "./types";

/** 4xx/5xx JSON error response. */
export function jsonError(
  status: number,
  error: string,
  detail?: string,
): NextResponse<ApiError> {
  const body: ApiError = detail ? { error, detail } : { error };
  return NextResponse.json(body, { status });
}

/** Standard 404 envelope. */
export function notFound(detail: string): NextResponse<ApiError> {
  return jsonError(404, "not_found", detail);
}

/** Standard 500 envelope for unexpected failures. */
export function internalError(err: unknown): NextResponse<ApiError> {
  const detail = err instanceof Error ? err.message : String(err);
  return jsonError(500, "internal_error", detail);
}

/** Parse a JSON request body defensively (400 on malformed JSON). */
export async function readJsonBody(
  req: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse<ApiError> }> {
  try {
    return { ok: true, body: await req.json() };
  } catch {
    return {
      ok: false,
      response: jsonError(400, "bad_request", "request body is not valid JSON"),
    };
  }
}

/** Type guard: plain object (not array, not null). */
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
