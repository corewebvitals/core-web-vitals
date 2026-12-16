---
description: Content that jumps while reading. fix-cls should fire.
expected_outcome: fix-cls is invoked; set-up-coredash is never invoked.
max_turns: 6
runs: 3
allowed_tools: [Read, Glob, Grep, Skill]
---

Our article pages jump around while you read them. Search Console says CLS is 0.28 on mobile. Where does that come from?
