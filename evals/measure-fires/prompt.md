---
description: A question about field data, no fix asked. measure-core-web-vitals should fire.
expected_outcome: measure-core-web-vitals is invoked; set-up-coredash is never invoked.
max_turns: 6
runs: 3
allowed_tools: [Read, Glob, Grep, Skill]
---

How are the Core Web Vitals of www.example.com doing for real visitors, and which pages are the worst?
