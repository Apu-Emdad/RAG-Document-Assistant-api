# API and settings

## The API at a glance

The API has three endpoints: `GET /health`, `POST /search`, and `POST /ask`.

## GET /health

`GET /health` checks that the API is running. It returns status 200 and the message `API is up`. It does not check Postgres or Ollama.

## POST /search

`POST /search` finds the chunks closest in meaning to a question, and the chunks that contain its words, and it does not use `llama3.2`. Send a JSON body with one field, for example `{ "question": "What is ingest?" }`. It returns the 4 closest chunks, each with its text and source file name.

## Documents

`POST /documents` uploads files as form data, in the field `files`. You can send up to 10 files. Each must be `.md`, `.txt` or `.pdf`, and up to 5 MB. If one file has a wrong type, nothing is saved. The API saves the files with the status `WAITING` and answers 202 at once. The worker then cuts it into chunks, embeds them and saves them, and sets the status to `READY`, or to `FAILED` with an error text. If a file with the same name was uploaded before, it is replaced. The worker must be running (`yarn worker:dev`), or the file stays `WAITING`.

`GET /documents` lists the files with their status and chunk count. `GET /documents/events` sends each status change as a server-sent event, after the current status of every file. `DELETE /documents/{name}` deletes a file and its chunks. Saving or deleting a file also deletes all saved answers, because they may be out of date.

## POST /ask

`POST /ask` answers a question from your documents. Send a JSON body with one field, for example `{ "question": "What is ingest?" }`. It returns the answer written by `llama3.2`, plus the source chunks used to write it.

## The response shape

Every API response has the same shape: `status`, `message`, and sometimes `data`. The result of a request is inside `data`. When a request fails, the response has an error status and a message.

## API documentation page

The Swagger page at `/docs` lists every endpoint, and you can try them from the browser. It has a custom left sidebar, and you can pin the groups of endpoints you use most.

## Chunk size setting

The chunk size is 500 characters. Each file is cut at its headings first, and the chunk size only applies to a section longer than that: it is split at sentence ends into chunks of at most 500 characters. A smaller chunk size makes each chunk more focused, but it can cut an idea in half. A larger chunk size keeps more context, but search becomes less exact. After changing it, run ingest again.

## Chunk overlap setting

The chunk overlap is 50 characters. When a long section is split, a chunk repeats the last sentence of the chunk before it, if that sentence is up to 50 characters, so an idea at the edge of a chunk is not lost.

## Top-k setting

Top-k is the number of chunks the search returns. In this project, top-k is 4. A larger top-k gives the model more context, but it also adds text that may not be related to the question.

## Models

The embedding model is `nomic-embed-text`, and each embedding has 768 numbers. The model that writes answers is `llama3.2`. If you change the embedding model, you must run ingest again, because old and new embeddings can't be compared.

## Environment values

The API reads its settings from the `.env` file. `DATABASE_URL` is the Postgres connection and is required. `PORT` defaults to 5000. `OLLAMA_URL` defaults to `http://localhost:11434`. `WEB_ORIGIN` defaults to `http://localhost:5001`. `MAX_DISTANCE` and `CACHE_MAX_DISTANCE` are required. If the closest chunk is farther than this, `/ask` answers "I don't know" without calling `llama3.2`. If a saved question is closer than `CACHE_MAX_DISTANCE`, `/ask` returns its saved answer.

## Database table

The database has one table for documents, named `chunks`. It has four columns: `id`, `content` for the text, `source` for the file name, and `embedding` for the `vector(768)` value.

## Supported files

Ingest reads `.md`, `.txt` and `.pdf` files in the `data` folder, and the upload route takes the same three types. Word and image files are not supported. A PDF that is only scanned pages has no text to read, so it can't be used.
