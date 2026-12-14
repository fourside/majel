import type { ReadDomain } from "../tools/definitions.ts";
import type { Disposition } from "./disposition.ts";
import type { ToolChoice } from "./llm.ts";
import type { Plan, Scope } from "./plan.ts";

export type ModelPlan = Extract<
  Plan,
  { kind: "chat" | "answer" | "act" | "unrouted" }
>;

export interface RoundState {
  scope: Scope["kind"];
  choice: ToolChoice;
  requiredRounds: number;
  unavailableBefore: boolean;
  deniedBefore: boolean;
}

export type RoundStep = { next: RoundState } | { giveUp: true };

const MAX_REQUIRED_ROUNDS = 2;

export function mustReadOf(plan: ModelPlan): ReadonlySet<ReadDomain> {
  return plan.kind === "answer" || plan.kind === "act"
    ? plan.mustRead
    : new Set();
}

export function firstRound(plan: ModelPlan): RoundState {
  return {
    scope: plan.kind === "unrouted" ? plan.scope.kind : plan.kind,
    choice:
      plan.kind === "chat"
        ? "none"
        : mustReadOf(plan).size > 0
          ? "required"
          : "auto",
    requiredRounds: 0,
    unavailableBefore: false,
    deniedBefore: false,
  };
}

export function isRejected(d: Disposition): boolean {
  return d.kind === "denied" || d.kind === "refused";
}

function isUnavailable(d: Disposition): boolean {
  return d.kind === "denied" && d.by === "capability";
}

export function step(
  state: RoundState,
  round: readonly Disposition[],
  unreadAsked: boolean,
): RoundStep {
  const choice = state.choice === "required" ? "auto" : state.choice;
  if (round.every(isUnavailable))
    return {
      next: {
        ...state,
        choice: state.unavailableBefore ? "none" : choice,
        unavailableBefore: true,
      },
    };
  if (round.every(isRejected)) {
    const answerOnly = state.scope === "chat" || state.scope === "answer";
    if (state.deniedBefore || state.scope === "chat")
      return answerOnly
        ? { next: { ...state, choice: "none", deniedBefore: true } }
        : { giveUp: true };
    return { next: { ...state, choice, deniedBefore: true } };
  }
  if (state.requiredRounds < MAX_REQUIRED_ROUNDS && unreadAsked)
    return {
      next: {
        ...state,
        choice: "required",
        requiredRounds: state.requiredRounds + 1,
      },
    };
  return { next: { ...state, choice } };
}
