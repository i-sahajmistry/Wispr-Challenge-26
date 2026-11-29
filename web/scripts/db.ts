// Database commands for local development. Run from web/:
//   npm run db:reset   wipe and reseed three months of demo data, up to now
//   npm run db:reset -- --at 2026-11-30T11:30:00+05:30   ...up to a fixed time (pair it with DEMO_NOW)
//   npm run db:empty   wipe everything: the app opens at shop onboarding
//   npm run db:check   verify stock and balances reconcile, and print demo stats
// With DATABASE_URL set they act on that database (e.g. the Neon demo database) instead of PGlite.
// PGlite allows one process at a time: stop `npm run dev` first (the lock file enforces this).
import { closeDb, getHandle, pgliteDir } from "../src/lib/db";
import { runChecks, stats } from "../src/lib/db/check";
import { resetDatabase, seedIfEmpty, wipeDatabase } from "../src/lib/db/seed";

async function main() {
  const command = process.argv[2];
  const { db, driver } = await getHandle({ autoSeed: false });
  console.log(`Database: ${driver === "neon" ? "Neon (DATABASE_URL)" : `local PGlite (${pgliteDir()})`}`);

  if (command === "reset") {
    const started = Date.now();
    const flag = process.argv.indexOf("--at");
    const atText = flag > 0 ? process.argv[flag + 1] : process.env.DEMO_NOW;
    const at = atText ? new Date(atText) : undefined;
    if (at && Number.isNaN(at.getTime())) throw new Error(`Not a time: ${atText}. Use e.g. 2026-11-30T11:30:00+05:30`);
    if (at) console.log(`History ends at ${at.toISOString()}${process.env.DEMO_NOW ? "" : " (set DEMO_NOW to the same time when running the app)"}`);
    const result = await resetDatabase(db, at);
    console.log(`Seeded ${result.sales} bills (${result.saleItems} items), ${result.purchases} purchases, ${result.expenses} expenses, ${result.from} → ${result.to} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  } else if (command === "empty") {
    await wipeDatabase(db);
    console.log("Database emptied. Start the app and it opens at shop setup.");
  } else if (command === "seed") {
    console.log((await seedIfEmpty(db)) ? "Seeded an empty database." : "Database already has data; nothing to do (use db:reset to start over).");
  }

  if (command === "check" || command === "reset") {
    const results = await runChecks(db);
    for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}${r.ok ? "" : ` (${r.failures} failing, e.g. ${JSON.stringify(r.sample)})`}`);
    const s = await stats(db);
    console.log("\nDemo data at a glance:");
    for (const [name, rows] of Object.entries(s)) {
      console.log(`\n${name}`);
      console.table(rows);
    }
    if (results.some((r) => !r.ok)) process.exitCode = 1;
  }

  if (!["reset", "seed", "check", "empty"].includes(command)) {
    console.error("Usage: tsx scripts/db.ts <reset|seed|empty|check>");
    process.exitCode = 2;
  }
  await closeDb();
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await closeDb().catch(() => {});
  process.exit(1);
});
