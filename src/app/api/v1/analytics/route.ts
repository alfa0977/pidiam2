/**
 * Frontend compatibility alias: the api-client calls /api/v1/analytics
 * while the spec route is /analytics/dashboard. Same handler.
 */
export { GET } from "./dashboard/route";

export const dynamic = "force-dynamic";
