/**
 * One cache per process, even when the package is loaded twice (its ESM and CommonJS builds side
 * by side, or two copies in node_modules), so lists aren't downloaded once per copy.
 */
export function shared<T>(name: string, make: () => T): T {
  const g = globalThis as unknown as Record<symbol, unknown>;
  const key = Symbol.for(`trustbot.v1.${name}`);
  return (g[key] ??= make()) as T;
}
