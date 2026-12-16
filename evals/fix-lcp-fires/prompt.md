---
description: A late hero image with an LCP number. fix-lcp should fire (pagespeed may fire first and hand over).
expected_outcome: fix-lcp is invoked; set-up-coredash is never invoked.
max_turns: 6
runs: 3
allowed_tools: [Read, Glob, Grep, Skill]
---

On phones the hero image on our product pages shows up really late. PageSpeed Insights says LCP is 4.3 s. What should we do?
