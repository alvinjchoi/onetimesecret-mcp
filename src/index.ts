#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.ts";
import { resolveDefaultRegion } from "./validation.ts";

async function main(): Promise<void> {
  const defaultRegion = resolveDefaultRegion();
  const server = createServer({ defaultRegion });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`onetimesecret-mcp: ${message}\n`);
  process.exit(1);
});
