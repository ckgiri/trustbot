import { beforeEach, describe, expect, it } from "vitest";
import { clearCache, signatureBase, thumbprint, verify } from "../src/index.js";
import { parseDictionary, type InnerList } from "../src/sf.js";

const DIRECTORY = "https://chatgpt.com/.well-known/http-message-signatures-directory";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const b64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));

async function makeKey() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const keyid = await thumbprint(jwk as { kty: string; crv: string; x: string });
  return { pair, jwk, keyid };
}

function fakeFetch(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    return url in routes ? new Response(JSON.stringify(routes[url])) : new Response("", { status: 404 });
  }) as typeof fetch;
  return Object.assign(fn, { calls });
}

interface SignArgs {
  url?: string;
  method?: string;
  agentHeader?: string;
  components?: string;
  created?: number;
  expires?: number;
  tag?: string;
}

/** Sign a request the way a Web Bot Auth agent does. */
async function signedRequest(key: Awaited<ReturnType<typeof makeKey>>, args: SignArgs = {}) {
  const now = Math.floor(Date.now() / 1000);
  const url = args.url ?? "https://example.com/pricing?plan=pro";
  const method = args.method ?? "GET";
  const agentHeader = args.agentHeader ?? '"https://chatgpt.com"';
  const params = `;created=${args.created ?? now};expires=${args.expires ?? now + 60};keyid="${key.keyid}";alg="ed25519";tag="${args.tag ?? "web-bot-auth"}"`;
  const input = `sig1=(${args.components ?? '"@authority" "@method" "@path" "signature-agent"'})${params}`;
  const headers: Record<string, string> = { "user-agent": CHROME, "signature-agent": agentHeader, "signature-input": input };
  const list = parseDictionary(input).get("sig1") as InnerList;
  const base = signatureBase({ method, url, headers }, list);
  const sig = await crypto.subtle.sign({ name: "Ed25519" }, key.pair.privateKey, new TextEncoder().encode(base));
  headers.signature = `sig1=:${b64(sig)}:`;
  return { url, method, headers };
}

beforeEach(() => clearCache());

describe("RFC 9421", () => {
  it("builds the signature base from the RFC's Ed25519 example (B.2.6) and the signature checks out", async () => {
    const headers = {
      host: "example.com",
      date: "Tue, 20 Apr 2021 02:07:55 GMT",
      "content-type": "application/json",
      "content-length": "18",
    };
    const input = parseDictionary(
      'sig-b26=("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"',
    ).get("sig-b26") as InnerList;
    const base = signatureBase({ method: "POST", url: "https://example.com/foo?param=Value&Pet=dog", headers }, input);
    expect(base).toBe(
      [
        '"date": Tue, 20 Apr 2021 02:07:55 GMT',
        '"@method": POST',
        '"@path": /foo',
        '"@authority": example.com',
        '"content-type": application/json',
        '"content-length": 18',
        '"@signature-params": ("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"',
      ].join("\n"),
    );
    const key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: "JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs" }, { name: "Ed25519" }, false, ["verify"]);
    const sig = Uint8Array.from(atob("wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw=="), (c) => c.charCodeAt(0));
    expect(await crypto.subtle.verify({ name: "Ed25519" }, key, sig, new TextEncoder().encode(base))).toBe(true);
  });
});

describe("Web Bot Auth", () => {
  it("verifies a signed ChatGPT agent request with a browser User-Agent", async () => {
    const key = await makeKey();
    const f = fakeFetch({ [DIRECTORY]: { keys: [key.jwk] } });
    const req = await signedRequest(key);
    const r = await verify({ ip: "203.0.113.1", ...req }, { fetch: f });
    expect(r).toMatchObject({ verdict: "verified", method: "signature" });
    expect(r.bot?.name).toBe("ChatGPT agent");
    expect(f.calls).toEqual([DIRECTORY]);
  });

  it("accepts the dictionary form of Signature-Agent", async () => {
    const key = await makeKey();
    const f = fakeFetch({ [DIRECTORY]: { keys: [key.jwk] } });
    const req = await signedRequest(key, {
      agentHeader: 'sig1="https://chatgpt.com"',
      components: '"@authority" "signature-agent";key="sig1"',
    });
    expect((await verify({ ip: "203.0.113.1", ...req }, { fetch: f })).verdict).toBe("verified");
  });

  it("works with a Fetch Request", async () => {
    const key = await makeKey();
    const f = fakeFetch({ [DIRECTORY]: { keys: [key.jwk] } });
    const { url, method, headers } = await signedRequest(key);
    const r = await verify({ ip: "203.0.113.1", request: new Request(url, { method, headers }) }, { fetch: f });
    expect(r.verdict).toBe("verified");
  });

  it("rejects a request replayed to another URL", async () => {
    const key = await makeKey();
    const f = fakeFetch({ [DIRECTORY]: { keys: [key.jwk] } });
    const req = await signedRequest(key);
    const r = await verify({ ip: "203.0.113.1", ...req, url: "https://example.com/admin" }, { fetch: f });
    expect(r).toMatchObject({ verdict: "spoofed", method: "signature" });
  });

  it("rejects expired signatures, unknown keys and uncovered agents", async () => {
    const key = await makeKey();
    const other = await makeKey();
    const f = fakeFetch({ [DIRECTORY]: { keys: [other.jwk] } });
    const now = Math.floor(Date.now() / 1000);
    const expired = await signedRequest(key, { created: now - 600, expires: now - 300 });
    expect((await verify({ ip: "203.0.113.1", ...expired }, { fetch: f })).reason).toContain("expired");
    const unknownKey = await signedRequest(key);
    expect((await verify({ ip: "203.0.113.1", ...unknownKey }, { fetch: f })).verdict).toBe("spoofed");
    const uncovered = await signedRequest(key, { components: '"@authority" "@path"' });
    expect((await verify({ ip: "203.0.113.1", ...uncovered }, { fetch: f })).reason).toContain("Signature-Agent");
  });

  it("never downloads keys from an origin it doesn't know", async () => {
    const key = await makeKey();
    const f = fakeFetch({});
    const req = await signedRequest(key, { agentHeader: '"https://169.254.169.254"' });
    const r = await verify({ ip: "203.0.113.1", ...req }, { fetch: f });
    expect(r.verdict).toBe("unknown");
    expect(f.calls).toEqual([]);
  });

  it("accepts extra agents you trust", async () => {
    const key = await makeKey();
    const dir = "https://agent.example/.well-known/http-message-signatures-directory";
    const f = fakeFetch({ [dir]: { keys: [key.jwk] } });
    const req = await signedRequest(key, { agentHeader: '"https://agent.example"' });
    const r = await verify({ ip: "203.0.113.1", ...req }, { fetch: f, signatureAgents: ["https://agent.example"] });
    expect(r).toMatchObject({ verdict: "verified", method: "signature" });
  });

  it("matches ChatGPT's published key format", async () => {
    // kid is the RFC 7638 thumbprint of the key.
    const jwk = { crv: "Ed25519", kty: "OKP", x: "P_1c4SX6fCavDcq6FRegWcVvaOKsp_aXHPEN1FcKDIA" };
    expect(await thumbprint(jwk)).toBe("ArwjqcCqtA5oxEWkzXGC-To_0A9whHmajCHtfe8I9aY");
  });
});
