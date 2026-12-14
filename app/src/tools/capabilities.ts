import { type Authorized, isAuthorized } from "../services/gate.ts";
import { type Mode, type ToolDefinition, toolsFor } from "./definitions.ts";
import type { Settled } from "./receipt.ts";

type Run = (a: Authorized) => Promise<Settled>;

let make: (mode: Mode, run: Run) => Capabilities;
let brand: (x: unknown) => boolean;

class Capabilities {
  readonly #mode: Mode;
  readonly #run: Run;
  private constructor(mode: Mode, run: Run) {
    this.#mode = mode;
    this.#run = run;
  }
  get mode(): Mode {
    return this.#mode;
  }
  get tools(): readonly ToolDefinition[] {
    return [...toolsFor(this.#mode)];
  }
  async run(a: Authorized): Promise<Settled> {
    if (!isAuthorized(a)) {
      return { kind: "failed", reason: "認可されていない操作は実行しません。" };
    }
    const { kind } = a.command;
    if (!toolsFor(this.#mode).some((t) => t.name === kind)) {
      return {
        kind: "failed",
        reason: `${kind} は今のモードでは使えないツールです。`,
      };
    }
    return this.#run(a);
  }
  static {
    make = (mode, run) => new Capabilities(mode, run);
    brand = (x) => typeof x === "object" && x !== null && #run in x;
  }
}

export type { Capabilities };

export function capabilities(mode: Mode, run: Run): Capabilities {
  return make(mode, run);
}

export function isCapabilities(x: unknown): x is Capabilities {
  return brand(x);
}
