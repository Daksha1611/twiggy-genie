/**
 * Genie over HTTP, for the signed-in web app. Replies are an AI SDK UI message stream: text,
 * and the data parts described in `@twiggy/shared` (`GenieData`).
 */
import { chatConfirmSchema, chatRequestSchema, chatUsualSchema } from '@twiggy/shared';
import { createUIMessageStream, pipeUIMessageStreamToResponse, type LanguageModel } from 'ai';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createConversations, type Conversation } from '../agent/conversations.js';
import {
  greeting,
  orderUsual,
  performAction,
  reportAction,
  runGenie,
  type Emit,
  type GenieEvent,
} from '../agent/genie.js';
import { connectMcp, type McpSession } from '../agent/mcpBridge.js';
import type { GenieTokens } from '../auth/genieTokens.js';
import { ctxOf } from '../auth/middleware.js';
import type { Config } from '../config.js';
import { sendError, statusOf } from '../http/errors.js';

const WINDOW_MS = 10 * 60_000;

/** Sends events as they happen, as UI message stream parts. */
function stream(res: Response, run: (emit: Emit) => Promise<unknown>): Promise<void> {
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

export function chatRoutes({
  config,
  model,
  tokens,
  signedIn,
}: {
  config: Config;
  /** Null when no provider has a key. */
  model: LanguageModel | null;
  tokens: GenieTokens;
  signedIn: RequestHandler;
}): Router {
  const router = Router();
  const conversations = createConversations();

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

  /** Runs one turn at a time in a conversation, and closes its MCP session afterwards. */
  async function turn(
    req: Request,
    res: Response,
    conversationId: string,
    run: (conversation: Conversation, mcp: McpSession) => Promise<void>,
  ): Promise<void> {
    const conversation = conversations.get(ctxOf(res).userId, conversationId);
    if (conversation.busy) {
      return sendError(res, 409, 'BUSY', 'Still answering your last message.');
    }
    conversation.busy = true;
    let mcp: McpSession | undefined;
    try {
      mcp = await session(req, res);
      await run(conversation, mcp);
    } finally {
      conversation.busy = false;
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
    await turn(req, res, conversationId, (conversation, mcp) =>
      stream(res, (emit) =>
        runGenie({ conversation, message, mcp, model, emit, signal: gone.signal }),
      ),
    );
  });

  /** The "Yes" button. No model is involved. */
  router.post('/chat/confirm', signedIn, async (req, res) => {
    const body = chatConfirmSchema.parse(req.body);
    await turn(req, res, body.conversationId ?? 'button', async (conversation, mcp) => {
      const events: GenieEvent[] = [];
      const action = body.confirmation_id
        ? ({ kind: 'order', confirmationId: body.confirmation_id } as const)
        : ({ kind: 'cancel', orderId: body.cancel_order_id! } as const);
      const outcome = await performAction(mcp, action, (event) => events.push(event));
      if (outcome.kind === 'refused') {
        const { code, message, hint, details } = outcome.error;
        return sendError(res, statusOf(code), code, message, { hint, details });
      }
      await stream(res, async (emit) => {
        events.forEach(emit);
        const said = action.kind === 'order' ? '(tapped Yes)' : '(tapped Cancel)';
        await reportAction(outcome, { conversation, mcp, said, emit });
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

  /** The "your usual" chip. No model is involved. */
  router.post('/chat/usual', signedIn, limit, async (req, res) => {
    const { conversationId } = chatUsualSchema.parse(req.body);
    await turn(req, res, conversationId, (conversation, mcp) =>
      stream(res, (emit) => orderUsual({ conversation, mcp, emit })),
    );
  });

  return router;
}
