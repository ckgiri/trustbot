import { bots, canVerify, type Bot } from "./bots.js";
import { inRanges, parseIp } from "./cidr.js";
import { dohResolver, nodeResolver, type Resolver } from "./dns.js";
import { botForAgent, identify } from "./identify.js";
import { shared } from "./shared.js";
import { loadFreshRanges, loadRanges, type Loaded } from "./ranges.js";
import { snapshotDate } from "./snapshot.js";
import { getHeader, hasSignature, verifySignature, type HeaderSource } from "./signature.js";

export type { Resolver };

/**
 * - `verified`: the request really comes from the bot it names
 * - `spoofed`: it names a bot, but doesn't come from it
 * - `unverifiable`: it names a bot whose operator publishes no way to check
 * - `unknown`: it couldn't be checked right now (a download or DNS lookup failed)
 * - `not-a-bot`: it names no bot trustbot knows, and isn't signed
 */
export type Verdict = "verified" | "spoofed" | "unverifiable" | "unknown" | "not-a-bot";

export type Method = "signature" | "ip-ranges" | "rdns";

export interface Result {
  verdict: Verdict;
  /** The bot the request claims to be. */
  bot: Readonly<Bot> | undefined;
  /** `true` verified, `false` spoofed, `null` anything else. */
  verified: boolean | null;
  /** How it was checked. */
  method: Method | null;
  /** A short explanation, for logs. */
  reason: string;
}

export interface Input {
  /** The client's IP address. Take it from your platform, not from a header the client controls. */
  ip: string;
  /** A Fetch API Request: its User-Agent, headers, method and URL are used. */
  request?: Request;
  /** The User-Agent, when you don't pass `request` or `headers`. */
  userAgent?: string | null;
  /** Request headers, as a Headers object or a Node/Express `req.headers` object. */
  headers?: HeaderSource;
  /** HTTP method, for signed requests. Default: GET. */
  method?: string;
  /** Full request URL, for signed requests, e.g. `https://example.com/page?x=1`. */
  url?: string;
}

export interface Options {
  /** fetch used for IP lists and key directories. Default: the global fetch. */
  fetch?: typeof fetch;
  /**
   * How to look up reverse DNS: "node" (node:dns), "doh" (DNS over HTTPS, works on the edge) or
   * your own resolver. Default: "node" where node:dns exists, otherwise "doh".
   */
  resolver?: "node" | "doh" | Resolver;
  /** How long IP lists, key directories and DNS answers are kept, in milliseconds. Default: 24 hours for IP lists, 1 hour for the rest. */
  cacheTtl?: number;
  /** Give up on a download or DNS lookup after this many milliseconds. Default: 5 000. */
  timeout?: number;
  /** Extra origins whose signed requests to accept, e.g. "https://agent.example.com". */
  signatureAgents?: readonly string[];
  /** Allowed clock difference for signatures, in seconds. Default: 60. */
  clockSkew?: number;
  /**
   * Never download IP lists: use only the copy that ships in the package (see `snapshotDate`).
   * Signatures and reverse DNS still use the network. Default: false.
   */
  offline?: boolean;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KNOWN_AGENTS = bots.flatMap((b) => (b.signatureAgent ? [b.signatureAgent] : []));

const dnsCache = shared("dns", () => new Map<string, { at: number; result: Promise<{ verified: boolean | null; reason: string }> }>());
const DNS_CACHE_MAX = 10_000;

export function clearDnsCache(): void {
  dnsCache.clear();
}

async function getResolver(choice: Options["resolver"], options: Options): Promise<Resolver | undefined> {
  if (choice && typeof choice === "object") return choice;
  if (choice === "doh") return dohResolver({ fetch: options.fetch, timeout: options.timeout });
  const node = await nodeResolver();
  if (node || choice === "node") return node;
  return dohResolver({ fetch: options.fetch, timeout: options.timeout });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

function sameIp(a: string, b: string): boolean {
  const x = parseIp(a);
  const y = parseIp(b);
  return x !== null && y !== null && x.v6 === y.v6 && x.value === y.value;
}

async function checkDns(ip: string, suffixes: readonly string[], options: Options): Promise<{ verified: boolean | null; reason: string }> {
  const resolver = await getResolver(options.resolver, options);
  if (!resolver) return { verified: null, reason: "no DNS resolver here: pass options.resolver" };
  const ms = options.timeout ?? 5_000;
  let hosts: string[];
  try {
    hosts = await withTimeout(resolver.reverse(ip), ms);
  } catch (error) {
    // No PTR record at all means it isn't the operator's bot; other failures prove nothing.
    const code = (error as { code?: string }).code;
    return code === "ENOTFOUND" || code === "ENODATA"
      ? { verified: false, reason: `${ip} has no reverse DNS name` }
      : { verified: null, reason: `reverse DNS lookup failed (${code ?? "error"})` };
  }
  const host = hosts
    .map((h) => h.toLowerCase().replace(/\.$/, ""))
    .find((h) => suffixes.some((s) => h === s || h.endsWith(`.${s}`)));
  if (!host) return { verified: false, reason: `${ip} resolves to ${hosts[0]?.replace(/\.$/, "") ?? "nothing"}, not ${suffixes.join(" or ")}` };
  try {
    const addresses = await withTimeout(resolver.lookup(host), ms);
    return addresses.some((a) => sameIp(a, ip))
      ? { verified: true, reason: `${ip} is ${host}, which resolves back to it` }
      : { verified: false, reason: `${host} doesn't resolve back to ${ip}` };
  } catch (error) {
    return { verified: null, reason: `forward DNS lookup failed (${(error as { code?: string }).code ?? "error"})` };
  }
}

function cachedDns(ip: string, suffixes: readonly string[], options: Options) {
  const key = `${ip}|${suffixes.join(",")}`;
  const ttl = options.cacheTtl ?? HOUR;
  const hit = dnsCache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.result;
  if (dnsCache.size >= DNS_CACHE_MAX) dnsCache.delete(dnsCache.keys().next().value as string);
  const result = checkDns(ip, suffixes, options);
  dnsCache.set(key, { at: Date.now(), result });
  void result.then((r) => {
    if (r.verified === null) dnsCache.delete(key); // don't keep failures
  });
  return result;
}

const result = (verdict: Verdict, bot: Readonly<Bot> | undefined, method: Method | null, reason: string): Result => ({
  verdict,
  bot,
  verified: verdict === "verified" ? true : verdict === "spoofed" ? false : null,
  method,
  reason,
});

/**
 * Checks whether a request that claims to be a bot really comes from it.
 *
 * It uses the strongest proof the bot's operator offers: a Web Bot Auth signature, the
 * operator's published IP ranges, or reverse DNS confirmed by a forward lookup.
 *
 * ```js
 * import { verify } from "trustbot";
 *
 * const { verdict, bot } = await verify({ ip: req.ip, headers: req.headers });
 * if (verdict === "spoofed") return res.status(403).end(); // a fake GPTBot
 * ```
 */
export async function verify(input: Input, options: Options = {}): Promise<Result> {
  const headers: HeaderSource = input.headers ?? input.request?.headers;
  const userAgent = input.userAgent ?? getHeader(headers, "user-agent");
  const ip = input.ip?.trim().replace(/^\[|\]$/g, "") ?? "";
  let bot = identify(userAgent);

  // 1. A signed request: the strongest proof, and the only one for agents that use a browser User-Agent.
  if (hasSignature(headers)) {
    const url = input.url ?? input.request?.url;
    if (!url && !bot) return result("unknown", undefined, "signature", "the request is signed, but no URL was passed, so the signature can't be checked");
    if (url) {
      const sig = await verifySignature(
        { method: input.method ?? input.request?.method ?? "GET", url, headers },
        {
          fetch: options.fetch,
          agents: [...KNOWN_AGENTS, ...(options.signatureAgents ?? [])],
          clockSkew: options.clockSkew ?? 60,
          cacheTtl: options.cacheTtl ?? HOUR,
          timeout: options.timeout ?? 5_000,
          now: Date.now(),
        },
      );
      const signer = sig.agent ? botForAgent(sig.agent) : undefined;
      if (sig.verified === true) {
        const signed: Readonly<Bot> = signer ?? { name: sig.agent ?? "signed agent", operator: sig.agent ?? "unknown", kind: "other" };
        return result("verified", signed, "signature", sig.reason);
      }
      if (sig.verified === false) return result("spoofed", signer ?? bot, "signature", sig.reason);
      // Couldn't check the signature: fall through to the User-Agent claim, if any.
      if (!bot) return result("unknown", signer, "signature", sig.reason);
    }
  }

  if (!bot) return result("not-a-bot", undefined, null, userAgent ? "the User-Agent names no bot trustbot knows" : "no User-Agent");
  if (!canVerify(bot)) return result("unverifiable", bot, null, `${bot.operator} publishes no way to verify ${bot.name}`);
  if (!parseIp(ip)) return result("unknown", bot, null, ip ? `"${input.ip}" is not an IP address` : "no client IP was passed (in middleware, set the ip or ipHeader option)");

  // 2. Published IP ranges.
  let rangeReason: string | undefined;
  if (bot.ipRanges?.length) {
    const urls = bot.ipRanges;
    const opts = { fetch: options.fetch, cacheTtl: options.cacheTtl ?? DAY, timeout: options.timeout ?? 5_000, offline: options.offline };
    const inAny = (ls: (Loaded | undefined)[]) => ls.some((l) => l && inRanges(ip, l.ranges));
    const verified = () => result("verified", bot!, "ip-ranges", `${ip} is in ${bot!.operator}'s published IP ranges for ${bot!.name}`);
    let lists = await Promise.all(urls.map((u) => loadRanges(u, opts)));
    if (inAny(lists)) return verified();
    // Not in the copy that ships in the package? The operator may have added ranges since, so
    // check a fresh download before calling it fake. (With reverse DNS, step 3 covers that.)
    if (!bot.rdns?.length && !options.offline && lists.some((l) => !l?.fresh)) {
      lists = await Promise.all(urls.map((u) => loadFreshRanges(u, opts)));
      if (inAny(lists)) return verified();
    }
    if (lists.every(Boolean)) {
      const stale = lists.some((l) => !l?.fresh) ? ` (list from ${snapshotDate})` : "";
      rangeReason = `${ip} is not in ${bot.operator}'s published IP ranges for ${bot.name}${stale}`;
      if (!bot.rdns?.length) return result("spoofed", bot, "ip-ranges", rangeReason);
    } else if (!bot.rdns?.length) {
      return result("unknown", bot, "ip-ranges", `couldn't download ${bot.operator}'s IP ranges`);
    }
  }

  // 3. Reverse DNS, confirmed with a forward lookup. Also catches IPs newer than the published lists.
  if (!bot.rdns?.length) return result("unknown", bot, null, `${bot.name} can only be verified by its signature`);
  const dns = await cachedDns(ip, bot.rdns, options);
  if (dns.verified === true) return result("verified", bot, "rdns", dns.reason);
  if (dns.verified === false) return result("spoofed", bot, "rdns", rangeReason ? `${rangeReason}, and ${dns.reason}` : dns.reason);
  return result("unknown", bot, "rdns", dns.reason);
}
