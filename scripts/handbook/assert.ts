export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function section(name: string) {
  return {
    pass(detail?: string) {
      console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ""}`);
    },
  };
}
