# Quirio Backend

Express + TypeScript API for Quirio, an AI assistant for real-estate property-tax
work. It handles authentication, document ingestion and RAG over a Qdrant vector
store, LLM orchestration (Anthropic / OpenAI), property-data enrichment, and the
generation pipeline for objection letters.

## Stack

- Node.js (>= 18) + Express + TypeScript
- PostgreSQL via Sequelize
- Qdrant for vector search / RAG
- Anthropic & OpenAI for generation and embeddings
- Redis for rate limiting
- Jest for tests

## Getting started

```bash
npm install
cp .env.example .env      # then fill in real values
npm run dev               # ts-node + nodemon
```

Build and run the compiled server:

```bash
npm run build
npm start
```

Run the test suite:

```bash
npm test
```

## Configuration

All configuration is via environment variables — see [`.env.example`](.env.example)
for the full list. At minimum you need a PostgreSQL database, an Anthropic and/or
OpenAI key, and a Qdrant endpoint. Never commit a real `.env`.

## Deployment

Kubernetes manifests live under [`k8s/`](k8s) and [`k8s-simple/`](k8s-simple), and a
multi-stage [`Dockerfile`](Dockerfile) is included. Secrets are injected at runtime
via Kubernetes `Secret` objects / your cloud secret manager — they are never baked
into the image or the manifests.

## License

[Apache-2.0](LICENSE). See [TRADEMARKS.md](TRADEMARKS.md) for use of the Quirio and
Liora names and logos, and [SECURITY.md](SECURITY.md) to report a vulnerability.

## Acknowledgments

Built on the [node-typescript-boilerplate](https://github.com/santoshshinde2012/node-typescript-boilerplate)
by Santosh Shinde, used under Apache-2.0.
