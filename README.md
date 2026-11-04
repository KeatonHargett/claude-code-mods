# claude-code-mods

Two Claude Code mods (function-hook plugins):

- **model-router**: sends simple, mechanical prompts to Haiku to stretch usage limits. Sensitive work (money, secrets, deploys, publishing) always stays on your session model. Commands: `/router on`, `/router off`, `/router` for stats.
- **pixel-crew**: a pixel-art pane showing your main agent and each subagent, with a bubble for what it is doing. Command: `/crew`.

## Install

At the prompt of a terminal Claude Code session:

```
/plugin install model-router --marketplace KeatonHargett/claude-code-mods
/plugin install pixel-crew --marketplace KeatonHargett/claude-code-mods
```

Each command asks to add the marketplace (answer `y`), then asks for a scope (user scope is the usual choice).

This repository is private. You need a GitHub account with read access to it, and git set up on your computer for github.com (for example `gh auth login` followed by `gh auth setup-git`).
