import { parseCidr, type Cidr } from "./cidr.js";
import { shared } from "./shared.js";

export interface RangeOptions {
  fetch?: typeof fetch;
  /** How long a downloaded list is used before it is downloaded again. */
  cacheTtl: number;
  timeout: number;
}

interface Entry {
  /** When the list was last downloaded, or last failed to download. */
  at: number;
  /** The last list that downloaded, kept so a failed refresh can fall back to it. */
  good?: Cidr[];
  pending?: Promise<Cidr[] | undefined>;
}

const cache = shared("ranges", () => new Map<string, Entry>());
/** After a failed download, wait this long before trying again. */
const RETRY = 5 * 60_000;

export function clearRangeCache(): void {
  cache.clear();
}

/** Every CIDR string in an operator's JSON file, whatever its exact shape. */
export function cidrsFromJson(data: unknown): Cidr[] {
  const out: Cidr[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (v.includes("/")) {
        const c = parseCidr(v);
        if (c) out.push(c);
      }
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(data);
  return out;
}

async function download(url: string, options: RangeOptions): Promise<Cidr[] | undefined> {
  try {
    const res = await (options.fetch ?? fetch)(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(options.timeout),
    });
    if (!res.ok) return undefined;
    // Some operators serve these as application/octet-stream, so parse the text.
    const ranges = cidrsFromJson(JSON.parse(await res.text()));
    return ranges.length ? ranges : undefined;
  } catch {
    return undefined;
  }
}

function refresh(e: Entry, url: string, options: RangeOptions): Promise<Cidr[] | undefined> {
  e.pending ??= download(url, options).then((ranges) => {
    e.pending = undefined;
    if (ranges) {
      e.good = ranges;
      e.at = Date.now();
    } else {
      // Try again in a few minutes, using the old list meanwhile.
      e.at = e.good ? Date.now() - options.cacheTtl + RETRY : Date.now();
    }
    return e.good;
  });
  return e.pending;
}

/**
 * The IP ranges at `url`, downloaded once and kept in memory. An expired list is still used while
 * a new one downloads, and when a download fails, so an operator's outage doesn't turn real bots
 * into fakes.
 */
export async function loadRanges(url: string, options: RangeOptions): Promise<Cidr[] | undefined> {
  let e = cache.get(url);
  if (!e) cache.set(url, (e = { at: 0 }));
  const age = Date.now() - e.at;
  if (e.good) {
    if (age >= options.cacheTtl) void refresh(e, url, options);
    return e.good;
  }
  // The last download failed a moment ago: don't hammer the operator.
  if (e.at && age < RETRY) return e.pending ?? undefined;
  return refresh(e, url, options);
}
