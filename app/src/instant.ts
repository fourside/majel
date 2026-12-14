declare const instant: unique symbol;

export type Instant = string & { readonly [instant]: true };

export function parseInstant(value: unknown): Instant | null {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
    ? (value as Instant)
    : null;
}

export function instantAt(ms: number): Instant {
  return new Date(ms).toISOString() as Instant;
}

export function msOf(at: Instant): number {
  return Date.parse(at);
}
