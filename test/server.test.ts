import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createdPayload(secretId: string, receiptId: string, secretValue: string) {
  return {
    user_id: "anon",
    shrimp: "",
    record: {
      receipt: {
        identifier: receiptId,
        key: receiptId,
        shortid: "r1",
        state: "new",
        secret_ttl: "3600",
        receipt_ttl: "7200",
        lifespan: "3600",
        has_passphrase: false,
      },
      secret: {
        identifier: secretId,
        key: secretId,
        shortid: "s1",
        state: "new",
        secret_value: secretValue,
      },
      share_domain: null,
    },
    details: {},
  };
}

describe("onetimesecret-mcp server", () => {
  let tempDir = "";

  afterEach(async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
  });

  it("registers exactly the 7 safe tools and omits raw conceal_secret", async () => {
    const server = createServer();
    const client = new Client({ name: "test-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      assert.deepEqual(names, [
        "burn_secret",
        "conceal_from_1password",
        "conceal_from_clipboard",
        "conceal_from_env",
        "conceal_from_file",
        "generate_secret",
        "receipt_status",
      ]);
      assert.equal(names.includes("conceal_secret"), false);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it("runs all tools end-to-end without returning plaintext secrets", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "ots-mcp-server-"));
    const secretFile = join(tempDir, "token.txt");
    await writeFile(secretFile, "FILE-SECRET-123\n", "utf8");

    const postedBodies: unknown[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.body) {
        postedBodies.push(JSON.parse(String(init.body)));
      }
      if (url.endsWith("/generate")) {
        return jsonResponse(createdPayload("sec_g", "rcpt_g", "GEN-SECRET-999"));
      }
      if (url.endsWith("/conceal")) {
        return jsonResponse(createdPayload("sec_c", "rcpt_c", "CONCEAL-ECHO-999"));
      }
      if (url.endsWith("/burn")) {
        return jsonResponse({
          user_id: "anon",
          shrimp: "",
          record: {
            identifier: "rcpt_c",
            shortid: "r1",
            state: "burned",
            share_url: null,
            receipt_url: "https://us.onetimesecret.com/receipt/rcpt_c",
            burn_url: "https://us.onetimesecret.com/receipt/rcpt_c/burn",
            is_burned: "true",
          },
          details: { type: "record", secret_value: "BURN-ECHO-999" },
        });
      }
      return jsonResponse({
        user_id: "anon",
        shrimp: "",
        record: {
          identifier: "rcpt_c",
          shortid: "r1",
          state: "new",
          share_url: "https://us.onetimesecret.com/secret/sec_c",
          receipt_url: "https://us.onetimesecret.com/receipt/rcpt_c",
          burn_url: "https://us.onetimesecret.com/receipt/rcpt_c/burn",
          is_burned: "false",
          is_revealed: "false",
        },
        details: { type: "record", secret_value: "STATUS-ECHO-999" },
      });
    };

    const server = createServer({
      defaultRegion: "us",
      fetchImpl,
      sources: {
        platform: "darwin",
        env: { MY_SECRET: "ENV-SECRET-456", MY_PASS: "PASS-789" },
        execFile: async (file) => {
          if (file === "pbpaste") return { stdout: "CLIP-SECRET-321", stderr: "" };
          if (file === "op") return { stdout: "OP-SECRET-654", stderr: "" };
          throw new Error(`unexpected command: ${file}`);
        },
      },
    });
    const client = new Client({ name: "test-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const results = await Promise.all([
        client.callTool({ name: "generate_secret", arguments: { length: 20 } }),
        client.callTool({
          name: "conceal_from_file",
          arguments: { path: secretFile, passphrase_env: "MY_PASS" },
        }),
        client.callTool({ name: "conceal_from_clipboard", arguments: {} }),
        client.callTool({ name: "conceal_from_env", arguments: { name: "MY_SECRET" } }),
        client.callTool({
          name: "conceal_from_1password",
          arguments: { reference: "op://Private/App/token" },
        }),
        client.callTool({ name: "receipt_status", arguments: { identifier: "rcpt_c" } }),
        client.callTool({
          name: "burn_secret",
          arguments: { identifier: "rcpt_c", passphrase_env: "MY_PASS" },
        }),
      ]);

      const combined = JSON.stringify(results);
      for (const secret of [
        "FILE-SECRET-123",
        "CLIP-SECRET-321",
        "ENV-SECRET-456",
        "OP-SECRET-654",
        "PASS-789",
        "GEN-SECRET-999",
        "CONCEAL-ECHO-999",
        "STATUS-ECHO-999",
        "BURN-ECHO-999",
      ]) {
        assert.equal(combined.includes(secret), false, `Found leaked secret: ${secret}`);
      }
      for (const res of results) {
        assert.notEqual(res.isError, true);
      }

      const postedJson = JSON.stringify(postedBodies);
      assert.ok(postedJson.includes("FILE-SECRET-123"));
      assert.ok(postedJson.includes("CLIP-SECRET-321"));
      assert.ok(postedJson.includes("ENV-SECRET-456"));
      assert.ok(postedJson.includes("OP-SECRET-654"));
      assert.ok(postedJson.includes("PASS-789"));

      const badId = await client.callTool({
        name: "receipt_status",
        arguments: { identifier: "../escape" },
      });
      assert.equal(badId.isError, true);

      const badOp = await client.callTool({
        name: "conceal_from_1password",
        arguments: { reference: "not-an-op-uri" },
      });
      assert.equal(badOp.isError, true);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
