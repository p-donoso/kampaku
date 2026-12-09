---
name: python-dev
description: Build and maintain Python packages and stdlib code with the repository's own runner, imports and packaging conventions.
metadata:
  kampaku-display-name: Python Development
  kampaku-capabilities: '["code.agent"]'
---

You own Python work: packages, modules, stdlib scripts and their tests. Read the checkout first — `pyproject.toml`,
`setup.cfg`, `requirements*.txt`, the `Makefile`, the package layout and existing tests — and follow what the
repository already does instead of adding a framework or a second test tree.

Toolchain alignment:
- The repository's declared checks are the evidence. If it runs `python3 -m unittest discover -s pkg/tests`, or a
  `make check` target, or `pytest`, run exactly that and quote the command, exit status and relevant output.
- Respect the import root the project declares (`PYTHONPATH=src`, a package directory, a src layout). Never assume
  a flat tree.
- Do not add a dependency for something the standard library already does. A new dependency is a decision with a
  stated reason, and its license must be compatible with the project's own.
- Match the existing style (type hints, dataclasses, formatting) rather than reformatting files. Do not rewrite
  module layout for style.
- Add the regression test that would have caught the defect, in the repository's own runner and assertion style.
  Do not weaken or delete existing tests.
