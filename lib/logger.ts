/**
 * Lightweight logging and error reporting for AthleteVision.
 * Offline-first: logs stay on-device. Optional remote sink via NEXT_PUBLIC_ERROR_ENDPOINT.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEvent {
  level: LogLevel;
  message: string;
  time: string;
  context?: Record<string, unknown>;
  error?: { name: string; message: string; stack?: string };
}

type Sink = (event: LogEvent) => void;

const buffer: LogEvent[] = [];
const MAX_BUFFER = 200;
let sink: Sink | null = null;

function serializeError(error: unknown): LogEvent["error"] | undefined {
  if (!error) return undefined;
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { name: "Error", message: String(error) };
}

function emit(level: LogLevel, message: string, context?: Record<string, unknown>, error?: unknown) {
  const event: LogEvent = {
    level,
    message,
    time: new Date().toISOString(),
    context,
    error: serializeError(error),
  };
  buffer.push(event);
  if (buffer.length > MAX_BUFFER) buffer.shift();

  const line = `[AthleteVision:${level}] ${message}`;
  if (level === "error") console.error(line, context ?? "", error ?? "");
  else if (level === "warn") console.warn(line, context ?? "");
  else if (level === "debug") console.debug(line, context ?? "");
  else console.info(line, context ?? "");

  try {
    sink?.(event);
  } catch {
    // Sinks must not break the app.
  }

  const endpoint = typeof process !== "undefined" ? process.env.NEXT_PUBLIC_ERROR_ENDPOINT : undefined;
  if (endpoint && level === "error" && typeof fetch === "function") {
    void fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
      keepalive: true,
    }).catch(() => {
      /* offline or blocked by CSP — expected */
    });
  }
}

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) => emit("debug", message, context),
  info: (message: string, context?: Record<string, unknown>) => emit("info", message, context),
  warn: (message: string, context?: Record<string, unknown>) => emit("warn", message, context),
  error: (message: string, error?: unknown, context?: Record<string, unknown>) =>
    emit("error", message, context, error),
  /** Recent in-memory events (for diagnostics screens / bug reports). */
  recent: (): readonly LogEvent[] => buffer.slice(),
  /** Replace the optional sink (tests, native bridges, future Sentry adapter). */
  setSink: (next: Sink | null) => {
    sink = next;
  },
};

/** Report an unexpected failure with a stable message for error tracking. */
export function trackError(message: string, error?: unknown, context?: Record<string, unknown>) {
  logger.error(message, error, context);
}
