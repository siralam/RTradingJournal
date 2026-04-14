First run the `/commit` command. After that, push each changed submodule and the root repo to remote.

## Push steps

Push only the submodules that were committed in the `/commit` step, then the root:

```bash
# Backend (if it had changes)
cd r_trading_journal_backend
git push origin main

# Frontend (if it had changes)
cd ../r_trading_journal_web
git push origin main

# Root (always last)
cd ..
git push origin main
```

## Remote setup (one-time, if remotes are not configured)

If `git push origin main` fails with "No configured push destination", set up the remotes from `github.properties`:

```bash
TOKEN=$(grep "^GITHUB_TOKEN=" github.properties | cut -d= -f2)
USER=$(grep "^GITHUB_USER=" github.properties | cut -d= -f2)

git -C r_trading_journal_backend remote add origin "https://${USER}:${TOKEN}@github.com/${USER}/RPortfolio_backend.git"
git -C r_trading_journal_web remote add origin "https://${USER}:${TOKEN}@github.com/${USER}/RPortfolio_web.git"
git remote add origin "https://${USER}:${TOKEN}@github.com/${USER}/RPortfolio.git"
```

This only needs to be done once per machine. After setup, `git push origin main` works directly.

## Notes

- `github.properties` is git-ignored in all three repos — never commit it.
- Only push submodules that were actually committed; the root pointer commit always comes last.
