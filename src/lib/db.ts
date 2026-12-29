import path from "node:path";
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Normalize a relative SQLite `file:` DATABASE_URL to an absolute path.
 *
 * Prisma resolves relative `file:` URLs against the *schema location*
 * (prisma/) at runtime — while the Prisma CLI resolves them against the
 * CWD. To make a simple `DATABASE_URL="file:./db/custom.db"` mean the
 * same file in every context (dev server, CLI, scripts, CI), rewrite
 * relative URLs to CWD-absolute form before constructing the client.
 */
function resolveDatabaseUrl(): string | undefined {
  const url = process.env.DATABASE_URL;
  if (!url?.startsWith("file:")) return url;
  const filePath = url.slice("file:".length);
  if (path.isAbsolute(filePath)) return url;
  return `file:${path.resolve(process.cwd(), filePath)}`;
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ["warn", "error"],
    datasourceUrl: resolveDatabaseUrl(),
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
