import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Command } from "commander";
import { createAppContext, createCoreClient, detectWorkspaceRoot, loadWorkspaceEnv } from "../context.js";
import {
  resolveEndpointKeyForDev,
  waitForEndpoint,
} from "../dev-endpoint.js";
import { sleep, stopListenersOnPort } from "../port.js";

/**
 * What a started stack with no default project has to say for itself.
 *
 * Starting the stack is not opening a work order, and the product already refuses a turn honestly in that
 * state — `ensureChatPreflight` answers `No project found. Run `kampaku bootstrap` first.` Measured on a
 * fresh data dir (BOARD F-110, run `s01r8`): `/api/v1/projects` answered `{"projects":[]}`,
 * `bootstrap_state` held no `default_project`, the stack came up healthy — Core, worker, web, `/api/v1/health`
 * ok, `workersOnline: 1` — and **no chat turn could be driven** until `kampaku bootstrap` was run by hand.
 *
 * The answer is to say the same thing at the moment the operator would otherwise think the factory is ready,
 * and to say it without creating anything: suite 01's oracle reads a fresh instance's contents, so a start
 * path that quietly wrote a project would change what that suite measures. What `serve` does create it keeps
 * creating (the platform team and the projects folder); the project itself stays the operator's step.
 */
export function missingProjectNotice(hasDefaultProject: boolean, coreUrl: string): string | undefined {
  if (hasDefaultProject) return undefined;
  return [
    `No default project on ${coreUrl}, so no chat turn can be accepted yet.`,
    "Run: kampaku bootstrap",
    "(Creates the default Kampaku project, the front-office agent and the allowed projects folder.)",
  ].join("\n");
}

interface DevOptions {
  noWorker?: boolean;
  /**
   * `false` when the operator passed `--no-model-endpoint`. Named for what it does: it controls starting
   * a **local** endpoint service, which is a convenience, not the endpoint contract.
   */
  modelEndpoint?: boolean;
  noWeb?: boolean;
  webPort?: string;
  planner?: "stub" | "llm";
  agent?: "stub" | "llm";
}

export function registerDevCommand(program: Command) {
  program
    .command("dev")
    .alias("up")
    .description("Start the full Kampaku stack (the model endpoint, Core, Worker, Web UI)")
    .option("--no-worker", "Start without Worker")
    .option("--no-model-endpoint", "Do not start a local model endpoint service")
    .option("--no-web", "Do not start apps/web")
    .option("--web-port <port>", "Web UI port (default: KAMPAKU_WEB_PORT, 28002 in the declared port block)")
    .option("--planner <mode>", "Planner mode: stub or llm")
    .option("--agent <mode>", "Kampaku chat agent mode: stub or llm")
    .action(async (options: DevOptions) => {
      await runDevStack(options);
    });
}

function modeLabel(value: string | undefined, fallback: string): string {
  switch (value) {
    case undefined: return fallback;
    case "stub": return "stub";
    case "llm": return "llm";
    case "endpoint": return "endpoint";
    case "echo": return "echo";
    case "model": return "model";
    case "openai-compatible": return "openai-compatible";
    default: return "unknown";
  }
}

export async function runDevStack(options: DevOptions = {}): Promise<void> {
  const workspace = detectWorkspaceRoot();
  loadWorkspaceEnv(workspace);
  const { config } = createAppContext();
  const env: NodeJS.ProcessEnv = { ...process.env };

  if (options.planner) {
    env.KAMPAKU_PLANNER = options.planner;
    process.env.KAMPAKU_PLANNER = options.planner;
  }

  if (options.agent) {
    env.KAMPAKU_AGENT = options.agent;
    process.env.KAMPAKU_AGENT = options.agent;
  }

  const webPort = options.webPort ? Number(options.webPort) : config.webPort;
  env.KAMPAKU_WEB_PORT = String(webPort);
  env.KAMPAKU_CORE_URL = config.coreUrl;
  env.NEXT_PUBLIC_KAMPAKU_API_URL = config.coreUrl;

  stopBackgroundServices(config.dataDir);

  const stoppedOnPort = stopListenersOnPort(config.corePort);
  if (stoppedOnPort.length > 0) {
    console.log(
      `Stopped previous listener(s) on port ${config.corePort}: ${stoppedOnPort.join(", ")}`,
    );
    await sleep(500);
  }

  if (!options.noWeb) {
    const stoppedWeb = stopListenersOnPort(webPort);
    if (stoppedWeb.length > 0) {
      console.log(`Stopped previous listener(s) on port ${webPort}: ${stoppedWeb.join(", ")}`);
      await sleep(500);
    }
  }

  const children: ChildProcess[] = [];
  const shutdown = () => {
    for (const child of children) {
      child.kill("SIGTERM");
    }
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  console.log("Kampaku stack");
  console.log(`  workspace:  ${workspace}`);
  console.log(`  core url:   ${config.coreUrl}`);
  console.log(`  web ui:     ${options.noWeb ? "(disabled)" : `http://localhost:${webPort}`}`);
  console.log(`  planner:    ${modeLabel(env.KAMPAKU_PLANNER, "stub")}`);
  console.log(`  agent:      ${modeLabel(env.KAMPAKU_AGENT, "stub")}`);
  console.log(`  executor:   ${modeLabel(env.KAMPAKU_EXECUTOR, "endpoint")}`);
  console.log("  Press Ctrl+C to stop");
  console.log("");

  if (options.modelEndpoint !== false && shouldStartEndpointService(env)) {
    maybeStartEndpointService(workspace, env, children);
    const baseUrl = env.KAMPAKU_MODEL_BASE_URL ?? "http://localhost:3001/v1";
    const ready = await waitForEndpoint(baseUrl);
    if (!ready) {
      console.warn("the model endpoint did not become ready in time; LLM modes may fail.");
    } else {
      await resolveEndpointKeyForDev(workspace, env);
    }
  }

  const coreDir = join(workspace, "apps/core");
  const workerDir = join(workspace, "apps/worker");
  const webDir = join(workspace, "apps/web");

  children.push(spawnWatchedProcess("core", coreDir, ["serve"], env, config.dataDir));

  if (!options.noWorker) {
    const client = createCoreClient(config);
    console.log("Waiting for Core to become healthy...");
    await client.waitForHealth(60_000);
    children.push(spawnWatchedProcess("worker", workerDir, ["run"], env, config.dataDir));
  }

  if (!options.noWeb) {
    ensureWebDependencies(webDir);
    applyLanDevOrigins(env);
    children.push(spawnWebProcess(webDir, webPort, env, config.dataDir));
  }

  await reportMissingDefaultProject(createCoreClient(config), config.coreUrl);

  await new Promise(() => {});
}

/**
 * Prints the missing-project notice when the stack that just came up has no default project.
 *
 * Printed **after** the services are up, not instead of starting them: a stack with no project still
 * serves the UI, `/api/v1/health` and every read surface, and an operator may be starting it to create
 * the project through one of those. It never throws and never exits — a failed probe is a fact about the
 * notice, not a reason to take down a running stack.
 */
async function reportMissingDefaultProject(
  client: ReturnType<typeof createCoreClient>,
  coreUrl: string,
): Promise<void> {
  let hasDefaultProject: boolean;
  try {
    hasDefaultProject = (await client.getDefaultProject()) !== undefined;
  } catch {
    return;
  }

  const notice = missingProjectNotice(hasDefaultProject, coreUrl);
  if (!notice) return;

  console.log("");
  console.warn(notice);
}

function detectLanDevOrigins(): string[] {
  const hosts: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      hosts.push(entry.address);
    }
  }
  return hosts;
}

function applyLanDevOrigins(env: NodeJS.ProcessEnv) {
  const lanHosts = detectLanDevOrigins();
  if (lanHosts.length === 0) return;

  const existing =
    env.KAMPAKU_ALLOWED_DEV_ORIGINS?.split(",").map((value) => value.trim()).filter(Boolean) ??
    [];

  env.KAMPAKU_ALLOWED_DEV_ORIGINS = [...new Set([...existing, ...lanHosts])].join(",");
}

function spawnWatchedProcess(
  label: string,
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  dataDir: string,
): ChildProcess {
  const child = spawn("npx", ["tsx", "watch", "src/cli.ts", ...args], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (child.pid) {
    writePidFile(dataDir, label, child.pid);
  }

  pipeWithPrefix(label, child.stdout);
  pipeWithPrefix(label, child.stderr);

  child.on("exit", (code, signal) => {
    clearPidFile(dataDir, label);
    if (signal) {
      console.error(`[${label}] exited due to signal ${signal}`);
    } else if (code && code !== 0) {
      console.error(`[${label}] exited with code ${code}`);
    }
  });

  return child;
}

function spawnWebProcess(
  cwd: string,
  port: number,
  env: NodeJS.ProcessEnv,
  dataDir: string,
): ChildProcess {
  const child = spawn("npm", ["run", "dev", "--", "-p", String(port)], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (child.pid) {
    writePidFile(dataDir, "web", child.pid);
  }

  pipeWithPrefix("web", child.stdout);
  pipeWithPrefix("web", child.stderr);

  child.on("exit", (code, signal) => {
    clearPidFile(dataDir, "web");
    if (signal) {
      console.error(`[web] exited due to signal ${signal}`);
    } else if (code && code !== 0) {
      console.error(`[web] exited with code ${code}`);
    }
  });

  return child;
}

function ensureWebDependencies(webDir: string): void {
  if (!existsSync(webDir)) {
    throw new Error(`apps/web not found at ${webDir}`);
  }
  if (!existsSync(join(webDir, "node_modules"))) {
    console.log("[web] Installing dependencies...");
    const result = spawnSync("npm", ["install"], { cwd: webDir, stdio: "inherit" });
    if (result.status !== 0) {
      throw new Error(`npm install failed in ${webDir}`);
    }
  }
}

function writePidFile(dataDir: string, name: string, pid: number) {
  const runDir = join(dataDir, "run");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, `${name}.pid`), String(pid));
}

function clearPidFile(dataDir: string, name: string) {
  const path = join(dataDir, "run", `${name}.pid`);
  if (existsSync(path)) unlinkSync(path);
}

function pipeWithPrefix(label: string, stream: NodeJS.ReadableStream | null) {
  if (!stream) return;

  const reader = createInterface({ input: stream });
  reader.on("line", (line) => {
    console.log(`[${label}] ${line}`);
  });
}

function stopBackgroundServices(dataDir: string) {
  const runDir = join(dataDir, "run");
  for (const name of ["web", "worker", "core", "endpoint"]) {
    const pidFile = join(runDir, `${name}.pid`);
    if (!existsSync(pidFile)) continue;

    const pid = readFileSync(pidFile, "utf8").trim();
    if (pid === "docker") {
      unlinkSync(pidFile);
      continue;
    }

    const numericPid = Number(pid);
    if (!Number.isNaN(numericPid)) {
      try {
        process.kill(numericPid, 0);
        process.kill(numericPid, "SIGTERM");
      } catch {
        // Process is not running.
      }
    }

    unlinkSync(pidFile);
  }
}

function shouldStartEndpointService(env: NodeJS.ProcessEnv): boolean {
  if (env.KAMPAKU_START_MODEL_ENDPOINT === "false") return false;

  const planner = env.KAMPAKU_PLANNER ?? "llm";
  const agent = env.KAMPAKU_AGENT ?? "stub";
  const startMode = env.KAMPAKU_START_MODEL_ENDPOINT ?? "auto";
  if (planner === "stub" && agent === "stub" && startMode === "auto") {
    console.log(
      "Local model endpoint skipped (KAMPAKU_PLANNER=stub and KAMPAKU_AGENT=stub). Set " +
      "KAMPAKU_START_MODEL_ENDPOINT=true to include it.",
    );
    return false;
  }

  return true;
}

function maybeStartEndpointService(
  workspace: string,
  env: NodeJS.ProcessEnv,
  children: ChildProcess[],
) {
  if (!shouldStartEndpointService(env)) return;

  const child = spawn("docker", ["compose", "up", "-d", "endpoint"], {
    cwd: workspace,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  pipeWithPrefix("endpoint", child.stdout);
  pipeWithPrefix("endpoint", child.stderr);
  children.push(child);
}
