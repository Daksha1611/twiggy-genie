/** `GET /api/chat/suggestions`: the chips an empty chat offers. */
import { suggestionsSchema, type City } from '@twiggy/shared';
import { Router, type RequestHandler } from 'express';
import { suggestions } from '../bonus/suggestions.js';
import type { Weather } from '../bonus/weather.js';
import { ctxOf } from '../auth/middleware.js';
import type { Services } from '../domain/services.js';

export function suggestionRoutes({
  services,
  weather,
  signedIn,
}: {
  services: Services;
  weather: Weather;
  signedIn: RequestHandler;
}) {
  const router = Router();
  router.get('/chat/suggestions', signedIn, async (_req, res) => {
    const ctx = ctxOf(res);
    const profile = await services.profile(ctx);
    // Profiles are only ever saved with a city we serve.
    const city = profile.city as City;
    const { budget } = profile;
    const view = await suggestions({
      catalog: services.catalog,
      ctx,
      city,
      budget,
      now: services.clock(),
      sky: await weather(city),
    });
    res.json(suggestionsSchema.parse(view));
  });
  return router;
}
