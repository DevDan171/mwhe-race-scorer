import type {
  DiscoveryRace,
  Punch,
  RowStart,
  StartRowBrief,
  StartTime,
  StationPairing,
  StationRole,
  StationUpdateManifest,
} from "@mwhe/core";
import { discoveriesFromPackage } from "@mwhe/core";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { openLaptopBackend } from "../db/open";
import { messageOf } from "../message";
import { useAppVersion } from "../use-app-version";
import { useHub } from "../use-hub";
import { openSyncClient, type SyncClient } from "./client";
import { SyncContext } from "./use-sync";
import { storedOf, type SyncView } from "./host";
import { createSyncStore, type SyncStore } from "./store";

export interface SyncApi {
  view: SyncView | null;
  error: string | null;
  ready: boolean;
  createPairing: (input: {
    hubUrl: string;
    eventId: string;
    eventName: string;
    raceId: string;
    raceName: string;
    checkId: string;
    checkName: string;
    role?: StationRole;
    startRows?: StartRowBrief[];
  }) => Promise<StationPairing>;
  showPairing: (pairingId: string, hubUrl?: string) => Promise<StationPairing>;
  importPunchText: (text: string) => Promise<void>;
  rosterQr: (eventId: string, since: number) => Promise<string[]>;
  setClockWarnMs: (ms: number) => Promise<void>;
  setManualStart: (start: StartTime) => Promise<void>;
  setRowClock: (start: RowStart) => Promise<void>;
  setStationUpdate: (manifest: StationUpdateManifest, apkBase64: string) => Promise<void>;
  addPaperPunch: (punch: Punch) => Promise<void>;
  voidPunch: (uuid: string) => Promise<void>;
  unvoidPunch: (uuid: string) => Promise<void>;
  clearManualStart: (riderNumber: number) => Promise<void>;
  forgetStation: (pairingId: string) => Promise<void>;
  setDiscovery: (races: readonly DiscoveryRace[]) => Promise<void>;
  setPairingCode: (code: string, expiresAt: string) => Promise<void>;
  setAdminPin: (pin: string | null) => Promise<void>;
  approvePair: (
    requestId: string,
    assignment?: {
      checkId: string;
      checkName: string;
      role: "start" | "check" | "finish";
    },
  ) => Promise<void>;
  denyPair: (requestId: string) => Promise<void>;
  clearPractice: () => Promise<void>;
  endRace: (endedAt: string) => Promise<void>;
  reopenRace: () => Promise<void>;
}

export function SyncProvider({ children }: { children: ReactNode }) {
  const hub = useHub();
  const version = useAppVersion();
  const clientRef = useRef<SyncClient | null>(null);
  const storeRef = useRef<SyncStore | null>(null);
  const savedJson = useRef("");
  const viewJson = useRef("");
  const seqRef = useRef(0);
  const storeFailed = useRef(false);
  const rosterKey = useRef<string | null>(null);
  const [view, setView] = useState<SyncView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const remember = useCallback(async (next: SyncView, seq?: number) => {
    if (seq !== undefined && seq < seqRef.current) return;
    const nextViewJson = JSON.stringify(next);
    if (nextViewJson !== viewJson.current) {
      viewJson.current = nextViewJson;
      setView(next);
    }
    const store = storeRef.current;
    if (!store) return;
    try {
      const stored = storedOf(next);
      const json = JSON.stringify(stored);
      if (json !== savedJson.current) {
        await store.save(stored);
        savedJson.current = json;
      }
      if (storeFailed.current) {
        storeFailed.current = false;
        setError(null);
      }
    } catch (caught) {
      storeFailed.current = true;
      setError(messageOf(caught));
    }
  }, []);

  useEffect(() => {
    if (!hub.ready || !version) return;
    let cancelled = false;
    let timer = 0;
    void (async () => {
      try {
        const backend = await openLaptopBackend();
        const store = createSyncStore(backend.db);
        const stored = await store.load();
        const client = await openSyncClient();
        if (cancelled) return;
        storeRef.current = store;
        clientRef.current = client;
        const seeded = await client.seed({
          stored,
          rosterDeltas: hub.state?.rosterDeltas ?? [],
          hubVersion: version,
        });
        if (cancelled) return;
        await remember(seeded);
        rosterKey.current = rosterIdentity(
          hub.state?.race.event.id,
          hub.state?.rosterVersion,
        );
        timer = window.setInterval(() => {
          const seq = ++seqRef.current;
          void client
            .snapshot()
            .then((next) => remember(next, seq))
            .catch((caught) => setError(messageOf(caught)));
        }, 2000);
      } catch (caught) {
        if (!cancelled) setError(messageOf(caught));
      }
    })();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // Seed once when the database and the app version are ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hub.ready, version]);

  const eventId = hub.state?.race.event.id ?? "";
  const rosterVersion = hub.state?.rosterVersion ?? 0;
  useEffect(() => {
    const client = clientRef.current;
    const identity = rosterIdentity(eventId, rosterVersion);
    if (!client || !view) return;
    if (rosterKey.current === identity) return;
    rosterKey.current = identity;
    void client
      .setRoster(hub.state?.rosterDeltas ?? [])
      .then((next) => remember(next))
      .catch((caught) => setError(messageOf(caught)));
    // remember and hub.state are current when the version changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, rosterVersion, view]);

  const raceKey = hub.state
    ? JSON.stringify(discoveriesFromPackage(hub.state.race)) +
      hub.state.race.event.updatedAt +
      hub.state.race.races.map((race) => race.updatedAt).join(",")
    : "";
  const isReady = view !== null;
  useEffect(() => {
    const client = clientRef.current;
    if (!client || !hub.state || !isReady) return;
    const seq = ++seqRef.current;
    void client
      .setDiscovery(discoveriesFromPackage(hub.state.race))
      .then((next) => remember(next, seq))
      .catch((caught) => setError(messageOf(caught)));
    // Republish the row plan for all races whenever race setup changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raceKey, isReady]);

  const commit = useCallback(
    async (work: (client: SyncClient) => Promise<SyncView>): Promise<SyncView> => {
      const client = clientRef.current;
      if (!client) throw new Error("Stations are still opening.");
      const seq = ++seqRef.current;
      const next = await work(client);
      await remember(next, seq);
      return next;
    },
    [remember],
  );

  const api = useMemo<SyncApi>(
    () => ({
      view,
      error,
      ready: view !== null,
      async createPairing(input) {
        const client = clientRef.current;
        if (!client) throw new Error("Stations are still opening.");
        const seq = ++seqRef.current;
        const pair = await client.createPairing(input);
        await remember(pair.view, seq);
        return pair.payload;
      },
      async showPairing(pairingId, hubUrl) {
        const client = clientRef.current;
        if (!client) throw new Error("Stations are still opening.");
        const seq = ++seqRef.current;
        const shown = await client.showPairing(pairingId, hubUrl);
        await remember(shown.view, seq);
        return shown.payload;
      },
      async importPunchText(text) {
        await commit((client) => client.importPunchText(text));
      },
      rosterQr(eventIdForQr, since) {
        const client = clientRef.current;
        if (!client) return Promise.reject(new Error("Stations are still opening."));
        return client.rosterQr(eventIdForQr, since);
      },
      async setClockWarnMs(ms) {
        await commit((client) => client.setClockWarnMs(ms));
      },
      async setManualStart(start) {
        await commit((client) => client.setManualStart(start));
      },
      async setRowClock(start) {
        await commit((client) => client.setRowClock(start));
      },
      async setStationUpdate(manifest, apkBase64) {
        const client = clientRef.current;
        if (!client) return;
        await client.setStationUpdate(manifest, apkBase64);
      },
      async addPaperPunch(punch) {
        await commit((client) => client.addPaperPunch(punch));
      },
      async voidPunch(uuid) {
        await commit((client) => client.voidPunch(uuid));
      },
      async unvoidPunch(uuid) {
        await commit((client) => client.unvoidPunch(uuid));
      },
      async clearManualStart(riderNumber) {
        await commit((client) => client.clearManualStart(riderNumber));
      },
      async forgetStation(pairingId) {
        await commit((client) => client.forgetStation(pairingId));
      },
      async setDiscovery(races) {
        await commit((client) => client.setDiscovery(races));
      },
      async setPairingCode(code, expiresAt) {
        await commit((client) => client.setPairingCode(code, expiresAt));
      },
      async setAdminPin(pin) {
        await commit((client) => client.setAdminPin(pin));
      },
      async approvePair(requestId, assignment) {
        await commit((client) => client.approvePair(requestId, assignment));
      },
      async denyPair(requestId) {
        await commit((client) => client.denyPair(requestId));
      },
      async clearPractice() {
        await commit((client) => client.clearPractice());
      },
      async endRace(endedAt) {
        await commit((client) => client.endRace(endedAt));
      },
      async reopenRace() {
        await commit((client) => client.reopenRace());
      },
    }),
    [commit, error, remember, view],
  );

  return <SyncContext.Provider value={api}>{children}</SyncContext.Provider>;
}

function rosterIdentity(
  eventId: string | undefined,
  version: number | undefined,
): string {
  return `${eventId ?? ""}:${version ?? 0}`;
}
