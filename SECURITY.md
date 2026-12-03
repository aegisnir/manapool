# Security Policy

## Report a vulnerability

Report privately. Do not open a public issue.

1. Open [Report a vulnerability](https://github.com/aegisnir/manapool/security/advisories/new) (Security tab).
2. Include the Mana Pool version, operating system, steps to reproduce, and what an attacker gains.

Only you and the maintainer can see the report.

## What to expect

- Replies and fixes are best effort, with no set timeline.
- Progress is posted in the report.
- No reply after 7 days? Open a public issue that says you sent a private report, and leave out the details.
- Credit in the advisory and the changelog, unless you ask to stay anonymous.

Mana Pool is a one-person project with no bug bounty.

## Supported versions

Only the latest release gets fixes. To update: `claude plugin update manapool@aegisnir-plugins` (or `manapool@manapool` if you installed from the older listing).

## Scope

Mana Pool runs on your computer, inside Claude Code. It reads transcripts in `~/.claude/projects/`, writes to `~/.claude/plugins/data/manapool/` (and, when you ask with `/manapool export` or `/manapool share`, to `~/Documents/Mana Pool/`), and runs Python 3 and, on macOS, `osascript`.  It sees each theme a mod sets in the session, passes it on unchanged and keeps only a Runenir colour name from it.  With Sync on, a colour picked in its Theme menu runs `/runenir <colour>`, the Runenir theme mod's own command. It has no network code.

Out of scope:

- Bugs in Claude Code itself. Report those to Anthropic through [HackerOne](https://hackerone.com/4f1f16ba-10d3-4d09-9ecc-c721aad90f24/embedded_submissions/new).
- Inaccurate estimates. Open a regular issue.
- Attacks that need control of your user account. Anyone with that access can read the transcripts directly.
