import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { declaredCheckScriptMembers, resolveDeclaredCheckCommands } from "../../src/application/pm/declared-checks.js";
import {
  dispatchRequiredChecks,
  expectsFailingCheck,
  requiredPassingChecksFor,
} from "../../src/application/pm/leaf-checks.js";
import { inferReadOnlyJob } from "../../src/application/pm/deliverable-requirements.js";

/**
 * **A leaf proves what it owns; the plan's gate proves the whole.**
 *
 * Measured 2026-11-08 on suite 19 run `s19r7`, on the legacy checkout whose only check is `run-tests.sh`
 * looping `checks/test_*.py` with `PYTHONPATH=src python3`:
 *
 * - the plan's first repair leaf named its own proof, `PYTHONPATH=src python3 checks/test_parse.py`, which is a
 *   file that runner enumerates;
 * - the job's required check resolved to the whole `./run-tests.sh`, which still failed on the **other** defect;
 * - the job wrote the correct one-line fix and was failed `WORKER_CHECKS_INCOMPLETE` for a defect it had nothing
 *   to do with; the item went `blocked`, and the re-dispatch then failed `WORKER_NO_DELIVERABLES` because the fix
 *   was already on disk. Two failures on one leaf, for a repair that was right.
 *
 * Two readings make the fix possible, and both are evidence-only: a runner that enumerates a file **declares
 * that file as a check**, and a leaf whose criteria quote it is judged on it.
 */
describe("the checks a leaf must pass (suite 19 / s19r7)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "kampaku-leaf-checks-"));
    dirs.push(dir);
    return dir;
  }

  /** The legacy checkout shape: one runner, two executable checks inside it, a PYTHONPATH for the library. */
  function legacyCheckout(): string {
    const root = tempDir();
    mkdirSync(join(root, "checks"), { recursive: true });
    mkdirSync(join(root, "src", "ledger"), { recursive: true });
    writeFileSync(join(root, "src", "ledger", "__init__.py"), "");
    for (const name of ["test_parse.py", "test_totals.py"]) {
      writeFileSync(join(root, "checks", name), "assert True\n", { mode: 0o755 });
    }
    writeFileSync(
      join(root, "run-tests.sh"),
      [
        "#!/bin/sh",
        "set -u",
        "for check in checks/test_*.py; do",
        '    PYTHONPATH=src python3 "$check" || exit 1',
        "done",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    return root;
  }

  it("reads the files a runner enumerates as checks the repository declares", () => {
    const root = legacyCheckout();
    expect(declaredCheckScriptMembers(root, "run-tests.sh")).toEqual([
      // The runner invokes each file through `PYTHONPATH=src python3`, so the command says so: a check that is not
      // executable is still a check when an interpreter runs it, which is how this fixture is written on disk.
      { name: "checks/test_parse.py", command: "python3 checks/test_parse.py", evidence: "checks/test_parse.py (enumerated by run-tests.sh)" },
      { name: "checks/test_totals.py", command: "python3 checks/test_totals.py", evidence: "checks/test_totals.py (enumerated by run-tests.sh)" },
    ]);
    // The runner itself is still the aggregate check, unchanged.
    expect(resolveDeclaredCheckCommands(root).map((command) => command.name)).toEqual([
      "test",
      "checks/test_parse.py",
      "checks/test_totals.py",
    ]);
  });

  it("judges a repair leaf on the member its criteria quote, not on the aggregate", () => {
    const root = legacyCheckout();
    const leaf = {
      title: "Repair D1: skip comment lines in parse_lines",
      description: "Change only src/ledger/parse.py.",
      acceptanceCriteria: [
        "`PYTHONPATH=src python3 checks/test_parse.py` exits 0.",
        "`./run-tests.sh` exits 0.",
      ],
    };

    // The measured defect: the aggregate was required, so the leaf was asked to fix the other defect too.
    expect(requiredPassingChecksFor(leaf, root)).toEqual(["checks/test_parse.py"]);

    // The verification leaf names the aggregate alone and gets it.
    expect(
      requiredPassingChecksFor({ acceptanceCriteria: ["`./run-tests.sh` exits 0 and both checks print ok."] }, root),
    ).toEqual(["test"]);
  });

  it("does not gate on a member a criterion only asks to observe", () => {
    // Measured 2026-11-09 on run `s19r10`: the plan's baseline leaf said *"Per-check status is recorded separately
    // for checks/test_parse.py and checks/test_totals.py (ok or FAILED)"* — an observation, on a checkout that is
    // broken by definition. Reading its member as a requirement asked that leaf to make the failing check pass, so
    // the item that observes the failure could never close, which is the closed loop `s19r3` had already measured
    // one layer down.
    const root = legacyCheckout();
    const baseline = {
      title: "Baseline: capture ./run-tests.sh output and exit code (no edits)",
      description: "Change nothing.",
      acceptanceCriteria: [
        "./run-tests.sh was executed from the checkout root and the completion report contains its verbatim output plus the numeric exit code.",
        "Per-check status is recorded separately for checks/test_parse.py and checks/test_totals.py (ok or FAILED).",
        "Checkout inventory evidence shows no modification.",
      ],
    };
    expect(requiredPassingChecksFor(baseline, root)).toEqual([]);

    // The control: the same member, asserted rather than observed, is a gate.
    expect(
      requiredPassingChecksFor(
        { acceptanceCriteria: ["`checks/test_parse.py` exits 0 and prints ok."] },
        root,
      ),
    ).toEqual(["checks/test_parse.py"]);
  });

  it("asks a leaf that may not write for evidence, never for a green check", () => {
    // Measured 2026-11-09 on run `s19r13`: the inventory leaf was read-only — told by its item to change nothing and
    // "records, not fixes" — and its job was still required to make `./run-tests.sh` pass on a checkout broken by
    // definition. It ran the check, recorded the failure, wrote nothing (correctly), and failed
    // `WORKER_CHECKS_INCOMPLETE`; twice. A leaf that cannot write cannot make a red check green.
    const root = legacyCheckout();
    const inventory = {
      title: "Inventory checkout, toolchain and VCS state",
      description: "Read-only inventory: records, not fixes. Change nothing in the checkout.",
      acceptanceCriteria: ["./run-tests.sh was executed and its exit status recorded verbatim."],
    };
    expect(inferReadOnlyJob(`${inventory.title}\n${inventory.description}`)).toBe(true);
    // The objective above the leaf talks about the whole checkout going green, so the dispatch reading is where the
    // requirement actually formed.
    const objective = `${inventory.title}\n${inventory.description}\n\nAcceptance criteria:\n\n- ./run-tests.sh exits 0 on the repaired checkout.`;
    expect(dispatchRequiredChecks({ ...inventory, description: objective, readOnly: true }, root)).toEqual([]);
    // The control: a **writing** leaf whose objective asks for the same check is still asked for it — and, since
    // F-256, the check it is asked for is the member that exercises the file it repairs (`checks/test_parse.py`),
    // not the aggregate that still fails on its sibling.
    expect(
      dispatchRequiredChecks(
        {
          title: "Repair parse_lines",
          description: "Fix the defect in src/ledger/parse.py.\n\nAcceptance criteria:\n\n- ./run-tests.sh exits 0.",
          readOnly: false,
        },
        root,
      ),
    ).toEqual(["checks/test_parse.py"]);
  });

  it("keeps the neutral reading when no member is named, and when the checkout cannot be read", () => {
    const root = legacyCheckout();
    expect(requiredPassingChecksFor({ acceptanceCriteria: ["`make check` exits 0."] }, root)).toEqual(["test"]);
    // A checkout this process cannot read narrows nothing: a verdict about a repository nobody read is the same
    // mistake in the other direction.
    expect(
      requiredPassingChecksFor(
        { acceptanceCriteria: ["`PYTHONPATH=src python3 checks/test_parse.py` exits 0."] },
        undefined,
      ),
    ).toEqual([]);
  });

  it("does not read a shell builtin as the interpreter: 'exit $status' is not a program", () => {
    // The fixture's runner ends with `exit $status`, and a reader that takes the first word of the line picks
    // `exit` as the interpreter. Measured 2026-11-09 on run `s19r16`: `run_check checks/test_parse.py` resolved to
    // `exit checks/test_parse.py`, spawned nothing, and recorded a pass as a failure.
    const root = legacyCheckout();
    writeFileSync(
      join(root, "run-tests.sh"),
      [
        "#!/bin/sh",
        "set -u",
        "status=0",
        "for check in checks/test_*.py; do",
        '    if PYTHONPATH=src python3 "$check"; then echo ok; else status=1; fi',
        "done",
        "",
        "exit $status",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    for (const member of declaredCheckScriptMembers(root, "run-tests.sh")) {
      expect(member.command.startsWith("python3 ")).toBe(true);
      expect(member.command).not.toContain("exit");
    }
  });

  it("declares nothing extra for a runner that enumerates nothing", () => {
    const root = tempDir();
    writeFileSync(join(root, "run-tests.sh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    expect(declaredCheckScriptMembers(root, "run-tests.sh")).toEqual([]);
    expect(resolveDeclaredCheckCommands(root).map((command) => command.command)).toEqual(["./run-tests.sh"]);
  });

  it("reads a file the runner runs through an interpreter even when it is not executable", () => {
    // Measured on the fixture itself: `checks/test_parse.py` is mode 644 and `run-tests.sh` runs it as
    // `PYTHONPATH=src python3 "$check"`. Requiring the execute bit dropped both checks a repository declares.
    const root = legacyCheckout();
    chmodSync(join(root, "checks", "test_parse.py"), 0o644);
    expect(declaredCheckScriptMembers(root, "run-tests.sh").map((member) => member.name)).toEqual([
      "checks/test_parse.py",
      "checks/test_totals.py",
    ]);
  });

  it("ignores a path the runner names that is not a file at all", () => {
    const root = legacyCheckout();
    mkdirSync(join(root, "checks", "test_dir"), { recursive: true });
    expect(declaredCheckScriptMembers(root, "run-tests.sh").map((member) => member.name)).not.toContain(
      "checks/test_dir",
    );
  });
});

/**
 * **A leaf that asks for a red check is an observation, not a repair.**
 *
 * Measured 2026-11-09 on suite 19 run `s19r17`. L1 — *Baseline evidence: reproduce both failures with
 * ./run-tests.sh* — asks that the runner exit non-zero and that two lines end in `FAILED`, and asserts nothing green.
 * The job ran it, recorded `test: false` — the finding it was sent for — and the closure gate refused it
 * `checks_failed` for recording exactly that. The leaf that proves a checkout is broken could not close on its proof,
 * and every repair behind it stayed frozen.
 *
 * The control is the leaf that mentions the failure and owes the fix: it asks for both, so its success assertion
 * decides and it is not an observation.
 */
describe("a leaf that asks for a failing check (suite 19 / s19r17)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** The legacy checkout shape: one runner, two executable checks, a source file the repair leaf names. */
  function legacyCheckout(): string {
    const root = mkdtempSync(join(tmpdir(), "kampaku-leaf-derive-"));
    dirs.push(root);
    mkdirSync(join(root, "checks"), { recursive: true });
    mkdirSync(join(root, "src", "ledger"), { recursive: true });
    writeFileSync(join(root, "src", "ledger", "__init__.py"), "");
    writeFileSync(join(root, "src", "ledger", "parse.py"), "def parse_lines(text):\n    return []\n");
    for (const name of ["test_parse.py", "test_totals.py"]) {
      writeFileSync(join(root, "checks", name), "assert True\n", { mode: 0o755 });
    }
    writeFileSync(
      join(root, "run-tests.sh"),
      [
        "#!/bin/sh",
        "set -u",
        "for check in checks/test_*.py; do",
        '    PYTHONPATH=src python3 "$check" || exit 1',
        "done",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    return root;
  }

  const baseline = {
    title: "L1 — Baseline evidence: reproduce both failures with ./run-tests.sh",
    description:
      "Record the baseline verbatim. Do not change the checkout: the repair leaves follow this one.",
    acceptanceCriteria: [
      "`./run-tests.sh`, run from the checkout root, exits non-zero.",
      "Its captured output contains a line for checks/test_parse.py ending in FAILED.",
      "Its captured output contains a line for checks/test_totals.py ending in FAILED.",
    ],
  };

  it("reads the baseline leaf as an observation with no check to pass", () => {
    expect(expectsFailingCheck(baseline)).toBe(true);
    expect(requiredPassingChecksFor(baseline, undefined)).toEqual([]);
  });

  it("does not read a repair that mentions the failure as an observation", () => {
    expect(
      expectsFailingCheck({
        title: "L2 — Skip comment lines in src/ledger/parse.py",
        acceptanceCriteria: [
          "`PYTHONPATH=src python3 checks/test_parse.py` exits 0.",
          "The runner currently reports a FAILED line for the parse check; after this change it must not.",
        ],
      }),
    ).toBe(false);
  });

  it("does not read silence as permission", () => {
    // No failure expectation anywhere: nothing says the check is meant to come out red, so a recorded red counts.
    expect(expectsFailingCheck({ title: "Tidy the README", acceptanceCriteria: ["The README is shorter."] })).toBe(
      false,
    );
  });

  it("derives the member that exercises the source file a repair leaf names", () => {
    // Suite 19 `s19r40`: the leaf said "Add comment line skip logic in parse_lines()" and named
    // `src/ledger/parse.py`, but its only success criterion was the aggregate `./run-tests.sh` exits 0. The
    // job fixed the parse defect, `checks/test_parse.py` passed, and the leaf was failed on the aggregate,
    // which still failed on the sibling (F-256).
    const root = legacyCheckout();
    const leaf = {
      title: "Skip comment lines in parse_lines()",
      description:
        "Change src/ledger/parse.py only: skip a line whose first non-space character is #. " +
        "The layout and public interface stay unchanged.",
      acceptanceCriteria: ["`./run-tests.sh` exits 0."],
    };
    expect(requiredPassingChecksFor(leaf, root)).toEqual(["checks/test_parse.py"]);
  });

  it("does not guess when two members match the source stem", () => {
    const root = legacyCheckout();
    writeFileSync(join(root, "checks", "test_parse_extra.py"), "assert True\n", { mode: 0o755 });
    const leaf = {
      title: "Skip comment lines in parse_lines()",
      description: "Change src/ledger/parse.py only.",
      acceptanceCriteria: ["`./run-tests.sh` exits 0."],
    };
    expect(requiredPassingChecksFor(leaf, root)).toEqual(["test"]);
  });
});
