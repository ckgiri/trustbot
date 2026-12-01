import { parseIp } from "./cidr.js";

export interface Resolver {
  /** Hostnames for an IP address (PTR records). Throw an error with code "ENOTFOUND" when there are none. */
  reverse(ip: string): Promise<string[]>;
  /** IPv4 and IPv6 addresses for a hostname. */
  lookup(hostname: string): Promise<string[]>;
}

export interface DohOptions {
  /** A DNS-over-HTTPS endpoint that speaks the JSON API. Default: Cloudflare's. */
  endpoint?: string;
  /** fetch to use. Default: the global fetch. */
  fetch?: typeof fetch;
  /** Give up after this many milliseconds. Default: 5 000. */
  timeout?: number;
}

const notFound = () => Object.assign(new Error("no PTR record"), { code: "ENOTFOUND" });

/** The name to look up for an IP's PTR record, e.g. "4.3.2.1.in-addr.arpa". */
export function ptrName(ip: string): string | undefined {
  const parsed = parseIp(ip);
  if (!parsed) return undefined;
  if (!parsed.v6) {
    const v = parsed.value;
    return `${[0n, 8n, 16n, 24n].map((s) => String((v >> s) & 0xffn)).join(".")}.in-addr.arpa`;
  }
  const hex = parsed.value.toString(16).padStart(32, "0");
  return `${[...hex].reverse().join(".")}.ip6.arpa`;
}

/**
 * A resolver that uses DNS over HTTPS. It only needs `fetch`, so it works on Cloudflare Workers,
 * Vercel Edge, Deno and Bun as well as Node.
 */
export function dohResolver(options: DohOptions = {}): Resolver {
  const endpoint = options.endpoint ?? "https://cloudflare-dns.com/dns-query";
  const query = async (name: string, type: "PTR" | "A" | "AAAA"): Promise<string[]> => {
    const url = `${endpoint}?name=${encodeURIComponent(name)}&type=${type}`;
    const res = await (options.fetch ?? fetch)(url, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(options.timeout ?? 5_000),
    });
    if (!res.ok) throw Object.assign(new Error(`DNS-over-HTTPS answered ${res.status}`), { code: "EDOH" });
    const data = (await res.json()) as { Status?: number; Answer?: { type: number; data: string }[] };
    if (data.Status === 3) return []; // NXDOMAIN
    if (data.Status !== 0) throw Object.assign(new Error(`DNS status ${data.Status}`), { code: "ESERVFAIL" });
    const want = type === "PTR" ? 12 : type === "A" ? 1 : 28;
    return (data.Answer ?? []).filter((a) => a.type === want).map((a) => a.data);
  };
  return {
    async reverse(ip) {
      const name = ptrName(ip);
      if (!name) throw notFound();
      const hosts = await query(name, "PTR");
      if (!hosts.length) throw notFound();
      return hosts;
    },
    async lookup(host) {
      const [a, aaaa] = await Promise.all([query(host, "A"), query(host, "AAAA")]);
      return [...a, ...aaaa];
    },
  };
}

let node: Promise<Resolver | undefined> | undefined;

/** The node:dns resolver, or `undefined` where node:dns doesn't exist. */
export function nodeResolver(): Promise<Resolver | undefined> {
  node ??= (async () => {
    try {
      // Kept out of sight of bundlers, so edge builds don't try to include node:dns.
      const id = "node:dns/promises";
      const dns = (await import(/* webpackIgnore: true */ /* @vite-ignore */ id)) as typeof import("node:dns/promises");
      return {
        reverse: (ip: string) => dns.reverse(ip),
        lookup: async (host: string) => (await dns.lookup(host, { all: true })).map((r) => r.address),
      };
    } catch {
      return undefined;
    }
  })();
  return node;
}
