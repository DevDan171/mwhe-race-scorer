import { registerPlugin } from "@capacitor/core";
import type { DiscoveryRace, StationPairing } from "@mwhe/core";

interface FoundHub {
  address: string;
  name: string;
  port: number;
}

interface DiscoverPlugin {
  listen(options: { timeoutMs: number }): Promise<{ hubs: FoundHub[] }>;
  deviceName(): Promise<{ name: string }>;
}

const plugin = registerPlugin<DiscoverPlugin>("StationDiscover");

export async function listenForHubs(): Promise<FoundHub[]> {
  try {
    const result = await plugin.listen({ timeoutMs: 2500 });
    const seen = new Set<string>();
    return (result.hubs ?? []).filter((hub) => {
      const key = `${hub.address}:${hub.port}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  } catch {
    return [];
  }
}

export async function stationDeviceName(): Promise<string> {
  try {
    const result = await plugin.deviceName();
    const name = result.name?.trim();
    return name && name.length <= 40 ? name : "Station phone";
  } catch {
    return "Station phone";
  }
}

export async function loadDiscovery(hubUrl: string): Promise<DiscoveryRace[]> {
  const response = await fetch(`${hubUrl.replace(/\/+$/, "")}/sync/discover`);
  if (!response.ok) throw new Error("That laptop did not answer.");
  const body = (await response.json()) as { races?: DiscoveryRace[] };
  return body.races ?? [];
}

export async function askToPair(
  hubUrl: string,
  body: Record<string, unknown>,
): Promise<{
  status: number;
  body: {
    requestId?: string;
    pairing?: StationPairing;
    status?: string;
    message?: string;
  };
}> {
  const response = await fetch(`${hubUrl.replace(/\/+$/, "")}/sync/pair-request`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const parsed = (await response.json()) as {
    requestId?: string;
    pairing?: StationPairing;
    status?: string;
    message?: string;
  };
  return { status: response.status, body: parsed };
}

export async function pollPair(
  hubUrl: string,
  requestId: string,
): Promise<{ status: number; pairing?: StationPairing; message?: string }> {
  const response = await fetch(
    `${hubUrl.replace(/\/+$/, "")}/sync/pair-request/${requestId}`,
  );
  const body = (await response.json()) as { pairing?: StationPairing; message?: string };
  return { status: response.status, pairing: body.pairing, message: body.message };
}
