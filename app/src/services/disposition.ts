import { type Done, type Receipt, receiptContent } from "../tools/receipt.ts";
import type { ToolCall } from "./llm.ts";

export type Denial =
  | { by: "gate"; reason: string }
  | { by: "verifier" }
  | { by: "capability" };

export type Ran = { kind: "ran"; call: ToolCall; receipt: Receipt };

export type Disposition =
  | Ran
  | { kind: "repeated"; call: ToolCall; receipt: Done }
  | ({ kind: "denied"; call: ToolCall } & Denial);

const UNAVAILABLE_TOOL_ERROR =
  "このツールは今は使えません。ツールを使わずに、ほかの質問にだけ答えてください。";

const VERIFIER_DENIED_ERROR =
  "依頼の内容と合っているか確かめられなかったので実行しませんでした。";

const MAX_RESULT_IN_HISTORY = 300;

function denialContent(denial: Denial): string {
  const error =
    denial.by === "gate"
      ? denial.reason
      : denial.by === "verifier"
        ? VERIFIER_DENIED_ERROR
        : UNAVAILABLE_TOOL_ERROR;
  return JSON.stringify({ error, retry: true });
}

export function toolResultContent(d: Disposition): string {
  return d.kind === "denied" ? denialContent(d) : receiptContent(d.receipt);
}

export function pastToolResultContent(ran: Ran): string {
  return receiptContent(ran.receipt).slice(0, MAX_RESULT_IN_HISTORY);
}
