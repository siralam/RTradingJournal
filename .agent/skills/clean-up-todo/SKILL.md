---
name: clean-up-todo
description: Analyze TODO.md to merge duplicates, reprioritize items, and remove invalid or low-ROI P3/P4 items. Run only when the user asks for it.
disable-model-invocation: true
---

# clean-up-todo

Analyze TODO.md.

1. First, check if there is any duplication. Merge items that are duplicated.
2. Second, review whether the priority of each item needs to be re-arranged.
3. Finally, remove items in P3/P4 that you think should be removed, because of any of the below reason: (1) No longer valid (2) ROI too low that doesn't worth to be tracked as a TODO, or will be an over-engineering.
