# Quirio backend

The API behind Quirio. Quirio is an AI agent (the chatbot is called Liora) with a
number of integrations, aimed at real estate. It started around property-tax work
but was built to be broader than that. The backend is where the chat, the
integrations, and the data work happen.

It's an Express app written in TypeScript. It uses Postgres (through Sequelize)
for data, Qdrant for document search and RAG, and Anthropic and OpenAI for the
generation. It handles auth, document ingestion, the chat itself, and the
integrations the agent pulls from (property data, web search, document
processing, and the like).

It started as a fork of Santosh Shinde's node-typescript-boilerplate
(https://github.com/santoshshinde2012/node-typescript-boilerplate), which is
where the initial setup and tooling came from. Most of what's here since then is
the Quirio-specific work built on top of it.

## Running it

```
npm install
cp .env.example .env   # then fill in the values
npm run dev
```

To build and run the compiled version: `npm run build`, then `npm start`. Tests
are `npm test`. Everything is configured through environment variables, which
are listed in `.env.example`.

## License

Apache-2.0 (see `LICENSE`), the same as the boilerplate it's based on. The Quirio
and Liora names and logos are trademarks and aren't covered by the license; see
`TRADEMARKS.md`. To report a security issue, see `SECURITY.md`.
