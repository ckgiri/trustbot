import { clearDnsCache } from "./verify.js";
import { clearRangeCache } from "./ranges.js";
import { clearKeyCache } from "./signature.js";

export { bots, canVerify, listUpdated, type Bot, type BotKind } from "./bots.js";
export { botForAgent, getBot, identify } from "./identify.js";
export { verify, type Input, type Method, type Options, type Result, type Verdict } from "./verify.js";
export { snapshotDate } from "./snapshot.js";
export { dohResolver, type DohOptions, type Resolver } from "./dns.js";
export { hasSignature, signatureBase, thumbprint, verifySignature, type SignatureResult } from "./signature.js";

declare const __VERSION__: string;
/** Version of this package. */
export const version: string = typeof __VERSION__ === "string" ? __VERSION__ : "0.0.0-dev";

/** Forget downloaded IP lists, key directories and DNS answers. */
export function clearCache(): void {
  clearRangeCache();
  clearKeyCache();
  clearDnsCache();
}
