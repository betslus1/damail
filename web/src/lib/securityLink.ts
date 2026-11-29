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

export type LinkInterceptInfo = {
  href: string;
  target?: string;
  host: string;
  mainDomain: string;
  flags: SecurityLinkFlag[];
  shownHost: string | null;
  isDangerousMail: boolean;
};

/**
 * 判断点击邮件里的链接是否需要弹窗确认：
 * 1. 邮件本身判为 dangerous
 * 2. 该链接在服务端 security.links 里带风险标记（包括服务端已考虑跟踪器/官方豁免的 mismatch）
 */
export function checkLinkClick(rawHref: string, linkText: string, security: MessageSecurity | null | undefined): LinkInterceptInfo | null {
  const trimmed = rawHref.trim();
  const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  const key = parsed.href.slice(0, 1000);
  const matched = security?.links.find((l) => l.href === key);
  const flags: SecurityLinkFlag[] = matched ? [...matched.flags] : [];

  const isDangerousMail = security?.verdict === 'dangerous';
  if (!isDangerousMail && !flags.length) return null;

  const parsedHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const host = (matched?.host || parsedHost).toLowerCase().replace(/^\[|\]$/g, '');
  const mainDomain = baseDomain(host);

  // 仅用于 mismatch 弹窗展示链接文字里显示的域名，不作为客户端拦截依据
  const text = linkText.replace(/\s+/g, ' ').trim();
  const shownHost = SHOWN_URL.exec(text)?.[1]?.toLowerCase() ?? null;

  return {
    href: parsed.href,
    ...(matched?.target ? { target: matched.target } : {}),
    host,
    mainDomain,
    flags,
    shownHost,
    isDangerousMail,
  };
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
