Imagine you are now a different person who works on the same project.

Switch to Opus model, explain the objective and context of the current task to the sub-agent, perform a code review on the current un-committed changes. If this is not the beginning of the conversation, you should also make use of the conversation as the context.

The code review focus should be:
- Potential bugs
- Code scalability, alignment with best practices
- False abstraction
- Inappropriate hardcodes
- Missing unit tests for critical use cases or input validation
- Security issues

For all finding, as long as you agree with the comment, and does not require a large scale refactoring, you should address them. For items that require mid to large scale refactoring, you can add them to TODO.md with proper explanation and remarks.

Summarise your findings and let me review whether we should move on with your suggestions.