import { createContext, useContext } from "react";

import type { SyncApi } from "./provider";

export const SyncContext = createContext<SyncApi | null>(null);

export function useSync(): SyncApi {
  const api = useContext(SyncContext);
  if (!api) throw new Error("useSync must be used inside SyncProvider");
  return api;
}
