/**
 * Shared input validation for server actions.
 *
 * Two things live here because getting either wrong is expensive:
 *
 * 1. **Money parsing.** Amounts are integers in minor units (pence) — never
 *    floats. One parser means one rounding rule, so "12.50" can't become 1250
 *    in one form and 1249 in another.
 * 2. **The parse-or-throw dance.** Every action validated its input with the
 *    same six lines, and six lines repeated fifteen times is six lines nobody
 *    reads. `parse` is those lines, once.
 */
import { z } from 'zod';
import { YMD_PATTERN } from './date';

/**
 * Validate `input`, or throw the first message zod produced.
 *
 * Server actions throw on bad input rather than returning an error, which
 * Next.js surfaces to the error boundary. The message is written for the user,
 * so schemas here carry human wording rather than zod's defaults.
 */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error(result.error.issues[0]?.message ?? 'Invalid input');
  }
  return result.data;
}

/**
 * Validate a JSON string posted as a single hidden form field.
 *
 * The multi-row editors (categories, paycheck buckets, bucket accounts) submit
 * their whole state as one `payload` field rather than dozens of named inputs.
 */
export function parseJsonPayload<T extends z.ZodType>(
  schema: T,
  raw: FormDataEntryValue | null,
): z.infer<T> {
  if (typeof raw !== 'string') throw new Error('Missing payload');
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('Invalid payload');
  }
  return parse(schema, json);
}

const POSITIVE_AMOUNT = /^\d+(\.\d{1,2})?$/;
const SIGNED_AMOUNT = /^-?\d+(\.\d{1,2})?$/;

/**
 * A typed money amount ("12.50") as minor units (1250).
 *
 * @param example shown in the error, so the message names a number in the
 * shape the field actually wants rather than a generic "invalid".
 */
export function money(example: string) {
  return z
    .string()
    .trim()
    .regex(POSITIVE_AMOUNT, `Enter a number like ${example}`)
    .transform((s) => Math.round(parseFloat(s) * 100))
    .refine((n) => n > 0, 'Must be greater than zero');
}

/**
 * Money that may be negative or zero — an account balance, which can be
 * overdrawn, or a credit card's amount owed.
 */
export function signedMoney(example: string) {
  return z
    .string()
    .trim()
    .regex(SIGNED_AMOUNT, `Enter a number like ${example}`)
    .transform((s) => Math.round(parseFloat(s) * 100));
}

/** A stored calendar date, `YYYY-MM-DD`. */
export const ymd = () => z.string().regex(YMD_PATTERN, 'Invalid date');

/** An id. Always validated before it reaches a query. */
export const uuid = (message?: string) =>
  message ? z.string().uuid(message) : z.string().uuid();
