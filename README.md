# RAG Document Assistant API

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A small API that answers questions about your own documents. Everything runs on your computer, so no paid AI service is needed.

It uses RAG (Retrieval-Augmented Generation): the app first finds the parts of your documents that match the question, then an AI model writes an answer using only those parts.

## How it works

```mermaid
flowchart TD
    subgraph Ingest
        files["Files in data/"] --> chunks["Split into chunks"]
        chunks --> embedChunks["nomic-embed-text"]
    end

    embedChunks -- "768 numbers for each chunk" --> db[("Postgres with pgvector")]

    subgraph Question
        question["Your question"] --> embedQuestion["nomic-embed-text"]
        embedQuestion -- "768 numbers" --> closest["Find the 4 closest chunks"]
        closest -- "4 chunks" --> llama["llama3.2"]
        question -- "question text" --> llama
        llama --> answer["Answer and source chunks"]
    end

    db --> closest
```

**1. Ingest** runs once, and again when your documents change:

- Reads every `.md` and `.txt` file in `data/`.
- Splits each file at its headings. A section longer than 500 characters is split again at sentence ends. A chunk repeats the last sentence of the one before it, if that sentence is up to 50 characters.
- `nomic-embed-text` turns each chunk into an embedding: a list of 768 numbers that represents its meaning.
- Saves each chunk and its embedding in Postgres, using pgvector.

**2. Retrieve** runs for every question:

- `nomic-embed-text` turns the question into an embedding.
- Postgres finds the chunks closest in meaning, and the chunks that contain the words of the question. It mixes both lists and keeps the best 4.

**3. Generate** runs only for `POST /ask`:

- The API first looks for a saved question that is closer than `CACHE_MAX_DISTANCE`. If it finds one, it returns the saved answer at once, even when the words are different.
- If the closest chunk is farther than `MAX_DISTANCE`, the API answers "I don't know" at once and does not call `llama3.2`.
- Otherwise, the question and the 4 chunks go to `llama3.2`, with this instruction: "Answer only from the context. If it's not there, say you don't know."
- The API saves the new answer, and returns it with the chunks it used.

`POST /search` stops after step 2. It is useful for checking which chunks a question finds, without waiting for `llama3.2`.

## Tech stack

| Area      | Tools                                  |
| --------- | -------------------------------------- |
| Runtime   | Node.js 24, TypeScript                 |
| Framework | NestJS 12                              |
| Database  | PostgreSQL 18, pgvector, Prisma 7      |
| AI models | Ollama, `nomic-embed-text`, `llama3.2` |
| Testing   | Vitest, Supertest                      |
| Tooling   | Yarn 4, oxlint, Prettier, Docker       |

## Requirements

- Node.js 24
- Docker with Compose
- At least 5 GB of free memory, because `llama3.2` needs about 3 to 4 GB while it is loaded
- About 3 GB of free disk space for the two models

## Run it

Run every command inside the API folder.

**1. Get the code and use Node 24**

```bash
git clone https://github.com/Apu-Emdad/RAG-Document-Assistant-api.git
cd RAG-Document-Assistant-api
nvm install 24
nvm use 24
```

**2. Install the packages**

```bash
corepack enable
```

```bash
yarn install
```

Run `corepack enable` once for Node 24. It makes `yarn` use the project's Yarn 4.

**3. Create the settings file**

```bash
cp .env.example .env
```

**4. Start Postgres and Ollama in Docker**

```bash
yarn docker:deps
```

**5. Download the two models**

You only do this once. Docker keeps them in a volume.

```bash
docker exec rag-document-assistant-ollama ollama pull nomic-embed-text
```

```bash
docker exec rag-document-assistant-ollama ollama pull llama3.2
```

**6. Create the database table**

You only do this once. It turns on pgvector and creates the `chunks` table.

```bash
yarn migrate:dev
```

**7. Load the documents**

```bash
yarn ingest
```

Run it again after you add, change or delete a file in `data/`. It replaces all saved chunks and deletes all saved answers.

**8. Start the API**

```bash
yarn dev
```

The API runs at `http://localhost:5000`, with Swagger docs at `http://localhost:5000/api/docs`.

**9. Stop the containers when you are done**

```bash
docker compose stop
```

This frees the memory. Your chunks and models are kept. Next time, you only need steps 4 and 8.

More detail is in [docs/local-setup.md](docs/local-setup.md).

## API

Every route starts with `/api`, so a reverse proxy can send `/api` to the API and everything else to the web app.

| Endpoint           | What it does                               |
| ------------------ | ------------------------------------------ |
| `GET /api/health`  | Checks that the API is running             |
| `POST /api/search` | Returns the 4 chunks closest to a question |
| `POST /api/ask`    | Returns an answer and its source chunks    |

### Example: search

```bash
curl -X POST http://localhost:5000/api/search -H 'Content-Type: application/json' -d '{"question": "What is ingest?"}'
```

The response has this shape, with 4 chunks. `distance` is how far the closest chunk is from the question, from 0 (same meaning) up. Use it to choose `MAX_DISTANCE`.

```json
{
  "status": 200,
  "message": "Chunks found",
  "data": {
    "chunks": [{ "content": "The text of the chunk", "source": "glossary.md" }],
    "distance": 0.31
  }
}
```

### Example: ask

```bash
curl -X POST http://localhost:5000/api/ask -H 'Content-Type: application/json' -d '{"question": "What is ingest?"}'
```

The response has this shape. Without a supported GPU, it can take up to about a minute.

```json
{
  "status": 200,
  "message": "Answer created",
  "data": {
    "answer": "The answer written by llama3.2",
    "sources": [{ "content": "The text of the chunk", "source": "glossary.md" }]
  }
}
```

## Scripts

| Command            | What it does                                     |
| ------------------ | ------------------------------------------------ |
| `yarn dev`         | Start the API in watch mode                      |
| `yarn docker:deps` | Start Postgres and Ollama                        |
| `yarn migrate:dev` | Apply or create database migrations              |
| `yarn ingest`      | Read `data/` and save the chunks                 |
| `yarn build`       | Compile to `dist/`                               |
| `yarn lint`        | Run oxlint                                       |
| `yarn typecheck`   | Check the TypeScript types                       |
| `yarn test`        | Run unit tests                                   |
| `yarn test:e2e`    | Run end-to-end tests with fake Prisma and Ollama |

## Project structure

```
data/           the documents the app answers from
prisma/         database schema and migrations
src/
  common/       error filter and logger, Result interface
  config/       checks the .env values on startup
  health/       health check
  infra/
    ollama/     calls to the Ollama models
    prisma/     database client
  modules/
    ingest/     splits documents and saves the chunks
    search/     POST /api/search
    ask/        POST /api/ask
  swagger/      Swagger UI changes
  ingest.ts     the ingest script
test/           end-to-end tests
```

## License

[MIT](LICENSE) © Emdadul Haque Apu
