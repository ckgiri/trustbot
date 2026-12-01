export type BotKind = "ai" | "search" | "social" | "other";

export interface Bot {
  /** The name the bot sends in its User-Agent, e.g. "GPTBot". */
  name: string;
  /** Company or project that runs it. */
  operator: string;
  /** What kind of bot it is. */
  kind: BotKind;
  /**
   * Extra lowercase User-Agent tokens. The name always matches. A trailing `*` matches any
   * letters or digits after it, so "yandex*" matches "YandexBot" and "YandexImages".
   */
  match?: string[];
  /** URLs of the operator's official JSON lists of IP ranges. */
  ipRanges?: string[];
  /** Reverse-DNS hostname suffixes of real requests, confirmed with a forward lookup. */
  rdns?: string[];
  /** Origin in the `Signature-Agent` header of its signed requests (Web Bot Auth). */
  signatureAgent?: string;
  /** Where the operator documents how to verify it. */
  docs?: string;
}

const OPENAI = "https://platform.openai.com/docs/bots";
const ANTHROPIC_RANGES = ["https://claude.com/crawling/bots.json"];
const GOOGLE_DOCS = "https://developers.google.com/search/docs/crawling-indexing/verifying-googlebot";
const GOOGLE_RANGES = [
  "https://developers.google.com/static/search/apis/ipranges/googlebot.json",
  "https://developers.google.com/static/search/apis/ipranges/special-crawlers.json",
  "https://developers.google.com/static/search/apis/ipranges/user-triggered-fetchers.json",
  "https://developers.google.com/static/search/apis/ipranges/user-triggered-fetchers-google.json",
];
const GOOGLE_RDNS = ["googlebot.com", "google.com", "googleusercontent.com"];
const google = (name: string, kind: BotKind, match?: string[]): Bot => ({
  name,
  operator: "Google",
  kind,
  match,
  ipRanges: GOOGLE_RANGES,
  rdns: GOOGLE_RDNS,
  docs: GOOGLE_DOCS,
});

/** Last time the list and its sources were checked. */
export const listUpdated = "2026-12-01";

const LIST: Bot[] = [
  // OpenAI
  { name: "GPTBot", operator: "OpenAI", kind: "ai", ipRanges: ["https://openai.com/gptbot.json"], docs: OPENAI },
  { name: "OAI-SearchBot", operator: "OpenAI", kind: "ai", ipRanges: ["https://openai.com/searchbot.json"], docs: OPENAI },
  { name: "ChatGPT-User", operator: "OpenAI", kind: "ai", ipRanges: ["https://openai.com/chatgpt-user.json"], docs: OPENAI },
  // Its User-Agent is an ordinary browser, so it is only recognised by its signature.
  { name: "ChatGPT agent", operator: "OpenAI", kind: "ai", match: [], signatureAgent: "https://chatgpt.com", docs: OPENAI },

  // Anthropic: one list for all of its crawlers.
  { name: "ClaudeBot", operator: "Anthropic", kind: "ai", ipRanges: ANTHROPIC_RANGES, docs: "https://support.claude.com/en/articles/8896518" },
  { name: "Claude-SearchBot", operator: "Anthropic", kind: "ai", ipRanges: ANTHROPIC_RANGES, docs: "https://support.claude.com/en/articles/8896518" },
  { name: "Claude-User", operator: "Anthropic", kind: "ai", ipRanges: ANTHROPIC_RANGES, docs: "https://support.claude.com/en/articles/8896518" },

  // Perplexity
  { name: "PerplexityBot", operator: "Perplexity", kind: "ai", ipRanges: ["https://www.perplexity.com/perplexitybot.json"], docs: "https://docs.perplexity.ai/guides/bots" },
  { name: "Perplexity-User", operator: "Perplexity", kind: "ai", ipRanges: ["https://www.perplexity.com/perplexity-user.json"], docs: "https://docs.perplexity.ai/guides/bots" },

  // Others that publish IP ranges or reverse DNS
  { name: "MistralAI-User", operator: "Mistral AI", kind: "ai", ipRanges: ["https://mistral.ai/mistralai-user-ips.json"], docs: "https://docs.mistral.ai/robots" },
  { name: "CCBot", operator: "Common Crawl", kind: "ai", ipRanges: ["https://index.commoncrawl.org/ccbot.json"], docs: "https://commoncrawl.org/ccbot" },
  { name: "DuckAssistBot", operator: "DuckDuckGo", kind: "ai", ipRanges: ["https://duckduckgo.com/duckassistbot.json"], docs: "https://duckduckgo.com/duckduckgo-help-pages/results/duckassistbot" },
  { name: "Amazonbot", operator: "Amazon", kind: "ai", rdns: ["crawl.amazonbot.amazon"], docs: "https://developer.amazon.com/amazonbot" },
  google("GoogleOther", "ai", ["googleother*"]),
  google("Google-CloudVertexBot", "ai"),

  // AI bots whose operators publish no way to verify them
  { name: "Bytespider", operator: "ByteDance", kind: "ai" },
  { name: "Meta-ExternalAgent", operator: "Meta", kind: "ai" },
  { name: "Meta-ExternalFetcher", operator: "Meta", kind: "ai" },
  { name: "cohere-ai", operator: "Cohere", kind: "ai" },
  { name: "Diffbot", operator: "Diffbot", kind: "ai" },
  { name: "YouBot", operator: "You.com", kind: "ai" },

  // Search engines
  google("Googlebot", "search"),
  google("Storebot-Google", "search"),
  google("Google-InspectionTool", "search"),
  google("AdsBot-Google", "other", ["adsbot-google*"]),
  google("Mediapartners-Google", "other"),
  google("APIs-Google", "other"),
  google("FeedFetcher-Google", "other"),
  google("Google-Read-Aloud", "other"),
  google("Google-Site-Verification", "other"),
  {
    name: "bingbot",
    operator: "Microsoft",
    kind: "search",
    match: ["adidxbot", "bingpreview", "microsoftpreview"],
    ipRanges: ["https://www.bing.com/toolbox/bingbot.json"],
    rdns: ["search.msn.com"],
    docs: "https://www.bing.com/webmasters/help/how-to-verify-bingbot-3905dc26",
  },
  {
    name: "Applebot",
    operator: "Apple",
    kind: "search",
    ipRanges: ["https://search.developer.apple.com/applebot.json"],
    rdns: ["applebot.apple.com"],
    docs: "https://support.apple.com/en-us/119829",
  },
  { name: "DuckDuckBot", operator: "DuckDuckGo", kind: "search", ipRanges: ["https://duckduckgo.com/duckduckbot.json"], docs: "https://duckduckgo.com/duckduckgo-help-pages/results/duckduckbot" },
  { name: "YandexBot", operator: "Yandex", kind: "search", match: ["yandex*"], rdns: ["yandex.ru", "yandex.net", "yandex.com"], docs: "https://yandex.com/support/webmaster/robot-workings/check-yandex-robots.html" },
  { name: "Baiduspider", operator: "Baidu", kind: "search", rdns: ["baidu.com", "baidu.jp"] },
  { name: "PetalBot", operator: "Huawei", kind: "search", rdns: ["petalsearch.com"] },
  { name: "Yeti", operator: "Naver", kind: "search", rdns: ["naver.com"] },

  // Link previews
  { name: "facebookexternalhit", operator: "Meta", kind: "social", match: ["facebookcatalog"] },
  { name: "Twitterbot", operator: "X", kind: "social" },
  { name: "LinkedInBot", operator: "LinkedIn", kind: "social" },
  { name: "Slackbot", operator: "Slack", kind: "social", match: ["slackbot-linkexpanding"] },
];

/** Every bot trustbot knows, in no particular order. */
export const bots: readonly Readonly<Bot>[] = Object.freeze(LIST.map((b) => Object.freeze({ ...b })));

/** Whether trustbot can check a bot: it has published IP ranges, reverse DNS or a signing key. */
export function canVerify(bot: Bot): boolean {
  return Boolean(bot.ipRanges?.length || bot.rdns?.length || bot.signatureAgent);
}
