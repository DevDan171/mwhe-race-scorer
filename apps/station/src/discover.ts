import { registerPlugin } from "@capacitor/core";
import { SYNC_PORT, type DiscoveryRace, type StationPairing } from "@mwhe/core";

export const DEFAULT_HUB_IP = "192.168.8.100";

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

/**
 * Turns a typed IP or host into a full http://host:port URL.
 * Bare IPs like "192.168.8.100" default to port 8788.
 */
export function normalizeHubUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (!parsed.port) {
      parsed.port = String(SYNC_PORT);
    }
    return parsed.origin;
  } catch {
    return trimmed;
  }
}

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

async function fetchJsonWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = 8_000,
): Promise<{ status: number; ok: boolean; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, { ...init, signal: controller.signal });
    text = await response.text();
  } catch {
    throw new Error("Could not reach the laptop. Check the Wi-Fi and IP address.");
  } finally {
    clearTimeout(timer);
  }
  let body: unknown = {};
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error("The laptop sent an unexpected reply.");
    }
  }
  return { status: response.status, ok: response.ok, body };
}

export async function loadDiscovery(hubUrl: string): Promise<DiscoveryRace[]> {
  const base = normalizeHubUrl(hubUrl);
  const result = await fetchJsonWithTimeout(`${base}/sync/discover`);
  if (!result.ok) throw new Error("That laptop did not answer.");
  const body = result.body as { races?: DiscoveryRace[] };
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
  const base = normalizeHubUrl(hubUrl);
  const result = await fetchJsonWithTimeout(`${base}/sync/pair-request`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    status: result.status,
    body: (result.body ?? {}) as {
      requestId?: string;
      pairing?: StationPairing;
      status?: string;
      message?: string;
    },
  };
}

export async function pollPair(
  hubUrl: string,
  requestId: string,
): Promise<{ status: number; pairing?: StationPairing; message?: string }> {
  const base = normalizeHubUrl(hubUrl);
  const result = await fetchJsonWithTimeout(`${base}/sync/pair-request/${requestId}`);
  const body = (result.body ?? {}) as { pairing?: StationPairing; message?: string };
  return { status: result.status, pairing: body.pairing, message: body.message };
}
