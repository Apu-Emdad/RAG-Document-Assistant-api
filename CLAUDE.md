# RAG-Document-Assistant-api

NestJS API, ingest script and Ollama calls. The React app is a separate repo, `RAG-Document-Assistant-web`, and it starts after the backend is finished.

Tasks are GitHub Issues on one Project board: https://github.com/users/Apu-Emdad/projects/4

## Folder layout

The API repo is a Nest monorepo, like `sms-gateway-api`, not the starter's single `src/` layout. It becomes this after issue #23 (until then the code is still in `src/`):

- `apps/api`: the HTTP API (controllers, services, DTOs, `main.ts`)
- `apps/worker`: background jobs, started with `createApplicationContext` and no HTTP server (for example the daily cache cleanup)
- `libs/common`: code shared by both apps (`Result` interface, exception filter, error logger, env config)
- `libs/infra`: Prisma and Ollama

New code goes in these folders. Code used by only one app stays in that app.

## Code conventions

- Swagger tags start with a capital letter: `@ApiTags('Health')`, `@ApiTags('Search')`.
- Services return a `Result` (`{ status, message, data? }`) and throw Nest `HttpException`s (`NotFoundException`, `BadRequestException`, ...) for expected failures. No `try/catch` in services.
- Controllers take `@Res() res` and send the service's result with `res.status(result.status).json(result)`. No `@HttpCode`.
  ```ts
  // service
  return { status: HttpStatus.OK, message: 'Answer created', data: { answer, sources } };

  // controller
  @Post('ask')
  async ask(@Body() dto: AskDto, @Res() res: Response) {
    const result = await this.askService.ask(dto);
    res.status(result.status).json(result);
  }
  ```
- Every response has the `Result` shape (`src/common/interfaces/result.interface.ts`): `{ status, message, data?, error?, context? }`. No response DTO classes.
  - The global `HttpExceptionFilter` handles every thrown error: `HttpException`s keep their status and message; anything else goes through `ErrorLoggerService`, is logged and becomes a 500 with the default message `'An error occurred'`.
  - Don't add `@ErrorMessage` to routes; the default message is used.
- Raw SQL only through tagged `$queryRaw` / `$executeRaw` with parameters; never interpolate input into `$queryRawUnsafe`.
- Never return internal ids (bigint), embeddings or raw Prisma rows.
- DTO validators always set their own `message`, e.g. `@IsNotEmpty({ message: 'Question is required' })`.
- No Swagger response decorators (`@ApiOkResponse`, `@ApiCreatedResponse`, ...) on controllers.

## Database

- Never run migrations or anything that writes to the database. Give me the exact command and I run it, e.g. `yarn migrate:dev --name add_chunks` or the ingest script.
- No handwritten SQL files. Prisma generates migrations, and it turns on pgvector through `extensions = [vector]` in `schema.prisma`.

## Git rules

### Accounts

This PC has two GitHub accounts:

- Work: `ApuEmdad` (the default SSH key for `github.com`)
- Personal: `Apu-Emdad`, `emdadulhaqueofficial4@gmail.com` (these repos)

Never change global git config and never run `gh auth setup-git`.

### Remotes

Personal repos use the SSH host alias `Apu-Emdad`, never `github.com`:

```bash
git clone git@Apu-Emdad:Apu-Emdad/<repo>.git
```

After cloning, set the identity for that repo only:

```bash
git -C <repo> config user.name "Apu-Emdad" && git -C <repo> config user.email emdadulhaqueofficial4@gmail.com
```

### Commits

Always commit with this exact form:

```bash
GIT_COMMITTER_NAME="Apu-Emdad" GIT_COMMITTER_EMAIL="emdadulhaqueofficial4@gmail.com" git commit --author="Apu-Emdad <emdadulhaqueofficial4@gmail.com>" -m "<message>"
```

- The word "Claude" must not appear anywhere in a commit: no `Co-Authored-By` trailer, no mention in the message.
- Conventional commit messages: `feat:`, `fix:`, `docs:`, `chore:`, `test:`, `ci:`, `refactor:`.
- Reference the issue: `feat: add search endpoint (closes #5)`.

### Workflow

- One issue = one branch = one PR.
- Branch names: `<type>/<issue>-<short-slug>`, e.g. `chore/2-docker`, `feat/5-search`.
- When I say "start #N", go ahead without asking: checkout `main`, `git pull --prune`, delete the merged local branch, and create the new issue branch.
- You can add, commit, push and open PRs without asking. Merge, rebase, reset and any other state-changing git command still need my approval first.
- The PR body says `Closes #<issue>` so merging closes the issue.
- The word "Claude" must not appear in branch names, PR titles or descriptions either: no "Generated with Claude Code" line.
