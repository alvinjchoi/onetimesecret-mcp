import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  readSecretFrom1Password,
  readSecretFromClipboard,
  readSecretFromEnv,
  readSecretFromFile,
  type ExecFileFn,
} from "../src/sources.ts";

function enoent(cmd: string): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error(`spawn ${cmd} ENOENT`);
  err.code = "ENOENT";
  return err;
}

describe("readSecretFromFile", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ots-mcp-test-"));
  });

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reads a file and trims one trailing newline by default", async () => {
    const file = join(dir, "secret.txt");
    await writeFile(file, "line1\nline2\n", "utf8");
    assert.equal(await readSecretFromFile(file), "line1\nline2");
    assert.equal(await readSecretFromFile(file, { trimTrailingNewline: false }), "line1\nline2\n");
  });

  it("rejects missing, directory, empty, and oversized files", async () => {
    await assert.rejects(() => readSecretFromFile(join(dir, "missing.txt")), /File not found/);
    await assert.rejects(() => readSecretFromFile(dir), /not a regular file/);

    const empty = join(dir, "empty.txt");
    await writeFile(empty, "\n", "utf8");
    await assert.rejects(() => readSecretFromFile(empty), /is empty/);

    const big = join(dir, "big.txt");
    await writeFile(big, "abcdef", "utf8");
    await assert.rejects(() => readSecretFromFile(big, { maxBytes: 4 }), /maximum allowed size/);
  });

  it("rejects null bytes in path", async () => {
    await assert.rejects(() => readSecretFromFile("bad\0path"), /Invalid file path/);
  });
});

describe("readSecretFromEnv", () => {
  it("reads a set environment variable", () => {
    assert.equal(readSecretFromEnv("API_TOKEN", { API_TOKEN: "tok_123" }), "tok_123");
  });

  it("rejects invalid names and unset/empty values", () => {
    assert.throws(() => readSecretFromEnv("1INVALID", {}), /Environment variable name/);
    assert.throws(() => readSecretFromEnv("MISSING_VAR", {}), /unset or empty/);
    assert.throws(() => readSecretFromEnv("EMPTY_VAR", { EMPTY_VAR: "" }), /unset or empty/);
  });
});

describe("readSecretFromClipboard", () => {
  it("uses pbpaste on macOS", async () => {
    const called: Array<{ file: string; args: readonly string[] }> = [];
    const execFile: ExecFileFn = async (file, args) => {
      called.push({ file, args });
      return { stdout: "clip-secret\n", stderr: "" };
    };
    assert.equal(await readSecretFromClipboard({}, { execFile, platform: "darwin" }), "clip-secret\n");
    assert.equal(
      await readSecretFromClipboard({ trimTrailingNewline: true }, { execFile, platform: "darwin" }),
      "clip-secret",
    );
    assert.deepEqual(called[0], { file: "pbpaste", args: [] });
  });

  it("falls back across linux clipboard utilities on ENOENT", async () => {
    const tried: string[] = [];
    const execFile: ExecFileFn = async (file) => {
      tried.push(file);
      if (file === "wl-paste") throw enoent(file);
      if (file === "xclip") return { stdout: "linux-secret", stderr: "" };
      throw enoent(file);
    };
    assert.equal(await readSecretFromClipboard({}, { execFile, platform: "linux" }), "linux-secret");
    assert.deepEqual(tried, ["wl-paste", "xclip"]);
  });

  it("uses PowerShell on Windows", async () => {
    let usedCmd = "";
    const execFile: ExecFileFn = async (file) => {
      usedCmd = file;
      return { stdout: "win-secret", stderr: "" };
    };
    assert.equal(await readSecretFromClipboard({}, { execFile, platform: "win32" }), "win-secret");
    assert.equal(usedCmd, "powershell.exe");
  });

  it("returns clear errors for missing tools, unsupported OS, and empty clipboard", async () => {
    const missing: ExecFileFn = async (file) => {
      throw enoent(file);
    };
    await assert.rejects(
      () => readSecretFromClipboard({}, { execFile: missing, platform: "linux" }),
      /No clipboard utility found/,
    );
    await assert.rejects(
      () => readSecretFromClipboard({}, { execFile: missing, platform: "freebsd" }),
      /not supported on platform/,
    );
    const empty: ExecFileFn = async () => ({ stdout: "", stderr: "" });
    await assert.rejects(
      () => readSecretFromClipboard({}, { execFile: empty, platform: "darwin" }),
      /Clipboard is empty/,
    );

    const failed: ExecFileFn = async () => {
      const err = new Error("exit 1") as Error & { code: number; stdout: string; stderr: string };
      err.code = 1;
      err.stdout = "CLIP-STDOUT-LEAK";
      err.stderr = "CLIP-STDERR-LEAK";
      throw err;
    };
    await assert.rejects(
      () => readSecretFromClipboard({}, { execFile: failed, platform: "darwin" }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.message.includes("CLIP-STDOUT-LEAK"), false);
        assert.equal(err.message.includes("CLIP-STDERR-LEAK"), false);
        assert.ok(err.message.includes("exit code 1"));
        return true;
      },
    );
  });
});

describe("readSecretFrom1Password", () => {
  it("invokes op read --no-newline without a shell", async () => {
    let captured: { file: string; args: readonly string[] } | undefined;
    const execFile: ExecFileFn = async (file, args) => {
      captured = { file, args };
      return { stdout: "op-secret-value", stderr: "" };
    };
    const result = await readSecretFrom1Password("op://Private/DB/password", { execFile });
    assert.equal(result, "op-secret-value");
    assert.deepEqual(captured, {
      file: "op",
      args: ["read", "--no-newline", "op://Private/DB/password"],
    });
  });

  it("rejects non-op:// references", async () => {
    const execFile: ExecFileFn = async () => {
      throw new Error("should not run");
    };
    await assert.rejects(() => readSecretFrom1Password("https://example.com/secret", { execFile }), /op:\/\//);
    await assert.rejects(() => readSecretFrom1Password("op://vault/only-two-parts", { execFile }), /op:\/\//);
  });

  it("handles missing op CLI and errors without exposing stdout or stderr", async () => {
    const missing: ExecFileFn = async () => {
      throw enoent("op");
    };
    await assert.rejects(() => readSecretFrom1Password("op://Vault/Item/field", { execFile: missing }), /not found on PATH/);

    const failed: ExecFileFn = async () => {
      const err = new Error("exit 1") as Error & { code: number; stdout: string; stderr: string };
      err.code = 1;
      err.stdout = "DO-NOT-LEAK-STDOUT";
      err.stderr = "DO-NOT-LEAK-STDERR";
      throw err;
    };
    await assert.rejects(
      () => readSecretFrom1Password("op://Vault/Item/field", { execFile: failed }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.message.includes("DO-NOT-LEAK-STDOUT"), false);
        assert.equal(err.message.includes("DO-NOT-LEAK-STDERR"), false);
        assert.ok(err.message.includes("exit code 1"));
        return true;
      },
    );
  });
});
