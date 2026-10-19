First run the `/commit` command. After that, push the repo to remote.

## Push steps

```bash
git push origin main
```

## Notes

- `github.properties` is git-ignored — never commit it.
- A push to `main` builds the images (the Deploy workflow) but deploys nothing;
  releasing is the manual "Promote to production" workflow (DEPLOY.md §8).
