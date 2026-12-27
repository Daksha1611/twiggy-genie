/**
 * Genie's only way to the tools: the official MCP client against our own /mcp, the same door an
 * outside agent uses.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult, Tool as ListedTool } from '@modelcontextprotocol/sdk/types.js';
import type { ToolError, ToolName } from '@twiggy/shared';

/**
 * What the model may call, listed by name so that a new tool is not handed over by accident.
 * `place_order` and `cancel_order` are not here and never will be: they need the human's yes,
 * which code checks. `get_profile` is read by code and put in the prompt.
 */
export const GENIE_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'update_cart_item',
  'remove_from_cart',
  'clear_cart',
  'view_cart',
  'preview_order',
  'track_order',
  'get_order_history',
] as const satisfies readonly ToolName[];

export type McpResult =
  | { ok: true; data: Record<string, unknown>; duration_ms: number }
  | { ok: false; error: ToolError['error']; duration_ms: number };

export interface McpSession {
  /** Everything the server lists. Only `GENIE_TOOLS` of these reach the model. */
  tools: ListedTool[];
  /** What the server tells a client about using them. */
  instructions?: string;
  call(name: ToolName, args?: Record<string, unknown>): Promise<McpResult>;
  close(): Promise<void>;
}

export async function connectMcp({
  url,
  token,
}: {
  url: string;
  token: string;
}): Promise<McpSession> {
  const client = new Client({ name: 'twiggy-genie', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  // Once it has the list, the client checks every result against the tool's output schema.
  const { tools } = await client.listTools();

  return {
    tools,
    instructions: client.getInstructions(),
    async call(name, args = {}) {
      const started = performance.now();
      const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
      const duration_ms = Math.round(performance.now() - started);
      if (!result.isError) {
        return { ok: true, data: result.structuredContent ?? {}, duration_ms };
      }
      const [block] = result.content;
      const { error } = JSON.parse(block?.type === 'text' ? block.text : '{}') as ToolError;
      return { ok: false, error, duration_ms };
    },
    close: () => client.close(),
  };
}

/**
 * Models often send `null` or `""` for an argument they mean to leave out, which a strict schema
 * refuses.
 */
export function withoutBlanks(args: unknown): Record<string, unknown> {
  if (typeof args !== 'object' || args === null) return {};
  return Object.fromEntries(
    Object.entries(args).flatMap(([key, value]) => {
      if (value === null || value === undefined || value === '') return [];
      const nested = typeof value === 'object' && !Array.isArray(value);
      return [[key, nested ? withoutBlanks(value) : value]];
    }),
  );
}
