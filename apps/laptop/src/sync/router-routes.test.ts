import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * The TypeScript hub and the Windows axum router have to expose the same
 * phone routes. A path handled in hub.ts but missing from http.rs is a 404
 * on the packaged app.
 */
describe("sync router routes", () => {
  it("registers every path the TypeScript hub handles", () => {
    const hub = readFileSync(
      new URL("../../../../packages/core/src/sync/hub.ts", import.meta.url),
      "utf8",
    );
    const router = readFileSync(
      new URL("../../sync-server/src/http.rs", import.meta.url),
      "utf8",
    );
    const exact = [...hub.matchAll(/path === "(\/[^"]+)"/g)].map((match) => match[1]);
    const prefixes = [...hub.matchAll(/path\.startsWith\("(\/[^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(exact.length).toBeGreaterThan(0);
    for (const path of exact) {
      expect(router, path).toContain(`.route("${path}"`);
    }
    for (const prefix of prefixes) {
      const registered =
        router.includes(`.route("${prefix}{id}"`) ||
        router.includes(`.route("${prefix}:`);
      expect(registered, prefix).toBe(true);
    }
  });
});
