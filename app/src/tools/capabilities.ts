import type { Authorized } from "../services/gate.ts";
import { type Mode, type ToolDefinition, toolsFor } from "./definitions.ts";
import type { Settled } from "./receipt.ts";

export interface Capabilities {
  readonly mode: Mode;
  readonly tools: readonly ToolDefinition[];
  run(a: Authorized): Promise<Settled>;
}

export function capabilities(
  mode: Mode,
  run: (a: Authorized) => Promise<Settled>,
): Capabilities {
  return { mode, tools: toolsFor(mode), run };
}
