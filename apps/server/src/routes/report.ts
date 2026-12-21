/** The latest eval report, for the Evals page. Phase 8 writes the file. */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Router, type RequestHandler } from 'express';

/** In the repository, and beside the server in the Docker image. */
const PATHS = ['../../../../evals/results/REPORT.md', '../../evals/results/REPORT.md'].map((path) =>
  fileURLToPath(new URL(path, import.meta.url)),
);

export function reportRoutes(signedIn: RequestHandler): Router {
  const router = Router();
  router.get('/evals/report', signedIn, async (_req, res) => {
    for (const path of PATHS) {
      const report = await readFile(path, 'utf8').catch(() => null);
      if (report !== null) return void res.json({ report });
    }
    res.json({ report: null });
  });
  return router;
}
