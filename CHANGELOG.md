# Changelog

## 1.1.0 (2026-12-02)

- **Middleware** in `trustbot/middleware`: `guard()` for Next.js `proxy.ts`, Cloudflare Workers, Deno and Bun; `express()` and `hono()`. It blocks spoofed bots with a 403 by default, finds the client IP on Cloudflare, Vercel, Netlify and Fly.io, and never trusts `x-forwarded-for` by itself.
- **IP lists ship in the package**, so checks are instant from the first request and work without network access. A fresh copy still downloads in the background, and trustbot waits for it before calling a request fake on the shipped copy alone. Refreshed every week by CI.
- New `offline` option: never download IP lists.
- New `snapshotDate` export: when the shipped IP lists were downloaded.
- Clearer reason when no client IP is passed.

## 1.0.0 (2026-12-02)

First release.

- `verify()` checks whether a request really comes from the bot it names, using Web Bot Auth signatures (RFC 9421), official IP lists, and reverse DNS confirmed by a forward lookup.
- 41 bots: AI crawlers and agents, search engines, other Google fetchers and link previews. 31 can be verified.
- Five verdicts: `verified`, `spoofed`, `unverifiable`, `unknown` and `not-a-bot`.
- DNS over HTTPS for runtimes without `node:dns`, such as Cloudflare Workers and Vercel Edge.
- IP lists are cached for a day, and the last good list is kept when a refresh fails.
- `trustbot` command: `trustbot <ip> <bot or user-agent>` and `trustbot list`.
- Zero dependencies.
