/** `GET /api/stream`: server-sent events for the signed-in user only. */
import { Router, type RequestHandler } from 'express';
import { ctxOf } from '../auth/middleware.js';
import type { EventBus } from '../events/bus.js';

export const HEARTBEAT_MS = 15_000;

export function streamRoutes(bus: EventBus, signedIn: RequestHandler): Router {
  const router = Router();

  router.get('/stream', signedIn, (_req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      // Stops a proxy holding events back.
      'X-Accel-Buffering': 'no',
    });
    // An ended stream can linger while a slow reader drains it, and must not be written to.
    const write = (text: string) => {
      if (!res.writableEnded) res.write(text);
    };
    write(': connected\n\n');
    const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);
    const leave = bus.subscribe(ctxOf(res).userId, {
      send: (event) => write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`),
      close: () => {
        clearInterval(heartbeat);
        res.end();
      },
    });
    res.on('close', () => {
      clearInterval(heartbeat);
      leave();
    });
  });

  return router;
}
