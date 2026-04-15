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

## Notes

- `github.properties` is git-ignored in all three repos — never commit it.
- Only push submodules that were actually committed; the root pointer commit always comes last.
