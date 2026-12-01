// A small parser for the parts of HTTP Structured Fields (RFC 8941) that HTTP Message Signatures
// (RFC 9421) use: dictionaries whose members are strings, byte sequences or inner lists.

export type Bare = string | number | boolean | Uint8Array | { token: string };
export interface Item {
  value: Bare;
  params: Map<string, Bare>;
}
export interface InnerList {
  items: Item[];
  params: Map<string, Bare>;
}
export type Member = Item | InnerList;

class Parser {
  i = 0;
  constructor(readonly s: string) {}
  peek() {
    return this.s[this.i];
  }
  fail(what: string): never {
    throw new SyntaxError(`${what} at position ${this.i}`);
  }
  ows() {
    while (this.peek() === " " || this.peek() === "\t") this.i++;
  }
  sp() {
    while (this.peek() === " ") this.i++;
  }
  key(): string {
    const m = /^[a-z*][a-z0-9_\-.*]*/.exec(this.s.slice(this.i));
    if (!m) this.fail("expected a key");
    this.i += m[0].length;
    return m[0];
  }
  bare(): Bare {
    const c = this.peek();
    if (c === '"') {
      this.i++;
      let out = "";
      for (;;) {
        const ch = this.s[this.i++];
        if (ch === undefined) this.fail("unterminated string");
        if (ch === "\\") {
          const next = this.s[this.i++];
          if (next !== '"' && next !== "\\") this.fail("bad escape");
          out += next;
        } else if (ch === '"') return out;
        else out += ch;
      }
    }
    if (c === ":") {
      const end = this.s.indexOf(":", this.i + 1);
      if (end < 0) this.fail("unterminated byte sequence");
      const b64 = this.s.slice(this.i + 1, end);
      this.i = end + 1;
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) this.fail("bad base64");
      return Uint8Array.from(atob(b64), (x) => x.charCodeAt(0));
    }
    if (c === "?") {
      const v = this.s[this.i + 1];
      if (v !== "0" && v !== "1") this.fail("bad boolean");
      this.i += 2;
      return v === "1";
    }
    const num = /^-?\d+(\.\d+)?/.exec(this.s.slice(this.i));
    if (num) {
      this.i += num[0].length;
      return Number(num[0]);
    }
    const tok = /^[A-Za-z*][A-Za-z0-9!#$%&'*+\-.^_`|~:/]*/.exec(this.s.slice(this.i));
    if (tok) {
      this.i += tok[0].length;
      return { token: tok[0] };
    }
    return this.fail("expected a value");
  }
  params(): Map<string, Bare> {
    const out = new Map<string, Bare>();
    while (this.peek() === ";") {
      this.i++;
      this.sp();
      const k = this.key();
      let v: Bare = true;
      if (this.peek() === "=") {
        this.i++;
        v = this.bare();
      }
      out.set(k, v);
    }
    return out;
  }
  member(): Member {
    if (this.peek() === "(") {
      this.i++;
      const items: Item[] = [];
      for (;;) {
        this.sp();
        if (this.peek() === ")") {
          this.i++;
          return { items, params: this.params() };
        }
        items.push({ value: this.bare(), params: this.params() });
        if (this.peek() !== " " && this.peek() !== ")") this.fail("expected a space or )");
      }
    }
    return { value: this.bare(), params: this.params() };
  }
}

/** Parse a Structured Fields dictionary. Throws a SyntaxError when it isn't one. */
export function parseDictionary(input: string): Map<string, Member> {
  const p = new Parser(input.trim());
  const out = new Map<string, Member>();
  if (!p.s) return out;
  for (;;) {
    const k = p.key();
    let m: Member = { value: true, params: new Map() };
    if (p.peek() === "=") {
      p.i++;
      m = p.member();
    } else m.params = p.params();
    out.set(k, m);
    p.ows();
    if (p.i >= p.s.length) return out;
    if (p.peek() !== ",") p.fail("expected a comma");
    p.i++;
    p.ows();
    if (p.i >= p.s.length) p.fail("trailing comma");
  }
}

/** Parse a single Structured Fields item, such as `"https://chatgpt.com"`. */
export function parseItem(input: string): Item {
  const p = new Parser(input.trim());
  const item = { value: p.bare(), params: p.params() };
  if (p.i !== p.s.length) p.fail("unexpected text");
  return item;
}

export function serializeBare(v: Bare): string {
  if (typeof v === "string") return `"${v.replace(/[\\"]/g, "\\$&")}"`;
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "?1" : "?0";
  if (v instanceof Uint8Array) return `:${btoa(String.fromCharCode(...v))}:`;
  return v.token;
}

export function serializeParams(params: Map<string, Bare>): string {
  let out = "";
  for (const [k, v] of params) out += v === true ? `;${k}` : `;${k}=${serializeBare(v)}`;
  return out;
}

export function serializeInnerList(list: InnerList): string {
  return `(${list.items.map((i) => serializeBare(i.value) + serializeParams(i.params)).join(" ")})${serializeParams(list.params)}`;
}

export const isInnerList = (m: Member): m is InnerList => "items" in m;
