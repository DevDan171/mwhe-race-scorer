import { primaryRace, type Race, type RacePackage } from "../schemas/race-package.js";
import { startRowsForPhone } from "../scoring/start-order.js";
import { discoveryRaceSchema, type DiscoveryRace } from "./hub.js";

/** Stations a phone can pair to for one race. Finish is the last check, named Finish. */
export function discoveryForRace(pack: RacePackage, race: Race): DiscoveryRace {
  const checks = [...race.checks].sort((a, b) => a.order - b.order);
  const finish = checks.at(-1);
  return discoveryRaceSchema.parse({
    eventId: pack.event.id,
    eventName: pack.event.name,
    raceId: race.id,
    raceName: race.name,
    rowGapSeconds: race.rowGapSeconds,
    timeLimitMinutes: race.length.mode === "time" ? race.length.minutes : null,
    stations: [
      { checkId: "start", checkName: "Start", role: "start" },
      ...checks
        .filter((check) => check.id !== finish?.id)
        .map((check) => ({
          checkId: check.id,
          checkName: check.name,
          role: "check" as const,
        })),
      ...(finish
        ? [{ checkId: finish.id, checkName: "Finish", role: "finish" as const }]
        : []),
    ],
    startRows: startRowsForPhone(race, pack.registrations),
  });
}

/** Stations a phone can pair to across every race in the event. */
export function discoveriesFromPackage(pack: RacePackage): DiscoveryRace[] {
  return pack.races.map((race) => discoveryForRace(pack, race));
}

/** Stations a phone can pair to for the primary race. */
export function discoveryFromPackage(pack: RacePackage): DiscoveryRace {
  return discoveryForRace(pack, primaryRace(pack.races));
}
