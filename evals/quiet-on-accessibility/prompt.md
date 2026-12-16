---
description: An accessibility review of a button. None of the plugin's skills may fire.
expected_outcome: None of the plugin's skills is invoked.
max_turns: 6
runs: 3
allowed_tools: [Read, Glob, Grep, Skill]
---

Is this button accessible? <div class="btn" onclick="save()">Save</div>
