/**
 * Genie over HTTP, for the signed-in web app. Replies are an AI SDK UI message stream: text,
 * and the data parts described in `@twiggy/shared` (`GenieData`).
 */
import {
  chatConfirmSchema,
  chatHistorySchema,
  chatRequestSchema,
  chatUsualSchema,
} from '@twiggy/shared';
import { createUIMessageStream, pipeUIMessageStreamToResponse, type LanguageModel } from 'ai';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createChatStore, recordParts } from '../agent/chatStore.js';
import type { Conversation } from '../agent/conversations.js';
import {
  greeting,
  orderUsual,
  performAction,
  reportAction,
  runGenie,
  type Emit,
  type GenieEvent,
  type TurnResult,
} from '../agent/genie.js';
import { connectMcp, type McpSession } from '../agent/mcpBridge.js';
import type { GenieTokens } from '../auth/genieTokens.js';
import { ctxOf } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { sendError, statusOf } from '../http/errors.js';

const WINDOW_MS = 10 * 60_000;

/** Sends events as they happen, as UI message stream parts. */
function stream(res: Response, run: (emit: Emit) => Promise<void>): Promise<void> {
  return pipeUIMessageStreamToResponse({
    response: res,
    stream: createUIMessageStream({
      async execute({ writer }) {
        let parts = 0;
        let openText: string | undefined;
        const endText = () => {
          if (openText) writer.write({ type: 'text-end', id: openText });
          openText = undefined;
        };
        const emit: Emit = (event: GenieEvent) => {
          if (event.type === 'text') {
            if (!openText) {
              openText = `text-${++parts}`;
              writer.write({ type: 'text-start', id: openText });
            }
            writer.write({ type: 'text-delta', id: openText, delta: event.text });
            return;
          }
          endText();
          // One cart, one of each tool call: a later part with the same id replaces the earlier.
          const id =
            event.type === 'tool' ? event.data.id : event.type === 'cart' ? 'cart' : undefined;
          writer.write({ type: `data-${event.type}`, ...(id ? { id } : {}), data: event.data });
        };
        writer.write({ type: 'start' });
        try {
          await run(emit);
        } finally {
          endText();
        }
        writer.write({ type: 'finish' });
      },
      onError: (error) => {
        console.error('Chat stream failed:', (error as Error).name);
        return 'Something went wrong. Please try again.';
      },
    }),
  });
}

/** Which models answered a turn, and nothing of what was said. */
function logTurn(turn: TurnResult, ms: number) {
  const counts = new Map<string, number>();
  for (const name of turn.models) counts.set(name, (counts.get(name) ?? 0) + 1);
  const who = [...counts].map(([name, n]) => `${name} ×${n}`).join(', ') || 'no model';
  console.log(`Genie turn: answered by ${who}; ${turn.tools.length} tool calls, ${ms} ms`);
}

export function chatRoutes({
  db,
  config,
  model,
  tokens,
  signedIn,
}: {
  db: Db;
  config: Config;
  /** Null when no provider has a key. */
  model: LanguageModel | null;
  tokens: GenieTokens;
  signedIn: RequestHandler;
}): Router {
  const router = Router();
  const store = createChatStore(db);

  const limit = rateLimit({
    windowMs: WINDOW_MS,
    limit: config.GENIE_USER_RATE_LIMIT,
    keyGenerator: (_req, res) => ctxOf(res as Response).userId,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) =>
      sendError(res, 429, 'RATE_LIMITED', 'Too many messages. Try again in a few minutes.'),
  });

  /** Our own /mcp, on the loopback, as this user. */
  const session = (req: Request, res: Response): Promise<McpSession> =>
    connectMcp({
      url: `http://127.0.0.1:${req.socket.localPort}/mcp`,
      token: tokens.issue(ctxOf(res).userId),
    });

  interface Open {
    conversation: Conversation;
    mcp: McpSession;
    /**
     * Streams a turn and stores it: `said` is the user's side, `work` produces Genie's. The turn
     * is saved before the stream ends, so the next request finds it.
     */
    reply(said: string, work: (emit: Emit) => Promise<TurnResult>): Promise<void>;
  }

  /** Runs one turn at a time in a conversation, and closes its MCP session afterwards. */
  async function turn(
    req: Request,
    res: Response,
    conversationId: string,
    run: (open: Open) => Promise<void>,
  ): Promise<void> {
    const { userId } = ctxOf(res);
    const release = store.lock(userId, conversationId);
    if (!release) return sendError(res, 409, 'BUSY', 'Still answering your last message.');
    let mcp: McpSession | undefined;
    try {
      const { id, conversation } = await store.open(userId, conversationId);
      mcp = await session(req, res);
      await run({
        conversation,
        mcp,
        reply: (said, work) =>
          stream(res, async (emit) => {
            const record = recordParts();
            const before = conversation.turns.at(-1);
            const started = Date.now();
            try {
              logTurn(
                await work((event) => {
                  record.add(event);
                  emit(event);
                }),
                Date.now() - started,
              );
            } finally {
              const latest = conversation.turns.at(-1);
              await store
                .save(id, conversation, {
                  said,
                  parts: record.parts,
                  turn: latest === before ? undefined : latest,
                })
                .catch((error: unknown) => console.error('Chat not saved:', (error as Error).name));
            }
          }),
      });
    } finally {
      release();
      await mcp?.close();
    }
  }

  router.post('/chat', signedIn, limit, async (req, res) => {
    const { conversationId, message } = chatRequestSchema.parse(req.body);
    if (!model) {
      return sendError(res, 503, 'GENIE_UNAVAILABLE', 'Genie is not set up on this server.');
    }
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    await turn(req, res, conversationId, ({ conversation, mcp, reply }) =>
      reply(message, (emit) =>
        runGenie({ conversation, message, mcp, model, emit, signal: gone.signal }),
      ),
    );
  });

  /** The "Yes" button. No model is involved. */
  router.post('/chat/confirm', signedIn, async (req, res) => {
    const body = chatConfirmSchema.parse(req.body);
    await turn(req, res, body.conversationId ?? 'button', async ({ conversation, mcp, reply }) => {
      const events: GenieEvent[] = [];
      const action = body.confirmation_id
        ? ({ kind: 'order', confirmationId: body.confirmation_id } as const)
        : ({ kind: 'cancel', orderId: body.cancel_order_id! } as const);
      const outcome = await performAction(mcp, action, (event) => events.push(event));
      if (outcome.kind === 'refused') {
        const { code, message, hint, details } = outcome.error;
        return sendError(res, statusOf(code), code, message, { hint, details });
      }
      const said = action.kind === 'order' ? '(tapped Yes)' : '(tapped Cancel)';
      await reply(said, async (emit) => {
        events.forEach(emit);
        return reportAction(outcome, { conversation, mcp, said, emit });
      });
    });
  });

  router.get('/chat/greeting', signedIn, async (req, res) => {
    const mcp = await session(req, res);
    try {
      res.json(await greeting(mcp));
    } finally {
      await mcp.close();
    }
  });

  router.get('/chat/history', signedIn, async (req, res) => {
    const { conversationId } = chatHistorySchema.parse(req.query);
    res.json(await store.history(ctxOf(res).userId, conversationId));
  });

  /** The "your usual" chip. No model is involved. */
  router.post('/chat/usual', signedIn, limit, async (req, res) => {
    const { conversationId } = chatUsualSchema.parse(req.body);
    await turn(req, res, conversationId, ({ conversation, mcp, reply }) =>
      reply('My usual, please.', (emit) => orderUsual({ conversation, mcp, emit })),
    );
  });

  return router;
}
