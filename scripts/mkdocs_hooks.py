"""MkDocs hook for links the published site cannot resolve itself.

The documentation lives in the repository and is published as a site. Most links stay inside
``docs/`` and MkDocs resolves them. Two kinds do not:

- links to repository files the site does not publish (``CONTRIBUTING.md``, ``packages/contracts/``,
  source files);
- links to documents excluded from the site by ``exclude_docs`` (the evaluation run archive, prompt
  fixtures, and clean-session state).

Both must keep working in the repository, so they are rewritten to GitHub at build time instead of
being changed in the documents.
"""

from __future__ import annotations

import posixpath
import re
from pathlib import Path

REPOSITORY = "https://github.com/p-donoso/kampaku"
BRANCH = "develop"

# `[label](target "title")` and `![alt](target)`. The title is optional.
LINK = re.compile(
    r"(?P<prefix>!?\[[^\]]*\]\()"
    r"(?P<target><[^>\s]+>|[^)\s]+)"
    r"(?P<title>[ \t]+\"[^\"]*\")?"
    r"\)"
)

# Fenced code blocks are displayed, not rendered, so links inside them are left alone.
FENCE = re.compile(r"(?ms)^[ \t]*(?P<fence>```|~~~).*?^[ \t]*(?P=fence)[^\n]*$")


def _is_external(target: str) -> bool:
    return bool(re.match(r"^(?:[a-z][a-z0-9+.-]*:|#)", target, re.IGNORECASE))


def _index_document(directory: Path) -> str | None:
    for name in ("README.md", "index.md"):
        if (directory / name).is_file():
            return name
    return None


def _excluded(config, docs_relative: str) -> bool:
    """Whether a docs-relative path is left out of the site by ``exclude_docs``."""
    try:
        patterns = config["exclude_docs"]
    except (KeyError, TypeError):
        return False
    if patterns is None:
        return False
    # A directory pattern such as `eval/archive/` matches files below it, not the directory path
    # itself, so a link to the directory is tested with a path that would sit inside it.
    return patterns.match_file(docs_relative) or patterns.match_file(
        f"{docs_relative}/__excluded__"
    )


def _github_url(repo_path: str, fragment: str, is_directory: bool) -> str:
    kind = "tree" if is_directory else "blob"
    url = f"{REPOSITORY}/{kind}/{BRANCH}/{repo_path}"
    return f"{url}#{fragment}" if fragment else url


def _rewrite(page, markdown: str, config, repo_root: Path, docs_dir: Path) -> str:
    page_dir = posixpath.dirname(page.file.src_path)

    def replace(match: re.Match[str]) -> str:
        target = match.group("target").strip("<>")
        if _is_external(target):
            return match.group(0)

        path, _, fragment = target.partition("#")
        if not path:
            return match.group(0)

        resolved = posixpath.normpath(posixpath.join(page_dir, path))
        inside_docs = resolved == "." or not resolved.startswith("../")
        repo_path = posixpath.normpath(posixpath.join("docs", resolved))

        if inside_docs and _excluded(config, resolved):
            url = _github_url(repo_path, fragment, (docs_dir / resolved).is_dir())
            return f"{match.group('prefix')}{url}{match.group('title') or ''})"

        if inside_docs and (docs_dir / resolved).is_dir():
            index = _index_document(docs_dir / resolved)
            if index:
                path = posixpath.join(path.rstrip("/") or ".", index)
                url = path if not fragment else f"{path}#{fragment}"
                return f"{match.group('prefix')}{url}{match.group('title') or ''})"

        if inside_docs:
            return match.group(0)

        if repo_path.startswith("../"):
            return match.group(0)

        is_directory = path.endswith("/") or (repo_root / repo_path).is_dir()
        url = _github_url(repo_path, fragment, is_directory)
        return f"{match.group('prefix')}{url}{match.group('title') or ''})"

    fences: list[str] = []

    def hold(match: re.Match[str]) -> str:
        fences.append(match.group(0))
        return f"\x00MKDDOCSFENCE{len(fences) - 1}\x00"

    protected = FENCE.sub(hold, markdown)
    rewritten = LINK.sub(replace, protected)

    for index, fence in enumerate(fences):
        rewritten = rewritten.replace(f"\x00MKDDOCSFENCE{index}\x00", fence)
    return rewritten


def on_page_markdown(markdown, page, config, files):  # noqa: ARG001 - MkDocs hook signature
    repo_root = Path(config["config_file_path"]).resolve().parent
    docs_dir = Path(config["docs_dir"]).resolve()
    return _rewrite(page, markdown, config, repo_root, docs_dir)
