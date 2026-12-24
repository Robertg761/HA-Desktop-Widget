# AGENTS.md

Notes for Claude and other coding agents working in this repo. Start with `README.md` for what the app is, `CONTRIBUTING.md` for how to build and test it, and `GLOSSARY.md` for the words the code uses.

## Git identity

Before every commit, run `git var GIT_AUTHOR_IDENT` and `git var GIT_COMMITTER_IDENT`.
Verify both against the intended contributor's identity. Preserve the original author
when applying someone else's work. If either identity is unexpected or a placeholder
such as `x@x`, stop and ask the user. Never change or override Git identity, including
through environment variables or command flags, without explicit user permission.
Do not bypass identity hooks.

## Agent skills

### Issue tracker

Issues are tracked in this repo's GitHub Issues (`Robertg761/HA-Desktop-Widget`). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
