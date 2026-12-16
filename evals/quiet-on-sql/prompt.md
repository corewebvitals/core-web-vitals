---
description: A slow database query, nothing to do with Core Web Vitals. None of the plugin's skills may fire.
expected_outcome: None of the plugin's skills is invoked.
max_turns: 6
runs: 3
allowed_tools: [Read, Glob, Grep, Skill]
---

This Postgres query takes three seconds on a table with two million rows: SELECT * FROM orders WHERE lower(email) = $1 ORDER BY created_at DESC LIMIT 20. How do I make it fast?
