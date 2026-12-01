# Changelog

## 1.0.0 (2026-12-02)

First release.

- `verify()` checks whether a request really comes from the bot it names, using Web Bot Auth signatures (RFC 9421), official IP lists, and reverse DNS confirmed by a forward lookup.
- 41 bots: AI crawlers and agents, search engines, other Google fetchers and link previews. 31 can be verified.
- Five verdicts: `verified`, `spoofed`, `unverifiable`, `unknown` and `not-a-bot`.
- DNS over HTTPS for runtimes without `node:dns`, such as Cloudflare Workers and Vercel Edge.
- IP lists are cached for a day, and the last good list is kept when a refresh fails.
- `trustbot` command: `trustbot <ip> <bot or user-agent>` and `trustbot list`.
- Zero dependencies.
