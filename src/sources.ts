import { execFile as nodeExecFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { envVarNameSchema, opReferenceSchema } from "./validation.ts";

const execFileAsync = promisify(nodeExecFile);

export const DEFAULT_MAX_SECRET_BYTES = 1024 * 1024; // 1 MiB

export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: { encoding: "utf8"; timeout: number; maxBuffer: number },
) => Promise<{ stdout: string; stderr: string }>;

export interface SourceDeps {
  execFile?: ExecFileFn | undefined;
  platform?: NodeJS.Platform | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}

const defaultExecFile: ExecFileFn = (file, args, options) =>
  execFileAsync(file, args, options);

function getErrCode(err: unknown): string | undefined {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function getSafeStderr(err: unknown): string | undefined {
  if (err && typeof err === "object" && "stderr" in err) {
    const stderr = (err as { stderr?: unknown }).stderr;
    if (typeof stderr === "string") {
      const trimmed = stderr.trim();
      return trimmed.length > 0 ? trimmed.slice(0, 300) : undefined;
    }
  }
  return undefined;
}

function maybeTrimTrailingNewline(value: string, trim: boolean): string {
  return trim ? value.replace(/\r?\n$/, "") : value;
}

export async function readSecretFromFile(
  filePath: string,
  options: { trimTrailingNewline?: boolean | undefined; maxBytes?: number | undefined } = {},
): Promise<string> {
  if (!filePath || filePath.includes("\0")) {
    throw new Error("Invalid file path.");
  }
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SECRET_BYTES;
  const trim = options.trimTrailingNewline ?? true;

  let info;
  try {
    info = await stat(filePath);
  } catch (err) {
    const code = getErrCode(err);
    throw new Error(
      code === "ENOENT"
        ? `File not found: ${filePath}`
        : `Unable to stat file "${filePath}": ${code ?? "error"}`,
    );
  }

  if (!info.isFile()) {
    throw new Error(`Path is not a regular file: ${filePath}`);
  }
  if (info.size > maxBytes) {
    throw new Error(`File exceeds maximum allowed size of ${maxBytes} bytes.`);
  }

  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (err) {
    const code = getErrCode(err);
    throw new Error(`Unable to read file "${filePath}": ${code ?? "error"}`);
  }

  const value = maybeTrimTrailingNewline(raw, trim);
  if (value.length === 0) {
    throw new Error(`File "${filePath}" is empty.`);
  }
  return value;
}

export function readSecretFromEnv(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  options: { label?: string } = {},
): string {
  const parsed = envVarNameSchema.safeParse(name);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid environment variable name.");
  }
  const label = options.label ?? "Environment variable";
  const value = Object.hasOwn(env, parsed.data) ? env[parsed.data] : undefined;
  if (value === undefined || value.length === 0) {
    throw new Error(`${label} "${parsed.data}" is unset or empty.`);
  }
  return value;
}

export function getClipboardCommands(platform: NodeJS.Platform): ReadonlyArray<{ cmd: string; args: readonly string[] }> {
  switch (platform) {
    case "darwin":
      return [{ cmd: "pbpaste", args: [] }];
    case "linux":
      return [
        { cmd: "wl-paste", args: ["--no-newline"] },
        { cmd: "xclip", args: ["-selection", "clipboard", "-o"] },
        { cmd: "xsel", args: ["--clipboard", "--output"] },
      ];
    case "win32":
      return [
        {
          cmd: "powershell.exe",
          args: ["-NoProfile", "-NonInteractive", "-Command", "Get-Clipboard -Raw"],
        },
      ];
    default:
      return [];
  }
}

export async function readSecretFromClipboard(
  options: { trimTrailingNewline?: boolean | undefined; maxBytes?: number | undefined } = {},
  deps: SourceDeps = {},
): Promise<string> {
  const execFile = deps.execFile ?? defaultExecFile;
  const platform = deps.platform ?? process.platform;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SECRET_BYTES;
  const trim = options.trimTrailingNewline ?? false;

  const commands = getClipboardCommands(platform);
  if (commands.length === 0) {
    throw new Error(`Clipboard reading is not supported on platform "${platform}".`);
  }

  let foundAny = false;
  for (const { cmd, args } of commands) {
    try {
      const { stdout } = await execFile(cmd, args, {
        encoding: "utf8",
        timeout: 10_000,
        maxBuffer: maxBytes,
      });
      foundAny = true;
      const value = maybeTrimTrailingNewline(stdout, trim);
      if (value.length === 0) {
        throw new Error("Clipboard is empty.");
      }
      return value;
    } catch (err) {
      if (getErrCode(err) === "ENOENT") {
        continue;
      }
      if (err instanceof Error && err.message === "Clipboard is empty.") {
        throw err;
      }
      const stderr = getSafeStderr(err);
      throw new Error(
        stderr
          ? `Failed to read clipboard using ${cmd}: ${stderr}`
          : `Failed to read clipboard using ${cmd}.`,
      );
    }
  }

  if (!foundAny) {
    const names = commands.map((c) => c.cmd).join(", ");
    throw new Error(
      `No clipboard utility found for platform "${platform}". Tried: ${names}.`,
    );
  }
  throw new Error("Unable to read clipboard.");
}

export async function readSecretFrom1Password(
  reference: string,
  deps: SourceDeps = {},
): Promise<string> {
  const parsed = opReferenceSchema.safeParse(reference);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid 1Password reference.");
  }

  const execFile = deps.execFile ?? defaultExecFile;
  try {
    const { stdout } = await execFile("op", ["read", "--no-newline", parsed.data], {
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: DEFAULT_MAX_SECRET_BYTES,
    });
    if (stdout.length === 0) {
      throw new Error("1Password reference resolved to an empty value.");
    }
    return stdout;
  } catch (err) {
    if (getErrCode(err) === "ENOENT") {
      throw new Error(
        "1Password CLI (`op`) was not found on PATH. Install it from https://developer.1password.com/docs/cli/.",
      );
    }
    if (err instanceof Error && err.message === "1Password reference resolved to an empty value.") {
      throw err;
    }
    const stderr = getSafeStderr(err);
    throw new Error(
      stderr
        ? `1Password CLI failed to read reference: ${stderr}`
        : "1Password CLI failed to read reference.",
    );
  }
}
