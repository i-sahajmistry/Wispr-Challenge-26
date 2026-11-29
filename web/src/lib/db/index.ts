import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import * as schema from "./schema";

/**
 * One database API, two drivers:
 * - DATABASE_URL set → Neon Postgres (the deployed demo; Vercel's disk is not persistent).
 * - otherwise        → PGlite, Postgres in WASM stored in web/.data/pglite (no install, no keys).
 * The first call migrates. A new database stays EMPTY: the app sends the owner to onboarding, and the
 * demo shop is opt-in (the "Try the demo shop" button, `npm run db:reset`, or DB_AUTO_SEED=true).
 */
export type DB = PgliteDatabase<typeof schema>;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** A database or an open transaction: services accept either so they can be composed. */
export type Executor = DB | Tx;

export { schema };

const MIGRATIONS = path.join(process.cwd(), "drizzle");

type Handle = { db: DB; driver: "neon" | "pglite"; close: () => Promise<void> };

const g = globalThis as unknown as { __kaamDb?: Promise<Handle> };

export function getDb(): Promise<DB> {
  return getHandle().then((h) => h.db);
}

export function getHandle(options: { autoSeed?: boolean } = {}): Promise<Handle> {
  g.__kaamDb ??= open(options.autoSeed ?? process.env.DB_AUTO_SEED === "true").catch((error) => {
    g.__kaamDb = undefined; // let the next request retry
    throw error;
  });
  return g.__kaamDb;
}

export async function closeDb(): Promise<void> {
  const handle = await g.__kaamDb?.catch(() => null);
  g.__kaamDb = undefined;
  await handle?.close();
}

async function open(autoSeed: boolean): Promise<Handle> {
  const url = process.env.DATABASE_URL?.trim();
  const handle = url ? await openNeon(url) : await openPglite();
  if (autoSeed) {
    const { seedIfEmpty } = await import("./seed");
    await seedIfEmpty(handle.db);
  }
  return handle;
}

async function openNeon(url: string): Promise<Handle> {
  const { Pool } = await import("@neondatabase/serverless");
  const { drizzle } = await import("drizzle-orm/neon-serverless");
  const { migrate } = await import("drizzle-orm/neon-serverless/migrator");
  const pool = new Pool({ connectionString: url });
  const db = drizzle({ client: pool, schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  // Same Postgres query API as PGlite; only the driver types differ.
  return { db: db as unknown as DB, driver: "neon", close: () => pool.end() };
}

export function pgliteDir(): string {
  if (process.env.PGLITE_DIR) return process.env.PGLITE_DIR;
  // Serverless hosts (Vercel) only allow writes under /tmp. Without DATABASE_URL the demo still
  // runs there, but each fresh instance starts from the seed and entries don't persist.
  if (process.env.VERCEL) return path.join(os.tmpdir(), "pglite");
  return path.join(process.cwd(), ".data", "pglite");
}

async function openPglite(): Promise<Handle> {
  const dir = pgliteDir();
  fs.mkdirSync(dir, { recursive: true });
  const releaseLock = takeLock(dir);
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const client = new PGlite(dir);
  await client.waitReady;
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return {
    db,
    driver: "pglite",
    close: async () => {
      await client.close();
      releaseLock();
    },
  };
}

/**
 * PGlite is single-process: the dev server and a script (e.g. db:reset) must not open the
 * same folder at once or the data can be corrupted. A pid lock file turns that into a clear error.
 */
function takeLock(dir: string): () => void {
  const lockFile = path.join(dir, "..", "pglite.lock");
  const mine = `${process.pid} ${startTime(process.pid) ?? ""}`.trim();
  try {
    const [pidText, started] = fs.readFileSync(lockFile, "utf8").trim().split(" ");
    const pid = Number(pidText);
    if (pid && pid !== process.pid && isAlive(pid) && (!started || startTime(pid) === started)) {
      throw new Error(
        `The local database is in use by another process (pid ${pid}), probably the dev server. ` +
          "Stop it first, or use the app's Reset demo data button.",
      );
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  fs.writeFileSync(lockFile, mine);
  const release = () => {
    try {
      if (fs.readFileSync(lockFile, "utf8") === mine) fs.unlinkSync(lockFile);
    } catch {}
  };
  process.once("exit", release);
  return release;
}

/**
 * When a process started, on Linux (field 22 of /proc/<pid>/stat), else null. Containers
 * hand out the same small pids on every start, so after an unclean stop the lock's pid can
 * belong to a different live process; a different start time shows the lock is stale.
 */
function startTime(pid: number): string | null {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
  } catch {
    return null;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
