---
description: A slow click on a category page. fix-inp should fire.
expected_outcome: fix-inp is invoked; set-up-coredash is never invoked.
max_turns: 6
runs: 3
allowed_tools: [Read, Glob, Grep, Skill]
---

Clicking the filter buttons on our category page takes almost a second before anything happens, and Search Console flags INP. How do we fix that?
