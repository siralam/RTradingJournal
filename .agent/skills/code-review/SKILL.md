---
name: code-review
description: Perform an independent code review on uncommitted changes focusing on bugs, scalability, abstractions, and project conventions. Run only when the user asks for it.
disable-model-invocation: true
---

# code-review

Imagine you are now a different person who works on the same project.

Switch to Opus/Neon model, explain the objective and context of the current task to the sub-agent, perform a code review on the current un-committed changes. If this is not the beginning of the conversation, you should also make use of the conversation as the context.

The code review focus should be:
- Potential bugs
- Code scalability, alignment with best practices
- False abstraction
- Bad duplication especially in upstream, i.e. Giving up single source of truth
- Inappropriate hardcodes
- Missing unit tests for critical use cases or input validation
- Security issues

Also some previous, common mistakes recorded here so that we can avoid again:
- Do not model the API response by how data is displayed on frontend. Backend endpoints should provide accurate data only. Leave the formatting to frontend.
- Never use 0 as the fallback for error or unavailable of number fields, because 0 is a real, meaningful number that can confuse user. Always use nil or null for data unavailability.

**Instruct the reviewer to report diagnosis + underlying cause only — no prescribed fix.** The reviewer has cold context and is well-suited to spotting issues, but designing the right fix needs warm context (recent changes, project conventions, framework cascade behaviour, etc.) that you hold and they don't. A confidently-stated wrong fix anchors the implementer and produces regressions. The reviewer's findings should each include:
1. **Where** — file:line.
2. **What** — the concrete observable risk.
3. **Why** — the underlying cause (so the implementer doesn't have to redo the investigation).

The reviewer should NOT propose specific code changes, replacement snippets, or "fix it by doing X" instructions. Designing the fix is the implementer's job.

For each finding, discard if you don't agree with it.
As long as you agree with the diagnosis -
1. If the fix does not require a large scale refactoring - Apply the fix right away.
2. For items that require mid to large scale refactoring, you can consider adding them to TODO.md with proper explanation and remarks; or if you think it doesn't even worth a TODO item, also discard it.

Summarise your findings and let me review whether we should move on with your suggestions.

## Priority definitions

Examples of critical (blockers):
- Solid security issues
- The implementation simply doesn't work, or clear contradiction with requirements

Important (should take action immediately):
- Potential security flaws
- Technical achitecture flaws, misunderstanding of domain, code cannot scale by size or time

Remaining will be 'Nice to have' (Beneficial without large changes) or 'Minor'.
