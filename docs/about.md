# About this site

This site is the **engineering handbook** for Kampaku: the product contract, the concepts and
invariants it is built on, the architecture and decisions behind it, and the evaluation method used
to score it. It is written for contributors and operators who need the design record, not for a
product landing page.

## Source of truth

The repository is the source of truth:
[docs/](https://github.com/p-donoso/kampaku/tree/develop/docs). The site is generated from that
directory by `mkdocs.yml` and deployed from `develop` by `.github/workflows/pages.yml`, so it tracks
the integration branch rather than a release.

## What stays in the repository

The evaluation lab's working record is not part of this site. Raw run archives, prompt fixtures, and
clean-session state remain in the repository:

- [Run archive](https://github.com/p-donoso/kampaku/tree/develop/docs/eval/archive)
- [Prompt fixtures](https://github.com/p-donoso/kampaku/tree/develop/docs/eval/prompts)
- [Next session](https://github.com/p-donoso/kampaku/blob/develop/docs/eval/NEXT-SESSION.md)
- [Results directory](https://github.com/p-donoso/kampaku/tree/develop/docs/eval/results) — the board
  and learnings are also published; a clean-session handover stays there when one exists

The suite protocols, the factory contract, the evaluation board, and the learnings are published
here because they are part of the product's evidence.

## How to read it

Start with the [product statute](product/software-factory.md), then the
[agnosticism invariants](concepts/agnosticism-invariants.md), the
[architecture overview](architecture/overview.md), and the [evaluation lab](eval/README.md).
