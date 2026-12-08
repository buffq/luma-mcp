/**
 * Strict Zod validation for every Luma event record returned by the SDK, CLI, or MCP server.
 */

import { z } from 'zod';

import { isCleanBusinessEmail } from '../utils/normalizers.js';

const nonEmptyString = z
  .string()
  .trim()
  .min(1, 'must be a non-empty string');

const nullableString = z.string().nullable();

const nullableUrl = z
  .string()
  .url('must be a valid absolute URL')
  .nullable();

const nullableIsoTimestamp = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/, 'must be a UTC ISO-8601 timestamp')
  .nullable();

const nonNegativeNumber = z.number().nonnegative().nullable();

const nonNegativeInteger = z.number().int().nonnegative().nullable();

/** Lowercase, RFC-shaped and free of asset / telemetry / placeholder noise. */
const cleanBusinessEmail = z
  .string()
  .refine((v) => v === v.trim() && v === v.toLowerCase(), 'must be trimmed and lowercase')
  .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v), 'must be a valid email address')
  .refine((v) => isCleanBusinessEmail(v), 'must be a clean business email (no assets, telemetry or placeholders)');

export const LUMA_LOCATION_TYPES = ['offline', 'online'];
export const LUMA_ADDRESS_VISIBILITIES = ['public', 'guests-only'];

export const LumaHostSchema = z
  .object({
    apiId: nullableString,
    name: nullableString,
    username: nullableString,
    bio: nullableString,
    website: nullableUrl,
    linkedinUrl: nullableUrl,
    twitterUrl: nullableUrl,
    instagramUrl: nullableUrl,
    youtubeUrl: nullableUrl,
    tiktokUrl: nullableUrl
  })
  .strict();

export const LumaRecordSchema = z
  .object({
    eventId: nonEmptyString,
    eventSlug: nonEmptyString,
    eventUrl: nonEmptyString.url('must be a valid absolute URL'),
    title: nonEmptyString,
    description: nullableString,
    startAtIso: nullableIsoTimestamp,
    endAtIso: nullableIsoTimestamp,
    timezone: nullableString,
    locationType: z.enum(LUMA_LOCATION_TYPES),
    city: nullableString,
    region: nullableString,
    country: nullableString,
    countryCode: z
      .string()
      .regex(/^[A-Z]{2}$/, 'must be a 2-letter ISO country code')
      .nullable(),
    venueAddress: nullableString,
    addressVisibility: z.enum(LUMA_ADDRESS_VISIBILITIES).nullable(),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    isFree: z.boolean().nullable(),
    minTicketPrice: nonNegativeNumber,
    maxTicketPrice: nonNegativeNumber,
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/, 'must be a 3-letter ISO currency code')
      .nullable(),
    isSoldOut: z.boolean(),
    requireApproval: z.boolean(),
    registeredGuestsCount: nonNegativeInteger,
    categories: z.array(nonEmptyString),
    organizerName: nullableString,
    organizerSlug: nullableString,
    organizerUrl: nullableUrl,
    organizerBio: nullableString,
    organizerWebsite: nullableUrl,
    organizerLinkedinUrl: nullableUrl,
    organizerTwitterUrl: nullableUrl,
    organizerInstagramUrl: nullableUrl,
    organizerYoutubeUrl: nullableUrl,
    organizerTiktokUrl: nullableUrl,
    organizerLumaPlan: nullableString,
    organizerStripeConnected: z.boolean(),
    hosts: z.array(LumaHostSchema),
    primaryContactEmail: cleanBusinessEmail.nullable(),
    contactEmails: z.array(cleanBusinessEmail),
    coverImageUrl: nullableUrl,
    isDetailEnriched: z.boolean(),
    scrapedAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/, 'must be a UTC ISO-8601 timestamp')
  })
  .strict()
  .superRefine((record, ctx) => {
    if (record.primaryContactEmail !== (record.contactEmails[0] ?? null)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['primaryContactEmail'],
        message: 'must equal contactEmails[0] (or null when the list is empty)'
      });
    }
    if (new Set(record.contactEmails).size !== record.contactEmails.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['contactEmails'], message: 'must not contain duplicates' });
    }
    if (
      record.minTicketPrice !== null &&
      record.maxTicketPrice !== null &&
      record.maxTicketPrice < record.minTicketPrice
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxTicketPrice'],
        message: 'must be greater than or equal to minTicketPrice'
      });
    }
    if (record.minTicketPrice !== null && record.maxTicketPrice === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxTicketPrice'],
        message: 'must be set when minTicketPrice is'
      });
    }
    if (record.minTicketPrice !== null && record.currency === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['currency'],
        message: 'must be set when a ticket price is present'
      });
    }
    if (record.eventUrl !== `https://lu.ma/${record.eventSlug}`) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['eventUrl'],
        message: 'must be the canonical https://lu.ma/<slug> URL'
      });
    }
  });

/** Validate + return the record, or null when invalid. */
export function validateLumaRecord(record) {
  const result = LumaRecordSchema.safeParse(record);
  return result.success ? result.data : null;
}

/** Human-readable, one-line description of why a record failed validation. */
export function describeLumaRecordError(record) {
  const result = LumaRecordSchema.safeParse(record);
  if (result.success) return null;
  return result.error.issues.map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ');
}
