import {
  type Done,
  receiptValue,
  type Refusal,
  type Settled,
} from "../tools/receipt.ts";
import type { ToolName } from "../tools/definitions.ts";
import { argsOf, type Command } from "./command.ts";
import type { ToolCall } from "./llm.ts";

export type Denial =
  | { by: "gate"; reason: string }
  | { by: "verifier" }
  | { by: "capability" };

export type Attempt =
  | { kind: "executed"; id?: string; command: Command; receipt: Settled }
  | { kind: "refused"; call: ToolCall; tool: ToolName; receipt: Refusal };

export type Disposition =
  | Attempt
  | { kind: "repeated"; id?: string; command: Command; receipt: Done }
  | ({ kind: "denied"; call: ToolCall } & Denial);

export function callOf(d: Disposition): ToolCall {
  return d.kind === "executed" || d.kind === "repeated"
    ? {
        ...(d.id !== undefined && { id: d.id }),
        name: d.command.kind,
        args: argsOf(d.command),
      }
    : d.call;
}

export function toolOf(a: Attempt): ToolName {
  return a.kind === "executed" ? a.command.kind : a.tool;
}

const UNAVAILABLE_TOOL_ERROR =
  "このツールは今は使えません。ツールを使わずに、ほかの質問にだけ答えてください。";

const VERIFIER_DENIED_ERROR =
  "依頼の内容と合っているか確かめられなかったので実行しませんでした。";

const MAX_RESULT_IN_HISTORY = 300;

function denialValue(denial: Denial): object {
  const error =
    denial.by === "gate"
      ? denial.reason
      : denial.by === "verifier"
        ? VERIFIER_DENIED_ERROR
        : UNAVAILABLE_TOOL_ERROR;
  return { error, retry: true };
}

export function toolResultValue(d: Disposition): object {
  return d.kind === "denied" ? denialValue(d) : receiptValue(d.receipt);
}

export function pastToolResultText(a: Attempt): string {
  return JSON.stringify(receiptValue(a.receipt)).slice(
    0,
    MAX_RESULT_IN_HISTORY,
  );
}
