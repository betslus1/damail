import type { MessageSecurity, SecurityLinkFlag } from '../api';

// 和服务端 phishing.ts 保持一致的二级公共后缀，用来高亮主域名和比较显示域名与真实域名
const SECOND_LEVEL = new Set(
  (
    'co.uk org.uk ac.uk gov.uk me.uk com.au net.au org.au edu.au gov.au com.cn net.cn org.cn gov.cn edu.cn ' +
    'com.hk com.tw com.sg com.my com.ph com.vn com.br com.mx com.ar com.co com.tr com.sa com.eg com.pk ' +
    'co.jp ne.jp or.jp ac.jp co.kr or.kr co.nz co.in co.za co.id co.il co.th amazonaws.com.cn'
  ).split(' '),
);

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const SHOWN_URL = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]\S*)?$/i;

function isIpHost(host: string) {
  const clean = host.replace(/^\[|\]$/g, '');
  return IPV4.test(clean) || clean.includes(':');
}

export function baseDomain(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (isIpHost(h)) return h;
  const parts = h.split('.');
  if (parts.length <= 2) return h;
  const last2 = parts.slice(-2).join('.');
  return SECOND_LEVEL.has(last2) ? parts.slice(-3).join('.') : last2;
}

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** 拆出跳转、点击跟踪里真正的目标地址，规则和服务端 lib/phishing.ts 的 unwrap 一致 */
function unwrapUrl(url: URL, depth = 0): URL {
  if (depth > 2) return url;
  try {
    const h = url.hostname.toLowerCase();
    let inner: string | null = null;
    if (under(h, 'safelinks.protection.outlook.com')) inner = url.searchParams.get('url');
    else if ((h === 'www.google.com' || h === 'google.com') && url.pathname === '/url') inner = url.searchParams.get('q') ?? url.searchParams.get('url');
    else {
      const encoded = /https?(?::|%3A)%2F%2F[^&/?#\s]+/i.exec(url.pathname + url.search)?.[0];
      if (encoded) inner = decodeURIComponent(encoded);
      else
        for (const v of url.searchParams.values())
          if (/^https?:\/\/[^\s]+$/i.test(v)) {
            inner = v;
            break;
          }
    }
    if (inner && /^https?:\/\//i.test(inner)) return unwrapUrl(new URL(inner), depth + 1);
  } catch {
    // 拆不出来就按原地址算
  }
  return url;
}

export type LinkInterceptInfo = {
  href: string;
  host: string;
  mainDomain: string;
  flags: SecurityLinkFlag[];
  shownHost: string | null;
  isDangerousMail: boolean;
};

/**
 * 判断点击邮件里的链接是否需要弹窗确认：
 * 1. 邮件本身判为 dangerous
 * 2. 该链接在服务端 security.links 里带风险标记
 * 3. 链接文字看起来是网址，且主域名和实际 href 的主域名不同
 */
export function checkLinkClick(rawHref: string, linkText: string, security: MessageSecurity | null | undefined): LinkInterceptInfo | null {
  let parsed: URL;
  try {
    parsed = new URL(rawHref);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  const unwrapped = unwrapUrl(parsed);
  const host = unwrapped.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const mainDomain = baseDomain(host);

  const candidates = new Set([parsed.href.slice(0, 1000), unwrapped.href.slice(0, 1000)]);
  const matched = security?.links.find((l) => candidates.has(l.href));
  const flags: SecurityLinkFlag[] = matched ? [...matched.flags] : [];

  const text = linkText.replace(/\s+/g, ' ').trim();
  const shownHost = SHOWN_URL.exec(text)?.[1]?.toLowerCase() ?? null;
  const textMismatch = Boolean(shownHost && baseDomain(shownHost) !== mainDomain);
  if (textMismatch && !flags.includes('mismatch')) flags.push('mismatch');

  const isDangerousMail = security?.verdict === 'dangerous';
  if (!isDangerousMail && !flags.length) return null;

  return { href: unwrapped.href, host, mainDomain, flags, shownHost, isDangerousMail };
}

/** 把完整 URL 拆成「前缀 + 子域名 + 主域名 + 后续路径」，方便弹窗里加粗高亮主域名 */
export function splitUrlHighlight(href: string): { before: string; sub: string; main: string; after: string } {
  try {
    const url = new URL(href);
    const host = url.hostname;
    const lowerHost = host.toLowerCase().replace(/^\[|\]$/g, '');
    const main = baseDomain(lowerHost);
    const schemeEnd = href.indexOf('//');
    if (schemeEnd < 0) return { before: '', sub: '', main: href, after: '' };
    const authStart = schemeEnd + 2;
    const pathMatch = /[/?#]/.exec(href.slice(authStart));
    const authEnd = pathMatch ? authStart + pathMatch.index : href.length;
    const authority = href.slice(authStart, authEnd);
    const atIdx = authority.lastIndexOf('@');
    const hostSearchFrom = atIdx >= 0 ? authStart + atIdx + 1 : authStart;
    const hostStart = href.indexOf(host, hostSearchFrom);
    if (hostStart < 0 || hostStart >= authEnd) return { before: '', sub: '', main: href, after: '' };
    const hostEnd = hostStart + host.length;
    const before = href.slice(0, hostStart);
    const after = href.slice(hostEnd);
    const cleanHost = host.replace(/^\[|\]$/g, '');
    if (cleanHost.toLowerCase().endsWith(main) && cleanHost.length > main.length) {
      const splitAt = cleanHost.length - main.length;
      return { before, sub: cleanHost.slice(0, splitAt), main: cleanHost.slice(splitAt), after };
    }
    return { before, sub: '', main: host, after };
  } catch {
    return { before: '', sub: '', main: href, after: '' };
  }
}
