"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { hapticSuccess } from "@/lib/haptics";

interface ToastApi {
  show: (message: string, opts?: { successHaptic?: boolean }) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const hideTimer = useRef<number | null>(null);
  const clearTimer = useRef<number | null>(null);

  const show = useCallback((next: string, opts?: { successHaptic?: boolean }) => {
    if (!next.trim()) return;
    if (opts?.successHaptic !== false) hapticSuccess();
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    if (clearTimer.current) window.clearTimeout(clearTimer.current);
    setMessage(next);
    setVisible(true);
    hideTimer.current = window.setTimeout(() => setVisible(false), 2600);
    clearTimer.current = window.setTimeout(() => setMessage(null), 3000);
  }, []);

  useEffect(
    () => () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      if (clearTimer.current) window.clearTimeout(clearTimer.current);
    },
    [],
  );

  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      {message ? (
        <div className={visible ? "app-toast is-in" : "app-toast"} role="status" aria-live="polite">
          {message}
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      show: () => undefined,
    };
  }
  return ctx;
}
