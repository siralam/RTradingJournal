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

If you found some issues that don't worth changing in the same commit, but should be done in the future, suggest adding them to the TODO list section of project-overview.mdc with proper explanation and remarks.

Summarise your findings and let me review whether we should move on with your suggestions.