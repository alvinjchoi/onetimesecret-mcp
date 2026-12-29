import { REGIONS, normalizeShareOrigin, type Region } from "./validation.ts";

export interface SecretRequestOptions {
  region?: Region | undefined;
  ttl?: number | undefined;
  passphrase?: string | undefined;
  recipient?: string | undefined;
  share_domain?: string | undefined;
  display_type?: "text" | "markdown" | undefined;
}

export interface GenerateSecretOptions extends SecretRequestOptions {
  length?: number | undefined;
  character_sets?: {
    uppercase?: boolean | undefined;
    lowercase?: boolean | undefined;
    numbers?: boolean | undefined;
    symbols?: boolean | undefined;
    exclude_ambiguous?: boolean | undefined;
  } | undefined;
}

export interface SecretCreatedResult {
  region: Region;
  receipt_identifier: string;
  secret_identifier: string;
  receipt_shortid: string;
  secret_shortid: string;
  state: string;
  share_url: string;
  receipt_url: string;
  burn_url: string;
  share_domain: string | null;
  has_passphrase: boolean | null;
  secret_ttl: number | null;
  receipt_ttl: number | null;
  lifespan: number | null;
}

export interface ReceiptStatusResult {
  region: Region;
  receipt_identifier: string;
  shortid: string;
  secret_shortid: string | null;
  secret_identifier: string | null;
  state: string;
  secret_state: string | null;
  share_url: string | null;
  receipt_url: string;
  burn_url: string;
  share_domain: string | null;
  has_passphrase: boolean | null;
  is_previewed: boolean | null;
  is_revealed: boolean | null;
  is_burned: boolean | null;
  is_destroyed: boolean | null;
  is_expired: boolean | null;
  is_orphaned: boolean | null;
  secret_ttl: number | null;
  receipt_ttl: number | null;
  lifespan: number | null;
  natural_expiration: string | null;
  expiration_in_seconds: number | null;
  expiration: number | null;
  view_count: number | null;
  created: number | null;
  updated: number | null;
}

export interface ClientConfig {
  defaultRegion?: Region | undefined;
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
}

export class OneTimeSecretError extends Error {
  readonly status: number;
  readonly errorType: string | undefined;
  readonly field: string | undefined;
  readonly errorId: string | undefined;
  readonly requestId: string | undefined;

  constructor(
    message: string,
    opts: {
      status: number;
      errorType?: string | undefined;
      field?: string | undefined;
      errorId?: string | undefined;
      requestId?: string | undefined;
    },
  ) {
    super(message);
    this.name = "OneTimeSecretError";
    this.status = opts.status;
    this.errorType = opts.errorType;
    this.field = opts.field;
    this.errorId = opts.errorId;
    this.requestId = opts.requestId;
  }
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asHttpsUrl(value: unknown): string | null {
  const raw = asNonEmptyString(value);
  if (!raw) {
    return null;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? raw : null;
  } catch {
    return null;
  }
}

function toNumberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toBooleanOrNull(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    if (value === "true") return true;
    if (value === "false") return false;
  }
  return null;
}

function scrubSensitive(text: string, sensitive: readonly string[]): string {
  let out = text;
  for (const item of sensitive) {
    if (item && item.length >= 4 && out.includes(item)) {
      out = out.replaceAll(item, "[REDACTED]");
    }
  }
  return out;
}

function joinOriginPath(origin: string, path: string): string {
  return path.startsWith("/") ? `${origin}${path}` : `${origin}/${path}`;
}

function compactObject<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as Partial<T>;
}

function mapCreatedResponse(region: Region, baseUrl: string, payload: unknown): SecretCreatedResult {
  const root = asRecord(payload);
  const record = asRecord(root?.record);
  const receipt = asRecord(record?.receipt);
  const secret = asRecord(record?.secret);

  if (!receipt || !secret) {
    throw new OneTimeSecretError(
      "Unexpected OneTimeSecret API response: missing record.receipt or record.secret.",
      { status: 502 },
    );
  }

  const receiptId = asNonEmptyString(receipt.identifier) ?? asNonEmptyString(receipt.key);
  const secretId = asNonEmptyString(secret.identifier) ?? asNonEmptyString(secret.key);

  if (!receiptId || !secretId) {
    throw new OneTimeSecretError(
      "Unexpected OneTimeSecret API response: missing receipt or secret identifier.",
      { status: 502 },
    );
  }

  const shareDomain = asNonEmptyString(record?.share_domain) ?? asNonEmptyString(receipt.share_domain);
  const shareOrigin = normalizeShareOrigin(shareDomain, baseUrl);

  const shareUrl =
    asHttpsUrl(receipt.share_url) ??
    (asNonEmptyString(receipt.share_path)
      ? joinOriginPath(shareOrigin, receipt.share_path as string)
      : `${shareOrigin}/secret/${encodeURIComponent(secretId)}`);

  const receiptUrl =
    asHttpsUrl(receipt.receipt_url) ??
    (asNonEmptyString(receipt.receipt_path)
      ? joinOriginPath(baseUrl, receipt.receipt_path as string)
      : `${baseUrl}/receipt/${encodeURIComponent(receiptId)}`);

  const burnUrl =
    asHttpsUrl(receipt.burn_url) ??
    (asNonEmptyString(receipt.burn_path)
      ? joinOriginPath(baseUrl, receipt.burn_path as string)
      : `${baseUrl}/receipt/${encodeURIComponent(receiptId)}/burn`);

  // Strictly allowlist returned fields so secret_value is never exposed.
  return {
    region,
    receipt_identifier: receiptId,
    secret_identifier: secretId,
    receipt_shortid: asString(receipt.shortid) ?? "",
    secret_shortid: asString(secret.shortid) ?? "",
    state: asString(receipt.state) ?? "unknown",
    share_url: shareUrl,
    receipt_url: receiptUrl,
    burn_url: burnUrl,
    share_domain: shareDomain,
    has_passphrase: toBooleanOrNull(receipt.has_passphrase),
    secret_ttl: toNumberOrNull(receipt.secret_ttl),
    receipt_ttl: toNumberOrNull(receipt.receipt_ttl),
    lifespan: toNumberOrNull(receipt.lifespan),
  };
}

function mapReceiptResponse(region: Region, baseUrl: string, payload: unknown): ReceiptStatusResult {
  const root = asRecord(payload);
  const record = asRecord(root?.record);
  const details = asRecord(root?.details);

  if (!record) {
    throw new OneTimeSecretError(
      "Unexpected OneTimeSecret API response: missing record.",
      { status: 502 },
    );
  }

  const receiptId = asNonEmptyString(record.identifier) ?? asNonEmptyString(record.key);
  if (!receiptId) {
    throw new OneTimeSecretError(
      "Unexpected OneTimeSecret API response: missing receipt identifier.",
      { status: 502 },
    );
  }

  const shareDomain = asNonEmptyString(record.share_domain);
  const shareOrigin = normalizeShareOrigin(shareDomain, baseUrl);

  // Preserve explicit null share_url when a secret has been revealed, burned, or expired.
  let shareUrl: string | null;
  if ("share_url" in record) {
    shareUrl = asHttpsUrl(record.share_url);
  } else if (asNonEmptyString(record.share_path)) {
    shareUrl = joinOriginPath(shareOrigin, record.share_path as string);
  } else {
    shareUrl = null;
  }

  const receiptUrl =
    asHttpsUrl(record.receipt_url) ??
    (asNonEmptyString(record.receipt_path)
      ? joinOriginPath(baseUrl, record.receipt_path as string)
      : `${baseUrl}/receipt/${encodeURIComponent(receiptId)}`);

  const burnUrl =
    asHttpsUrl(record.burn_url) ??
    (asNonEmptyString(record.burn_path)
      ? joinOriginPath(baseUrl, record.burn_path as string)
      : `${baseUrl}/receipt/${encodeURIComponent(receiptId)}/burn`);

  // Strictly allowlist returned fields so details.secret_value is never exposed.
  return {
    region,
    receipt_identifier: receiptId,
    shortid: asString(record.shortid) ?? "",
    secret_shortid: asString(record.secret_shortid),
    secret_identifier: asString(record.secret_identifier),
    state: asString(record.state) ?? "unknown",
    secret_state: asString(record.secret_state),
    share_url: shareUrl,
    receipt_url: receiptUrl,
    burn_url: burnUrl,
    share_domain: shareDomain,
    has_passphrase:
      toBooleanOrNull(record.has_passphrase) ?? toBooleanOrNull(details?.has_passphrase),
    is_previewed: toBooleanOrNull(record.is_previewed),
    is_revealed: toBooleanOrNull(record.is_revealed),
    is_burned: toBooleanOrNull(record.is_burned),
    is_destroyed: toBooleanOrNull(record.is_destroyed),
    is_expired: toBooleanOrNull(record.is_expired) ?? toBooleanOrNull(details?.is_expired),
    is_orphaned: toBooleanOrNull(record.is_orphaned) ?? toBooleanOrNull(details?.is_orphaned),
    secret_ttl: toNumberOrNull(record.secret_ttl),
    receipt_ttl: toNumberOrNull(record.receipt_ttl),
    lifespan: toNumberOrNull(record.lifespan),
    natural_expiration: asString(record.natural_expiration),
    expiration_in_seconds: toNumberOrNull(record.expiration_in_seconds),
    expiration: toNumberOrNull(record.expiration),
    view_count: toNumberOrNull(details?.view_count),
    created: toNumberOrNull(record.created),
    updated: toNumberOrNull(record.updated),
  };
}

export class OneTimeSecretClient {
  private readonly defaultRegion: Region;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: ClientConfig = {}) {
    this.defaultRegion = config.defaultRegion ?? "us";
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = config.timeoutMs ?? 15_000;
  }

  private resolveTarget(region?: Region): { region: Region; baseUrl: string } {
    const resolved = region ?? this.defaultRegion;
    return { region: resolved, baseUrl: REGIONS[resolved] };
  }

  private async requestJson(
    method: "GET" | "POST",
    baseUrl: string,
    path: string,
    body: unknown | undefined,
    sensitive: readonly string[],
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    const init: RequestInit = {
      method,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${baseUrl}${path}`, init);
    } catch (err) {
      const detail = err instanceof Error ? scrubSensitive(err.message, sensitive) : "Network error";
      throw new OneTimeSecretError(`OneTimeSecret request failed: ${detail}`, { status: 0 });
    }

    const headerRequestId = asNonEmptyString(response.headers.get("x-request-id")) ?? undefined;

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      if (!response.ok) {
        const suffix = headerRequestId ? ` (request_id: ${headerRequestId})` : "";
        throw new OneTimeSecretError(
          `OneTimeSecret API returned HTTP ${response.status}${suffix}.`,
          { status: response.status, requestId: headerRequestId },
        );
      }
      throw new OneTimeSecretError("OneTimeSecret API returned invalid JSON.", {
        status: 502,
        requestId: headerRequestId,
      });
    }

    if (!response.ok) {
      const errObj = asRecord(payload);
      const rawMessage =
        asNonEmptyString(errObj?.error) ??
        asNonEmptyString(errObj?.message) ??
        `HTTP ${response.status}`;
      const errorType = asNonEmptyString(errObj?.error_type) ?? undefined;
      const field = asNonEmptyString(errObj?.field) ?? undefined;
      const errorId = asNonEmptyString(errObj?.error_id) ?? undefined;
      const requestId = asNonEmptyString(errObj?.request_id) ?? headerRequestId;

      const meta: string[] = [];
      if (errorType) meta.push(`type=${errorType}`);
      if (field) meta.push(`field=${field}`);
      if (requestId) meta.push(`request_id=${requestId}`);
      if (errorId) meta.push(`error_id=${errorId}`);
      const suffix = meta.length > 0 ? ` (${meta.join(", ")})` : "";

      throw new OneTimeSecretError(
        `OneTimeSecret API error (${response.status}): ${scrubSensitive(rawMessage, sensitive)}${suffix}`,
        { status: response.status, errorType, field, errorId, requestId },
      );
    }

    return payload;
  }

  async concealSecret(secretValue: string, options: SecretRequestOptions = {}): Promise<SecretCreatedResult> {
    if (secretValue.length === 0) {
      throw new Error("Secret content must not be empty.");
    }
    const { region, baseUrl } = this.resolveTarget(options.region);
    const body = {
      secret: compactObject({
        kind: "conceal" as const,
        secret: secretValue,
        ttl: options.ttl,
        passphrase: options.passphrase,
        recipient: options.recipient,
        share_domain: options.share_domain,
        display_type: options.display_type,
      }),
    };
    const sensitive = [secretValue, options.passphrase ?? ""].filter(Boolean);
    const payload = await this.requestJson("POST", baseUrl, "/api/v2/guest/secret/conceal", body, sensitive);
    return mapCreatedResponse(region, baseUrl, payload);
  }

  async generateSecret(options: GenerateSecretOptions = {}): Promise<SecretCreatedResult> {
    const { region, baseUrl } = this.resolveTarget(options.region);
    const charSets = options.character_sets
      ? compactObject(options.character_sets)
      : undefined;
    const body = {
      secret: compactObject({
        kind: "generate" as const,
        ttl: options.ttl,
        passphrase: options.passphrase,
        recipient: options.recipient,
        share_domain: options.share_domain,
        display_type: options.display_type,
        length: options.length,
        character_sets: charSets && Object.keys(charSets).length > 0 ? charSets : undefined,
      }),
    };
    const sensitive = [options.passphrase ?? ""].filter(Boolean);
    const payload = await this.requestJson("POST", baseUrl, "/api/v2/guest/secret/generate", body, sensitive);
    return mapCreatedResponse(region, baseUrl, payload);
  }

  async showReceipt(identifier: string, region?: Region): Promise<ReceiptStatusResult> {
    const target = this.resolveTarget(region);
    const payload = await this.requestJson(
      "GET",
      target.baseUrl,
      `/api/v2/guest/receipt/${encodeURIComponent(identifier)}`,
      undefined,
      [],
    );
    return mapReceiptResponse(target.region, target.baseUrl, payload);
  }

  async burnSecret(
    identifier: string,
    options: { region?: Region | undefined; passphrase?: string | undefined } = {},
  ): Promise<ReceiptStatusResult> {
    const target = this.resolveTarget(options.region);
    const body = compactObject({
      continue: true as const,
      passphrase: options.passphrase,
    });
    const sensitive = [options.passphrase ?? ""].filter(Boolean);
    const payload = await this.requestJson(
      "POST",
      target.baseUrl,
      `/api/v2/guest/receipt/${encodeURIComponent(identifier)}/burn`,
      body,
      sensitive,
    );
    return mapReceiptResponse(target.region, target.baseUrl, payload);
  }
}
