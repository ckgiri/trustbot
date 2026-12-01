// Ready-made middleware for Next.js, Cloudflare Workers, Deno, Bun, Express and Hono. None of
// them import the framework: they only rely on the shape of its request and response objects.

import { verify, type Options, type Result, type Verdict } from "./verify.js";

export interface GuardOptions extends Options {
  /** Which verdicts to block with a 403. Default: "spoofed". Pass `false` to only observe. */
  block?: Verdict | readonly Verdict[] | false;
  /**
   * How to get the client's IP from a Fetch Request. Default: the header your platform sets
   * (Cloudflare, Vercel, Netlify, Fly.io). Elsewhere pass this or `ipHeader`.
   */
  ip?: (request: Request) => string | null | undefined;
  /** A header your own proxy sets to the client's IP, e.g. "x-real-ip". Only use one the client can't set. */
  ipHeader?: string;
  /** Called for every request that names a bot or is signed, after it's checked. */
  onResult?: (result: Result, request: Request) => void | Promise<void>;
  /** The response for a blocked request. Default: 403 "Forbidden". */
  response?: (result: Result) => Response;
}

type Env = Record<string, string | undefined>;
const env = (): Env => (globalThis as { process?: { env?: Env } }).process?.env ?? {};

/**
 * The client IP, from the header your hosting platform sets and clients can't forge:
 * `cf-connecting-ip` on Cloudflare, `x-real-ip` on Vercel, `x-nf-client-connection-ip` on
 * Netlify, `fly-client-ip` on Fly.io. `undefined` when the platform isn't recognised.
 */
export function clientIp(request: Request, ipHeader?: string): string | undefined {
  const h = request.headers;
  if (ipHeader) return h.get(ipHeader)?.split(",")[0]?.trim() || undefined;
  const e = env();
  if ("cf" in request && (request as { cf?: unknown }).cf) return h.get("cf-connecting-ip") ?? undefined;
  if (e.VERCEL) return h.get("x-real-ip") ?? undefined;
  if (e.NETLIFY) return h.get("x-nf-client-connection-ip") ?? undefined;
  if (e.FLY_APP_NAME) return h.get("fly-client-ip") ?? undefined;
  return undefined;
}

function blocks(block: GuardOptions["block"], verdict: Verdict): boolean {
  if (block === false) return false;
  const list: readonly Verdict[] = block === undefined ? ["spoofed"] : typeof block === "string" ? [block] : block;
  return list.includes(verdict);
}

const forbidden = () => new Response("Forbidden", { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });

async function check(request: Request, ip: string, options: GuardOptions): Promise<Result> {
  const result = await verify({ ip, request }, options);
  if (result.verdict !== "not-a-bot") await options.onResult?.(result, request);
  return result;
}

/**
 * Middleware for anything that speaks Fetch: Next.js `proxy.ts`, Cloudflare Workers, Deno, Bun.
 * It returns a 403 Response for a blocked request, and `undefined` to let it through.
 *
 * ```ts
 * // proxy.ts (Next.js)
 * import { guard } from "trustbot/middleware";
 * export const proxy = guard();
 * ```
 */
export function guard(options: GuardOptions = {}): (request: Request) => Promise<Response | undefined> {
  return async (request) => {
    const ip = options.ip ? options.ip(request) : clientIp(request, options.ipHeader);
    const result = await check(request, ip ?? "", options);
    return blocks(options.block, result.verdict) ? (options.response ?? forbidden)(result) : undefined;
  };
}

interface ExpressRequest {
  ip?: string;
  method: string;
  protocol: string;
  originalUrl: string;
  headers: Record<string, string | string[] | undefined>;
  get(name: string): string | undefined;
  trustbot?: Result;
}
interface ExpressResponse {
  locals: Record<string, unknown>;
  status(code: number): ExpressResponse;
  set(field: string, value: string): ExpressResponse;
  send(body: string): unknown;
}

/**
 * Express (or Connect-style) middleware. It uses `req.ip`, so set Express's "trust proxy" to
 * match your setup. The result is on `req.trustbot` and `res.locals.trustbot`.
 *
 * ```js
 * import { express as trustbot } from "trustbot/middleware";
 * app.use(trustbot());
 * ```
 */
export function express(options: Omit<GuardOptions, "ip" | "ipHeader" | "onResult" | "response"> & {
  onResult?: (result: Result, req: ExpressRequest) => void | Promise<void>;
} = {}) {
  return async (req: ExpressRequest, res: ExpressResponse, next: (error?: unknown) => void): Promise<void> => {
    try {
      const host = req.get("host") ?? "localhost";
      const result = await verify(
        { ip: req.ip ?? "", headers: req.headers, method: req.method, url: `${req.protocol}://${host}${req.originalUrl}` },
        options,
      );
      req.trustbot = result;
      res.locals.trustbot = result;
      if (result.verdict !== "not-a-bot") await options.onResult?.(result, req);
      if (blocks(options.block, result.verdict)) {
        res.status(403).set("content-type", "text/plain; charset=utf-8").send("Forbidden");
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

interface HonoContext {
  req: { raw: Request };
  set(key: string, value: unknown): void;
}

/**
 * Hono middleware. The result is available as `c.get("trustbot")`.
 *
 * ```js
 * import { hono as trustbot } from "trustbot/middleware";
 * app.use(trustbot());
 * ```
 */
export function hono(options: GuardOptions = {}) {
  return async (c: HonoContext, next: () => Promise<void>): Promise<Response | void> => {
    const request = c.req.raw;
    const ip = options.ip ? options.ip(request) : clientIp(request, options.ipHeader);
    const result = await check(request, ip ?? "", options);
    c.set("trustbot", result);
    if (blocks(options.block, result.verdict)) return (options.response ?? forbidden)(result);
    await next();
  };
}
