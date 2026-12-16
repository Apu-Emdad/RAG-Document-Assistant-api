# Contributing

Thank you for wanting to help! This is an open source project under the [MIT license](LICENSE), and contributions of any size are welcome: bug reports, ideas, documentation fixes, and code.

By taking part, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to help

- **Report a bug:** open an issue with the **Bug report** template.
- **Suggest an idea:** open an issue with the **Feature request** template.
- **Fix something:** pick an open issue, or open a new one first for a bigger change, so we can agree on the idea before you write code.

## Set it up

Follow the steps in [Run it](README.md#run-it) of the README. You need Node.js 24, Docker with Compose, and about 5 GB of free memory for `llama3.2`.

The web app is a separate repository: [RAG-Document-Assistant-web](https://github.com/Apu-Emdad/RAG-Document-Assistant-web).

## Make a change

1. Fork the repository and clone your fork.
2. Create a branch from `main`: `git checkout -b feat/short-description` (use `fix/`, `docs/`, `chore/`, or `refactor/` when it fits).
3. Make your change. Keep it small and focused on one thing.
4. Check it:

   ```bash
   yarn lint
   yarn typecheck
   yarn test
   yarn build
   ```

   These are the same checks that run in CI. A pull request cannot be merged while they fail.

5. Commit with a [conventional commit](https://www.conventionalcommits.org/) message, for example `feat: add a limit to the search` or `fix: handle an empty file`.
6. Push your branch and open a pull request against `main`. Fill in the template, and link the issue (`Closes #123`).

## Code style

- TypeScript with the Nest folder layout described in the README: shared code goes in `libs/`, code of one app stays in that app.
- Services return a `Result` object and throw Nest exceptions for expected errors.
- Raw SQL only with the tagged `$queryRaw` and `$executeRaw`, with parameters. Never put user input in a SQL string.
- Run `yarn format` or Prettier before you commit. oxlint checks the rest.
- Add or update tests for the code you change.

## Database changes

Do not edit old migrations. Change `prisma/schema.prisma`, then create a new migration with `yarn migrate:dev --name short_name` and commit the generated files.

## Questions

Open an issue and ask. There are no silly questions.
