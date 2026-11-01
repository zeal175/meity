import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BackHandler } from "react-native";
import { routeKey, type AppData, type Route } from "./shared";
import { blankData, loadData, saveData } from "./storage";

interface AppApi {
  ready: boolean;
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
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<AppData>(blankData);
  const [stack, setStack] = useState<Route[]>([{ name: "role" }]);
  const writes = useRef(Promise.resolve());
  const stackRef = useRef(stack);
  stackRef.current = stack;

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (stackRef.current.length <= 1) return false;
      setStack((current) => current.slice(0, -1));
      return true;
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let alive = true;
    loadData().then((stored) => {
      if (!alive) return;
      setData(stored);
      setStack([stored.role ? { name: "home" } : { name: "role" }]);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const api = useMemo<AppApi>(() => {
    const route = stack[stack.length - 1] ?? { name: "home" };
    const persist = (next: AppData) => {
      writes.current = writes.current.then(() => saveData(next));
    };
    return {
      ready,
      data,
      route,
      push: (next) => setStack((current) => [...current, next]),
      replace: (next) => setStack((current) => [...current.slice(0, -1), next]),
      pop: () => setStack((current) => (current.length > 1 ? current.slice(0, -1) : current)),
      reset: (next) => setStack([next]),
      commit: (recipe) => {
        setData((current) => {
          const next = JSON.parse(JSON.stringify(current)) as AppData;
          recipe(next);
          persist(next);
          return next;
        });
      },
      replaceData: (next) => {
        persist(next);
        setData(next);
      },
    };
  }, [data, ready, stack]);

  return (
    <AppContext.Provider value={api}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppApi {
  const api = useContext(AppContext);
  if (!api) throw new Error("useApp must be used inside AppProvider");
  return api;
}

export function screenKey(route: Route): string {
  return routeKey(route);
}
