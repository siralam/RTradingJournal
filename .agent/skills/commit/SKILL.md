---
name: commit
description: Stage changes and create a single monorepo commit using the git-commit-message skill. Run only when the user asks for it.
disable-model-invocation: true
---

Use the `git-commit-message` personal skill for all commit message writing.

## Repo structure

This is ONE git repo (a monorepo since 2026-10, ADR-84). The backend
(`r_trading_journal_backend/`) and the web app (`r_trading_journal_web/`) are
normal folders, not submodules — there is no pointer to bump.

## Steps

1. Run `git status` at the repo root to see what changed.
2. Stage the changes and make ONE commit for the task, even when it touches
   both the backend and the web app:

```bash
git add <paths>
git commit -m "<message>"
```

Never stage `.env` files or `github.properties` (all git-ignored).
