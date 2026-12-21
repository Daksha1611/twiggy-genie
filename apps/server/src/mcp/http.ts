/**
 * Streamable HTTP, stateless: every request is complete in itself, so no session is kept and any
 * instance can answer. The bearer token has been checked before this runs.
 */
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express, { Router } from 'express';
import { ctxOf } from '../auth/middleware.js';
import type { Services } from '../domain/services.js';
import { buildServer } from './server.js';

export function mcpRoutes(services: Services): Router {
  const router = Router();

  router.post('/', express.json({ limit: '64kb' }), async (req, res) => {
    const server = buildServer({ ctx: ctxOf(res), services });
    // Plain JSON answers: nothing is streamed, and proxies handle them without buffering.
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  // GET would open a stream for server messages and DELETE end a session; there are neither.
  router.all('/', (_req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed. Send requests with POST.' },
      id: null,
    });
  });

  return router;
}
