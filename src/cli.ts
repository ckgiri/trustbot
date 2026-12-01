#!/usr/bin/env node
import { bots, canVerify, identify, verify, version, type BotKind, type Result } from "./index.js";

const HELP = `trustbot ${version}: is that bot real?

Usage
  trustbot <ip> <bot or user-agent>   Check whether a request from <ip> really is that bot
  trustbot list [--kind ai|search|social|other]
                                      Show the bots trustbot knows and how each is verified

Options
  --json      Print JSON
  --doh       Use DNS over HTTPS instead of the system resolver
  -h, --help  Show this help
  -v, --version

Examples
  trustbot 66.249.66.1 Googlebot
  trustbot 20.171.207.10 "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)"

Exit codes: 0 verified, 1 spoofed, 2 unverifiable or unknown, 3 usage error.
`;

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("-")));
const rest = args.filter((a) => !a.startsWith("-"));
const json = flags.has("--json");

function methods(b: (typeof bots)[number]): string {
  const out: string[] = [];
  if (b.signatureAgent) out.push("signature");
  if (b.ipRanges?.length) out.push("ip-ranges");
  if (b.rdns?.length) out.push("rdns");
  return out.join(", ") || "none";
}

function list(): number {
  const i = args.indexOf("--kind");
  const kind = i >= 0 ? (args[i + 1] as BotKind | undefined) : undefined;
  const shown = bots.filter((b) => !kind || b.kind === kind);
  if (json) {
    console.log(JSON.stringify(shown, null, 2));
    return 0;
  }
  const width = Math.max(...shown.map((b) => b.name.length)) + 2;
  const opWidth = Math.max(...shown.map((b) => b.operator.length)) + 2;
  for (const b of shown) console.log(`${b.name.padEnd(width)}${b.operator.padEnd(opWidth)}${b.kind.padEnd(8)}${methods(b)}`);
  console.log(`\n${shown.length} bots, ${shown.filter(canVerify).length} verifiable`);
  return 0;
}

const MARK: Record<Result["verdict"], string> = {
  verified: "✔ verified",
  spoofed: "✘ spoofed",
  unverifiable: "? unverifiable",
  unknown: "? unknown",
  "not-a-bot": "- not a bot",
};

async function check(ip: string, claim: string): Promise<number> {
  if (!identify(claim)) {
    console.error(`"${claim}" names no bot trustbot knows. Run "trustbot list" to see them.`);
    return 3;
  }
  const r = await verify({ ip, userAgent: claim }, { resolver: flags.has("--doh") ? "doh" : undefined });
  if (json) console.log(JSON.stringify({ ...r, bot: r.bot?.name }, null, 2));
  else console.log(`${MARK[r.verdict]}  ${r.bot ? `${r.bot.name} (${r.bot.operator})` : ""}\n  ${r.reason}`);
  return r.verdict === "verified" ? 0 : r.verdict === "spoofed" ? 1 : 2;
}

async function main(): Promise<number> {
  if (flags.has("-v") || flags.has("--version")) {
    console.log(version);
    return 0;
  }
  if (flags.has("-h") || flags.has("--help") || rest.length === 0) {
    console.log(HELP);
    return rest.length === 0 && !flags.has("-h") && !flags.has("--help") ? 3 : 0;
  }
  if (rest[0] === "list") return list();
  if (rest.length < 2) {
    console.error("Pass an IP address and a bot name or User-Agent. Run trustbot --help for usage.");
    return 3;
  }
  return check(rest[0]!, rest.slice(1).join(" "));
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(3);
  },
);
