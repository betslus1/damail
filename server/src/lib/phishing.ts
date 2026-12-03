import { isTag, isText, type AnyNode } from 'domhandler';
import { parseDocument } from 'htmlparser2';
import net from 'node:net';
import { parseListHeaders } from './list-headers.js';
import {
  DEFAULT_RULES,
  normalizeLabel,
  type CompiledBrand,
  type CompiledRules,
  type SecurityMode,
  type SignalCode,
  type Thresholds,
} from './phishing-rules.js';
import { truncateCodePoints } from './strip-nul.js';

export { ENGINE_VERSION, type SignalCode } from './phishing-rules.js';

/**
 * 钓鱼邮件检测（规则部分）：不调用 AI、不访问网络，只看邮件本身。纯函数，便于测试。
 *
 * 这里只有提取特征的代码；品牌、托管域名、措辞、分数和阈值都来自规则包（见 phishing-rules.ts）。
 * 每条命中的规则是一个信号（code + 分数 + 参数），分数相加得出等级：
 * - 默认 30 分以下 safe，30–59 suspicious，60 及以上 dangerous
 * - 单独一条强信号（冒充品牌、DMARC 失败）只到 suspicious，两条以上叠加才到 dangerous
 *
 * 认证结果只认最上面那条 Authentication-Results 的 authserv-id，并合并同一 authserv-id 的多条记录，忽略其他主机写的结果（可能是发件人伪造的）。
 * 而且只用「失败」加分，不用「通过」减分：被入侵的正常域名发出来的钓鱼邮件，SPF / DKIM 一样能通过。
 */

export type SecurityVerdict = 'safe' | 'suspicious' | 'dangerous';

export type RuleSignal = { code: SignalCode; weight: number; params?: Record<string, string> };
/** ai_reason：AI 给出的一条理由（params.reason），不计分 */
export type SecuritySignal = RuleSignal | { code: 'ai_reason'; weight: number; params: { reason: string } };
export type LinkFlag = 'hosted' | 'lookalike' | 'ip' | 'userinfo' | 'punycode' | 'mismatch' | 'shortener';
/** href 为原始链接（协议相对地址补成 https），target 仅在拆开跳转且与原始地址不同时提供，host 为最终落地主机名 */
export type SecurityLink = { href: string; target?: string; host: string; text: string; flags: LinkFlag[] };
export type AuthResult = { spf?: string; dkim?: string; dmarc?: string; domain?: string };
export type SecurityReport = {
  verdict: SecurityVerdict;
  score: number;
  signals: RuleSignal[];
  links: SecurityLink[];
  auth: AuthResult | null;
};

export type AnalyzeInput = {
  fromName: string | null;
  fromAddress: string | null;
  replyTo: { address?: string }[];
  subject: string;
  textBody: string | null;
  htmlBody: string | null;
  attachments: { filename: string | null; inline?: boolean }[];
  /** 原始或已展开折行的邮件头；没有原始邮件时为 null */
  headers: string | null;
  /** 以前没收到过这个地址发来的邮件 */
  firstContact: boolean;
};

export function verdictOf(score: number, t: Thresholds = DEFAULT_RULES.thresholds): SecurityVerdict {
  return score >= t.dangerous ? 'dangerous' : score >= t.suspicious ? 'suspicious' : 'safe';
}

// ---------------- 域名 ----------------

// 常见的二级公共后缀：取「注册域名」时要多留一段（example.com.au 而不是 com.au）
const SECOND_LEVEL = new Set(
  (
    'co.uk org.uk ac.uk gov.uk me.uk com.au net.au org.au edu.au gov.au com.cn net.cn org.cn gov.cn edu.cn ' +
    'com.hk com.tw com.sg com.my com.ph com.vn com.br com.mx com.ar com.co com.tr com.sa com.eg com.pk ' +
    'co.jp ne.jp or.jp ac.jp co.kr or.kr co.nz co.in co.za co.id co.il co.th amazonaws.com.cn'
  ).split(' '),
);

/** 注册域名（近似）：mail.example.co.uk → example.co.uk */
export function baseDomain(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (net.isIP(h.replace(/^\[|\]$/g, ''))) return h;
  const parts = h.split('.');
  if (parts.length <= 2) return h;
  const last2 = parts.slice(-2).join('.');
  return SECOND_LEVEL.has(last2) ? parts.slice(-3).join('.') : last2;
}

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
const domainOf = (address: string | null | undefined) => address?.split('@').pop()?.toLowerCase().trim() || '';

const isOfficial = (host: string, brand: CompiledBrand) => brand.domains.some((d) => under(host, d));
/** 免费邮箱地址谁都能注册，即使域名属于这个品牌（outlook.com、gmail.com）也不算官方发件人 */
const isOfficialSender = (domain: string, brand: CompiledBrand, rules: CompiledRules) => !rules.freemail.has(domain) && isOfficial(domain, brand);

/**
 * 仿冒品牌的域名：paypa1.com、amazon-billing.com、secure-icloud.net；品牌官方域名不算。
 * 不按编辑距离判断：ucloud.cn 和 icloud 只差一个字母，正常公司的域名误报太多
 */
export function lookalikeBrand(host: string, rules: CompiledRules = DEFAULT_RULES): CompiledBrand | null {
  const base = baseDomain(host);
  const label = base.split('.')[0] ?? '';
  if (!label || net.isIP(host.replace(/^\[|\]$/g, ''))) return null;
  const norm = normalizeLabel(label);
  const parts = norm.split('-');
  for (const brand of rules.brands) {
    if (!brand.tokens.length || isOfficial(host, brand)) continue;
    for (const token of brand.tokens) {
      if (norm === token || parts.includes(token)) return brand;
    }
  }
  return null;
}

// ---------------- 邮件头 ----------------

/**
 * 解析收件服务器写入的 Authentication-Results：
 * 先按 RFC 5322 展开折行，再取最上面那条的 authserv-id（第一个分号前的部分），
 * 合并同一 authserv-id 的所有记录（每个方法以首次出现为准，DKIM 有任意一个通过即算通过），忽略其他 authserv-id 的记录。
 */
export function parseAuthResults(headers: string | null): AuthResult | null {
  if (!headers) return null;
  const unfolded = headers.replace(/\r?\n[ \t]+/g, ' ');
  const matches = [...unfolded.matchAll(/^Authentication-Results:[ \t]*(.*)$/gim)];
  if (!matches.length) return null;

  const firstRaw = matches[0]![1]!;
  const firstSemi = firstRaw.indexOf(';');
  const topAuthservId = firstSemi >= 0 ? firstRaw.slice(0, firstSemi).trim().toLowerCase().replace(/\s+/g, ' ') : '';
  if (!topAuthservId) return null;

  const out: AuthResult = {};
  const dkims: string[] = [];
  for (const m of matches) {
    const raw = m[1]!;
    const semi = raw.indexOf(';');
    if (semi < 0) continue;
    const id = raw.slice(0, semi).trim().toLowerCase().replace(/\s+/g, ' ');
    if (id !== topAuthservId) continue;
    const v = raw.slice(semi + 1).toLowerCase();
    if (!out.spf) {
      const spf = /\bspf=([a-z]+)/.exec(v)?.[1];
      if (spf) out.spf = spf;
    }
    for (const x of v.matchAll(/\bdkim=([a-z]+)/g)) dkims.push(x[1]!);
    if (!out.dmarc) {
      const dmarc = /\bdmarc=([a-z]+)/.exec(v)?.[1];
      if (dmarc) out.dmarc = dmarc;
    }
    if (!out.domain) {
      const from = /\bheader\.from=([a-z0-9.-]+)/.exec(v)?.[1];
      if (from) out.domain = from;
    }
  }
  // 可能有多个 DKIM 签名，有一个通过就算通过
  if (dkims.length) out.dkim = dkims.includes('pass') ? 'pass' : dkims[0]!;
  return Object.keys(out).length ? out : null;
}

const isAuthBad = (auth: AuthResult | null) =>
  auth?.dmarc === 'fail' || ((auth?.spf === 'fail' || auth?.spf === 'softfail') && auth?.dkim !== 'pass');

/** 至少有一项明确通过且没有失败，才算有正向认证（缺失认证头不享受信任豁免） */
const hasPositiveAuth = (auth: AuthResult | null, authBad: boolean) =>
  auth !== null && !authBad && (auth.dmarc === 'pass' || auth.dkim === 'pass' || auth.spf === 'pass');

// ---------------- 链接与 HTML ----------------

type RawLink = { href: string; text: string };
const MAX_HTML = 1024 * 1024;
const MAX_LINKS = 300;
const MAX_TEXT = 20000;

function parseHtmlDoc(html: string) {
  return parseDocument(html.slice(0, MAX_HTML));
}

function linksFromDoc(doc: ReturnType<typeof parseDocument>): RawLink[] {
  const out: RawLink[] = [];
  const textOf = (nodes: AnyNode[]): string =>
    nodes.map((n) => (isText(n) ? n.data : isTag(n) ? (n.name === 'img' ? (n.attribs.alt ?? '') : textOf(n.children)) : '')).join('');
  const walk = (nodes: AnyNode[]) => {
    for (const n of nodes) {
      if (out.length >= MAX_LINKS) return;
      if (!isTag(n)) continue;
      if (n.name === 'script' || n.name === 'style' || n.name === 'head') continue;
      if ((n.name === 'a' || n.name === 'area') && n.attribs.href) {
        out.push({ href: n.attribs.href.trim(), text: textOf(n.children).replace(/\s+/g, ' ').trim() });
        continue;
      }
      walk(n.children);
    }
  };
  walk(doc.children);
  return out;
}

function textFromDoc(doc: ReturnType<typeof parseDocument>): string {
  const parts: string[] = [];
  let approx = 0;
  const walk = (nodes: AnyNode[]) => {
    for (const n of nodes) {
      if (approx >= MAX_TEXT * 2) return;
      if (isText(n)) {
        const s = n.data.replace(/\s+/g, ' ').trim();
        if (s) {
          parts.push(s);
          approx += s.length + 1;
        }
        continue;
      }
      if (!isTag(n)) continue;
      if (n.name === 'script' || n.name === 'style' || n.name === 'head') continue;
      walk(n.children);
    }
  };
  walk(doc.children);
  return truncateCodePoints(parts.join(' '), MAX_TEXT);
}

/** HTML 的可见文字（线性遍历，跳过 style/script/head，自动解开实体，合并空白并截断） */
export function htmlText(html: string | null): string {
  if (!html) return '';
  return textFromDoc(parseHtmlDoc(html));
}

function linksFromText(text: string): RawLink[] {
  return [...text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)].slice(0, MAX_LINKS).map((m) => ({ href: m[0], text: '' }));
}

/** 解析 http(s) 链接，支持 //host/path 协议相对地址（按 https 处理） */
function parseHttpUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return url;
}

const cleanHost = (url: URL) => url.hostname.toLowerCase().replace(/^\[|\]$/g, '');

function safeHost(href: string): string | null {
  const u = parseHttpUrl(href);
  return u ? cleanHost(u) : null;
}

const isOutlookSafelink = (host: string) => under(host, 'safelinks.protection.outlook.com');
const isGoogleRedirect = (host: string, pathname: string) => (host === 'www.google.com' || host === 'google.com') && pathname === '/url';
const isUrlDefense = (host: string) => under(host, 'urldefense.com') || under(host, 'urldefense.proofpoint.com');
const isTrackerDomain = (host: string, rules: CompiledRules) => rules.trackerDomains.some((d) => under(host, d));
// 邮件营销平台的点击跟踪：链接文字是网址、实际地址是跟踪域名，属于正常情况
const isTracker = (host: string, rules: CompiledRules) =>
  isTrackerDomain(host, rules) || rules.trackerHosts.some((re) => re.test(host));
const isKnownRedirector = (url: URL) => {
  const host = cleanHost(url);
  return isOutlookSafelink(host) || isGoogleRedirect(host, url.pathname) || isUrlDefense(host);
};

/**
 * 仅对已知跳转服务或点击跟踪域名拆包（防止攻击者在恶意网址后拼 ?x=https://www.paypal.com 绕过检测）：
 * - Outlook SafeLinks：url 参数
 * - Google 跳转（/url）：q / url 参数
 * - Proofpoint UrlDefense：v3 路径 /__https://...__; 或 u 参数（含 v2 编码）
 * - 已知邮件平台的跟踪域名（trackerDomains）：路径里编码的 URL 或参数里完整的 http(s) URL
 */
function unwrap(url: URL, rules: CompiledRules, depth = 0, hadUserinfo = false): { url: URL; hadUserinfo: boolean } {
  const userinfo = hadUserinfo || Boolean(url.username || url.password);
  if (depth > 2) return { url, hadUserinfo: userinfo };
  try {
    const host = cleanHost(url);
    let inner: string | null = null;
    if (isOutlookSafelink(host)) {
      inner = url.searchParams.get('url');
    } else if (isGoogleRedirect(host, url.pathname)) {
      inner = url.searchParams.get('q') ?? url.searchParams.get('url');
    } else if (isUrlDefense(host)) {
      const v3 = /__(https?:\/\/.+?)__;/i.exec(url.pathname + url.search)?.[1];
      if (v3) {
        inner = v3;
      } else {
        const u = url.searchParams.get('u');
        if (u) {
          if (/^https?:\/\//i.test(u)) inner = u;
          else if (/^https?-3a__/i.test(u)) inner = decodeURIComponent(u.replace(/_/g, '/').replace(/-([0-9a-f]{2})/gi, '%$1'));
        }
      }
    } else if (isTrackerDomain(host, rules)) {
      // 只拆已知邮件平台的跟踪域名；按主机名规则（click.、t. 之类）匹配的主机谁都能注册，不拆
      const encoded = /https?(?::|%3A)%2F%2F[^&/?#\s]+/i.exec(url.pathname + url.search)?.[0];
      if (encoded) inner = decodeURIComponent(encoded);
      else {
        for (const v of url.searchParams.values()) {
          if (/^https?:\/\/[^\s]+$/i.test(v)) {
            inner = v;
            break;
          }
        }
      }
    }
    if (inner && /^(?:https?:)?\/\//i.test(inner.trim())) {
      const next = parseHttpUrl(inner);
      if (next) return unwrap(next, rules, depth + 1, userinfo);
    }
  } catch {
    // 拆不出来就按原地址算
  }
  return { url, hadUserinfo: userinfo };
}

// 链接文字本身看起来是个网址或域名
const SHOWN_URL = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]\S*)?$/i;
// 不带协议和 www. 前缀时，常见文件或技术后缀（Next.js、invoice.pdf、README.md）不当成网址
const NON_DOMAIN_EXTS = new Set(
  'js ts jsx tsx md pdf html htm txt doc docx xls xlsx ppt pptx csv json xml zip rar 7z gz png jpg jpeg gif svg webp mp3 mp4 mov exe dmg apk py rb go rs java sh css yml yaml ics eml'.split(
    ' ',
  ),
);

function shownDomain(text: string): string | null {
  const m = SHOWN_URL.exec(text);
  if (!m) return null;
  const host = m[1]!.toLowerCase();
  if (!/^(?:https?:\/\/|www\.)/i.test(text)) {
    const tld = host.split('.').pop() ?? '';
    if (NON_DOMAIN_EXTS.has(tld)) return null;
  }
  return host;
}

function hostFlags(host: string, rules: CompiledRules): LinkFlag[] {
  const flags: LinkFlag[] = [];
  if (net.isIP(host)) flags.push('ip');
  if (host.split('.').some((l) => l.startsWith('xn--'))) flags.push('punycode');
  if (rules.hosted.some((re) => re.test(host))) flags.push('hosted');
  if (rules.shorteners.has(host)) flags.push('shortener');
  if (lookalikeBrand(host, rules)) flags.push('lookalike');
  return flags;
}

/**
 * 文字和链接域名不符时，跟踪链接不算可疑：已知邮件平台的跟踪域名一律放过；
 * 只按主机名规则（click.、t. 之类）认出的跟踪主机，必须和发件人是同一个主域名才放过，否则 click.evil.example 也能冒充
 */
const exemptTracker = (host: string, fromDomain: string, rules: CompiledRules) =>
  isTrackerDomain(host, rules) || (!!fromDomain && isTracker(host, rules) && baseDomain(host) === baseDomain(fromDomain));

function inspectLink(raw: RawLink, rules: CompiledRules, fromDomain: string): SecurityLink | null {
  const original = parseHttpUrl(raw.href);
  if (!original) return null;
  const outerHost = cleanHost(original);
  const { url: finalUrl, hadUserinfo } = unwrap(original, rules);
  const finalHost = cleanHost(finalUrl);

  // 对外层和拆包后的最终主机分别检查并取并集；外层属于已知跳转服务或已知跟踪域名时跳过外层主机检查
  const skipOuter = isKnownRedirector(original) || isTrackerDomain(outerHost, rules);
  const flagSet = new Set<LinkFlag>();
  if (!skipOuter) for (const f of hostFlags(outerHost, rules)) flagSet.add(f);
  for (const f of hostFlags(finalHost, rules)) flagSet.add(f);
  if (hadUserinfo || finalUrl.username || finalUrl.password) flagSet.add('userinfo');
  const shown = shownDomain(raw.text);
  if (shown && baseDomain(shown) !== baseDomain(finalHost) && !exemptTracker(finalHost, fromDomain, rules)) flagSet.add('mismatch');

  const href = truncateCodePoints(original.href, 1000);
  const target = finalUrl.href !== original.href ? truncateCodePoints(finalUrl.href, 1000) : undefined;
  return {
    href,
    ...(target ? { target } : {}),
    host: finalHost,
    text: truncateCodePoints(raw.text, 200),
    flags: [...flagSet],
  };
}

// ---------------- 汇总 ----------------

const NO_SIGNALS = (auth: AuthResult | null): SecurityReport => ({ verdict: 'safe', score: 0, signals: [], links: [], auth });

const isTrustedSender = (address: string, domain: string, rules: CompiledRules) =>
  rules.trustedSenders.some((t) => (t.includes('@') ? t === address : under(domain, t)));

export function analyzeSecurity(input: AnalyzeInput, rules: CompiledRules = DEFAULT_RULES): SecurityReport {
  const signals: RuleSignal[] = [];
  /** 分数取规则包（及管理员覆盖）；分数为 0 的信号视为关闭 */
  const add = (code: SignalCode, params?: Record<string, string>, credential = false) => {
    const weight = (credential ? rules.credentialWeights[code] : undefined) ?? rules.weights[code];
    if (!weight || signals.some((s) => s.code === code)) return;
    const cleanParams = params
      ? Object.fromEntries(Object.entries(params).map(([k, v]) => [k, truncateCodePoints(v, 300)]))
      : undefined;
    signals.push(cleanParams ? { code, weight, params: cleanParams } : { code, weight });
  };

  const fromAddress = (input.fromAddress ?? '').toLowerCase().trim();
  const fromDomain = domainOf(fromAddress);
  const fromName = (input.fromName ?? '').trim();

  // 认证结果
  const auth = parseAuthResults(input.headers);
  const authBad = isAuthBad(auth);
  const authOk = hasPositiveAuth(auth, authBad);

  // 管理员标记为受信任的发件人：必须有明确通过的发件认证且没失败才豁免（缺失认证头或认证失败都不能排除伪造）
  if (fromDomain && authOk && isTrustedSender(fromAddress, fromDomain, rules)) return NO_SIGNALS(auth);

  const body = input.textBody ?? '';
  const htmlDoc = input.htmlBody ? parseHtmlDoc(input.htmlBody) : null;
  // 不少 HTML 邮件的纯文本部分只有一句「请用 HTML 查看」，催促、索要登录的话只在 HTML 里
  const wording = `${input.subject}\n${truncateCodePoints(body, MAX_TEXT)}\n${htmlDoc ? textFromDoc(htmlDoc) : ''}`;
  const credentials = rules.credentials.test(wording);

  // 发件人：显示名、主题自称品牌，但发件域名不属于命中的任何一个品牌（如 "Amazon Web Services" 来自 amazon.co.jp 同时命中 AWS 和 Amazon，属于后者官方域）
  const nameBrands = fromName ? rules.brands.filter((b) => b.name.test(fromName)) : [];
  const officialSender = fromDomain ? rules.brands.some((b) => isOfficialSender(fromDomain, b, rules)) : false;
  let brandSpoof = false;
  if (fromDomain && nameBrands.length && !nameBrands.some((b) => isOfficialSender(fromDomain, b, rules))) {
    brandSpoof = true;
    add('brand_name', { brand: nameBrands[0]!.label, domain: fromDomain });
  } else if (fromDomain && !nameBrands.length && credentials) {
    const subjectBrands = input.subject ? rules.brands.filter((b) => b.name.test(input.subject)) : [];
    if (subjectBrands.length && !subjectBrands.some((b) => isOfficialSender(fromDomain, b, rules))) {
      brandSpoof = true;
      add('brand_subject', { brand: subjectBrands[0]!.label, domain: fromDomain });
    }
  }
  // 显示名里写了另一个邮箱地址："support@paypal.com" <x@evil.example>
  const shownAddress = /[a-z0-9._%+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i.exec(fromName);
  if (fromDomain && shownAddress && baseDomain(shownAddress[1]!) !== baseDomain(fromDomain)) {
    add('display_address', { shown: shownAddress[0]!.toLowerCase(), domain: fromDomain });
  }
  const senderLookalike = fromDomain ? lookalikeBrand(fromDomain, rules) : null;
  if (senderLookalike) add('sender_lookalike', { brand: senderLookalike.label, domain: fromDomain });

  if (auth?.dmarc === 'fail') add('auth_dmarc_fail', { domain: auth.domain ?? fromDomain });
  else if (authBad) add('auth_fail', { domain: fromDomain });

  // Reply-To 换成了免费邮箱
  const replyDomain = input.replyTo.map((a) => domainOf(a.address)).find((d) => d && d !== fromDomain && baseDomain(d) !== baseDomain(fromDomain));
  if (replyDomain && rules.freemail.has(replyDomain) && !rules.freemail.has(fromDomain)) add('reply_to_freemail', { domain: replyDomain });

  // 链接：只有属于某个品牌官方发件人、没有冒充其他品牌且有正向发件认证时，托管、短链接、文字不符这类弱信号才跳过
  const trustedSender = officialSender && !brandSpoof && authOk;
  const raw = htmlDoc ? linksFromDoc(htmlDoc) : linksFromText(body);
  const unsubscribe = credentials && auth?.dmarc === 'pass' && input.headers
    ? parseListHeaders(Buffer.from(input.headers, 'latin1')).http
    : undefined;
  const seen = new Set<string>();
  const links: SecurityLink[] = [];
  let credentialHosted: SecurityLink | undefined;
  for (const r of raw) {
    const link = inspectLink(r, rules, fromDomain);
    if (!link) continue;
    if (trustedSender) link.flags = link.flags.filter((f) => f !== 'hosted' && f !== 'shortener' && f !== 'mismatch');
    if (!credentialHosted && credentials && link.flags.includes('hosted')) {
      // 只免除跨链接的付款加分。退订链接本身仍接受检查，重复用作付款按钮时照常加分。
      const listFooter = r.href === unsubscribe && r.href.startsWith('https://') && link.flags.length === 1
        && /\bunsubscribe\b|退订|取消订阅/i.test(r.text) && !rules.credentials.test(r.text);
      if (!listFooter) credentialHosted = link;
    }
    if (seen.has(link.href)) continue;
    seen.add(link.href);
    if (link.flags.length) links.push(link);
  }
  const first = (flag: LinkFlag) => links.find((l) => l.flags.includes(flag));
  const hosted = credentialHosted ?? first('hosted');
  if (hosted) add('link_hosted', { host: hosted.host }, !!credentialHosted);
  const lookalike = first('lookalike');
  if (lookalike) {
    const finalBrand = lookalikeBrand(lookalike.host, rules);
    const outerHost = !finalBrand ? safeHost(lookalike.href) : null;
    const brand = finalBrand ?? (outerHost ? lookalikeBrand(outerHost, rules) : null);
    if (brand) add('link_lookalike', { host: finalBrand ? lookalike.host : (outerHost ?? lookalike.host), brand: brand.label });
  }
  const userinfo = first('userinfo');
  if (userinfo) add('link_userinfo', { host: userinfo.host });
  const ip = first('ip');
  if (ip) add('link_ip', { host: ip.host });
  const puny = first('punycode');
  if (puny) add('link_punycode', { host: puny.host });
  const mismatch = first('mismatch');
  if (mismatch) add('link_mismatch', { shown: shownDomain(mismatch.text) ?? mismatch.text, host: mismatch.host });
  const short = first('shortener');
  if (short) add('link_shortener', { host: short.host });

  // 附件
  for (const a of input.attachments) {
    const name = (a.filename ?? '').trim();
    if (!name) continue;
    if (rules.doubleExt.test(name)) add('attachment_double_ext', { filename: name });
    else if (rules.executable.test(name)) add('attachment_executable', { filename: name });
    else if (rules.html.test(name) && !a.inline) add('attachment_html', { filename: name });
    else if (rules.macro.test(name)) add('attachment_macro', { filename: name });
  }

  // 催促、陌生发件人：单独不足以判断，只在叠加时起作用
  if (rules.urgency.test(wording)) add('urgency');
  if (input.firstContact) add('first_contact');

  const score = Math.min(100, signals.reduce((s, x) => s + x.weight, 0));
  // 只有陌生发件人、催促这类弱信号时不算可疑
  const strong = signals.some((s) => !rules.weak.has(s.code));
  const verdict = strong ? verdictOf(score, rules.thresholds) : 'safe';
  return { verdict, score, signals: signals.sort((a, b) => b.weight - a.weight), links: links.slice(0, 20), auth };
}

// ---------------- AI 判断 ----------------

/** AI 在邮件分析里顺带给出的钓鱼判断（存在 message_insights.phishing） */
export type AiPhishing = { verdict: SecurityVerdict; score: number; reasons: string[] };
export type SecuritySource = 'rules' | 'ai' | 'hybrid';
export type ResolvedSecurity = Omit<SecurityReport, 'signals'> & { signals: SecuritySignal[]; source: SecuritySource };

/**
 * 按检测方式合并规则结果和 AI 判断：
 * - rules，或 AI 还没判断过：规则结果
 * - ai：AI 的等级和理由；保留规则标出的可疑链接，点击前仍能弹窗确认
 * - hybrid：规则判为危险始终生效；只有 AI 告警时提示可疑，两者均告警时取更高等级
 */
export function resolveSecurity(report: SecurityReport, ai: AiPhishing | null | undefined, mode: SecurityMode): ResolvedSecurity {
  if (mode === 'rules' || !ai) return { ...report, source: 'rules' };
  const reasons: SecuritySignal[] = ai.verdict === 'safe' ? [] : ai.reasons.map((reason) => ({ code: 'ai_reason', weight: 0, params: { reason } }));
  if (mode === 'ai') return { verdict: ai.verdict, score: ai.score, signals: reasons, links: report.links, auth: report.auth, source: 'ai' };
  if (ai.verdict === 'safe') return { ...report, source: 'rules' };
  if (report.verdict === 'safe') return { ...report, verdict: 'suspicious', score: ai.score, signals: reasons, source: 'ai' };
  return {
    verdict: report.verdict === 'dangerous' || ai.verdict === 'dangerous' ? 'dangerous' : 'suspicious',
    score: Math.max(report.score, ai.score),
    signals: [...report.signals, ...reasons],
    links: report.links,
    auth: report.auth,
    source: 'hybrid',
  };
}

/**
 * 交给 AI 判断钓鱼的事实：认证结果、回复地址、是否首次来信、链接的真实域名（拆开跳转和点击跟踪后，并注明外层跳转域名）。
 * 只给事实，不给规则的结论，让 AI 独立判断。受信任的发件人（有明确通过的发件认证且没失败）返回 null，不用判断
 */
export function securityFacts(input: AnalyzeInput, rules: CompiledRules = DEFAULT_RULES): string | null {
  const fromAddress = (input.fromAddress ?? '').toLowerCase().trim();
  const fromDomain = domainOf(fromAddress);
  const auth = parseAuthResults(input.headers);
  const authBad = isAuthBad(auth);
  if (fromDomain && hasPositiveAuth(auth, authBad) && isTrustedSender(fromAddress, fromDomain, rules)) return null;

  const authLine = auth
    ? Object.entries({ spf: auth.spf, dkim: auth.dkim, dmarc: auth.dmarc, 'header.from': auth.domain })
        .filter(([, v]) => v)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ')
    : '没有认证结果';
  const raw = input.htmlBody ? linksFromDoc(parseHtmlDoc(input.htmlBody)) : linksFromText(input.textBody ?? '');
  const seen = new Set<string>();
  const links: string[] = [];
  for (const r of raw) {
    const link = inspectLink(r, rules, fromDomain);
    if (!link) continue;
    const outerHost = link.target ? safeHost(link.href) : null;
    const via = outerHost && outerHost !== link.host ? `（经 ${outerHost} 跳转）` : '';
    const unresolved = isTrackerDomain(link.host, rules) ? '（邮件平台域名，最终目标未核实）' : '';
    const key = `${link.text}|${link.host}|${via}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(`- ${link.text ? JSON.stringify(truncateCodePoints(link.text, 80)) : '（无文字）'} → ${link.host}${via}${unresolved}`);
    if (links.length >= 30) break;
  }
  const replyTo = input.replyTo.map((a) => a.address).filter(Boolean);
  return [
    `发件认证（收件服务器给出的结果）：${authLine}`,
    ...(replyTo.length ? [`回复地址（Reply-To）：${replyTo.join(', ')}`] : []),
    `以前收到过这个发件地址的邮件：${input.firstContact ? '没有，第一次来信' : '有'}`,
    `邮件里的链接（显示文字 → 本地解析的域名）：`,
    ...(links.length ? links : ['（没有链接）']),
  ].join('\n');
}
