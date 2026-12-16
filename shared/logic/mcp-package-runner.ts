import type { McpServerConfig } from "@getpaseo/protocol/agent-types";

export interface PackageRunnerWarning {
  readonly serverName: string;
  readonly runner: string;
  readonly packageSpec: string;
  readonly registry: string;
  readonly commandLine: string;
}

const NPM_REGISTRY = "npm registry (https://registry.npmjs.org or configured npm registry)";
const PYPI_REGISTRY = "PyPI (https://pypi.org or configured Python package index)";
const GO_PROXY = "Go module proxy (https://proxy.golang.org or configured GOPROXY)";

function baseExecutable(command: string): string {
  const trimmed = command.trim();
  const slashIdx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const base = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed;
  return base.replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
}

function findFlagValue(args: readonly string[], flags: readonly string[]): string | null {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    for (const flag of flags) {
      if (arg === flag && i + 1 < args.length) {
        return args[i + 1]!;
      }
      if (arg.startsWith(`${flag}=`)) {
        return arg.slice(flag.length + 1);
      }
    }
  }
  return null;
}

const VALUE_FLAGS = new Set([
  "-p",
  "--package",
  "--from",
  "--with",
  "--python",
  "--registry",
  "--index-url",
  "--extra-index-url",
  "--index",
  "--default-index",
  "-c",
  "--cache",
  "--userconfig",
]);

function firstPositional(args: readonly string[], startIndex = 0): string | null {
  for (let i = startIndex; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === "--") {
      return args[i + 1] ?? null;
    }
    if (arg.startsWith("-")) {
      if (!arg.includes("=") && VALUE_FLAGS.has(arg)) {
        i += 1;
      }
      continue;
    }
    return arg;
  }
  return null;
}

function registryFromSpec(spec: string, fallback: string, explicitRegistry: string | null): string {
  if (explicitRegistry) return explicitRegistry;
  if (/^https?:\/\//i.test(spec)) {
    try {
      return new URL(spec).origin;
    } catch {
      return spec;
    }
  }
  if (/^git\+/i.test(spec) || /^github:/i.test(spec)) {
    return "Git repository specified in the package argument";
  }
  if (/^jsr:/i.test(spec)) return "JSR (https://jsr.io)";
  if (/^npm:/i.test(spec)) return NPM_REGISTRY;
  return fallback;
}

/**
 * Detects whether a configured stdio MCP server invokes a package runner
 * (such as `npx`, `pnpx`, `bunx`, `uvx`, `pipx`, `deno run`, or `go run`)
 * that may download and execute remote packages when started.
 */
export function detectPackageRunner(
  serverName: string,
  config: McpServerConfig | undefined,
): PackageRunnerWarning | null {
  if (!config || config.type !== "stdio") return null;
  const cmd = config.command.trim();
  if (!cmd) return null;

  const args = [...(config.args ?? [])];
  const exe = baseExecutable(cmd);
  const commandLine = [cmd, ...args].join(" ");
  const explicitRegistry = findFlagValue(args, ["--registry", "--index-url", "--index", "--default-index"]);

  // Direct JS/TS package runners: npx, pnpx, bunx
  if (exe === "npx" || exe === "pnpx" || exe === "bunx") {
    const pkg = findFlagValue(args, ["-p", "--package"]) ?? firstPositional(args) ?? "(unspecified npm package)";
    return {
      serverName,
      runner: exe,
      packageSpec: pkg,
      registry: registryFromSpec(pkg, NPM_REGISTRY, explicitRegistry),
      commandLine,
    };
  }

  // Subcommand JS/TS package runners: pnpm dlx/exec, yarn dlx, bun x, npm exec
  if (
    (exe === "pnpm" && (args[0] === "dlx" || args[0] === "exec")) ||
    (exe === "yarn" && args[0] === "dlx") ||
    (exe === "bun" && args[0] === "x") ||
    (exe === "npm" && args[0] === "exec")
  ) {
    const sub = args[0]!;
    const pkg = findFlagValue(args.slice(1), ["-p", "--package"]) ?? firstPositional(args, 1) ?? "(unspecified npm package)";
    return {
      serverName,
      runner: `${exe} ${sub}`,
      packageSpec: pkg,
      registry: registryFromSpec(pkg, NPM_REGISTRY, explicitRegistry),
      commandLine,
    };
  }

  // Python package runners: uvx, uv tool run, pipx run
  if (exe === "uvx") {
    const pkg = findFlagValue(args, ["--from"]) ?? firstPositional(args) ?? "(unspecified Python package)";
    return {
      serverName,
      runner: "uvx",
      packageSpec: pkg,
      registry: registryFromSpec(pkg, PYPI_REGISTRY, explicitRegistry),
      commandLine,
    };
  }
  if (exe === "uv" && args[0] === "tool" && args[1] === "run") {
    const pkg = findFlagValue(args.slice(2), ["--from"]) ?? firstPositional(args, 2) ?? "(unspecified Python package)";
    return {
      serverName,
      runner: "uv tool run",
      packageSpec: pkg,
      registry: registryFromSpec(pkg, PYPI_REGISTRY, explicitRegistry),
      commandLine,
    };
  }
  if (exe === "pipx" && args[0] === "run") {
    const pkg = findFlagValue(args.slice(1), ["--spec"]) ?? firstPositional(args, 1) ?? "(unspecified Python package)";
    return {
      serverName,
      runner: "pipx run",
      packageSpec: pkg,
      registry: registryFromSpec(pkg, PYPI_REGISTRY, explicitRegistry),
      commandLine,
    };
  }

  // Deno remote/registry run: deno run npm:... / jsr:... / https://...
  if (exe === "deno" && args[0] === "run") {
    const target = firstPositional(args, 1);
    if (target && /^(?:npm:|jsr:|https?:\/\/)/i.test(target)) {
      return {
        serverName,
        runner: "deno run",
        packageSpec: target,
        registry: registryFromSpec(target, "remote URL", explicitRegistry),
        commandLine,
      };
    }
  }

  // Go remote module run: go run example.com/pkg@latest
  if (exe === "go" && args[0] === "run") {
    const target = firstPositional(args, 1);
    if (target && target.includes("/") && target.includes(".") && !target.startsWith(".")) {
      return {
        serverName,
        runner: "go run",
        packageSpec: target,
        registry: GO_PROXY,
        commandLine,
      };
    }
  }

  return null;
}
