import { beforeEach, describe, expect, it } from "vitest";
import { bots, canVerify, clearCache, getBot, identify, verify, type Resolver } from "../src/index.js";
import { ptrName } from "../src/dns.js";

const UA = {
  gptbot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
  claude: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
  googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  chrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

/** A fetch that serves fixed JSON bodies by URL, and counts calls. */
function fakeFetch(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (!(url in routes)) return new Response("not found", { status: 404 });
    const body = routes[url];
    if (body instanceof Error) throw body;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return Object.assign(fn, { calls });
}

const prefixes = (...cidrs: string[]) => ({ prefixes: cidrs.map((c) => (c.includes(":") ? { ipv6Prefix: c } : { ipv4Prefix: c })) });

function fakeResolver(ptr: Record<string, string[]>, a: Record<string, string[]>): Resolver {
  return {
    async reverse(ip) {
      const hosts = ptr[ip];
      if (!hosts) throw Object.assign(new Error("none"), { code: "ENOTFOUND" });
      return hosts;
    },
    async lookup(host) {
      return a[host] ?? [];
    },
  };
}

beforeEach(() => clearCache());

describe("identify", () => {
  it("finds the bot a User-Agent names", () => {
    expect(identify(UA.gptbot)?.name).toBe("GPTBot");
    expect(identify(UA.claude)?.name).toBe("ClaudeBot");
    expect(identify(UA.googlebot)?.name).toBe("Googlebot");
    expect(identify("Googlebot-Image/1.0")?.name).toBe("Googlebot");
    expect(identify("Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)")?.name).toBe("bingbot");
    expect(identify("Mozilla/5.0 (compatible; YandexImages/3.0; +http://yandex.com/bots)")?.name).toBe("YandexBot");
    expect(identify("Mozilla/5.0 (compatible) Storebot-Google/1.0")?.name).toBe("Storebot-Google");
    expect(identify("Mozilla/5.0 (compatible; Claude-User/1.0)")?.name).toBe("Claude-User");
  });

  it("ignores browsers and partial words", () => {
    expect(identify(UA.chrome)).toBeUndefined();
    expect(identify("NotGPTBotX/1.0")).toBeUndefined();
    expect(identify("")).toBeUndefined();
    expect(identify(null)).toBeUndefined();
  });

  it("has a consistent list", () => {
    const names = bots.map((b) => b.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    for (const b of bots) for (const u of [...(b.ipRanges ?? []), b.docs ?? "https://x"]) expect(u).toMatch(/^https:\/\//);
    expect(getBot("gptbot")?.operator).toBe("OpenAI");
    expect(canVerify(getBot("Bytespider")!)).toBe(false);
  });
});

describe("verify with IP ranges", () => {
  // 20.171.206.0/24 is in the copy of OpenAI's list that ships in the package. The fake downloads
  // below add 192.0.2.0/24 and 2001:db8::/32, as if OpenAI had published new ranges since.
  const GPTBOT = "https://openai.com/gptbot.json";
  const ranges = { [GPTBOT]: prefixes("20.171.206.0/24", "192.0.2.0/24", "2001:db8::/32") };

  it("verifies from the shipped list without downloading", async () => {
    const f = fakeFetch({});
    const r = await verify({ ip: "20.171.206.12", userAgent: UA.gptbot }, { fetch: f, offline: true });
    expect(r).toMatchObject({ verdict: "verified", verified: true, method: "ip-ranges" });
    expect(r.bot?.name).toBe("GPTBot");
    expect(f.calls).toEqual([]);
  });

  it("checks a fresh list before calling an IP fake", async () => {
    const f = fakeFetch(ranges);
    expect((await verify({ ip: "192.0.2.7", userAgent: UA.gptbot }, { fetch: f })).verdict).toBe("verified");
    expect((await verify({ ip: "2001:db8::5", userAgent: UA.gptbot }, { fetch: f })).verdict).toBe("verified");
    expect((await verify({ ip: "::ffff:192.0.2.7", userAgent: UA.gptbot }, { fetch: f })).verdict).toBe("verified");
    expect(f.calls).toEqual([GPTBOT]);
  });

  it("catches a fake", async () => {
    const r = await verify({ ip: "203.0.113.9", userAgent: UA.gptbot }, { fetch: fakeFetch(ranges) });
    expect(r).toMatchObject({ verdict: "spoofed", verified: false, method: "ip-ranges" });
    expect(r.reason).toBe("203.0.113.9 is not in OpenAI's published IP ranges for GPTBot");
  });

  it("falls back to the shipped list when the download fails", async () => {
    const down = fakeFetch({});
    expect((await verify({ ip: "20.171.206.12", userAgent: UA.gptbot }, { fetch: down })).verdict).toBe("verified");
    const r = await verify({ ip: "203.0.113.9", userAgent: UA.gptbot }, { fetch: down });
    expect(r.verdict).toBe("spoofed");
    expect(r.reason).toContain("(list from ");
  });

  it("offline: never downloads", async () => {
    const f = fakeFetch(ranges);
    const r = await verify({ ip: "192.0.2.7", userAgent: UA.gptbot }, { fetch: f, offline: true });
    expect(r.verdict).toBe("spoofed");
    expect(f.calls).toEqual([]);
  });

  it("reads the User-Agent from headers", async () => {
    const headers = { "User-Agent": UA.gptbot };
    expect((await verify({ ip: "203.0.113.9", headers }, { fetch: fakeFetch(ranges) })).verdict).toBe("spoofed");
    const request = new Request("https://example.com/", { headers: { "user-agent": UA.gptbot } });
    expect((await verify({ ip: "20.171.206.1", request }, { fetch: fakeFetch(ranges) })).verdict).toBe("verified");
  });

  it("downloads each list once, and backs off after a failure", async () => {
    const f = fakeFetch(ranges);
    await Promise.all([1, 2, 3].map((n) => verify({ ip: `203.0.113.${n}`, userAgent: UA.gptbot }, { fetch: f })));
    await verify({ ip: "203.0.113.4", userAgent: UA.gptbot }, { fetch: f });
    expect(f.calls).toHaveLength(1);
    clearCache();
    const down = fakeFetch({});
    for (const n of [1, 2, 3]) await verify({ ip: `203.0.113.${n}`, userAgent: UA.gptbot }, { fetch: down });
    expect(down.calls).toHaveLength(1);
  });

  it("keeps using the last download when a refresh fails", async () => {
    await verify({ ip: "192.0.2.1", userAgent: UA.gptbot }, { fetch: fakeFetch(ranges), cacheTtl: 0 });
    const r = await verify({ ip: "192.0.2.1", userAgent: UA.gptbot }, { fetch: fakeFetch({}), cacheTtl: 0 });
    expect(r.verdict).toBe("verified");
  });
});

describe("verify with reverse DNS", () => {
  const resolver = fakeResolver(
    { "192.0.2.10": ["crawl-192-0-2-10.googlebot.com."], "198.51.100.7": ["evil.example.net"], "198.51.100.8": ["crawl-1.googlebot.com"] },
    { "crawl-192-0-2-10.googlebot.com": ["192.0.2.10"], "crawl-1.googlebot.com": ["192.0.2.200"] },
  );
  // Google's lists don't download here, so only reverse DNS can decide.
  const options = { fetch: fakeFetch({}), resolver };

  it("verifies a name that resolves back to the IP", async () => {
    const r = await verify({ ip: "192.0.2.10", userAgent: UA.googlebot }, options);
    expect(r).toMatchObject({ verdict: "verified", method: "rdns" });
  });

  it("catches the wrong domain, a faked PTR record and no PTR record", async () => {
    expect((await verify({ ip: "198.51.100.7", userAgent: UA.googlebot }, options)).verdict).toBe("spoofed");
    const faked = await verify({ ip: "198.51.100.8", userAgent: UA.googlebot }, options);
    expect(faked.verdict).toBe("spoofed");
    expect(faked.reason).toContain("doesn't resolve back");
    expect((await verify({ ip: "198.51.100.9", userAgent: UA.googlebot }, options)).verdict).toBe("spoofed");
  });

  it("falls back to DNS for an IP newer than the published list", async () => {
    const f = fakeFetch(Object.fromEntries(getBot("Googlebot")!.ipRanges!.map((u) => [u, prefixes("198.18.0.0/24")])));
    const r = await verify({ ip: "192.0.2.10", userAgent: UA.googlebot }, { fetch: f, resolver });
    expect(r).toMatchObject({ verdict: "verified", method: "rdns" });
  });

  it("says unknown when DNS fails", async () => {
    const broken: Resolver = {
      reverse: async () => Promise.reject(Object.assign(new Error("x"), { code: "ETIMEOUT" })),
      lookup: async () => [],
    };
    const r = await verify({ ip: "192.0.2.10", userAgent: UA.googlebot }, { fetch: fakeFetch({}), resolver: broken });
    expect(r.verdict).toBe("unknown");
  });
});

describe("other verdicts", () => {
  it("unverifiable, not-a-bot and bad IPs", async () => {
    expect((await verify({ ip: "1.2.3.4", userAgent: "Bytespider" })).verdict).toBe("unverifiable");
    expect((await verify({ ip: "1.2.3.4", userAgent: UA.chrome })).verdict).toBe("not-a-bot");
    expect((await verify({ ip: "1.2.3.4" })).verdict).toBe("not-a-bot");
    expect((await verify({ ip: "nope", userAgent: UA.gptbot }, { fetch: fakeFetch({}) })).verdict).toBe("unknown");
  });
});

describe("DNS over HTTPS", () => {
  it("builds PTR names", () => {
    expect(ptrName("192.0.2.10")).toBe("10.2.0.192.in-addr.arpa");
    expect(ptrName("2001:db8::1")).toBe("1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa");
    expect(ptrName("x")).toBeUndefined();
  });

  it("verifies through a DoH endpoint", async () => {
    const doh = "https://dns.example/dns-query";
    const f = fakeFetch({
      [`${doh}?name=10.2.0.192.in-addr.arpa&type=PTR`]: { Status: 0, Answer: [{ type: 12, data: "crawl-192-0-2-10.googlebot.com." }] },
      [`${doh}?name=crawl-192-0-2-10.googlebot.com&type=A`]: { Status: 0, Answer: [{ type: 1, data: "192.0.2.10" }] },
      [`${doh}?name=crawl-192-0-2-10.googlebot.com&type=AAAA`]: { Status: 0, Answer: [] },
    });
    const { dohResolver } = await import("../src/dns.js");
    const r = await verify({ ip: "192.0.2.10", userAgent: UA.googlebot }, { fetch: f, resolver: dohResolver({ endpoint: doh, fetch: f }) });
    expect(r).toMatchObject({ verdict: "verified", method: "rdns" });
  });
});
