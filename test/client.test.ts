import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OneTimeSecretClient, OneTimeSecretError } from "../src/client.ts";
import { normalizeShareOrigin, resolveDefaultRegion, shareDomainSchema } from "../src/validation.ts";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("resolveDefaultRegion", () => {
  it("defaults to us when unset or blank", () => {
    assert.equal(resolveDefaultRegion({}), "us");
    assert.equal(resolveDefaultRegion({ OTS_REGION: "  " }), "us");
  });

  it("accepts all supported regions case-insensitively", () => {
    for (const region of ["us", "ca", "eu", "uk", "nz"] as const) {
      assert.equal(resolveDefaultRegion({ OTS_REGION: region.toUpperCase() }), region);
    }
  });

  it("rejects unsupported regions", () => {
    assert.throws(() => resolveDefaultRegion({ OTS_REGION: "mars" }), /Invalid OTS_REGION/);
  });
});

describe("OneTimeSecretClient", () => {
  it("conceals a secret with exact v2 payload and strips secret_value", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const client = new OneTimeSecretClient({
      defaultRegion: "eu",
      fetchImpl: async (input, init) => {
        calls.push({ url: String(input), init });
        return jsonResponse({
          user_id: "anon",
          shrimp: "csrf-token",
          record: {
            receipt: {
              identifier: "rcpt_123",
              key: "rcpt_key_123",
              shortid: "r123",
              state: "new",
              secret_ttl: "3600",
              receipt_ttl: "7200",
              lifespan: "3600",
              has_passphrase: true,
              share_domain: "secrets.example.com",
            },
            secret: {
              identifier: "sec_456",
              key: "sec_key_456",
              shortid: "s456",
              state: "new",
              secret_value: "TOP-SECRET-PLAINTEXT",
            },
            share_domain: "secrets.example.com",
          },
          details: {},
        });
      },
    });

    const result = await client.concealSecret("TOP-SECRET-PLAINTEXT", {
      ttl: 3600,
      passphrase: "my-passphrase-value",
      recipient: "alice@example.com",
      share_domain: "secrets.example.com",
      display_type: "text",
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, "https://eu.onetimesecret.com/api/v2/guest/secret/conceal");
    assert.equal(calls[0]?.init?.method, "POST");
    assert.equal(calls[0]?.init?.redirect, "error");
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
      secret: {
        kind: "conceal",
        secret: "TOP-SECRET-PLAINTEXT",
        ttl: 3600,
        passphrase: "my-passphrase-value",
        recipient: "alice@example.com",
        share_domain: "secrets.example.com",
        display_type: "text",
      },
    });

    assert.equal(result.region, "eu");
    assert.equal(result.receipt_identifier, "rcpt_123");
    assert.equal(result.secret_identifier, "sec_456");
    assert.equal(result.share_url, "https://secrets.example.com/secret/sec_456");
    assert.equal(result.receipt_url, "https://eu.onetimesecret.com/receipt/rcpt_123");
    assert.equal(result.burn_url, "https://eu.onetimesecret.com/receipt/rcpt_123/burn");
    assert.equal(result.has_passphrase, true);
    assert.equal(JSON.stringify(result).includes("TOP-SECRET-PLAINTEXT"), false);
    assert.equal(JSON.stringify(result).includes("secret_value"), false);
  });

  it("rejects empty secret locally without calling fetch", async () => {
    let called = false;
    const client = new OneTimeSecretClient({
      fetchImpl: async () => {
        called = true;
        return jsonResponse({});
      },
    });
    await assert.rejects(() => client.concealSecret(""), /must not be empty/);
    assert.equal(called, false);
  });

  it("generates a secret server-side and omits secret_value", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const client = new OneTimeSecretClient({
      fetchImpl: async (input, init) => {
        calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
        return jsonResponse({
          user_id: "anon",
          shrimp: "",
          record: {
            receipt: {
              identifier: "rcpt_gen",
              key: "rcpt_gen",
              shortid: "rg",
              state: "new",
              secret_ttl: "600",
              receipt_ttl: "1200",
              lifespan: "600",
              has_passphrase: false,
            },
            secret: {
              identifier: "sec_gen",
              key: "sec_gen",
              shortid: "sg",
              state: "new",
              secret_value: "GENERATED-NEVER-RETURN",
            },
            share_domain: null,
          },
          details: {},
        });
      },
    });

    const result = await client.generateSecret({
      region: "nz",
      ttl: 600,
      length: 24,
      character_sets: {
        uppercase: true,
        lowercase: true,
        numbers: true,
        symbols: false,
        exclude_ambiguous: true,
      },
    });

    assert.equal(calls[0]?.url, "https://nz.onetimesecret.com/api/v2/guest/secret/generate");
    assert.deepEqual(calls[0]?.body, {
      secret: {
        kind: "generate",
        ttl: 600,
        length: 24,
        character_sets: {
          uppercase: true,
          lowercase: true,
          numbers: true,
          symbols: false,
          exclude_ambiguous: true,
        },
      },
    });
    assert.equal(result.region, "nz");
    assert.equal(result.share_url, "https://nz.onetimesecret.com/secret/sec_gen");
    assert.equal(JSON.stringify(result).includes("GENERATED-NEVER-RETURN"), false);
  });

  it("shows receipt status, strips details.secret_value, and preserves null share_url", async () => {
    let requestedUrl = "";
    const client = new OneTimeSecretClient({
      fetchImpl: async (input) => {
        requestedUrl = String(input);
        return jsonResponse({
          user_id: "anon",
          shrimp: "",
          record: {
            identifier: "rcpt_view",
            shortid: "rv",
            secret_shortid: "sv",
            secret_identifier: "sec_view",
            state: "revealed",
            secret_state: "revealed",
            share_url: null,
            receipt_url: "https://ca.onetimesecret.com/receipt/rcpt_view",
            burn_url: "https://ca.onetimesecret.com/receipt/rcpt_view/burn",
            share_domain: null,
            has_passphrase: false,
            is_previewed: "true",
            is_revealed: "true",
            is_burned: "false",
            is_destroyed: "true",
            is_expired: "false",
            is_orphaned: "false",
            secret_ttl: "0",
            receipt_ttl: "3500",
            lifespan: "3600",
            natural_expiration: "in 58 minutes",
            expiration_in_seconds: "3500",
            expiration: 1798582800,
            created: 1798579200,
            updated: 1798579300,
          },
          details: {
            type: "record",
            view_count: "1",
            secret_value: "LEAKED-GENERATED-VALUE",
          },
        });
      },
    });

    const result = await client.showReceipt("rcpt_view", "ca");
    assert.equal(requestedUrl, "https://ca.onetimesecret.com/api/v2/guest/receipt/rcpt_view");
    assert.equal(result.share_url, null);
    assert.equal(result.is_revealed, true);
    assert.equal(result.is_burned, false);
    assert.equal(result.is_destroyed, true);
    assert.equal(result.view_count, 1);
    assert.equal(JSON.stringify(result).includes("LEAKED-GENERATED-VALUE"), false);
    assert.equal(JSON.stringify(result).includes("secret_value"), false);
  });

  it("handles live API v2 numeric TTLs, expiration_in_seconds, view_count, and boolean flags", async () => {
    const client = new OneTimeSecretClient({
      fetchImpl: async () =>
        jsonResponse({
          record: {
            identifier: "rcpt_live",
            shortid: "rl",
            secret_shortid: "sl",
            secret_identifier: "sec_live",
            state: "new",
            secret_state: "new",
            share_url: "https://us.onetimesecret.com/secret/sec_live",
            receipt_url: "https://us.onetimesecret.com/receipt/rcpt_live",
            burn_url: "https://us.onetimesecret.com/receipt/rcpt_live/burn",
            share_domain: null,
            has_passphrase: false,
            is_previewed: false,
            is_revealed: false,
            is_burned: false,
            is_destroyed: false,
            is_expired: false,
            is_orphaned: false,
            secret_ttl: 300,
            receipt_ttl: 300,
            lifespan: 300,
            natural_expiration: "5 minutes",
            expiration_in_seconds: 300,
            expiration: 1798583638,
            created: 1798583338.2984,
            updated: 1798583338.2984,
          },
          details: {
            type: "record",
            view_count: 0,
            secret_value: "LIVE-SECRET-SHOULD-BE-STRIPPED",
          },
        }),
    });

    const result = await client.showReceipt("rcpt_live", "us");
    assert.equal(result.secret_ttl, 300);
    assert.equal(result.receipt_ttl, 300);
    assert.equal(result.lifespan, 300);
    assert.equal(result.expiration_in_seconds, 300);
    assert.equal(result.view_count, 0);
    assert.equal(result.is_burned, false);
    assert.equal(JSON.stringify(result).includes("LIVE-SECRET-SHOULD-BE-STRIPPED"), false);
  });

  it("burns a secret with continue: true and optional passphrase", async () => {
    let url = "";
    let body: unknown;
    const client = new OneTimeSecretClient({
      fetchImpl: async (input, init) => {
        url = String(input);
        body = JSON.parse(String(init?.body));
        return jsonResponse({
          user_id: "anon",
          shrimp: "",
          record: {
            identifier: "rcpt_burn",
            shortid: "rb",
            state: "burned",
            secret_state: "burned",
            share_url: null,
            receipt_url: "https://uk.onetimesecret.com/receipt/rcpt_burn",
            burn_url: "https://uk.onetimesecret.com/receipt/rcpt_burn/burn",
            is_burned: "true",
            is_destroyed: "true",
          },
          details: {
            type: "record",
            secret_value: "SHOULD-NOT-APPEAR",
          },
        });
      },
    });

    const result = await client.burnSecret("rcpt_burn", {
      region: "uk",
      passphrase: "burn-passphrase-secret",
    });

    assert.equal(url, "https://uk.onetimesecret.com/api/v2/guest/receipt/rcpt_burn/burn");
    assert.deepEqual(body, {
      continue: true,
      passphrase: "burn-passphrase-secret",
    });
    assert.equal(result.state, "burned");
    assert.equal(result.is_burned, true);
    assert.equal(result.share_url, null);
    assert.equal(JSON.stringify(result).includes("SHOULD-NOT-APPEAR"), false);
  });

  it("formats ADR-013 errors and scrubs echoed sensitive values", async () => {
    const client = new OneTimeSecretClient({
      fetchImpl: async () =>
        jsonResponse(
          {
            error: "Invalid secret value: SUPER-SECRET-XYZ",
            error_type: "ValidationError",
            field: "secret",
            request_id: "req_abc",
            error_id: "err_xyz",
          },
          422,
        ),
    });

    await assert.rejects(
      () => client.concealSecret("SUPER-SECRET-XYZ"),
      (err: unknown) => {
        assert.ok(err instanceof OneTimeSecretError);
        assert.equal(err.status, 422);
        assert.equal(err.errorType, "ValidationError");
        assert.equal(err.field, "secret");
        assert.equal(err.requestId, "req_abc");
        assert.equal(err.errorId, "err_xyz");
        assert.equal(err.message.includes("SUPER-SECRET-XYZ"), false);
        assert.ok(err.message.includes("[REDACTED]"));
        return true;
      },
    );
  });

  it("enforces https-only share_domain and rejects non-https API-returned URLs", async () => {
    assert.equal(
      normalizeShareOrigin("http://insecure.example.com", "https://us.onetimesecret.com"),
      "https://us.onetimesecret.com",
    );
    assert.equal(
      normalizeShareOrigin("https://custom.example.com", "https://us.onetimesecret.com"),
      "https://custom.example.com",
    );
    assert.equal(shareDomainSchema.safeParse("http://insecure.example.com").success, false);
    assert.equal(shareDomainSchema.safeParse("custom.example.com").success, true);

    const client = new OneTimeSecretClient({
      fetchImpl: async () =>
        jsonResponse({
          record: {
            identifier: "rcpt_unsafe",
            shortid: "ru",
            state: "new",
            share_url: "javascript:alert(1)",
            receipt_url: "http://evil.example.com/receipt/rcpt_unsafe",
            burn_url: "http://evil.example.com/burn",
          },
          details: {},
        }),
    });

    const result = await client.showReceipt("rcpt_unsafe", "us");
    assert.equal(result.share_url, null);
    assert.equal(result.receipt_url, "https://us.onetimesecret.com/receipt/rcpt_unsafe");
    assert.equal(result.burn_url, "https://us.onetimesecret.com/receipt/rcpt_unsafe/burn");
  });
});
