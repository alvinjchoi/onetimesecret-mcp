import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { OneTimeSecretClient } from "./client.ts";
import {
  readSecretFrom1Password,
  readSecretFromClipboard,
  readSecretFromEnv,
  readSecretFromFile,
  type SourceDeps,
} from "./sources.ts";
import {
  characterSetsSchema,
  commonSecretOptionsShape,
  envVarNameSchema,
  identifierSchema,
  opReferenceSchema,
  regionSchema,
  type Region,
} from "./validation.ts";

export interface ServerOptions {
  defaultRegion?: Region | undefined;
  fetchImpl?: typeof fetch | undefined;
  sources?: SourceDeps | undefined;
}

function ok(data: unknown): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function fail(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : "Unknown error.";
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: message,
      },
    ],
  };
}

function resolvePassphrase(
  passphraseEnv: string | undefined,
  env: NodeJS.ProcessEnv | undefined,
): string | undefined {
  if (!passphraseEnv) {
    return undefined;
  }
  return readSecretFromEnv(passphraseEnv, env, { label: "Passphrase environment variable" });
}

export function createServer(options: ServerOptions = {}): McpServer {
  const client = new OneTimeSecretClient({
    defaultRegion: options.defaultRegion,
    fetchImpl: options.fetchImpl,
  });
  const sourceDeps = options.sources ?? {};

  const server = new McpServer({
    name: "onetimesecret-mcp",
    version: "0.1.1",
  });

  server.registerTool(
    "generate_secret",
    {
      title: "Generate One-Time Secret",
      description:
        "Generate a random secret server-side via OneTimeSecret Guest API v2 and return only share/receipt/burn URLs and metadata (never the generated secret value).",
      inputSchema: {
        ...commonSecretOptionsShape,
        length: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional password length."),
        character_sets: characterSetsSchema.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const passphrase = resolvePassphrase(args.passphrase_env, sourceDeps.env);
        const result = await client.generateSecret({
          region: args.region,
          ttl: args.ttl,
          passphrase,
          recipient: args.recipient,
          share_domain: args.share_domain,
          display_type: args.display_type,
          length: args.length,
          character_sets: args.character_sets,
        });
        return ok(result);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "conceal_from_file",
    {
      title: "Conceal Secret From File",
      description:
        "Read a secret from a local file path, send it directly to OneTimeSecret Guest API v2, and return only share/receipt/burn URLs and metadata without echoing plaintext.",
      inputSchema: {
        path: z.string().min(1).describe("Local path to the file containing the secret."),
        trim_trailing_newline: z
          .boolean()
          .optional()
          .describe("Strip a single trailing newline (CR/LF or LF). Defaults to true."),
        ...commonSecretOptionsShape,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const passphrase = resolvePassphrase(args.passphrase_env, sourceDeps.env);
        const secretValue = await readSecretFromFile(args.path, {
          trimTrailingNewline: args.trim_trailing_newline,
        });
        const result = await client.concealSecret(secretValue, {
          region: args.region,
          ttl: args.ttl,
          passphrase,
          recipient: args.recipient,
          share_domain: args.share_domain,
          display_type: args.display_type,
        });
        return ok(result);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "conceal_from_clipboard",
    {
      title: "Conceal Secret From Clipboard",
      description:
        "Read a secret from the local OS clipboard (pbpaste on macOS, wl-paste/xclip/xsel on Linux, PowerShell on Windows), conceal it via OneTimeSecret Guest API v2, and return only URLs and metadata.",
      inputSchema: {
        trim_trailing_newline: z
          .boolean()
          .optional()
          .describe("Strip a single trailing newline (CR/LF or LF). Defaults to false."),
        ...commonSecretOptionsShape,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const passphrase = resolvePassphrase(args.passphrase_env, sourceDeps.env);
        const secretValue = await readSecretFromClipboard(
          { trimTrailingNewline: args.trim_trailing_newline },
          sourceDeps,
        );
        const result = await client.concealSecret(secretValue, {
          region: args.region,
          ttl: args.ttl,
          passphrase,
          recipient: args.recipient,
          share_domain: args.share_domain,
          display_type: args.display_type,
        });
        return ok(result);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "conceal_from_env",
    {
      title: "Conceal Secret From Environment Variable",
      description:
        "Read a secret from a named local environment variable, conceal it via OneTimeSecret Guest API v2, and return only URLs and metadata without echoing plaintext.",
      inputSchema: {
        name: envVarNameSchema.describe("Name of the local environment variable holding the secret."),
        ...commonSecretOptionsShape,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const passphrase = resolvePassphrase(args.passphrase_env, sourceDeps.env);
        const secretValue = readSecretFromEnv(args.name, sourceDeps.env);
        const result = await client.concealSecret(secretValue, {
          region: args.region,
          ttl: args.ttl,
          passphrase,
          recipient: args.recipient,
          share_domain: args.share_domain,
          display_type: args.display_type,
        });
        return ok(result);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "conceal_from_1password",
    {
      title: "Conceal Secret From 1Password",
      description:
        "Resolve a 1Password op:// reference locally via `op read --no-newline`, conceal it via OneTimeSecret Guest API v2, and return only URLs and metadata without echoing plaintext.",
      inputSchema: {
        reference: opReferenceSchema.describe(
          "1Password secret reference URI (op://<vault>/<item>/<field>).",
        ),
        ...commonSecretOptionsShape,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const passphrase = resolvePassphrase(args.passphrase_env, sourceDeps.env);
        const secretValue = await readSecretFrom1Password(args.reference, sourceDeps);
        const result = await client.concealSecret(secretValue, {
          region: args.region,
          ttl: args.ttl,
          passphrase,
          recipient: args.recipient,
          share_domain: args.share_domain,
          display_type: args.display_type,
        });
        return ok(result);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "receipt_status",
    {
      title: "Check Secret Receipt Status",
      description:
        "Retrieve metadata for a OneTimeSecret receipt (state, viewed/burned/expired flags, expiration, and URLs). Never returns secret_value even if present in the API response.",
      inputSchema: {
        identifier: identifierSchema.describe("Receipt identifier returned when the secret was created."),
        region: regionSchema.optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const result = await client.showReceipt(args.identifier, args.region);
        return ok(result);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "burn_secret",
    {
      title: "Burn One-Time Secret",
      description:
        "Permanently destroy an unread OneTimeSecret using its receipt identifier (sends continue: true). Returns the updated receipt metadata.",
      inputSchema: {
        identifier: identifierSchema.describe("Receipt identifier of the secret to destroy."),
        region: regionSchema.optional(),
        passphrase_env: envVarNameSchema
          .optional()
          .describe("Optional name of a local environment variable holding the secret's passphrase."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const passphrase = resolvePassphrase(args.passphrase_env, sourceDeps.env);
        const result = await client.burnSecret(args.identifier, {
          region: args.region,
          passphrase,
        });
        return ok(result);
      } catch (err) {
        return fail(err);
      }
    },
  );

  return server;
}
