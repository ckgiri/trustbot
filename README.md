<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ckgiri/trustbot/main/docs/logo-dark.svg">
    <img src="https://raw.githubusercontent.com/ckgiri/trustbot/main/docs/logo.svg" alt="trustbot" width="360">
  </picture>
</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/trustbot"><img src="https://img.shields.io/npm/v/trustbot" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/trustbot"><img src="https://img.shields.io/npm/dm/trustbot" alt="npm downloads per month"></a>
  <a href="https://bundlephobia.com/package/trustbot"><img src="https://img.shields.io/badge/dependencies-0-brightgreen" alt="zero dependencies"></a>
  <a href="https://github.com/ckgiri/trustbot/actions/workflows/ci.yml"><img src="https://github.com/ckgiri/trustbot/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/ckgiri/trustbot/actions/workflows/snapshot.yml"><img src="https://img.shields.io/badge/IP%20lists-updated%20weekly-blue" alt="IP lists updated weekly"></a>
  <a href="https://github.com/ckgiri/trustbot/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/trustbot" alt="MIT license"></a>
</p>

**Is that bot real?** Check whether a request that says it's GPTBot, ClaudeBot, Googlebot or bingbot really comes from OpenAI, Anthropic, Google or Microsoft, or from a scraper that copied the User-Agent.

<p align="center">
  <img src="https://raw.githubusercontent.com/ckgiri/trustbot/main/docs/cli.png" alt="trustbot verifying Googlebot, ClaudeBot and YandexBot, catching a fake GPTBot, and reporting Bytespider as unverifiable" width="820">
</p>

One line protects a Next.js app; one call works anywhere else:

<p align="center">
  <img src="https://raw.githubusercontent.com/ckgiri/trustbot/main/docs/code.png" alt="export const proxy = guard() in Next.js, and await verify({ ip, request }) anywhere" width="820">
</p>

- **41 bots**: AI crawlers, AI agents, search engines and link previews. 31 of them can be verified.
- **Every proof operators publish**: official IP lists, reverse DNS confirmed by a forward lookup, and [Web Bot Auth](https://datatracker.ietf.org/wg/webbotauth/about/) signatures (RFC 9421), which ChatGPT agent uses.
- **Runs anywhere**: Node, Next.js, Express, Cloudflare Workers, Vercel Edge, Deno and Bun. Built-in DNS over HTTPS for runtimes without `node:dns`.
- **Honest verdicts**: it tells you when a bot *can't* be checked, instead of guessing.
- **Fast from the first request**: every operator's IP list ships inside the package, refreshed weekly, so most checks need no network at all.
- **One-line middleware** for Next.js, Express, Hono and Cloudflare Workers, which finds the real client IP on Vercel, Cloudflare, Netlify and Fly.io.
- **Zero dependencies.**

```bash
npm install trustbot
```

## Why

The User-Agent is text the client chooses. Anyone can send `GPTBot` or `Googlebot`, and many do:

- Scanners copy ClaudeBot's User-Agent character for character to hunt for `.env` files and credentials ([GreyNoise](https://www.greynoise.io/blog/threat-actors-posing-as-ai-crawlers)).
- HUMAN Security found ChatGPT, Mistral and Perplexity crawlers being impersonated at scale, often by clients that nobody checks against the operator's IP list ([HUMAN](https://humansecurity.com/learn/blog/ai-crawler-spoofing-chatgpt-mistral-perplexity/)).

So if you allow AI crawlers in, rate-limit them differently, or bill them, a User-Agent check lets everyone else in too. The real check is whether the request comes from the operator's network, or carries the operator's signature.

## Verdicts

| `verdict` | Meaning | What to do |
|---|---|---|
| `verified` | It really is the bot it names | Treat it as that bot |
| `spoofed` | It names a bot, but doesn't come from it | Block it, or treat it as an ordinary visitor |
| `unverifiable` | Its operator publishes no way to check (Bytespider, Meta, Cohere…) | Your call: the claim can't be proven either way |
| `unknown` | Couldn't check right now (a download or DNS lookup failed) | Don't block on this alone |
| `not-a-bot` | It names no bot trustbot knows, and isn't signed | A browser or an unknown client |

`result.verified` is the same as a boolean: `true`, `false` or `null`. `result.method` says how it was checked: `"signature"`, `"ip-ranges"` or `"rdns"`.

## How it checks

For each request, trustbot uses the strongest proof the operator offers:

1. **Signature (Web Bot Auth).** The bot signs the request with an Ed25519 key and names itself in a `Signature-Agent` header; trustbot downloads the operator's public keys from `/.well-known/http-message-signatures-directory` and checks the signature, its expiry, and that it covers the host and the agent. This is the only way to recognise agents like ChatGPT agent, which send an ordinary browser User-Agent.
2. **Official IP lists.** OpenAI, Anthropic, Google, Microsoft, Apple, Perplexity, Mistral, DuckDuckGo and Common Crawl publish the IP ranges their bots use. A copy of every list ships in the package and answers straight away, while a fresh copy downloads in the background and is kept for a day. Before calling a request fake on the shipped copy alone, trustbot waits for the fresh list, in case the operator has added ranges since. If a download fails, the last good list keeps being used, so an operator's outage doesn't turn real bots into fakes.
3. **Reverse DNS.** The IP's hostname must end in the operator's domain (`googlebot.com`, `search.msn.com`, `spider.yandex.com`…) and resolve back to the same IP, so a faked PTR record doesn't pass. Also used for IPs newer than a published list.

## Use it in your app

The middleware lives in `trustbot/middleware`. By default it blocks `spoofed` requests with a 403 and lets everything else through: real bots, unverifiable ones, and people.

**Next.js (`proxy.ts`, or `middleware.ts` before Next 16)**

```ts
import { guard } from "trustbot/middleware";

export const proxy = guard();
```

**Express**

```js
import { express as trustbot } from "trustbot/middleware";

app.set("trust proxy", 1); // so req.ip is the client, if you're behind one proxy you control
app.use(trustbot());
// later: req.trustbot.verdict, or res.locals.trustbot
```

**Hono**

```js
import { hono as trustbot } from "trustbot/middleware";

app.use(trustbot()); // later: c.get("trustbot").verdict
```

**Cloudflare Workers, Deno, Bun**

```js
import { guard } from "trustbot/middleware";

const check = guard();
export default {
  async fetch(request) {
    return (await check(request)) ?? fetch(request);
  },
};
```

**Options** (all optional, plus everything `verify` takes):

| | |
|---|---|
| `block` | Verdicts to block. Default `"spoofed"`. Use `["spoofed", "unverifiable"]` to be strict, or `false` to only observe. |
| `onResult(result, request)` | Called for every request that names a bot. Log it, count it, or tag it. |
| `ip(request)` / `ipHeader` | Where the client IP comes from. Detected automatically on Cloudflare, Vercel, Netlify and Fly.io. Behind your own proxy, pass the header it sets, e.g. `ipHeader: "x-real-ip"`. |
| `response(result)` | The response for a blocked request. Default: 403 "Forbidden". |

The middleware never trusts `x-forwarded-for` by itself, since clients can set it. If it can't find the client IP, it lets the request through and `onResult` gets the verdict `unknown` with the reason "no client IP was passed".

Only requests that name a bot (or are signed) do any work. A normal browser request returns `not-a-bot` straight away, with no network calls.

**Using `verify` directly**

```js
import { verify } from "trustbot";

const { verdict } = await verify({
  ip: req.ip,
  headers: req.headers,
  method: req.method,
  url: `${req.protocol}://${req.get("host")}${req.originalUrl}`, // needed for signed requests
});
```

## Command line

```bash
npx trustbot 66.249.66.1 Googlebot
# ✔ verified  Googlebot (Google)
#   66.249.66.1 is in Google's published IP ranges for Googlebot

npx trustbot 8.8.8.8 "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)"
# ✘ spoofed  GPTBot (OpenAI)
#   8.8.8.8 is not in OpenAI's published IP ranges for GPTBot

npx trustbot list --kind ai   # every AI bot and how it's verified
```

`--json` prints JSON and `--doh` uses DNS over HTTPS. Exit codes: `0` verified, `1` spoofed, `2` unverifiable or unknown, `3` usage error, so it works in scripts that go through access logs.

## API

### `verify(input, options?) → Promise<Result>`

| `input` | |
|---|---|
| `ip` | The client's IP address, IPv4 or IPv6. Required. |
| `request` | A Fetch `Request`. Its User-Agent, headers, method and URL are used. |
| `userAgent` | The User-Agent, when you don't pass `request` or `headers`. |
| `headers` | A `Headers` object, or Node/Express `req.headers`. |
| `method`, `url` | Needed to check signed requests when you don't pass `request`. |

| `options` | Default | |
|---|---|---|
| `resolver` | `"node"`, or `"doh"` where `node:dns` is missing | `"node"`, `"doh"`, or your own `{ reverse(ip), lookup(host) }` |
| `fetch` | global `fetch` | Used for IP lists, key directories and DNS over HTTPS |
| `cacheTtl` | 24 h for IP lists, 1 h for keys and DNS | In milliseconds |
| `timeout` | 5 000 | Per download or DNS lookup, in milliseconds |
| `signatureAgents` | `["https://chatgpt.com"]` | Extra agent origins whose signatures you accept. Keys are only downloaded from these origins, so a request can't make your server fetch an arbitrary URL. |
| `clockSkew` | 60 | Seconds of clock difference allowed for signatures |
| `offline` | `false` | Never download IP lists; use only the copy shipped in the package. Signatures and reverse DNS still use the network. |

`Result` is `{ verdict, verified, bot, method, reason }`. `bot` is the bot the request claims to be: `{ name, operator, kind, ipRanges?, rdns?, signatureAgent?, docs? }`.

### Other exports

| | |
|---|---|
| `identify(userAgent)` | The bot a User-Agent *claims* to be, without checking. Synchronous. |
| `bots` | Every bot trustbot knows. |
| `getBot(name)`, `canVerify(bot)` | Look one up; whether it can be verified. |
| `hasSignature(headers)` | Whether a request carries a Web Bot Auth signature. |
| `verifySignature()`, `signatureBase()`, `thumbprint()` | The RFC 9421 building blocks, if you want to check signatures yourself. |
| `dohResolver({ endpoint?, fetch? })` | A DNS-over-HTTPS resolver. Cloudflare's endpoint by default. |
| `snapshotDate` | When the IP lists shipped in this version were downloaded. |
| `clearCache()` | Forget downloaded lists, keys and DNS answers. |
| `guard()`, `express()`, `hono()`, `clientIp()` | Middleware, from `trustbot/middleware`. |

## Bots

**AI**

| Bot | Operator | Verified by |
|---|---|---|
| GPTBot | OpenAI | IP ranges |
| OAI-SearchBot | OpenAI | IP ranges |
| ChatGPT-User | OpenAI | IP ranges |
| ChatGPT agent | OpenAI | signature |
| ClaudeBot | Anthropic | IP ranges |
| Claude-SearchBot | Anthropic | IP ranges |
| Claude-User | Anthropic | IP ranges |
| PerplexityBot | Perplexity | IP ranges |
| Perplexity-User | Perplexity | IP ranges |
| MistralAI-User | Mistral AI | IP ranges |
| CCBot | Common Crawl | IP ranges |
| DuckAssistBot | DuckDuckGo | IP ranges |
| Amazonbot | Amazon | reverse DNS |
| GoogleOther | Google | IP ranges + reverse DNS |
| Google-CloudVertexBot | Google | IP ranges + reverse DNS |
| Bytespider | ByteDance | — |
| Meta-ExternalAgent | Meta | — |
| Meta-ExternalFetcher | Meta | — |
| cohere-ai | Cohere | — |
| Diffbot | Diffbot | — |
| YouBot | You.com | — |

**Search**

| Bot | Operator | Verified by |
|---|---|---|
| Googlebot | Google | IP ranges + reverse DNS |
| Storebot-Google | Google | IP ranges + reverse DNS |
| Google-InspectionTool | Google | IP ranges + reverse DNS |
| bingbot | Microsoft | IP ranges + reverse DNS |
| Applebot | Apple | IP ranges + reverse DNS |
| DuckDuckBot | DuckDuckGo | IP ranges |
| YandexBot | Yandex | reverse DNS |
| Baiduspider | Baidu | reverse DNS |
| PetalBot | Huawei | reverse DNS |
| Yeti | Naver | reverse DNS |

**Other Google**

| Bot | Operator | Verified by |
|---|---|---|
| AdsBot-Google | Google | IP ranges + reverse DNS |
| Mediapartners-Google | Google | IP ranges + reverse DNS |
| APIs-Google | Google | IP ranges + reverse DNS |
| FeedFetcher-Google | Google | IP ranges + reverse DNS |
| Google-Read-Aloud | Google | IP ranges + reverse DNS |
| Google-Site-Verification | Google | IP ranges + reverse DNS |

**Link previews**

| Bot | Operator | Verified by |
|---|---|---|
| facebookexternalhit | Meta | — |
| Twitterbot | X | — |
| LinkedInBot | LinkedIn | — |
| Slackbot | Slack | — |

"—" means the operator publishes no way to verify it, so trustbot returns `unverifiable`. A bot or source is missing? [Open an issue](https://github.com/ckgiri/trustbot/issues) with a link to the operator's documentation.

## Good to know

- **Get the IP right.** Behind a load balancer or CDN, `req.ip` may be the proxy's address. Use the header your platform sets (`x-real-ip` on Vercel, `cf-connecting-ip` on Cloudflare) and never `x-forwarded-for` straight from the client.
- **Replays.** A signature is valid until it expires (usually minutes), and trustbot checks that it covers your host and the agent. It does not track nonces, so someone who captured a signed request could replay it to the same host and path within that window.
- **Network use.** Checks against the shipped IP lists are instant. In the background, each operator's list is downloaded once a day (a few KB). Reverse DNS answers are cached for an hour. Set `offline: true` to never download lists.
- **Related.** To *detect* AI bots by User-Agent and generate blocking rules, see [aicrawlers](https://github.com/ckgiri/aicrawlers). To see which bots crawl your site from your logs, see [botlens](https://github.com/ckgiri/botlens). trustbot is the part that answers "is it real?".

## License

MIT © CK Giri
