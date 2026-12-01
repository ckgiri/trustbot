// Web Bot Auth: bots that sign their requests with HTTP Message Signatures (RFC 9421) and publish
// their public keys at <origin>/.well-known/http-message-signatures-directory.

import { shared } from "./shared.js";
import { isInnerList, parseDictionary, parseItem, serializeBare, serializeInnerList, serializeParams, type InnerList, type Member } from "./sf.js";

export type HeaderSource = Headers | Record<string, string | string[] | undefined> | undefined;

export interface SignedRequest {
  method: string;
  /** The full URL the request was sent to, including scheme and host. */
  url: string;
  headers: HeaderSource;
}

export interface SignatureOptions {
  fetch?: typeof fetch;
  /** Origins whose key directories may be downloaded. A signature naming any other origin is not checked. */
  agents: readonly string[];
  /** Allowed difference between the bot's clock and yours, in seconds. */
  clockSkew: number;
  /** How long a downloaded key directory is kept, in milliseconds. */
  cacheTtl: number;
  timeout: number;
  /** Current time in milliseconds. */
  now: number;
}

export interface SignatureResult {
  /** `true` signed by the agent, `false` signature present but wrong or expired, `null` couldn't check. */
  verified: boolean | null;
  /** Origin from the `Signature-Agent` header, when there is one. */
  agent?: string;
  /** The `keyid` the request was signed with. */
  keyid?: string;
  reason: string;
}

export const DIRECTORY_PATH = "/.well-known/http-message-signatures-directory";

/** Read a header from a Fetch Headers object or a Node/Express-style object. */
export function getHeader(headers: HeaderSource, name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === "function") return (headers as Headers).get(name) ?? undefined;
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, string | string[] | undefined>)) {
    if (k.toLowerCase() === lower && v !== undefined) return Array.isArray(v) ? v.join(", ") : v;
  }
  return undefined;
}

/** Whether a request carries a Web Bot Auth signature. */
export function hasSignature(headers: HeaderSource): boolean {
  const input = getHeader(headers, "signature-input");
  return Boolean(input && getHeader(headers, "signature") && /tag="web-bot-auth"/.test(input));
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

interface Jwk {
  kty?: string;
  crv?: string;
  x?: string;
  kid?: string;
  nbf?: number;
  exp?: number;
}

/** RFC 7638 thumbprint of an Ed25519 public key, which Web Bot Auth uses as the keyid. */
export async function thumbprint(jwk: Jwk): Promise<string> {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x });
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical))));
}

const directories = shared("keys", () => new Map<string, { at: number; keys: Promise<Jwk[] | undefined> }>());

export function clearKeyCache(): void {
  directories.clear();
}

function loadKeys(origin: string, options: SignatureOptions): Promise<Jwk[] | undefined> {
  const hit = directories.get(origin);
  if (hit && options.now - hit.at < options.cacheTtl) return hit.keys;
  const keys = (async () => {
    try {
      const res = await (options.fetch ?? fetch)(origin + DIRECTORY_PATH, {
        headers: { accept: "application/http-message-signatures-directory+json, application/json" },
        signal: AbortSignal.timeout(options.timeout),
        redirect: "error",
      });
      if (!res.ok) return undefined;
      const data = JSON.parse(await res.text()) as { keys?: Jwk[] };
      return Array.isArray(data.keys) ? data.keys : undefined;
    } catch {
      return undefined;
    }
  })();
  directories.set(origin, { at: options.now, keys });
  void keys.then((k) => {
    if (!k) directories.delete(origin); // don't keep failures
  });
  return keys;
}

/** The value of one covered component, as RFC 9421 section 2 defines it. */
function componentValue(name: string, params: Map<string, unknown>, req: SignedRequest, url: URL): string {
  switch (name) {
    case "@method":
      return req.method.toUpperCase();
    case "@authority":
      return url.host.toLowerCase();
    case "@scheme":
      return url.protocol.slice(0, -1).toLowerCase();
    case "@target-uri":
      return url.href;
    case "@path":
      return url.pathname || "/";
    case "@query":
      return url.search || "?";
    case "@request-target":
      return (url.pathname || "/") + url.search;
  }
  if (name.startsWith("@")) throw new Error(`unsupported component ${name}`);
  for (const p of params.keys()) if (p !== "key") throw new Error(`unsupported parameter ;${p} on ${name}`);
  const raw = getHeader(req.headers, name);
  if (raw === undefined) throw new Error(`signed header ${name} is missing`);
  const key = params.get("key");
  if (typeof key !== "string") return raw.trim().replace(/\s*\n\s*/g, " ");
  const member = parseDictionary(raw).get(key);
  if (!member) throw new Error(`${name} has no member ${key}`);
  return isInnerList(member) ? serializeInnerList(member) : serializeBare(member.value) + serializeParams(member.params);
}

/** The string that was signed (RFC 9421 section 2.5). */
export function signatureBase(req: SignedRequest, input: InnerList): string {
  const url = new URL(req.url);
  const lines = input.items.map((item) => {
    if (typeof item.value !== "string") throw new Error("covered components must be strings");
    const id = serializeBare(item.value) + serializeParams(item.params);
    return `${id}: ${componentValue(item.value, item.params, req, url)}`;
  });
  lines.push(`"@signature-params": ${serializeInnerList(input)}`);
  return lines.join("\n");
}

/** The agent origin from a `Signature-Agent` header, in either its string or dictionary form. */
function agentOrigin(raw: string | undefined, label: string): string | undefined {
  if (!raw) return undefined;
  let value: unknown;
  try {
    value = parseItem(raw).value;
  } catch {
    try {
      const dict = parseDictionary(raw);
      const m: Member | undefined = dict.get(label) ?? dict.values().next().value;
      value = m && !isInnerList(m) ? m.value : undefined;
    } catch {
      return undefined;
    }
  }
  if (typeof value !== "string") return undefined;
  try {
    const u = new URL(value);
    return u.protocol === "https:" ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Checks a Web Bot Auth signature: the bot signed the request with HTTP Message Signatures, and
 * the key is in the directory its `Signature-Agent` origin publishes. Only origins in
 * `options.agents` are fetched, so a request can't make your server download from anywhere.
 */
export async function verifySignature(req: SignedRequest, options: SignatureOptions): Promise<SignatureResult> {
  const inputRaw = getHeader(req.headers, "signature-input");
  const sigRaw = getHeader(req.headers, "signature");
  if (!inputRaw || !sigRaw) return { verified: null, reason: "the request isn't signed" };

  let inputs: Map<string, Member>;
  let sigs: Map<string, Member>;
  try {
    inputs = parseDictionary(inputRaw);
    sigs = parseDictionary(sigRaw);
  } catch (error) {
    return { verified: false, reason: `malformed signature headers: ${(error as Error).message}` };
  }

  const found = [...inputs].find(([, m]) => isInnerList(m) && m.params.get("tag") === "web-bot-auth");
  if (!found) return { verified: null, reason: "no Web Bot Auth signature (tag=\"web-bot-auth\")" };
  const [label, member] = found as [string, InnerList];
  const sigMember = sigs.get(label);
  const signature = sigMember && !isInnerList(sigMember) && sigMember.value instanceof Uint8Array ? sigMember.value : undefined;
  if (!signature) return { verified: false, reason: `no signature for ${label}` };

  const p = member.params;
  const keyid = typeof p.get("keyid") === "string" ? (p.get("keyid") as string) : undefined;
  const agent = agentOrigin(getHeader(req.headers, "signature-agent"), label);
  const base = { agent, keyid };
  const alg = p.get("alg");
  if (alg !== undefined && alg !== "ed25519") return { ...base, verified: null, reason: `unsupported algorithm ${String(alg)}` };
  if (!keyid) return { ...base, verified: false, reason: "the signature has no keyid" };

  const now = Math.floor(options.now / 1000);
  const created = p.get("created");
  const expires = p.get("expires");
  if (typeof created !== "number" || typeof expires !== "number") return { ...base, verified: false, reason: "the signature needs created and expires" };
  if (created > now + options.clockSkew) return { ...base, verified: false, reason: "the signature was created in the future" };
  if (expires < now - options.clockSkew) return { ...base, verified: false, reason: "the signature has expired" };

  const covered = member.items.map((i) => i.value);
  if (!covered.includes("@authority")) return { ...base, verified: false, reason: "the signature doesn't cover @authority" };
  if (!agent) return { ...base, verified: null, reason: "no usable Signature-Agent header, so there's no key directory to check" };
  if (!covered.includes("signature-agent")) return { ...base, verified: false, reason: "the signature doesn't cover the Signature-Agent header" };
  if (!options.agents.includes(agent)) return { ...base, verified: null, reason: `${agent} isn't a signature agent trustbot knows` };

  const keys = await loadKeys(agent, options);
  if (!keys) return { ...base, verified: null, reason: `couldn't download ${agent}${DIRECTORY_PATH}` };
  let jwk: Jwk | undefined;
  for (const k of keys) {
    if (k.kty !== "OKP" || k.crv !== "Ed25519" || !k.x) continue;
    if (k.kid === keyid || (await thumbprint(k)) === keyid) {
      jwk = k;
      break;
    }
  }
  if (!jwk) return { ...base, verified: false, reason: `${agent} publishes no key ${keyid}` };
  if ((jwk.nbf && now + options.clockSkew < jwk.nbf) || (jwk.exp && now - options.clockSkew > jwk.exp)) {
    return { ...base, verified: false, reason: `key ${keyid} isn't valid at this time` };
  }

  let message: string;
  try {
    message = signatureBase(req, member);
  } catch (error) {
    return { ...base, verified: false, reason: (error as Error).message };
  }
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: jwk.x }, { name: "Ed25519" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "Ed25519" }, key, new Uint8Array(signature), new TextEncoder().encode(message));
    return ok
      ? { ...base, verified: true, reason: `signed by ${agent} with key ${keyid}` }
      : { ...base, verified: false, reason: `the signature doesn't match ${agent}'s key ${keyid}` };
  } catch (error) {
    return { ...base, verified: null, reason: `this runtime can't check Ed25519 signatures (${(error as Error).message})` };
  }
}
