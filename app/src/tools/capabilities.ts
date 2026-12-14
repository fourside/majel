import type { Authorized } from "../services/gate.ts";
import { type Mode, type ToolDefinition, toolsFor } from "./definitions.ts";
import type { Settled } from "./receipt.ts";

type Run = (a: Authorized) => Promise<Settled>;

let make: (mode: Mode, run: Run) => Capabilities;

class Capabilities {
  readonly mode: Mode;
  readonly tools: readonly ToolDefinition[];
  readonly #run: Run;
  private constructor(mode: Mode, run: Run) {
    this.mode = mode;
    this.tools = toolsFor(mode);
    this.#run = run;
  }
  async run(a: Authorized): Promise<Settled> {
    const { kind } = a.command;
    if (!this.tools.some((t) => t.name === kind)) {
      return {
        kind: "failed",
        reason: `${kind} は今のモードでは使えないツールです。`,
      };
    }
    return this.#run(a);
  }
  static {
    make = (mode, run) => new Capabilities(mode, run);
  }
}

export type { Capabilities };

export function capabilities(mode: Mode, run: Run): Capabilities {
  return make(mode, run);
}
