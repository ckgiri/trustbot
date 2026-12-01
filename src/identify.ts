import { bots, type Bot } from "./bots.js";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const tokenPattern = (t: string) => (t.endsWith("*") ? `${escape(t.slice(0, -1))}[a-z0-9]*` : escape(t));

const TOKENS: { pattern: string; bot: Readonly<Bot> }[] = [];
for (const bot of bots) {
  const tokens = bot.match ?? [];
  // A bot with `match: []` and a signature agent has no User-Agent token of its own.
  const own = bot.signatureAgent && bot.match?.length === 0 ? [] : [bot.name.toLowerCase()];
  for (const t of [...own, ...tokens]) TOKENS.push({ pattern: tokenPattern(t), bot });
}
// Longest first, so "googlebot-image" style tokens win over shorter ones at the same position.
TOKENS.sort((a, b) => b.pattern.length - a.pattern.length);

const PATTERNS = TOKENS.map((t) => new RegExp(`^(?:${t.pattern})$`, "i"));
const ANY = new RegExp(`(?<![a-z0-9])(?:${TOKENS.map((t) => t.pattern).join("|")})(?![a-z0-9])`, "i");

/**
 * The bot a User-Agent claims to be, or `undefined` when it names none that trustbot knows.
 *
 * This only reads the User-Agent, which anyone can fake. Use `verify` to find out whether the
 * claim is true.
 */
export function identify(userAgent: string | null | undefined): Readonly<Bot> | undefined {
  if (!userAgent) return undefined;
  const found = ANY.exec(userAgent);
  if (!found) return undefined;
  const i = PATTERNS.findIndex((p) => p.test(found[0]));
  return TOKENS[i]?.bot;
}

/** Find a bot by name, case-insensitively. */
export function getBot(name: string): Readonly<Bot> | undefined {
  const n = name.toLowerCase();
  return bots.find((b) => b.name.toLowerCase() === n);
}

/** The bot whose signed requests carry this `Signature-Agent` origin. */
export function botForAgent(origin: string): Readonly<Bot> | undefined {
  return bots.find((b) => b.signatureAgent === origin);
}
