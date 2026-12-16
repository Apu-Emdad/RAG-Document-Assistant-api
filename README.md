# RAG Document Assistant API

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A small API that answers questions about your own documents. Everything runs on your computer, so no paid AI service is needed.

It uses RAG (Retrieval-Augmented Generation): the app first finds the parts of your documents that match the question, then an AI model writes an answer using only those parts.

## The main parts

- **Ollama:** a program that runs AI models on your own computer. The API talks to it.
- **`nomic-embed-text`:** a model that turns a text into an embedding: a list of 768 numbers that represents its meaning. Texts with a similar meaning get similar numbers.
- **`llama3.2`:** a model that writes the answer. It reads the question and the chunks that the search found.
- **pgvector:** an add-on for Postgres. It saves embeddings and finds the ones closest to the embedding of a question.
- **Chunk:** a small piece of a document. The app searches chunks, not whole files.

## How it works

Each arrow in the diagram has a step number. The steps below use the same numbers. Steps that start with `i` are for ingest.

```mermaid
flowchart LR
  U["You"]
  F["Files in data/"]
  ING["Ingestion"]
  API["API"]

  subgraph Ollama["Ollama"]
    EMB["nomic-embed-text"]
    LLM["llama3.2"]
  end

  subgraph Storage["Postgres with pgvector"]
    CA[("cached_answers")]
    DB[("chunks")]
  end

  U <-->|"1. POST /api/ask<br/>3.a cached answer<br/>5.a I don't know<br/>8. answer + sources"| API
  API -->|"2. embed the question"| EMB
  API <-->|"3. look for a cached question<br/>7. cache the answer"| CA
  API -->|"4. find the 4 closest chunks"| DB
  API -->|"6. question + 4 chunks"| LLM

  F -. "i.1 read and cut" .-> ING
  ING -. "i.2 embed each chunk" .-> EMB
  ING -. "i.3 save chunks" .-> DB
  ING -. "i.4 delete cached answers" .-> CA
```

**Ingestion** is carried out by a background worker, which a Postgres listener awakens whenever a document changes. The complete flow is described in [Ingestion](#ingestion). Each document is processed as follows:

- i.1 Reads every `.md`, `.txt` and `.pdf` file in `data/`, and splits each file into chunks:
  - It cuts at the headings first.
  - A section longer than 500 characters is split again at sentence ends.
  - A chunk repeats the last sentence of the one before it, if that sentence is up to 50 characters.
- i.2 `nomic-embed-text` turns each chunk into an embedding: a list of 768 numbers that represents its meaning.
- i.3 Saves each chunk and its embedding in Postgres, using pgvector.
- i.4 Deletes all cached answers, because they were written from the old chunks.

**A question** goes through these steps:

1. You send `POST /api/ask` with your question.
2. `nomic-embed-text` turns the question into an embedding.
3. The API looks for a cached question that is closer than `CACHE_MAX_DISTANCE` (=0.1).
   - 3.a If it finds one, it returns the cached answer at once, even when the words are different. The next steps are skipped.
4. Postgres finds two lists of chunks:
   - The chunks closest in meaning to the question.
   - The chunks that contain the words of the question.

   It mixes both lists and keeps the best 4.

5. The API checks how far the closest chunk is.
   - 5.a If it is farther than `MAX_DISTANCE` (=0.5), the API answers "I don't know" at once and does not call `llama3.2`.
6. The question and the 4 chunks go to `llama3.2`, with this instruction: "Answer only from the context. If it's not there, say you don't know."
7. The API caches the new answer.
8. The API returns the answer with the chunks it used.

`POST /api/search` does only steps 1, 2 and 4. It is useful for checking which chunks a question finds, without waiting for `llama3.2`.

## Ingestion

An upload returns immediately. The slow work is delegated to a background worker.

```mermaid
flowchart LR
  B["Browser"]
  API["API"]
  W["Worker"]
  OLL["Ollama<br/>nomic-embed-text"]

  subgraph Storage["Postgres"]
    DOC[("documents")]
    CH[("chunks")]
  end

  B -->|"1. POST /api/documents"| API
  API -->|"2.a save row + NOTIFY document_uploaded"| DOC
  API -->|"2.b 202 waiting"| B
  DOC -->|"3. wake: LISTEN document_uploaded"| W
  W -->|"4.a take a WAITING row, set PROCESSING"| DOC
  W -->|"4.b embed each chunk"| OLL
  W -->|"5. save chunks, set READY"| CH
  DOC -->|"6.a NOTIFY document_status"| API
  API -->|"6.b SSE /api/documents/events"| B
```

1. The client submits one or more files through `POST /api/documents`.
2. Within a single transaction, the API stores each file in the `documents` table as `WAITING` and emits `NOTIFY document_uploaded` for it. It responds with 202 at once. A file bearing the same name supersedes its predecessor, and if any file has an unsupported type, nothing is stored.
3. The background worker wakes upon that notification. Because a `NOTIFY` is not delivered while the worker is offline, it also scans the table at startup and every 30 seconds. A file stranded in `PROCESSING` for more than 10 minutes is returned to `WAITING`.
4. The worker claims the oldest `WAITING` file and marks it `PROCESSING`. With several workers running, `FOR UPDATE SKIP LOCKED` guarantees that each file is claimed by exactly one of them. It extracts the text (PDFs through `unpdf`), divides it into chunks exactly as ingest does, and embeds every chunk.
5. In a single transaction, it replaces the previous chunks of the file, purges all cached answers, and marks the file `READY`. Should anything fail, the file is marked `FAILED`, together with the error message.
6. Each status change is broadcast with `NOTIFY document_status`. The API relays it to browsers over `GET /api/documents/events` (server-sent events), and a newly connected browser first receives the status of every file.

## What makes it fast and accurate

- **Cutting files by headings and sentences:** each chunk holds one idea, because files are cut at headings and long sections at sentence ends. Example: the section `## What is ingest?` is one chunk.
- **Search by words:** it finds exact words that search by meaning can miss. Example: the question "yarn ingest" finds the chunk with that command.
- **The HNSW index:** it keeps the search by meaning fast when there are many chunks, like the index at the back of a book. With a few chunks you will not see a difference.
- **Answering "I don't know" without calling the model:** if no chunk is close to the question, the API answers at once instead of waiting for `llama3.2` to guess. Example: "What is the capital of Bangladesh?". To choose `MAX_DISTANCE` (=0.5), read `distance` on `/search` for a few questions.
- **The answer cache:** a question with a similar meaning to a cached one gets the cached answer at once, without the search and without `llama3.2`. Example: "What is ingest?" and then "explain ingest". `yarn ingest` deletes all cached answers.

## Future improvements

- **Smarter cache invalidation:** each cached answer expires after a set time (a TTL, chosen to suit the project), so a stale answer disappears by itself and the table cannot grow forever. When a file is replaced or deleted, only the cached answers that used it are removed, instead of the whole cache.
- **A faster answer model:** run `llama3.2` on a GPU server (for example with vLLM), or use a hosted model, so many people can ask at the same time.
- **More than one API copy:** run several copies behind a load balancer, and use PgBouncer so they share a few database connections.
- **Limits per user:** each user can ask a set number of questions per minute, so one user cannot slow down the others.
- **Reranking:** a second model picks the best 4 chunks from a longer list.
- **Follow-up questions:** the app remembers the chat, so "how do I run it?" works after "what is ingest?".
- **A question log:** a small log of the questions and their times shows what people ask and how fast the answers are.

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

To see which models you already have, list them:

```bash
docker exec rag-document-assistant-ollama ollama list
```

**6. Create the database table**

You only do this once. It turns on pgvector and creates the `chunks` table.

```bash
yarn migrate:dev
```

**7. Load the documents**

The `data/` folder is not in git. Create it and put your `.md`, `.txt` or `.pdf` files in it.

```bash
yarn ingest
```

Run it again after you add, change or delete a file in `data/`. It replaces all saved chunks and deletes all cached answers.

**8. Start the API**

```bash
yarn dev
```

The API runs at `http://localhost:5000`, with Swagger docs at `http://localhost:5000/api/docs`.

**9. Start the worker (only to upload files)**

```bash
yarn worker:dev
```

The worker ingests the files you upload with `POST /api/documents`. Without it, an uploaded file stays `WAITING`.

**10. Stop the containers when you are done**

```bash
docker compose stop
```

This frees the memory. Your chunks and models are kept. Next time, you only need steps 4 and 8 (and 9 to upload).

`docker compose down -v` also deletes the Docker volumes, which are your chunks and your models.

## Settings

The API checks `.env` on startup and exits with a list of the missing or invalid values.

| Variable             | What it is                                                                               | Default                  |
| -------------------- | ---------------------------------------------------------------------------------------- | ------------------------ |
| `NODE_ENV`           | `development`, `test` or `production`                                                    | `development`            |
| `PORT`               | Port of the API                                                                          | `5000`                   |
| `DATABASE_URL`       | Postgres connection. Required                                                            | None                     |
| `WEB_ORIGIN`         | The only website allowed to call the API                                                 | `http://localhost:5001`  |
| `OLLAMA_URL`         | Address of Ollama                                                                        | `http://localhost:11434` |
| `MAX_DISTANCE`       | `/ask` says "I don't know" if the closest chunk is farther than this (0 to 2). Required  | None                     |
| `CACHE_MAX_DISTANCE` | `/ask` returns a saved answer if a saved question is closer than this (0 to 2). Required | None                     |

If you change `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` or `POSTGRES_PORT`, update `DATABASE_URL` to match.

## API

Every route starts with `/api`, so a reverse proxy can send `/api` to the API and everything else to the web app.

| Endpoint                       | What it does                                                                                                                                                                                                                                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`              | Checks that the API is running                                                                                                                                                                                                                                                                           |
| `POST /api/search`             | Returns the 4 chunks closest to a question                                                                                                                                                                                                                                                               |
| `POST /api/ask`                | Returns an answer and its source chunks                                                                                                                                                                                                                                                                  |
| `POST /api/documents`          | Uploads up to 10 `.md`, `.txt` or `.pdf` files (5 MB each) and answers 202. The worker ingests them. The same file name replaces the old file                                                                                                                                                            |
| `GET /api/documents`           | Lists the files with their status, chunk count, size, upload time, ingest time and how long ingest took. 20 per page (`?page=2&pageSize=20`), with the total. Filter with `search`, `type` and `status`. Sort with `sortBy` and `order` (without it: last ingested first, then last uploaded, then name) |
| `GET /api/documents/events`    | Sends the status changes of the files (server-sent events)                                                                                                                                                                                                                                               |
| `DELETE /api/documents/{name}` | Deletes a file and its chunks                                                                                                                                                                                                                                                                            |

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
| `yarn worker:dev`  | Start the worker in watch mode                   |
| `yarn docker:deps` | Start Postgres and Ollama                        |
| `yarn migrate:dev` | Apply or create database migrations              |
| `yarn ingest`      | Read `data/` and save the files and their chunks |
| `yarn build`       | Compile to `dist/`                               |
| `yarn lint`        | Run oxlint                                       |
| `yarn typecheck`   | Check the TypeScript types                       |
| `yarn test`        | Run unit tests                                   |
| `yarn test:e2e`    | Run end-to-end tests with fake Prisma and Ollama |

## Project structure

```
data/           the documents the app answers from
prisma/         database schema and migrations
apps/
  api/src/
    health/     health check
    modules/
      search/     POST /api/search
      ask/        POST /api/ask
      documents/  /api/documents (upload, list, delete)
    swagger/    Swagger UI changes
    api.env.ts  checks the .env values of the API on startup
  worker/src/   starts without an HTTP server
    ingest.service.ts  splits documents and saves the chunks
    worker.service.ts  ingests the uploaded files
    ingest.ts          the ingest script
libs/
  common/       code used by both apps: error filter and logger, Result interface, base env
  infra/
    ollama/     calls to the Ollama models
    prisma/     database client
    pg-listener/  listens to Postgres channels (LISTEN / NOTIFY)
test/           end-to-end tests
```

## Contributing

This is an open source project, and contributions are welcome: bug reports, ideas, documentation, and code. Read [CONTRIBUTING.md](CONTRIBUTING.md) to start, and follow the [Code of Conduct](CODE_OF_CONDUCT.md). To report a security problem, read [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © Emdadul Haque Apu
