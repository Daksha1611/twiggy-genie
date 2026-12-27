/** Shapes of the bonus features, shared by the server and the web app. */
import { z } from 'zod';

export const suggestionsSchema = z.object({
  headline: z.string(),
  suggestions: z.array(z.object({ label: z.string(), message: z.string() })).max(3),
});
export type SuggestionsView = z.infer<typeof suggestionsSchema>;
