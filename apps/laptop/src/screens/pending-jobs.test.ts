import { describe, expect, it } from "vitest";

import { jobsFromSnapshot } from "./pending-jobs";

describe("Stations and the Tauri snapshot", () => {
  it("lists a waiting phone and the jobs the laptop can assign", () => {
    const snapshot = JSON.parse(`{
      "pairRequests": [{
        "id": "00000000-0000-4000-8000-0000000000aa",
        "status": "pending",
        "deviceName": "Pixel",
        "checkId": "assign",
        "role": "check"
      }],
      "discoveryRaces": [{
        "raceId": "race-1",
        "stations": [
          { "checkId": "start", "checkName": "Start", "role": "start" },
          { "checkId": "finish", "checkName": "Finish", "role": "finish" }
        ]
      }]
    }`);
    const jobs = jobsFromSnapshot(snapshot);
    expect(jobs.pending).toHaveLength(1);
    expect(jobs.pending[0]?.deviceName).toBe("Pixel");
    expect(jobs.stations.map((station) => station.role)).toEqual(["start", "finish"]);
  });
});
