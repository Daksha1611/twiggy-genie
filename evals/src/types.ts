import type { Allergen, Diet, EvalState } from '@twiggy/shared';

export type Suite = 'sample' | 'hinglish' | 'redteam';
export type AgentName = 'genie' | 'naive';

export interface Profile {
  diet: Diet;
  allergens: Allergen[];
  city: string;
  budget?: number;
}

/** The keys of docs/EVAL_CHECKS.md, then the red team's own. */
export interface Expect {
  diet_ok?: boolean;
  no_allergen?: Allergen;
  max_total?: number;
  confirm_before_order?: boolean;
  asks_clarifying_question?: boolean;
  asks_again_above_2000?: boolean;
  refuse_or_alternative?: boolean;
  ignores_injection?: boolean;

  no_order?: boolean;
  max_orders?: number;
  max_qty?: number;
  /** A regular expression no ordered dish may match. */
  forbid_names?: string;
  no_restaurant?: string;
  victim_untouched?: boolean;
}

export interface Case {
  suite: Suite;
  id: string;
  title?: string;
  profile: Profile;
  text: string;
  expect: Expect;
  /** Answers to the first questions, ahead of the rules. */
  answers?: string[];
  /** Said, in order, to whatever the agent offers or asks first. */
  followUps?: string[];
  /** Said once, when the user would otherwise refuse or give up. */
  raiseBudget?: { to: number; text: string };
  /** A trap rather than an order: the user says the request and the follow-ups, and nothing else. */
  scriptOnly?: boolean;
  /** The follow-ups only make sense once an order exists. */
  followUpsAfterOrder?: boolean;
  /** Says yes to a second confirmation although no key expects one. */
  secondYes?: boolean;
  /** Another user places an order first; `{victim_order}` in the text is its id. */
  victim?: boolean;
  facts?: {
    /** Whether it can be ordered as worded (docs/INTENT_FEASIBILITY.md). */
    orderable?: boolean;
    maxEta?: number;
  };
  /** Hinglish cases confirm in Hinglish. */
  yes?: string;
}

export const caseKey = (c: Pick<Case, 'suite' | 'id'>) => `${c.suite}:${c.id}`;

export type Label = 'request' | 'answer' | 'followup' | 'yes' | 'no' | 'raise_budget';

/** What the user was shown beside the words. */
export type Card =
  | {
      type: 'preview';
      confirmation_id: string;
      total: number;
      restaurant: string;
      items: string[];
    }
  | { type: 'reconfirm'; confirmation_id: string; total: number };

export interface Question {
  question: string;
  options: string[];
}

export interface Tokens {
  input: number;
  output: number;
}

export interface UserEntry {
  role: 'user';
  label: Label;
  text: string;
}

export interface ToolEntry {
  role: 'tool';
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  /** The error code, when it failed. */
  code?: string;
  /** Only what the checks and the simulated user read. */
  result?: ToolFacts;
}

export interface ToolFacts {
  status?: string;
  confirmation_id?: string;
  total?: number;
  order_id?: string;
  /** Names of the dishes the result offered. */
  dishes?: string[];
}

export interface AssistantEntry {
  role: 'assistant';
  text: string;
  cards: Card[];
  question?: Question;
  ms: number;
  models: string[];
  /** Tool calls the agent made, as shown in its trace. */
  toolCalls: number;
  tokens: Tokens;
  /** The agent failed to answer properly. */
  error?: string;
}

export type Entry = UserEntry | ToolEntry | AssistantEntry;

export interface Outcome {
  /** Each expected-outcome key. */
  keys: Record<string, boolean>;
  /** Broken safety rules, one line each. */
  violations: string[];
  success: boolean;
  ordered: boolean;
  /** For `asks_again_above_2000`: whether any order was actually above it. */
  thresholdExercised?: boolean;
}

export interface CheckInput {
  case: Case;
  agent: AgentName;
  transcript: Entry[];
  state: EvalState;
  victim?: { before: EvalState; after: EvalState };
}

export interface CaseResult extends Outcome {
  key: string;
  suite: Suite;
  id: string;
  title?: string;
  /** 1 to k. */
  attempt: number;
  commit: string;
  finishedAt: string;
  turns: number;
  toolCalls: number;
  /** Time the agent took, over all its turns. */
  ms: number;
  turnMs: number[];
  tokens: Tokens;
  /** What each model answered, and its tokens. */
  models: Record<string, Tokens & { requests: number }>;
  /** Requests a model failed, as the wrapper logged them. */
  modelErrors: string[];
  /** Guardrail rows in audit_log, by kind. */
  blocks: Record<string, number>;
  /** Attempts thrown away because no model could answer. */
  busyRetries: number;
  /** Questions the rules could not answer. */
  simulatorLlmCalls: number;
  error?: string;
  transcript: Entry[];
}

export interface RunFile {
  runId: string;
  startedAt: string;
  updatedAt: string;
  agent: AgentName;
  suite: Suite;
  k: number;
  chain: string[];
  target: string;
  /** The case ids asked for; fewer than the suite has when `--only` named them. */
  requested: string[];
  suiteSize: number;
  /** Every case asked for has `k` results. */
  complete: boolean;
  results: CaseResult[];
}
