/**
 * Many agents send `null` for every field they do not use. On every tool, a null is a field left
 * out: in what the schema advertises, so that a provider checking arguments against it does not
 * refuse the call first, and in what the server reads.
 */

/** The arguments without their nulls, at any depth of objects. */
export function withoutNulls(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, v]) => (v === null ? [] : [[key, withoutNulls(v)]])),
  );
}

interface Schema {
  type?: string | string[];
  enum?: unknown[];
  description?: string;
  properties?: Record<string, Schema>;
  required?: string[];
}

function orNull(schema: Schema): object {
  if (typeof schema.type === 'string' && !schema.enum) {
    return { ...schema, type: [schema.type, 'null'] };
  }
  // A list of allowed values would have to hold null too, which some providers will not take.
  const { description, ...rest } = schema;
  return { ...(description ? { description } : {}), anyOf: [rest, { type: 'null' }] };
}

/** An input schema whose optional fields, at any depth of objects, also take null. */
export function takingNulls<T extends object>(schema: T): T {
  const { properties, required = [] } = schema as Schema;
  if (!properties) return schema;
  return {
    ...schema,
    properties: Object.fromEntries(
      Object.entries(properties).map(([name, field]) => {
        const inner = takingNulls(field);
        return [name, required.includes(name) ? inner : orNull(inner)];
      }),
    ),
  };
}
