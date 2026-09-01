/**
 * Frontend compatibility alias: the api-client calls
 * /api/v1/pids/[id]/validation while the spec route is /validate.
 * Same handler, no duplication.
 */
export { GET } from "../validate/route";

export const dynamic = "force-dynamic";
