# Static toolchain catalog

Add a toolchain with fixed manifest-based commands to `catalog.json`. Each entry
names its identifier, language, alternative manifest files, and checks with an
executable and argument list. Use `install` for dependency installation.

Core uses the catalog for repository context, declared checks and criterion
inference. Worker uses it for discovery, execution and criterion inference.
Commands are offered only when a listed manifest exists. Toolchains whose
commands depend on manifest contents or wrappers retain their specialized
discovery logic.

The Core and Worker catalog tests inject a new entry to verify that discovery
and inference work without adding a code branch.
