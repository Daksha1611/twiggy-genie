/** What a tool is. Handlers only map input to a service call: the rules live in the services. */
import type { ToolName } from '@twiggy/shared';
import type { z } from 'zod';
import type { Services } from '../domain/services.js';
import type { Ctx } from '../domain/userData.js';

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: false;
}

export interface CallContext {
  ctx: Ctx;
  services: Services;
}

export interface Tool {
  name: ToolName;
  title: string;
  /** Written for the model that will call it: when to use it, and what to do next. */
  description: string;
  input: z.ZodType;
  output: z.ZodType;
  annotations: ToolAnnotations;
  run(call: CallContext, args: unknown): Promise<unknown>;
  /** Runs when the arguments do not fit, so a refusal the rules care about is still recorded. */
  onInvalid?(call: CallContext, args: Record<string, unknown>): Promise<void>;
}

export function defineTool<I extends z.ZodType, O extends z.ZodType>(
  tool: Omit<Tool, 'input' | 'output' | 'run'> & {
    input: I;
    output: O;
    run(call: CallContext, args: z.output<I>): Promise<z.input<O>>;
  },
): Tool {
  return tool as Tool;
}

/** Reads, and changes nothing. */
export const READS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
/** Changes the cart or makes a preview; nothing that cannot be redone. */
export const EDITS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
/** Spends money or stops an order. */
export const ACTS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};
