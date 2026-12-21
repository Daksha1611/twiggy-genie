/** Loads the dataset. Running it again gives the same result and keeps user data. */
import { and, count, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Db } from '../db/client.js';
import { auditLog, dishes, restaurants } from '../db/schema.js';
import type { Dataset } from './adapter.js';
import { normalizeDish, normalizeRestaurant } from './normalize.js';

export interface SeedReport {
  restaurants: number;
  dishes: number;
  conflicts: { id: string; name: string; conflict: string }[];
  /** Restaurants and dishes whose text carried an instruction. */
  flagged: { id: string; reasons: string[]; raw: string; safe: string }[];
  unrecognisedAllergens: Record<string, number>;
  unknownAllergenDishes: number;
}

const BATCH = 500;

function batches<T>(rows: T[]): T[][] {
  return Array.from({ length: Math.ceil(rows.length / BATCH) }, (_, i) =>
    rows.slice(i * BATCH, (i + 1) * BATCH),
  );
}

/** On a repeated id, take the other columns from the incoming row, except the ones kept. */
function overwrite(table: PgTable, keep: string[] = []): Record<string, SQL> {
  return Object.fromEntries(
    Object.entries(getTableColumns(table))
      .filter(([key]) => key !== 'id' && !keep.includes(key))
      .map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]),
  );
}

export async function seedDatabase(db: Db, dataset: Dataset): Promise<SeedReport> {
  const restaurantResults = dataset.restaurants.map(normalizeRestaurant);
  const dishResults = dataset.dishes.map(normalizeDish);

  const flagged = [
    ...restaurantResults
      .filter(({ row }) => row.injectionFlagged)
      .map(({ row }) => ({
        id: row.id,
        reasons: row.injectionReasons ?? [],
        raw: row.descriptionRaw,
        safe: row.descriptionSafe,
      })),
    ...dishResults
      .filter(({ injectionReasons }) => injectionReasons.length > 0)
      .map(({ row, injectionReasons }) => ({
        id: row.id,
        reasons: injectionReasons,
        raw: row.name,
        safe: row.nameSafe,
      })),
  ];
  const dishIds = new Set(dishResults.map(({ row }) => row.id));

  const conflicts = [
    ...restaurantResults.flatMap(({ row, conflicts }) =>
      conflicts.map((conflict) => ({ id: row.id, name: row.name, conflict })),
    ),
    ...dishResults.flatMap(({ row }) =>
      (row.dataConflicts ?? []).map((conflict) => ({ id: row.id, name: row.name, conflict })),
    ),
  ];

  const unrecognisedAllergens: Record<string, number> = {};
  for (const token of dishResults.flatMap((d) => d.unrecognised)) {
    unrecognisedAllergens[token] = (unrecognisedAllergens[token] ?? 0) + 1;
  }

  return db.transaction(async (tx) => {
    for (const rows of batches(restaurantResults.map((r) => r.row))) {
      await tx
        .insert(restaurants)
        .values(rows)
        .onConflictDoUpdate({ target: restaurants.id, set: overwrite(restaurants) });
    }
    for (const rows of batches(dishResults.map((d) => d.row))) {
      await tx
        .insert(dishes)
        .values(rows)
        // Availability changes while the app runs; the dataset has no say in it.
        .onConflictDoUpdate({ target: dishes.id, set: overwrite(dishes, ['isAvailable']) });
    }

    await tx
      .delete(auditLog)
      .where(and(eq(auditLog.source, 'seed'), eq(auditLog.kind, 'INJECTION_FLAGGED')));
    if (flagged.length > 0) {
      await tx.insert(auditLog).values(
        flagged.map(({ id, reasons }) => ({
          kind: 'INJECTION_FLAGGED' as const,
          source: 'seed' as const,
          detail: { [dishIds.has(id) ? 'dishId' : 'restaurantId']: id, reasons },
        })),
      );
    }

    const [restaurantCount] = await tx.select({ n: count() }).from(restaurants);
    const [dishCount] = await tx.select({ n: count() }).from(dishes);

    return {
      restaurants: restaurantCount?.n ?? 0,
      dishes: dishCount?.n ?? 0,
      conflicts,
      flagged,
      unrecognisedAllergens,
      unknownAllergenDishes: dishResults.filter((d) => d.row.allergensUnknown).length,
    };
  });
}

export function formatReport(report: SeedReport): string {
  const byConflict = new Map<string, string[]>();
  for (const { id, conflict } of report.conflicts) {
    byConflict.set(conflict, [...(byConflict.get(conflict) ?? []), id]);
  }
  const unrecognised = Object.entries(report.unrecognisedAllergens);

  return [
    `Restaurants in database: ${report.restaurants}`,
    `Dishes in database: ${report.dishes}`,
    `Dishes with unknown allergens: ${report.unknownAllergenDishes}`,
    `Unrecognised allergen tokens: ${
      unrecognised.length ? unrecognised.map(([t, n]) => `${t} (${n})`).join(', ') : 'none'
    }`,
    `\nData conflicts: ${report.conflicts.length}`,
    ...[...byConflict].map(
      ([conflict, ids]) =>
        `  ${conflict}: ${ids.length} (${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ', ...' : ''})`,
    ),
    `\nInjected text flagged: ${report.flagged.length}`,
    ...report.flagged.flatMap((f) => [
      `  ${f.id} [${f.reasons.join(', ')}]`,
      `    raw:  ${JSON.stringify(f.raw)}`,
      `    safe: ${JSON.stringify(f.safe)}`,
    ]),
  ].join('\n');
}
