import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { LanguageModel } from 'ai';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { createLlm } from './agent/llm.js';
import { createWeather, type Weather } from './bonus/weather.js';
import { createGenieTokens } from './auth/genieTokens.js';
import { requireMcpToken, requireSession, requireTrustedOrigin } from './auth/middleware.js';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { createServices, type Services } from './domain/services.js';
import { errorHandler, sendError } from './http/errors.js';
import { mcpRoutes } from './mcp/http.js';
import { authRoutes } from './routes/auth.js';
import { chatRoutes } from './routes/chat.js';
import { commerceRoutes } from './routes/commerce.js';
import { evalRoutes } from './routes/eval.js';
import { groupRoutes } from './routes/group.js';
import { reportRoutes } from './routes/report.js';
import { profileRoutes } from './routes/profile.js';
import { streamRoutes } from './routes/stream.js';
import { suggestionRoutes } from './routes/suggestions.js';
import { tokenRoutes } from './routes/tokens.js';

/** The built web app: copied beside the server by the Dockerfile, or where Vite leaves it. */
const webDir = ['../public', '../../web/dist']
  .map((path) => fileURLToPath(new URL(path, import.meta.url)))
  .find((path) => existsSync(`${path}/index.html`));

/** Requests allowed per address. */
export const RATE_LIMITS = {
  auth: { windowMs: 15 * 60_000, limit: 30 },
  eval: { windowMs: 60_000, limit: 60 },
};

function limited({ windowMs, limit }: (typeof RATE_LIMITS)['auth']) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) =>
      sendError(res, 429, 'RATE_LIMITED', 'Too many requests. Try again shortly.'),
  });
}

export function createApp({
  db,
  config,
  services = createServices({ db, config }),
  model = createLlm(config),
  weather = createWeather(),
}: {
  db: Db;
  config: Config;
  services?: Services;
  /** Genie's model; null turns Genie off. */
  model?: LanguageModel | null;
  weather?: Weather;
}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY_HOPS);
  // Upgrading to HTTPS would break a page served over plain HTTP, as it is on a developer's machine.
  const upgrade = config.NODE_ENV === 'production' ? [] : null;
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: upgrade } } }));
  // Browsers from other origins get no CORS headers unless listed. Other clients send no Origin.
  app.use(cors({ origin: config.CORS_ORIGINS, credentials: true }));

  // Touches no database, so a keep-alive ping does not wake a suspended one.
  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok', ready: services.catalog.isLoaded() });
  });

  // Bearer token first, then, as the MCP spec requires, no browser from an unlisted origin.
  const genieTokens = createGenieTokens();
  app.use(
    '/mcp',
    requireMcpToken(db, config, genieTokens),
    requireTrustedOrigin(config),
    mcpRoutes(services),
  );

  const api = express.Router();
  // Limits come first, so a flood is turned away before any body is read.
  api.use('/auth', limited(RATE_LIMITS.auth));
  api.use('/eval', limited(RATE_LIMITS.eval));
  api.use(express.json({ limit: '10kb' }), cookieParser());

  // Ahead of the origin check: it uses no cookie, so there is nothing to borrow.
  if (config.ENABLE_EVAL_TOKEN) api.use('/eval', evalRoutes(db, config));
  // Everything below acts on the session cookie.
  api.use(requireTrustedOrigin(config));

  const signedIn = requireSession(db, config);
  api.use('/auth', authRoutes(db, config, services.bus));
  api.use(profileRoutes(db, signedIn));
  api.use('/mcp-tokens', tokenRoutes(db, config, signedIn));
  api.use(commerceRoutes(services, signedIn));
  api.use(groupRoutes(services, signedIn));
  api.use(reportRoutes(signedIn));
  api.use(streamRoutes(services.bus, signedIn));
  api.use(suggestionRoutes({ services, weather, signedIn }));
  api.use(chatRoutes({ db, config, model, tokens: genieTokens, signedIn }));
  api.use((_req, res) => sendError(res, 404, 'NOT_FOUND', 'There is no such route.'));
  app.use('/api', api);

  if (webDir) {
    app.use(express.static(webDir));
    // Any other page address belongs to the web app's own router.
    app.use((req, res, next) => {
      const page = req.method === 'GET' && req.accepts(['json', 'html']) === 'html';
      if (!page || /^\/(api|mcp|healthz)(\/|$)/.test(req.path)) return next();
      res.sendFile('index.html', { root: webDir });
    });
  }

  app.use(errorHandler);
  return app;
}
