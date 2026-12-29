import { z } from "zod";

export const REGIONS = {
  us: "https://us.onetimesecret.com",
  ca: "https://ca.onetimesecret.com",
  eu: "https://eu.onetimesecret.com",
  uk: "https://uk.onetimesecret.com",
  nz: "https://nz.onetimesecret.com",
} as const;

export type Region = keyof typeof REGIONS;

export const REGION_NAMES = Object.keys(REGIONS) as [Region, ...Region[]];

export const regionSchema = z
  .enum(REGION_NAMES)
  .describe("OneTimeSecret region (us, ca, eu, uk, nz). Defaults to OTS_REGION or us.");

export const ttlSchema = z
  .number()
  .int()
  .positive()
  .describe("Secret time-to-live in seconds (positive integer; server enforces plan/guest limits).");

export const displayTypeSchema = z
  .enum(["text", "markdown"])
  .describe("How the revealed secret page formats the content.");

export const envVarNameSchema = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "Environment variable name must match /^[A-Za-z_][A-Za-z0-9_]*$/");

export const opReferenceSchema = z
  .string()
  .regex(
    /^op:\/\/[^/\s]+\/[^/\s]+\/.+$/,
    "1Password reference must be a valid op://<vault>/<item>/<field> URI.",
  );

export const identifierSchema = z
  .string()
  .trim()
  .min(1, "Receipt identifier is required.")
  .refine(
    (id) => id !== "." && id !== ".." && !/[\s/?#\\]/.test(id),
    "Receipt identifier must not contain whitespace, slashes, query/fragment characters, or path segments.",
  );

export const shareDomainSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (value) => {
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^https:\/\//i.test(value)) {
        return false;
      }
      return !/[\s/?#\\]/.test(value.replace(/^https:\/\//i, "").replace(/\/+$/, ""));
    },
    "share_domain must be a valid HTTPS hostname.",
  )
  .describe("Optional custom HTTPS share domain configured in OneTimeSecret.");

export const characterSetsSchema = z
  .object({
    uppercase: z.boolean().optional(),
    lowercase: z.boolean().optional(),
    numbers: z.boolean().optional(),
    symbols: z.boolean().optional(),
    exclude_ambiguous: z.boolean().optional(),
  })
  .strict()
  .describe("Optional character set flags for server-side password generation.");

export const commonSecretOptionsShape = {
  region: regionSchema.optional(),
  ttl: ttlSchema.optional(),
  passphrase_env: envVarNameSchema
    .optional()
    .describe("Optional name of a local environment variable holding a passphrase (never pass raw passphrases)."),
  recipient: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Optional recipient email address."),
  share_domain: shareDomainSchema.optional(),
  display_type: displayTypeSchema.optional(),
} as const;

export function resolveDefaultRegion(env: NodeJS.ProcessEnv = process.env): Region {
  const raw = env.OTS_REGION?.trim().toLowerCase();
  if (!raw) {
    return "us";
  }
  const parsed = regionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid OTS_REGION "${raw}". Expected one of: ${REGION_NAMES.join(", ")}.`,
    );
  }
  return parsed.data;
}

export function normalizeShareOrigin(shareDomain: string | null | undefined, fallbackBaseUrl: string): string {
  if (!shareDomain) {
    return fallbackBaseUrl;
  }
  const trimmed = shareDomain.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return fallbackBaseUrl;
  }
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") {
      return fallbackBaseUrl;
    }
    return parsed.origin;
  } catch {
    return fallbackBaseUrl;
  }
}
