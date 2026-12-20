import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { APP_VERSION } from "../app-version";

const repoRoot = resolve(import.meta.dirname, "../../../..");

function readText(relPath: string): string {
  return readFileSync(resolve(repoRoot, relPath), "utf8");
}

describe("app version parity", () => {
  it("keeps laptop, station, Tauri, Rust sync-server, and Android Gradle versions identical", () => {
    const laptopPkg = JSON.parse(readText("apps/laptop/package.json")) as {
      version: string;
    };
    const stationPkg = JSON.parse(readText("apps/station/package.json")) as {
      version: string;
    };
    const tauriConf = JSON.parse(readText("apps/laptop/src-tauri/tauri.conf.json")) as {
      version: string;
    };
    const stationVersionTs = /APP_VERSION = "([^"]+)"/.exec(
      readText("apps/station/src/version.ts"),
    )?.[1];
    const tauriCargo = /^version = "([^"]+)"/m.exec(
      readText("apps/laptop/src-tauri/Cargo.toml"),
    )?.[1];
    const syncCargo = /^version = "([^"]+)"/m.exec(
      readText("apps/laptop/sync-server/Cargo.toml"),
    )?.[1];
    const syncCmd = /Hub::new\("([^"]+)"\)/.exec(
      readText("apps/laptop/src-tauri/src/sync_cmd.rs"),
    )?.[1];
    const gradle = /project\.findProperty\("stationVersion"\)\s*\?:\s*"([^"]+)"/.exec(
      readText("apps/station/android/app/build.gradle"),
    )?.[1];

    expect(laptopPkg.version).toBe(APP_VERSION);
    expect(stationPkg.version).toBe(APP_VERSION);
    expect(tauriConf.version).toBe(APP_VERSION);
    expect(stationVersionTs).toBe(APP_VERSION);
    expect(tauriCargo).toBe(APP_VERSION);
    expect(syncCargo).toBe(APP_VERSION);
    expect(syncCmd).toBe(APP_VERSION);
    expect(gradle).toBe(APP_VERSION);
  });
});
