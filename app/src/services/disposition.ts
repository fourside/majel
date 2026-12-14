import {
  type Done,
  isRefusal,
  type Receipt,
  type Refusal,
  receiptValue,
  type Settled,
} from "../tools/receipt.ts";
import type { ToolCall } from "./llm.ts";

export type Denial =
  | { by: "gate"; reason: string }
  | { by: "verifier" }
  | { by: "capability" };

export type Attempt =
  | { kind: "executed"; call: ToolCall; receipt: Settled }
  | { kind: "refused"; call: ToolCall; receipt: Refusal };

export type Disposition =
  | Attempt
  | { kind: "repeated"; call: ToolCall; receipt: Done }
  | ({ kind: "denied"; call: ToolCall } & Denial);

export function attempt(call: ToolCall, receipt: Receipt): Attempt {
  return isRefusal(receipt)
    ? { kind: "refused", call, receipt }
    : { kind: "executed", call, receipt };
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
