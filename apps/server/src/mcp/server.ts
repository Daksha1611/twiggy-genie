/**
 * The MCP server for one user: built for each request, bound to the caller the bearer token named.
 * The SDK's low-level server is used so that every failure, bad arguments included, carries a code
 * and a hint, and so that an unknown argument is refused instead of silently dropped.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool as ListedTool,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { INSTRUCTIONS } from './instructions.js';
import { takingNulls, withoutNulls } from './nulls.js';
import { failure, fromError, invalidArguments, success } from './result.js';
import type { CallContext, Tool } from './tool.js';
import { TOOLS } from './tools/index.js';

export const SERVER_INFO = { name: 'twiggy', title: 'Twiggy food ordering', version: '1.0.0' };

/** Draft 7 is what the SDK's own client validates with. */
const jsonSchema = (schema: z.ZodType, io: 'input' | 'output') =>
  z.toJSONSchema(schema, { io, target: 'draft-7' }) as ListedTool['inputSchema'];

const listed: ListedTool[] = TOOLS.map((tool) => ({
  name: tool.name,
  title: tool.title,
  description: tool.description,
  inputSchema: takingNulls(jsonSchema(tool.input, 'input')),
  outputSchema: jsonSchema(tool.output, 'output'),
  annotations: { title: tool.title, ...tool.annotations },
}));

const BAD_ARGUMENTS_HINT =
  'Send only the arguments in the input schema. Limits for an order go inside "constraints" of preview_order.';

async function call(tool: Tool, context: CallContext, raw: unknown): Promise<CallToolResult> {
  try {
    const parsed = tool.input.safeParse(withoutNulls(raw ?? {}));
    if (!parsed.success) {
      await tool.onInvalid?.(context, (raw ?? {}) as Record<string, unknown>);
      return invalidArguments(parsed.error, BAD_ARGUMENTS_HINT);
    }
    // Parsing the answer too: a field the output schema does not list can never leave.
    return success(tool.output.parse(await tool.run(context, parsed.data)));
  } catch (error) {
    return fromError(tool.name, error);
  }
}

export function buildServer(context: CallContext): Server {
  const server = new Server(SERVER_INFO, {
    capabilities: { tools: {} },
    instructions: INSTRUCTIONS,
  });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: listed }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    const tool = TOOLS.find((t) => t.name === params.name);
    return tool
      ? call(tool, context, params.arguments)
      : failure('UNKNOWN_TOOL', 'There is no such tool.', 'Call tools/list to see the tools.');
  });
  return server;
}
