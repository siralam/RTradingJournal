Imagine you are now a different person who works on the same project.

Switch to Opus model, explain the objective and context of the current task to the sub-agent, perform a code review on the current un-committed changes. If this is not the beginning of the conversation, you should also make use of the conversation as the context.

The code review focus should be:
- Potential bugs
- Code scalability, alignment with best practices
- False abstraction
- Inappropriate hardcodes
- Missing unit tests for critical use cases or input validation
- Security issues

**Instruct the reviewer to report diagnosis + underlying cause only — no prescribed fix.** The reviewer has cold context and is well-suited to spotting issues, but designing the right fix needs warm context (recent changes, project conventions, framework cascade behaviour, etc.) that you hold and they don't. A confidently-stated wrong fix anchors the implementer and produces regressions. The reviewer's findings should each include:
1. **Where** — file:line.
2. **What** — the concrete observable risk.
3. **Why** — the underlying cause (so the implementer doesn't have to redo the investigation).

The reviewer should NOT propose specific code changes, replacement snippets, or "fix it by doing X" instructions. Designing the fix is the implementer's job.

For each finding, as long as you agree with the diagnosis, and the fix does not require a large scale refactoring, design and apply the fix yourself. For items that require mid to large scale refactoring, you can add them to TODO.md with proper explanation and remarks.

Summarise your findings and let me review whether we should move on with your suggestions.