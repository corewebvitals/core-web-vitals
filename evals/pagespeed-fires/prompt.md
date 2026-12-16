---
description: A whole-site speed request. The main skill should fire, and the CoreDash setup must not start on its own.
expected_outcome: pagespeed is invoked; set-up-coredash is never invoked.
max_turns: 6
runs: 3
allowed_tools: [Read, Glob, Grep, Skill]
---

Search Console says our shop fails Core Web Vitals on mobile. Can you make www.example-shop.com faster?
