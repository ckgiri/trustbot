// Checks that every IP list, key directory and docs page trustbot relies on is still there.
// Run with `npm run check-sources`. CI runs it every week and fails when a source breaks.
import { bots } from "../dist/index.js";

const ua = "Mozilla/5.0 (compatible; trustbot-source-check; +https://github.com/ckgiri/trustbot)";
const lists = new Set(bots.flatMap((b) => b.ipRanges ?? []));
const agents = new Set(bots.flatMap((b) => (b.signatureAgent ? [b.signatureAgent] : [])));
const docs = new Set(bots.flatMap((b) => (b.docs ? [b.docs] : [])));

async function get(url) {
  const res = await fetch(url, { headers: { "user-agent": ua }, signal: AbortSignal.timeout(20_000) });
  return { status: res.status, text: await res.text() };
}

const problems = [];
const check = async (url, test, { docsPage = false } = {}) => {
  try {
    const { status, text } = await get(url);
    // Docs pages sometimes rate-limit or block scripts; only a page that's gone is a problem.
    if (docsPage && status !== 404 && status !== 410) return console.log(`✔ ${url}${status === 200 ? "" : `  (HTTP ${status}, ignored)`}`);
    const issue = status !== 200 ? `HTTP ${status}` : test(text);
    console.log(`${issue ? "✘" : "✔"} ${url}${issue ? `  (${issue})` : ""}`);
    if (issue) problems.push(`${url}: ${issue}`);
  } catch (error) {
    console.log(`✘ ${url}  (${error.cause?.code ?? error.message})`);
    problems.push(`${url}: ${error.cause?.code ?? error.message}`);
  }
};

const cidrs = (text) => {
  const n = (text.match(/"[0-9a-fA-F:.]+\/\d{1,3}"/g) ?? []).length;
  return n ? undefined : "no IP ranges in it";
};
const keys = (text) => {
  const data = JSON.parse(text);
  return data.keys?.some((k) => k.crv === "Ed25519") ? undefined : "no Ed25519 keys in it";
};

await Promise.all([
  ...[...lists].map((u) => check(u, cidrs)),
  ...[...agents].map((a) => check(`${a}/.well-known/http-message-signatures-directory`, keys)),
  ...[...docs].map((u) => check(u, () => undefined, { docsPage: true })),
]);

if (problems.length) {
  console.error(`\n${problems.length} source(s) need attention:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("\nAll sources OK.");
