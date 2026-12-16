# Branching and Production Promotion

<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

## Policy

| Branch                          | Purpose                                          | Direct push                | Deployment      |
| ------------------------------- | ------------------------------------------------ | -------------------------- | --------------- |
| `main`                          | Stable development integration branch            | Forbidden                  | None            |
| `feature/*`, `fix/*`, `ci-cd/*` | Reviewed work                                    | Allowed on the work branch | None            |
| `deploy/production`             | Immutable promotion of an approved `main` commit | Forbidden                  | Production only |

1. All changes to `main` go through a pull request. At least one approval and all
   required CI checks (`lint`, `test`, `test-postgres`, `build`) must pass. The
   browser suite remains advisory unless the owner explicitly requires it.
2. A production release is a **promotion PR** whose base is `deploy/production`
   and whose head is `main`. Its title should identify the release commit. Do not
   copy fixes into the deployment branch or open a normal feature PR against it.
3. Merge the promotion PR only after the release owner approves it. The merge
   commit on `deploy/production` is the revision built and deployed.
4. Do not force-push, delete, or rewrite `deploy/production`. To undo a release,
   deploy the previous image using the rollback runbook, then promote an earlier
   known-good `main` commit through a new PR if a source rollback is needed.
5. `.github/workflows/deploy-production.yml` is the only production deployment
   path. It rejects refs other than `deploy/production`, including manual dispatch
   from another branch.

## Owner configuration: branch protection and rulesets

These controls live in GitHub repository settings and cannot be enabled by a
workflow file. Apply them to `Flandern1211/PromptVault`:

- Protect `main`: require pull requests, one approval, dismiss stale approvals,
  require status checks, require branches to be up to date, require conversation
  resolution, and block force pushes/deletion. Include administrators.
- Protect `deploy/production`: require a pull request from `main`, one approval,
  required CI checks, conversation resolution, and block force pushes/deletion.
  GitHub rulesets can restrict PR source branches; if the repository plan does
  not support that restriction, enforce the promotion-PR convention in review
  and keep administrators bound by the protection rule.
- Create a GitHub Environment named `production`. Add required reviewers and
  prevent self-review. Restrict deployment branches to `deploy/production`.
- Keep the reusable CI checks required for pull requests to both protected
  branches. If GitHub displays a reusable-workflow check with a caller prefix,
  select that exact check name in branch protection.
- After the first successful deployment, verify in repository settings that a
  push to `main` alone did **not** create a production deployment.

## Release checklist

- [ ] `main` CI is green and the intended commit is the PR head.
- [ ] Database migrations are compatible with the currently running release
      during rollout (the old and new web containers can briefly coexist).
- [ ] Database backup storage and retention have been reviewed on the server.
- [ ] The promotion PR targets only `deploy/production`.
- [ ] The `production` environment reviewer has approved the deployment.
- [ ] Post-deployment health and smoke checks in
      [`DEPLOYMENT_RUNBOOK.md`](DEPLOYMENT_RUNBOOK.md) have passed.
