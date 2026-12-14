---
name: commit-and-push
description: Run /commit and push the repository to origin main. Run only when the user asks for it.
disable-model-invocation: true
---

First run the `/commit` skill. After that, push the repo to remote.

## Push steps

```bash
git push origin main
```

## Notes

- `github.properties` is git-ignored — never commit it.
- A push to `main` runs CI verification only (`backend-ci`, `web-ci`, `shared-ci`, `integration`); to deploy to the MacBook Air server, run `./scripts/deploy-local.sh` (DEPLOY.md §5).
