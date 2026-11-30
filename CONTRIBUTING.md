# Contributing

Thanks for helping. docmelt aims to produce the same Markdown as
[microsoft/markitdown](https://github.com/microsoft/markitdown) from a single
executable, so most changes come with a corpus file that shows the behaviour.

## Setup

You need [Bun](https://bun.sh) 1.3 or newer.

```
bun install
bun test              # unit, golden-snapshot, MCP and CLI tests
bun run parity        # compare with markitdown's committed reference output
bun run typecheck
bun run build:host    # dist/docmelt-<os>-<arch>
```

## How the tests work

- `corpus/files/` holds sample documents. Every one is generated from code by
  `bench/make_corpus.py`; please do not add documents you did not create.
- `corpus/markitdown/` is markitdown's output for each file, produced by
  `bench/run_markitdown.py` in a throwaway Python venv
  (`bench/requirements.txt`). Python is never needed to run the tests.
- `corpus/expected/` is docmelt's own output. After an intended change, run
  `bun run golden` and review `git diff corpus/expected`.

## Adding a case

1. Add a generator to `bench/make_corpus.py` and run it.
2. Regenerate the references: `python -X utf8 bench/run_markitdown.py`.
3. Run `bun run parity`. If docmelt differs from markitdown, either match it
   or document the difference in the README section "Where docmelt differs".
4. Run `bun run golden` and commit the new files.

## Pull requests

- Keep changes focused; add or update a test.
- `bun test`, `bun run parity` and `bun run typecheck` must pass.
- If you change `src/`, also run `bun run build:node` and commit
  `bin/docmelt.mjs` (CI checks that it matches the source).
- If you change dependencies, run `bun run notices`.
