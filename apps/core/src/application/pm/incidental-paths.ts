/**
 * Paths a toolchain writes for itself, never as the deliverable a job was asked for.
 *
 * Measured 2026-12-10 on eval suite 08's re-run (`s08r26`): a leaf whose declared check was `make check`
 * closed green on `tests/test_cli.py`, and the closure gate then refused it `files_changed_out_of_scope`
 * naming six `__pycache__/*.pyc` files the interpreter wrote while the tests ran. The job had done exactly
 * what it was asked; the check's own byproducts were read as the job's writes. `run_check` already sets
 * `PYTHONDONTWRITEBYTECODE=1`, but a test that launches a subprocess with a fresh `env` drops it, which is
 * the test's own right. A scope comparison must therefore ignore interpreter caches at the platform layer.
 *
 * The list is deliberately narrow: only caches and compiled bytecode, never a source directory a project
 * could ship. A real file beside them still counts, which is what keeps this a filter and not an amnesty.
 */
const INCIDENTAL_DIRECTORIES = new Set([
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".pytype",
  ".hypothesis",
  // Installed dependencies are a toolchain's own output, never a leaf's deliverable (suite 20 `s20r42`:
  // the client fixture's `node_modules/@acme/orders-service` link showed as changed at closure).
  "node_modules",
]);

const INCIDENTAL_FILE = /\.py[co]$/i;

import { closeSync, openSync, readSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

/** ELF, Mach-O or PE executable magic: compiled output of a declared build check, not a deliverable. */
function compiledBinaryMagic(absolutePath: string): boolean {
  try {
    if (!statSync(absolutePath).isFile()) return false;
    const fd = openSync(absolutePath, "r");
    try {
      const header = Buffer.alloc(4);
      const read = readSync(fd, header, 0, 4, 0);
      if (read < 2) return false;
      const elf = read >= 4 && header[0] === 0x7f && header[1] === 0x45 && header[2] === 0x4c && header[3] === 0x46;
      const machO = [0xfeedface, 0xfeedfacf, 0xcafebabe, 0xcefaedfe, 0xcffaedfe].some((magic) => {
        const bytes = ((header[0]! << 24) | (header[1]! << 16) | (header[2]! << 8) | header[3]!) >>> 0;
        return bytes === magic;
      });
      const pe = header[0] === 0x4d && header[1] === 0x5a;
      return elf || machO || pe;
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function isIncidentalCheckoutPath(path: string, checkoutPath?: string): boolean {
  if (
    path
      .split(/[\\/]+/)
      .filter((segment) => segment.length > 0)
      .some((segment) => INCIDENTAL_DIRECTORIES.has(segment) || INCIDENTAL_FILE.test(segment))
  ) {
    return true;
  }
  if (!checkoutPath) return false;
  const root = resolve(checkoutPath);
  const absolute = isAbsolute(path) ? resolve(path) : resolve(root, path);
  const rel = relative(root, absolute);
  if (rel === "" || rel === ".." || rel.startsWith("..\\/") || isAbsolute(rel)) return false;
  return compiledBinaryMagic(join(root, rel));
}
