import expressApp from "express";
import { Hono } from "hono";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearCache, type Result } from "../src/index.js";
import { clientIp, express, guard, hono } from "../src/middleware.js";

const GPTBOT = "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)";
const REAL = "20.171.206.12"; // in the copy of OpenAI's list that ships in the package
const FAKE = "203.0.113.9";
// No network in tests: every download fails, so only the shipped lists are used.
const offline = (async () => new Response("", { status: 503 })) as typeof fetch;

const req = (ip: string, ua = GPTBOT) => new Request("https://example.com/page", { headers: { "user-agent": ua, "x-real-ip": ip } });

beforeEach(() => clearCache());

describe("guard (Next.js proxy, Workers, Deno, Bun)", () => {
  it("blocks a spoofed bot and lets real bots and people through", async () => {
    const proxy = guard({ ipHeader: "x-real-ip", fetch: offline });
    const blocked = await proxy(req(FAKE));
    expect(blocked?.status).toBe(403);
    expect(await blocked?.text()).toBe("Forbidden");
    expect(await proxy(req(REAL))).toBeUndefined();
    expect(await proxy(req(FAKE, "Mozilla/5.0 Chrome/131.0"))).toBeUndefined();
  });

  it("reports results for bots only, and can just observe", async () => {
    const seen: Result[] = [];
    const proxy = guard({ ipHeader: "x-real-ip", fetch: offline, block: false, onResult: (r) => void seen.push(r) });
    expect(await proxy(req(FAKE))).toBeUndefined();
    await proxy(req(FAKE, "Mozilla/5.0 Chrome/131.0"));
    expect(seen.map((r) => r.verdict)).toEqual(["spoofed"]);
  });

  it("can block more verdicts with a custom response", async () => {
    const proxy = guard({ ipHeader: "x-real-ip", block: ["spoofed", "unverifiable"], response: () => new Response("no", { status: 451 }) });
    expect((await proxy(req(FAKE, "Bytespider")))?.status).toBe(451);
  });

  it("doesn't block when it can't find the client IP", async () => {
    const proxy = guard({ fetch: offline });
    const seen: Result[] = [];
    await guard({ fetch: offline, onResult: (r) => void seen.push(r) })(req(FAKE));
    expect(await proxy(req(FAKE))).toBeUndefined();
    expect(seen[0]?.reason).toContain("no client IP");
  });
});

describe("clientIp", () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
  });

  it("reads the header the platform sets", () => {
    const r = new Request("https://x.test/", {
      headers: { "x-real-ip": "1.1.1.1", "x-nf-client-connection-ip": "2.2.2.2", "fly-client-ip": "3.3.3.3", "x-forwarded-for": "9.9.9.9" },
    });
    delete process.env.VERCEL;
    delete process.env.NETLIFY;
    delete process.env.FLY_APP_NAME;
    expect(clientIp(r)).toBeUndefined(); // never trusts x-forwarded-for by itself
    process.env.FLY_APP_NAME = "app";
    expect(clientIp(r)).toBe("3.3.3.3");
    process.env.NETLIFY = "true";
    expect(clientIp(r)).toBe("2.2.2.2");
    process.env.VERCEL = "1";
    expect(clientIp(r)).toBe("1.1.1.1");
    expect(clientIp(r, "x-forwarded-for")).toBe("9.9.9.9");
  });

  it("uses cf-connecting-ip on Cloudflare", () => {
    const r = Object.assign(new Request("https://x.test/", { headers: { "cf-connecting-ip": "4.4.4.4" } }), { cf: { country: "IN" } });
    expect(clientIp(r)).toBe("4.4.4.4");
  });
});

describe("express", () => {
  async function serve(ip: string) {
    const app = expressApp();
    app.set("trust proxy", () => true); // so req.ip comes from x-forwarded-for in this test
    app.use(express({ fetch: offline }));
    app.get("/page", (rq, rs) => {
      rs.json({ verdict: (rs.locals.trustbot as Result).verdict });
    });
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    const { port } = server.address() as AddressInfo;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/page`, { headers: { "user-agent": GPTBOT, "x-forwarded-for": ip } });
      return { status: res.status, body: await res.text() };
    } finally {
      server.close();
    }
  }

  it("blocks a spoofed bot and annotates the rest", async () => {
    expect(await serve(FAKE)).toEqual({ status: 403, body: "Forbidden" });
    expect(await serve(REAL)).toEqual({ status: 200, body: JSON.stringify({ verdict: "verified" }) });
  });
});

describe("hono", () => {
  it("blocks a spoofed bot and sets c.get('trustbot')", async () => {
    const app = new Hono<{ Variables: { trustbot: Result } }>();
    app.use(hono({ ipHeader: "x-real-ip", fetch: offline }));
    app.get("/page", (c) => c.text(c.get("trustbot").verdict));
    expect((await app.request(req(FAKE))).status).toBe(403);
    const ok = await app.request(req(REAL));
    expect(await ok.text()).toBe("verified");
  });
});
