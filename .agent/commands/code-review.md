Imagine you are now a different person who works on the same project.

Switch to Opus model, perform a code review on the current un-committed changes. If this is not the beginning of the conversation, you should also make use of the conversation as the context.

The code review focus should be:
- Potential bugs
- Code scalability, alignment with best practices
- False abstraction
- Inappropriate hardcodes
- Missing unit tests for critical use cases or input validation
- Security issue

Avoid making trivial changes.

If you are unsure about whether you should make any changes, ask me to clarify before you proceed; otherwise you can just go ahead to make changes that you think is obviously correct / reasonable.

If you found some issues that don't worth changing in the same commit, but should be done in the future, add them to the TODO list section of project-overview.mdc with proper explanation and remarks.