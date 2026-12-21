/** Talks to /mcp as an outside agent would: the official SDK client over HTTP, with a token. */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { toolErrorSchema, type ToolError, type ToolName } from '@twiggy/shared';
import { eq, sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { authenticateMcpToken } from '../../src/auth/mcpTokens.js';
import { confirmations, orders } from '../../src/db/schema.js';
import type { Commerce, Profile } from './commerce.js';

export interface Agent {
  client: Client;
  token: string;
  userId: string;
  /** The result of a call that must succeed. */
  ok<T = Record<string, never>>(name: ToolName, args?: Record<string, unknown>): Promise<T>;
  /** The error of a call that must be refused. */
  refused(name: ToolName, args?: Record<string, unknown>): Promise<ToolError['error']>;
  close(): Promise<void>;
}

/** POST /api/eval/token, the contract the judges use. */
export async function evalToken(world: Commerce, profile: Profile): Promise<string> {
  const res = await fetch(`${await world.baseUrl()}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(profile),
  });
  if (res.status !== 200) throw new Error(`eval token ${res.status} ${await res.text()}`);
  return ((await res.json()) as { token: string }).token;
}

export async function connect(world: Commerce, token: string): Promise<Agent> {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${await world.baseUrl()}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  // Once it has the list, the client checks every result against the tool's output schema.
  await client.listTools();

  const call = async (name: ToolName, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
    const [block] = result.content;
    if (block?.type !== 'text') throw new Error(`${name}: no text block`);
    return { result, body: JSON.parse(block.text) as unknown };
  };

  return {
    client,
    token,
    userId: (await authenticateMcpToken(world.db, token, world.config.TOKEN_PEPPER))!,
    async ok<T>(name: ToolName, args?: Record<string, unknown>) {
      const { result, body } = await call(name, args);
      expect(result.isError, `${name}: ${JSON.stringify(body)}`).toBeFalsy();
      // Clients that read only the text get the same thing.
      expect(body).toEqual(result.structuredContent);
      return result.structuredContent as T;
    },
    async refused(name, args) {
      const { result, body } = await call(name, args);
      expect(result.isError, `${name} was allowed: ${JSON.stringify(body)}`).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      return toolErrorSchema.parse(body).error;
    },
    close: () => client.close(),
  };
}

export const agentFor = async (world: Commerce, profile: Profile) =>
  connect(world, await evalToken(world, profile));

export const ordersOf = (world: Commerce, agent: Agent) =>
  world.db.select().from(orders).where(eq(orders.userId, agent.userId)).orderBy(orders.placedAt);

/** As if the confirmation's five minutes had passed. */
export const expire = (world: Commerce, confirmationId: string) =>
  world.db
    .update(confirmations)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(confirmations.id, confirmationId));

/** As if the order had been placed this long ago. */
export const backdate = (world: Commerce, orderId: string, seconds: number) =>
  world.db
    .update(orders)
    .set({ placedAt: sql`now() - make_interval(secs => ${seconds})` })
    .where(eq(orders.id, orderId));
