/**
 * File storage for drawing originals and derived artifacts.
 * Root: <project>/db/storage/<pidId>/ (overridable via PIDIAM_STORAGE_ROOT).
 */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const STORAGE_ROOT =
  process.env.PIDIAM_STORAGE_ROOT ?? path.join(process.cwd(), "db", "storage");

/** Recursively ensure a directory exists. */
export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

/** Storage directory for one drawing. */
export function pidDir(id: string): string {
  return path.join(STORAGE_ROOT, id);
}

/**
 * Save a drawing's original file as `original.<ext>`.
 * @returns the absolute stored path
 */
export async function saveOriginal(
  id: string,
  ext: string,
  data: Uint8Array | string,
): Promise<string> {
  const dir = pidDir(id);
  await ensureDir(dir);
  const target = path.join(dir, `original.${ext}`);
  await writeFile(target, data);
  return target;
}

/**
 * Save an arbitrary per-drawing artifact (e.g. dexpi.xml).
 * @returns the absolute stored path
 */
export async function savePidFile(
  id: string,
  filename: string,
  data: Uint8Array | string,
): Promise<string> {
  const dir = pidDir(id);
  await ensureDir(dir);
  const target = path.join(dir, filename);
  await writeFile(target, data);
  return target;
}

/** Read a drawing's original file; null when absent. */
export async function readOriginal(
  id: string,
): Promise<{ data: Buffer; ext: string } | null> {
  try {
    const dir = pidDir(id);
    const entries = await readdir(dir);
    const match = entries.find(
      (e) => e.startsWith("original.") && e.length > "original.".length,
    );
    if (!match) return null;
    const ext = match.slice("original.".length);
    const data = await readFile(path.join(dir, match));
    return { data, ext };
  } catch {
    return null;
  }
}

/** Read a per-drawing artifact (e.g. page-1.png); null when absent. */
export async function readPidFile(
  id: string,
  filename: string,
): Promise<Buffer | null> {
  try {
    return await readFile(path.join(pidDir(id), path.basename(filename)));
  } catch {
    return null;
  }
}

/** Remove a drawing's whole storage directory (delete cascade). */
export async function removePidDir(id: string): Promise<void> {
  await rm(pidDir(id), { recursive: true, force: true });
}
