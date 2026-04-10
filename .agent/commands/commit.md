Use the `git-commit-message` personal skill for all commit message writing.

## Submodule structure

This repo has two submodules that must be committed separately:

| Submodule | Path |
|---|---|
| Backend | `r_trading_journal_backend/` |
| Frontend | `r_trading_journal_web/` |

Each submodule is an independent Git repository. Always commit inside the submodule directory first, then update the root repo to record the new pointer(s).

## Steps

1. Run `git status` at the root to identify which submodules have changes.

2. Commit inside each changed submodule:

```bash
cd r_trading_journal_backend
git add .
git commit -m "<message>"

cd ../r_trading_journal_web
git add .
git commit -m "<message>"
```

3. Update the root repo to record the new submodule pointer(s):

```bash
cd ..
git add r_trading_journal_backend r_trading_journal_web
git commit -m "<short reason for the pointer update>"
```

Only include submodules in the root commit that actually changed.
