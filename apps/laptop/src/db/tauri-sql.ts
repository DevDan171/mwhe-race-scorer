import Database from "@tauri-apps/plugin-sql";

import {
  toNumberedPlaceholders,
  type SqlExecutor,
  type SqlParam,
  type SqlRow,
} from "./sql";

/**
 * Opens sqlite:mwhe-hub.db in the Tauri app data directory.
 * Each statement commits on its own. store.ts writes the race JSON first
 * and rebuilds the changelog table from that JSON if a save is interrupted.
 */
export async function openTauriExecutor(): Promise<SqlExecutor> {
  const db = await Database.load("sqlite:mwhe-hub.db");
  await db.execute("PRAGMA journal_mode = WAL");
  await db.execute("PRAGMA busy_timeout = 5000");
  let writeQueue: Promise<unknown> = Promise.resolve();
  let insideTransaction = false;

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    if (insideTransaction) return work();
    const next = writeQueue.then(work, work);
    writeQueue = next.catch(() => {});
    return next;
  }

  return {
    async exec(sql: string) {
      return enqueue(async () => {
        for (const statement of splitSql(sql)) {
          await db.execute(statement);
        }
      });
    },
    async run(sql: string, params: readonly SqlParam[] = []) {
      return enqueue(async () => {
        await db.execute(toNumberedPlaceholders(sql), [...params]);
      });
    },
    async all(sql: string, params: readonly SqlParam[] = []) {
      return db.select<SqlRow[]>(toNumberedPlaceholders(sql), [...params]);
    },
    async transaction<T>(work: () => Promise<T>): Promise<T> {
      return enqueue(async () => {
        insideTransaction = true;
        try {
          return await work();
        } finally {
          insideTransaction = false;
        }
      });
    },
  };
}

function splitSql(sql: string): string[] {
  return sql
    .split(/;\s*(?:\n|$)/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}
