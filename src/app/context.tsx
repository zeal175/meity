import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { loadData, saveData } from "../storage/store";
import type { AppData } from "../storage/model";
import { routeKey, type Route } from "./route";

interface AppApi {
  data: AppData;
  route: Route;
  push: (route: Route) => void;
  replace: (route: Route) => void;
  pop: () => void;
  reset: (route: Route) => void;
  commit: (recipe: (draft: AppData) => void) => void;
  replaceData: (next: AppData) => void;
}

const AppContext = createContext<AppApi | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData>(() => loadData());
  const [stack, setStack] = useState<Route[]>(() => [
    loadData().role ? { name: "home" } : { name: "role" },
  ]);

  const api = useMemo<AppApi>(() => {
    const route = stack[stack.length - 1] ?? { name: "home" };
    return {
      data,
      route,
      push: (next) => setStack((current) => [...current, next]),
      replace: (next) => setStack((current) => [...current.slice(0, -1), next]),
      pop: () => setStack((current) => (current.length > 1 ? current.slice(0, -1) : current)),
      reset: (next) => setStack([next]),
      commit: (recipe) => {
        setData((current) => {
          const next = structuredClone(current);
          recipe(next);
          saveData(next);
          return next;
        });
      },
      replaceData: (next) => {
        saveData(next);
        setData(next);
      },
    };
  }, [data, stack]);

  return (
    <AppContext.Provider value={api}>
      <div key={routeKey(api.route)}>{children}</div>
    </AppContext.Provider>
  );
}

export function useApp(): AppApi {
  const api = useContext(AppContext);
  if (!api) throw new Error("useApp must be used inside AppProvider");
  return api;
}
