import { createContext, useContext } from "react";

import type { AppUpdates } from "./use-app-updates";

export const UpdatesContext = createContext<AppUpdates | null>(null);

export function useAppUpdates(): AppUpdates {
  const value = useContext(UpdatesContext);
  if (!value) throw new Error("useAppUpdates must be used inside UpdatesProvider");
  return value;
}
