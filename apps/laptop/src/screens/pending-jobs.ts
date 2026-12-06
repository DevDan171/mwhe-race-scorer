/** What the Phones step reads from a hub snapshot, including the Rust Tauri shape. */
export function jobsFromSnapshot(view: {
  pairRequests?: readonly {
    id: string;
    status: string;
    deviceName: string;
    checkId?: string;
  }[];
  discoveryRaces?: readonly {
    stations: readonly {
      checkId: string;
      checkName: string;
      role: "start" | "check" | "finish";
    }[];
  }[];
}) {
  return {
    pending: (view.pairRequests ?? []).filter((request) => request.status === "pending"),
    stations: (view.discoveryRaces ?? []).flatMap((race) => race.stations),
  };
}
