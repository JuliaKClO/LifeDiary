# Life Diary

This is a standalone project. Use the repository root as the working directory. Keep code, identifiers and tests in English. Use Russian in the app. No user data, cloud tokens, recovery keys or generated binaries belong in Git.

## Commands
Run `node --test` for the test suite. See README.md for platform setup and current build commands. Do not mix the Windows and Android build trees. Keep dependencies local.

## Context
Read relevant files in docs/ before changes. A task occurrence is not the same thing as its revision. Separate completed events from icon visibility, and keep notification preferences local. Preserve the storage origin and profile when upgrading the app.

## UI Development
- Read `docs/DESIGN.md` before material UI changes.
- Follow approved visual direction and project-specific design rules.
- Reuse existing components and semantic design tokens where applicable.
- Do not introduce competing sources of design rules or visual values.
- Update affected design documentation when approved decisions change.
- Verify rendered UI and relevant interaction states using the target platform. Report visual checks that could not be performed.
