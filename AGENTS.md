# Project instructions

- Run `npm run check` successfully before every push, including tag pushes. If files change after the check, run it again before pushing.
- Add or update meaningful regression tests when changing application behavior. The committed suite is in `tests/`.
- Do not install Git hooks. Pre-push testing is a contributor responsibility.
- Keep both release workflows dependent on the reusable test workflow. A failed or cancelled check must prevent release publication.
- Create releases only when the user explicitly requests one.
