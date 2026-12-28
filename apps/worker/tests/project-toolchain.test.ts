import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { executeCodingTool } from "../src/tools/file-tools.js";
import {
  discoverProjectToolchain,
  findToolchainCommand,
} from "../src/tools/project-toolchain.js";
import { inferRequiredCheckScripts } from "../src/tools/worker-verification.js";

/**
 * Invariant §1 says acceptance evidence comes from the project's own toolchain, and adding a language
 * must be data rather than a new code path. Before this file, `run_check` could only run a
 * `package.json` script and `install_dependencies` only `npm install`, so a Python, Rust, or Go
 * project received checks it could not execute (BOARD F-003).
 *
 * The point of these tests is not that the platform knows many toolchains; it is that **the
 * repository decides**, and that a repository declaring nothing produces a refusal rather than a
 * default.
 */

function checkout(): string {
  return mkdtempSync(join(tmpdir(), "kampaku-toolchain-"));
}

describe("project toolchain discovery", () => {
  it("finds nothing in a checkout that declares nothing, instead of assuming one", async () => {
    const root = checkout();
    try {
      const toolchain = await discoverProjectToolchain(root);
      expect(toolchain.profiles).toEqual([]);
      expect(toolchain.commands).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reads a Python project's own test command", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "requirements.txt"), "pytest==8.3.0\n");
      const toolchain = await discoverProjectToolchain(root);
      const test = findToolchainCommand(toolchain, "test");

      expect(toolchain.profiles.map((profile) => profile.id)).toContain("python");
      expect(test).toMatchObject({ command: "python", args: ["-m", "pytest", "-q"] });
      expect(test?.evidence).toContain("requirements.txt");
      // No Node marker exists in this checkout, so nothing may be offered for one.
      expect(toolchain.commands.map((command) => command.command)).not.toContain("npm");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not invent pytest from Python packaging alone", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "setup.cfg"), "[metadata]\nname = demo\n");
      mkdirSync(join(root, "tests"));
      writeFileSync(join(root, "tests", "test_demo.py"), "import unittest\n");
      const toolchain = await discoverProjectToolchain(root);
      expect(toolchain.profiles.map((profile) => profile.id)).toContain("python");
      expect(findToolchainCommand(toolchain, "test")).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("requires declarations for Poetry checks", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "pyproject.toml"), '[tool.poetry]\nname = "demo"\n');
      const initial = await discoverProjectToolchain(root);
      expect(initial.commands.map((command) => command.name)).toEqual(["install"]);
      writeFileSync(join(root, "pyproject.toml"), '[tool.poetry]\nname = "demo"\n[tool.pytest.ini_options]\n[tool.ruff]\n');
      const declared = await discoverProjectToolchain(root);
      expect(findToolchainCommand(declared, "test")).toMatchObject({ command: "poetry", args: ["run", "pytest"] });
      expect(findToolchainCommand(declared, "lint")).toMatchObject({ command: "poetry", args: ["run", "ruff", "check", "."] });
      expect(findToolchainCommand(declared, "typecheck")).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reads a Rust project's own commands", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "Cargo.toml"), '[package]\nname = "demo"\n');
      const toolchain = await discoverProjectToolchain(root);

      expect(findToolchainCommand(toolchain, "test")).toMatchObject({ command: "cargo", args: ["test"] });
      expect(findToolchainCommand(toolchain, "typecheck")).toMatchObject({ command: "cargo", args: ["check"] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("a Rust crate with an integration-tests directory keeps cargo test, not pytest", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "Cargo.toml"), '[package]\nname = "engine"\n');
      mkdirSync(join(root, "tests"), { recursive: true });
      writeFileSync(join(root, "tests", "add.rs"), "#[test]\nfn adds() { assert_eq!(2 + 2, 4); }\n");

      const toolchain = await discoverProjectToolchain(root);

      // A `tests/` directory is where a crate keeps integration tests; it is not a Python declaration.
      // Measured on suite 24's `s24r1`: `polyglot/engine` reported `python -m pytest -q` for a Cargo crate.
      expect(findToolchainCommand(toolchain, "test")).toMatchObject({ command: "cargo", args: ["test"] });
      expect(toolchain.profiles.map((profile) => profile.id)).not.toContain("python");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("resolves a polyglot repository's root toolchain and reports its nested packages", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "go.mod"), "module example.test/demo\n\ngo 1.22\n");
      mkdirSync(join(root, "apps", "service"), { recursive: true });
      writeFileSync(join(root, "apps", "service", "package.json"), JSON.stringify({ packageManager: "npm@10", scripts: { test: "exit 0" } }));

      const toolchain = await discoverProjectToolchain(root);

      // Root commands come from the language the repository root declares.
      expect(toolchain.profiles.map((profile) => profile.id)).toEqual(["go"]);
      expect(findToolchainCommand(toolchain, "test")).toMatchObject({ command: "go", args: ["test", "./..."] });

      // The nested package is reported with repository-relative evidence, not silently absorbed.
      expect(toolchain.packages).toHaveLength(1);
      expect(toolchain.packages[0].directory).toBe("apps/service");
      expect(toolchain.packages[0].profiles).toContainEqual({
        id: "node",
        evidence: ["apps/service/package.json"],
      });
      expect(toolchain.packages[0].commands[0].evidence).toContain("apps/service/package.json scripts.test");

      // And the limitation is stated rather than papered over: a check name has no directory.
      expect(toolchain.nearMisses.some((miss) => miss.reason.includes("apps/service"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("offers a Makefile target only when the target is declared, and explains the near miss", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "Makefile"), ".PHONY: build\nbuild:\n\tcc -o app main.c\n");
      const toolchain = await discoverProjectToolchain(root);

      expect(findToolchainCommand(toolchain, "build")).toMatchObject({ command: "make", args: ["build"] });
      expect(findToolchainCommand(toolchain, "test")).toBeUndefined();
      expect(toolchain.nearMisses).toContainEqual({
        name: "test",
        reason: "Makefile declares no test or check target",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reads the check commands a Python project exposes through its Makefile", async () => {
    // The suite-07 fixture shape, measured 2026-09-26: a Python package (`pyproject.toml`, `src/`,
    // `unittest` tests) whose two checks are `make check` and `make lint`. The plan's oracle is that every
    // command it names runs **in this project** — so a repository whose check target is called `check`
    // rather than `test` has to resolve, and nothing Node-shaped may appear beside it.
    const root = checkout();
    try {
      writeFileSync(join(root, "pyproject.toml"), "[project]\nname = \"textstats\"\nversion = \"0.1.0\"\n");
      writeFileSync(
        join(root, "Makefile"),
        "export PYTHONPATH := src\n\n.PHONY: check lint\n\ncheck:\n\tpython3 -m unittest discover -s tests -t . -v\n\nlint:\n\tpython3 -m compileall -q src tests\n",
      );
      const toolchain = await discoverProjectToolchain(root);

      expect(findToolchainCommand(toolchain, "test")).toMatchObject({
        command: "make",
        args: ["check"],
        evidence: ["Makefile target check"],
      });
      expect(findToolchainCommand(toolchain, "lint")).toMatchObject({
        command: "make",
        args: ["lint"],
      });
      // The repository declares no Node manifest, so no npm-shaped command may be offered for it.
      expect(toolchain.commands.map((command) => command.command)).not.toContain("npm");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("offers a Node check only for a script the manifest really declares", async () => {
    const root = checkout();
    try {
      writeFileSync(
        join(root, "package.json"),
        JSON.stringify({ name: "demo", packageManager: "npm@10", scripts: { test: "exit 0" } }),
      );
      const toolchain = await discoverProjectToolchain(root);

      expect(findToolchainCommand(toolchain, "test")).toMatchObject({ command: "npm", args: ["run", "test"] });
      // The manifest has no build script, so no build command may be offered.
      expect(findToolchainCommand(toolchain, "build")).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("run_check resolves to the project's own command", () => {
  it("does not leave Python bytecode in a checkout when its declared check imports a module", async () => {
    const root = checkout();
    try {
      mkdirSync(join(root, "sample"));
      writeFileSync(join(root, "pyproject.toml"), '[project]\nname = "sample"\n');
      writeFileSync(join(root, "sample", "__init__.py"), "VALUE = 1\n");
      writeFileSync(join(root, "Makefile"), "check:\n\tpython3 -c \"import sample\"\n");

      const result = JSON.parse(await executeCodingTool("run_check", { script: "test" }, root)) as {
        ok: boolean;
        command: string;
      };

      expect(result).toMatchObject({ ok: true, command: "make check" });
      expect(existsSync(join(root, "sample", "__pycache__"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("runs a Python project's pytest through the toolchain-neutral check name", async () => {
    const root = checkout();
    try {
      // A real, runnable pytest stand-in: the point is that the *resolved command* ran and its
      // output came back, not that pytest itself is installed on this host.
      writeFileSync(join(root, "requirements.txt"), "pytest\n");
      writeFileSync(
        join(root, "conftest.py"),
        "def test_ok():\n    assert True\n",
      );
      const result = JSON.parse(await executeCodingTool("run_check", { script: "test" }, root)) as {
        ok: boolean;
        command: string;
        evidence: string[];
      };

      // `python -m pytest` is the declared command, whatever its exit status on this host.
      expect(result.command).toBe("python -m pytest -q");
      expect(result.evidence).toContain("requirements.txt");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("runs a nested package's own check alongside the root check for a polyglot test name (F-280)", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "Makefile"), "check:\n\t@true\n");
      mkdirSync(join(root, "node-client"), { recursive: true });
      writeFileSync(
        join(root, "node-client", "package.json"),
        JSON.stringify({ name: "client", packageManager: "npm@10", scripts: { test: "node -e \"process.exit(1)\"" } }),
      );
      const result = JSON.parse(await executeCodingTool("run_check", { script: "test" }, root)) as {
        ok: boolean;
        command: string;
        output: string;
      };
      expect(result.ok).toBe(false);
      expect(result.command).toContain("make check");
      expect(result.command).toContain("npm run test");
      expect(result.output).toContain("node-client");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses a check the repository does not declare, and names what it found", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "go.mod"), "module example.test/demo\n");
      const failed = await executeCodingTool("run_check", { script: "lint" }, root).catch(
        (error: unknown) => String((error as Error).message),
      );

      // `lint` resolves for Go, so this must not be a refusal; assert the positive case instead.
      expect(JSON.parse(String(failed))).toMatchObject({ command: "go vet ./..." });

      const refused = await executeCodingTool("run_check", { script: "e2e" }, root).catch(
        (error: unknown) => String((error as Error).message),
      );
      expect(String(refused)).toContain('declares no "e2e" check');
      expect(String(refused)).toContain("Discovered toolchains: go (go.mod)");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses to guess a toolchain in a checkout that has none", async () => {
    const root = checkout();
    try {
      const refused = await executeCodingTool("run_check", { script: "test" }, root).catch(
        (error: unknown) => String((error as Error).message),
      );

      expect(String(refused)).toContain('declares no "test" check');
      expect(String(refused)).toContain("No toolchain marker found among");
      expect(String(refused)).toContain("package.json");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails install_dependencies closed when nothing declares dependencies", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "build.zig"), "const std = @import(\"std\");\n");
      const refused = await executeCodingTool("install_dependencies", {}, root).catch(
        (error: unknown) => String((error as Error).message),
      );

      expect(String(refused)).toContain("declares no dependency manifest");
      expect(String(refused)).toContain("Cargo.toml");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("required-check inference is toolchain-neutral", () => {
  it("requires a test check for a non-Node acceptance criterion", () => {
    // Before: a criterion naming pytest produced no required check at all — a silently empty gate.
    expect(inferRequiredCheckScripts("- pytest exits 0")).toEqual(["test"]);
    expect(inferRequiredCheckScripts("- cargo test exits 0")).toEqual(["test"]);
    expect(inferRequiredCheckScripts("- go test ./... exits 0")).toEqual(["test"]);
    expect(inferRequiredCheckScripts("- make check exits 0")).toEqual(["test"]);
    expect(inferRequiredCheckScripts("- mvn verify exits 0")).toEqual(["test"]);
  });

  it("does not add a phantom test requirement to an e2e-only criterion", () => {
    // `npm run test` is a prefix of `npm run test:e2e`, so without the lookahead an e2e criterion
    // also required `test`, demanding a check the criterion never asked for.
    expect(inferRequiredCheckScripts("- npm run test:e2e passes")).toEqual(["test:e2e"]);
    expect(inferRequiredCheckScripts("- npm test and npm run build pass")).toEqual(["build", "test"]);
  });

  it("requires build, typecheck, and lint for their non-Node equivalents", () => {
    expect(inferRequiredCheckScripts("- go build ./... exits 0")).toEqual(["build"]);
    expect(inferRequiredCheckScripts("- mypy reports no errors")).toEqual(["typecheck"]);
    expect(inferRequiredCheckScripts("- cargo clippy is clean")).toEqual(["lint"]);
  });

  it("requires a test check for a criterion that names the repository's own check script", () => {
    // Measured 2026-11-05 on suite 19: a legacy checkout's only check is `./run-tests.sh`, and this vocabulary
    // knew no such shape, so the job required no check and its one attempt to run the check was refused by the
    // work-item policy.
    expect(inferRequiredCheckScripts("- `./run-tests.sh` exits 0")).toEqual(["test"]);
    expect(inferRequiredCheckScripts("- cd /srv/legacy && ./run-tests.sh exits 0")).toEqual(["test"]);
    expect(inferRequiredCheckScripts("- scripts/check.sh exits 0")).toEqual(["test"]);
    // Controls: a document whose name contains "check" is not a check, and a harmless script is not one either.
    expect(inferRequiredCheckScripts("- `checklist.md` exists")).toEqual([]);
    expect(inferRequiredCheckScripts("- `install.sh` exits 0")).toEqual([]);
  });
});

describe("a repository whose only check is a script it declares (suite 19)", () => {
  it("offers `test` as the checkout's own script, with the file as evidence", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "run-tests.sh"), "#!/bin/sh\necho ok\n", { mode: 0o755 });
      const toolchain = await discoverProjectToolchain(root);
      const test = findToolchainCommand(toolchain, "test");
      expect(test?.command).toBe("./run-tests.sh");
      expect(test?.evidence).toEqual(["run-tests.sh (executable check script)"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("runs it through run_check, so the failure a legacy checkout has can be observed", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "run-tests.sh"), "#!/bin/sh\necho 'legacy check says no'\nexit 1\n", { mode: 0o755 });
      const output = JSON.parse(await executeCodingTool("run_check", { script: "test" }, root)) as {
        ok: boolean;
        command: string;
        output: string;
      };
      expect(output.ok).toBe(false);
      expect(output.command).toBe("./run-tests.sh");
      expect(output.output).toContain("legacy check says no");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("offers nothing when the script is not executable, rather than inventing a command", async () => {
    const root = checkout();
    try {
      writeFileSync(join(root, "run-tests.sh"), "#!/bin/sh\nexit 0\n", { mode: 0o644 });
      const toolchain = await discoverProjectToolchain(root);
      expect(findToolchainCommand(toolchain, "test")).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
