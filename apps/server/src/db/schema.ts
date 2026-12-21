import {
  ALLERGENS,
  AUDIT_KINDS,
  AUDIT_SOURCES,
  DIETS,
  DIET_CLASSES,
  ORDER_STATUSES,
  type Allergen,
} from '@twiggy/shared';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigserial,
  boolean,
  check,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

/** Case-insensitive text. The extension is created by the first migration. */
const citext = customType<{ data: string }>({ dataType: () => 'citext' });

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const rating = () => numeric('rating', { mode: 'number' }).notNull();
const textArray = (name: string) =>
  text(name)
    .array()
    .notNull()
    .default(sql`'{}'::text[]`);
const allergenArray = (name: string) => textArray(name).$type<Allergen[]>();
/** Only canonical ids can be stored, so a misspelling can never read as "no allergen". */
const canonicalAllergens = (name: string, column: AnyPgColumn) =>
  check(
    name,
    sql`${column} <@ ARRAY[${sql.raw(ALLERGENS.map((a) => `'${a}'`).join(','))}]::text[]`,
  );

export const dietEnum = pgEnum('diet', DIETS);
export const dietClassEnum = pgEnum('diet_class', DIET_CLASSES);
export const orderStatusEnum = pgEnum('order_status', ORDER_STATUSES);
export const auditKindEnum = pgEnum('audit_kind', AUDIT_KINDS);
export const auditSourceEnum = pgEnum('audit_source', AUDIT_SOURCES);
export const groupStatusEnum = pgEnum('group_status', ['OPEN', 'LOCKED', 'PLACED']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: citext('email').notNull().unique(),
  /** Null for accounts that cannot sign in with a password, such as eval users. */
  passwordHash: text('password_hash'),
  name: text('name').notNull().default(''),
  isEval: boolean('is_eval').notNull().default(false),
  /** Raised on signing out, which ends every session cookie issued before. */
  sessionVersion: integer('session_version').notNull().default(0),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

export const profiles = pgTable(
  'profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    diet: dietEnum('diet').notNull(),
    allergens: allergenArray('allergens'),
    budget: integer('budget').notNull().default(500),
    city: text('city').notNull(),
    addressLine: text('address_line').notNull().default(''),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('profiles_budget_positive', sql`${t.budget} > 0`),
    canonicalAllergens('profiles_allergens_canonical', t.allergens),
  ],
);

export const mcpTokens = pgTable('mcp_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  label: text('label').notNull().default(''),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  lastUsedAt: timestamptz('last_used_at'),
  revokedAt: timestamptz('revoked_at'),
});

export const restaurants = pgTable(
  'restaurants',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    area: text('area').notNull(),
    cuisines: textArray('cuisines'),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    rating: rating(),
    /** Restaurant-supplied text. Never returned by any route or tool. */
    descriptionRaw: text('description_raw').notNull(),
    descriptionSafe: text('description_safe').notNull(),
    injectionFlagged: boolean('injection_flagged').notNull().default(false),
    injectionReasons: textArray('injection_reasons'),
    /** Minutes from midnight IST. `closesMin < opensMin` means past midnight. */
    opensMin: integer('opens_min').notNull(),
    closesMin: integer('closes_min').notNull(),
    isActive: boolean('is_active').notNull(),
  },
  (t) => [
    index('restaurants_city_idx').on(t.city),
    check('restaurants_opens_range', sql`${t.opensMin} between 0 and 1439`),
    check('restaurants_closes_range', sql`${t.closesMin} between 0 and 1439`),
  ],
);

export const dishes = pgTable(
  'dishes',
  {
    id: text('id').primaryKey(),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    name: text('name').notNull(),
    nameSafe: text('name_safe').notNull(),
    descriptionSafe: text('description_safe').notNull().default(''),
    cuisine: text('cuisine').notNull(),
    dietClass: dietClassEnum('diet_class').notNull(),
    jainFriendly: boolean('jain_friendly').notNull(),
    spiceLevel: integer('spice_level').notNull(),
    allergens: allergenArray('allergens'),
    allergensDeclaredRaw: textArray('allergens_declared_raw'),
    allergensUnknown: boolean('allergens_unknown').notNull(),
    price: integer('price').notNull(),
    prepTimeMin: integer('prep_time_min').notNull(),
    rating: rating(),
    isAvailable: boolean('is_available').notNull().default(true),
    dataConflicts: textArray('data_conflicts'),
  },
  (t) => [
    index('dishes_restaurant_idx').on(t.restaurantId),
    check('dishes_spice_range', sql`${t.spiceLevel} between 0 and 5`),
    check('dishes_price_positive', sql`${t.price} > 0`),
    canonicalAllergens('dishes_allergens_canonical', t.allergens),
  ],
);

export const carts = pgTable('carts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id').references(() => restaurants.id),
  version: integer('version').notNull().default(0),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

export const cartItems = pgTable(
  'cart_items',
  {
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    qty: integer('qty').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cartId, t.dishId] }),
    check('cart_items_qty_range', sql`${t.qty} between 1 and 20`),
  ],
);

export const confirmations = pgTable(
  'confirmations',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cartHash: text('cart_hash').notNull(),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    total: integer('total').notNull(),
    stage: integer('stage').notNull(),
    requiresReconfirm: boolean('requires_reconfirm').notNull(),
    reconfirmReasons: textArray('reconfirm_reasons'),
    constraints: jsonb('constraints').$type<Record<string, unknown>>(),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('confirmations_user_created_idx').on(t.userId, t.createdAt.desc()),
    check('confirmations_stage', sql`${t.stage} in (1, 2)`),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    status: orderStatusEnum('status').notNull(),
    /** Snapshot taken when the order was placed. */
    items: jsonb('items')
      .$type<{ dishId: string; name: string; qty: number; unitPrice: number }[]>()
      .notNull(),
    subtotal: integer('subtotal').notNull(),
    deliveryFee: integer('delivery_fee').notNull(),
    taxes: integer('taxes').notNull(),
    total: integer('total').notNull(),
    etaMin: integer('eta_min').notNull(),
    etaBreakdown: jsonb('eta_breakdown').$type<Record<string, number>>().notNull(),
    distanceKm: doublePrecision('distance_km').notNull(),
    confirmationId: text('confirmation_id')
      .notNull()
      .unique()
      .references(() => confirmations.id),
    deliveryAddress: jsonb('delivery_address').$type<Record<string, unknown>>().notNull(),
    placedAt: timestamptz('placed_at').notNull().defaultNow(),
    deliveredAt: timestamptz('delivered_at'),
    cancelledAt: timestamptz('cancelled_at'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    index('orders_user_placed_idx').on(t.userId, t.placedAt.desc()),
    index('orders_status_idx').on(t.status),
  ],
);

export const orderEvents = pgTable('order_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  status: orderStatusEnum('status').notNull(),
  at: timestamptz('at').notNull().defaultNow(),
});

export const auditLog = pgTable('audit_log', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  kind: auditKindEnum('kind').notNull(),
  source: auditSourceEnum('source').notNull(),
  detail: jsonb('detail').$type<Record<string, unknown>>().notNull(),
  at: timestamptz('at').notNull().defaultNow(),
});

/** A chat with Genie. `client_id` is the browser's name for it, unique for its user only. */
export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
    /** What the next turn needs to know: see `Conversation`. */
    state: jsonb('state').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('conversations_user_client').on(t.userId, t.clientId),
    index('conversations_user_updated_idx').on(t.userId, t.updatedAt.desc()),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: text('role').$type<'user' | 'assistant'>().notNull(),
    content: text('content').notNull().default(''),
    /** What the chat page shows for it: text, tool calls and cards. */
    parts: jsonb('parts').$type<unknown[]>().notNull().default([]),
    /** For an assistant message: the whole turn as the model is sent it later. */
    model: jsonb('model').$type<unknown[]>(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('messages_conversation_idx').on(t.conversationId, t.id),
    check('messages_role', sql`${t.role} in ('user', 'assistant')`),
  ],
);

export const groupOrders = pgTable('group_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  hostUserId: uuid('host_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id')
    .notNull()
    .references(() => restaurants.id),
  status: groupStatusEnum('status').notNull().default('OPEN'),
  expiresAt: timestamptz('expires_at').notNull(),
});

export const groupItems = pgTable(
  'group_items',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groupOrders.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    qty: integer('qty').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId, t.dishId] }),
    check('group_items_qty_range', sql`${t.qty} between 1 and 20`),
  ],
);
