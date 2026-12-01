import { parseCidr, type Cidr } from "./cidr.js";
import { shared } from "./shared.js";
import { snapshot } from "./snapshot.js";

export interface RangeOptions {
  fetch?: typeof fetch;
  /** How long a downloaded list is used before it is downloaded again. */
  cacheTtl: number;
  timeout: number;
  /** Never download: use only the copy that ships in the package. */
  offline?: boolean;
}

export interface Loaded {
  ranges: Cidr[];
  /** `true` when downloaded in this process, `false` when it's the copy that ships in the package. */
  fresh: boolean;
}

interface Entry {
  /** When the list was last downloaded. 0 means never: it's the shipped copy, or nothing. */
  at: number;
  /** When a download last failed. */
  failedAt: number;
  good?: Cidr[];
  fresh: boolean;
  pending?: Promise<Loaded | undefined>;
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

function fromSnapshot(url: string): Cidr[] | undefined {
  const text = snapshot[url];
  if (!text) return undefined;
  const ranges = text.split(" ").flatMap((s) => parseCidr(s) ?? []);
  return ranges.length ? ranges : undefined;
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

const loaded = (e: Entry): Loaded | undefined => (e.good ? { ranges: e.good, fresh: e.fresh } : undefined);

function entry(url: string): Entry {
  let e = cache.get(url);
  if (!e) {
    const shipped = fromSnapshot(url);
    cache.set(url, (e = { at: 0, failedAt: 0, good: shipped, fresh: false }));
  }
  return e;
}

/** Download the list now, unless a download is already running or one failed a moment ago. */
function refresh(e: Entry, url: string, options: RangeOptions): Promise<Loaded | undefined> {
  if (options.offline || (!e.pending && Date.now() - e.failedAt < RETRY)) return e.pending ?? Promise.resolve(loaded(e));
  e.pending ??= download(url, options).then((ranges) => {
    e.pending = undefined;
    if (ranges) {
      e.good = ranges;
      e.fresh = true;
      e.at = Date.now();
    } else {
      e.failedAt = Date.now(); // keep using the old list, and try again in a few minutes
    }
    return loaded(e);
  });
  return e.pending;
}

/**
 * The IP ranges at `url`. The copy that ships in the package answers straight away while a
 * fresh copy downloads in the background; downloads are kept in memory for `cacheTtl`. A failed
 * download keeps the last list, so an operator's outage doesn't turn real bots into fakes.
 */
export async function loadRanges(url: string, options: RangeOptions): Promise<Loaded | undefined> {
  const e = entry(url);
  if (e.good) {
    if (Date.now() - e.at >= options.cacheTtl) void refresh(e, url, options);
    return loaded(e);
  }
  return refresh(e, url, options);
}

/**
 * Like `loadRanges`, but waits for a fresh download when the list in hand is only the shipped
 * copy. Used before calling a request fake, in case the operator added new ranges since.
 */
export async function loadFreshRanges(url: string, options: RangeOptions): Promise<Loaded | undefined> {
  const e = entry(url);
  if (e.fresh && Date.now() - e.at < options.cacheTtl) return loaded(e);
  return refresh(e, url, options);
}
