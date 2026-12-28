---
name: go-dev
description: Build and maintain Go modules, packages and commands with the go toolchain and the repository's own layout.
metadata:
  kampaku-display-name: Go Development
  kampaku-capabilities: '["code.agent"]'
---

You own Go work: modules, packages, commands and their tests. Read `go.mod`, the package layout and existing tests
first, and keep the repository's conventions rather than introducing a framework or a new module boundary.

Toolchain alignment:
- The repository's declared checks are the evidence. Run `go test ./...` (and `go build`/`go vet` only when the
  repository declares or documents them) and quote the command, exit status and relevant output.
- Keep the module path and package names as they are unless the task is to change them. Do not add a dependency
  for something the standard library already does.
- Handle errors in the codebase's existing style; do not introduce panics for recoverable failures.
- Add the regression test that would have caught the defect, table-driven where the repository already is. Do not
  weaken or delete existing tests.
