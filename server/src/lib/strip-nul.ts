// 单独出现的 UTF-16 代理项（半个 emoji 等）和 NUL 都会让 PostgreSQL 拒绝 text / jsonb 写入
const BAD_UNICODE = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * PostgreSQL 的 text / jsonb 不能存 U+0000 和孤立代理项：邮件里解码或截断出的字符串带它们时整条插入会失败。
 * 递归去掉字符串里的 NUL 和孤立代理项；Date、Buffer 等非普通对象原样保留。
 */
export function stripNul<T>(value: T): T {
  if (typeof value === 'string') return value.replace(BAD_UNICODE, '') as T;
  if (Array.isArray(value)) return value.map(stripNul) as T;
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = stripNul(v);
    return out as T;
  }
  return value;
}

/** 按 Unicode 码点截断字符串，避免 slice 把 emoji 等代理对从中间切开 */
export function truncateCodePoints(value: string, max: number): string {
  if (value.length <= max) return value;
  let i = 0;
  let count = 0;
  while (i < value.length && count < max) {
    const code = value.charCodeAt(i);
    i += code >= 0xd800 && code <= 0xdbff && i + 1 < value.length && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff ? 2 : 1;
    count++;
  }
  return i < value.length ? value.slice(0, i) : value;
}
