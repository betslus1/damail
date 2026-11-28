import { isTag, isText, type AnyNode } from 'domhandler';
import { parseDocument } from 'htmlparser2';
import net from 'node:net';
import { BRANDS, FREEMAIL, HOSTED_CONTENT, SHORTENERS, type Brand } from '../catalog/brands.js';

/**
 * 钓鱼邮件检测（规则部分）：不调用 AI、不访问网络，只看邮件本身。纯函数，便于测试。
 *
 * 每条命中的规则是一个信号（code + 分数 + 参数），分数相加得出等级：
 * - 30 分以下 safe，30–59 suspicious，60 及以上 dangerous
 * - 单独一条强信号（冒充品牌、DMARC 失败）只到 suspicious，两条以上叠加才到 dangerous
 *
 * 认证结果只看最上面那条 Authentication-Results：它是收件服务器最后加上的，下面的可能是发件人伪造的。
 * 而且只用「失败」加分，不用「通过」减分：被入侵的正常域名发出来的钓鱼邮件，SPF / DKIM 一样能通过。
 */

/** 规则改了就加一：旧的检测结果在下次读取时重新计算 */
export const ENGINE_VERSION = 1;

export type SecurityVerdict = 'safe' | 'suspicious' | 'dangerous';

export type SignalCode =
  | 'brand_name'
  | 'brand_subject'
  | 'display_address'
  | 'sender_lookalike'
  | 'auth_dmarc_fail'
  | 'auth_fail'
  | 'reply_to_freemail'
  | 'link_hosted'
  | 'link_lookalike'
  | 'link_ip'
  | 'link_userinfo'
  | 'link_punycode'
  | 'link_mismatch'
  | 'link_shortener'
  | 'attachment_executable'
  | 'attachment_double_ext'
  | 'attachment_html'
  | 'attachment_macro'
  | 'urgency'
  | 'first_contact';

export type SecuritySignal = { code: SignalCode; weight: number; params?: Record<string, string> };
export type LinkFlag = 'hosted' | 'lookalike' | 'ip' | 'userinfo' | 'punycode' | 'mismatch' | 'shortener';
export type SecurityLink = { href: string; host: string; text: string; flags: LinkFlag[] };
export type AuthResult = { spf?: string; dkim?: string; dmarc?: string; domain?: string };
export type SecurityReport = {
  verdict: SecurityVerdict;
  score: number;
  signals: SecuritySignal[];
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
  /** 展开折行后的邮件头；没有原始邮件时为 null */
  headers: string | null;
  /** 以前没收到过这个地址发来的邮件 */
  firstContact: boolean;
};

export const SUSPICIOUS_AT = 30;
export const DANGEROUS_AT = 60;

export function verdictOf(score: number): SecurityVerdict {
  return score >= DANGEROUS_AT ? 'dangerous' : score >= SUSPICIOUS_AT ? 'suspicious' : 'safe';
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

const isOfficial = (host: string, brand: Brand) => brand.domains.some((d) => under(host, d));
/** 免费邮箱地址谁都能注册，即使域名属于这个品牌（outlook.com、gmail.com）也不算官方发件人 */
const isOfficialSender = (domain: string, brand: Brand) => !FREEMAIL.has(domain) && isOfficial(domain, brand);
const isHosted = (host: string) => HOSTED_CONTENT.some((re) => re.test(host));

// 0→o、1→l、rn→m 这类替换后和品牌词一样，就是仿冒
function normalizeLabel(label: string) {
  return label.replace(/0/g, 'o').replace(/[1!|]/g, 'l').replace(/3/g, 'e').replace(/5/g, 's').replace(/rn/g, 'm').replace(/vv/g, 'w');
}

/**
 * 仿冒品牌的域名：paypa1.com、amazon-billing.com、secure-icloud.net；品牌官方域名不算。
 * 不按编辑距离判断：ucloud.cn 和 icloud 只差一个字母，正常公司的域名误报太多
 */
export function lookalikeBrand(host: string): Brand | null {
  const base = baseDomain(host);
  const label = base.split('.')[0] ?? '';
  if (!label || net.isIP(host.replace(/^\[|\]$/g, ''))) return null;
  for (const brand of BRANDS) {
    if (!brand.tokens.length || isOfficial(host, brand)) continue;
    const norm = normalizeLabel(label);
    const parts = norm.split('-');
    for (const token of brand.tokens) {
      if (norm === token || parts.includes(token)) return brand;
    }
  }
  return null;
}

// ---------------- 邮件头 ----------------

/** 最上面那条 Authentication-Results（收件服务器加的） */
export function parseAuthResults(headers: string | null): AuthResult | null {
  if (!headers) return null;
  const m = /^Authentication-Results:[ \t]*(.*)$/im.exec(headers);
  if (!m) return null;
  const v = m[1]!.toLowerCase();
  const out: AuthResult = {};
  const spf = /\bspf=([a-z]+)/.exec(v)?.[1];
  if (spf) out.spf = spf;
  // 可能有多个 DKIM 签名，有一个通过就算通过
  const dkims = [...v.matchAll(/\bdkim=([a-z]+)/g)].map((x) => x[1]!);
  if (dkims.length) out.dkim = dkims.includes('pass') ? 'pass' : dkims[0]!;
  const dmarc = /\bdmarc=([a-z]+)/.exec(v)?.[1];
  if (dmarc) out.dmarc = dmarc;
  const from = /\bheader\.from=([a-z0-9.-]+)/.exec(v)?.[1];
  if (from) out.domain = from;
  return Object.keys(out).length ? out : null;
}

// ---------------- 链接 ----------------

type RawLink = { href: string; text: string };
const MAX_HTML = 1024 * 1024;
const MAX_LINKS = 300;

function linksFromHtml(html: string): RawLink[] {
  const doc = parseDocument(html.slice(0, MAX_HTML));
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

function linksFromText(text: string): RawLink[] {
  return [...text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)].slice(0, MAX_LINKS).map((m) => ({ href: m[0], text: '' }));
}

/**
 * 跳转和点击跟踪会把真正的地址包在里面，先拆出来再检查：
 * - Outlook 安全链接、Google 跳转：放在 url / q 参数里
 * - 其他跟踪链接（如 Amazon SES 的 awstrack.me/L0/https:%2F%2F…）：目标地址编码后嵌在路径或参数里。
 *   钓鱼邮件常借正规邮件平台发出，真正的落地页藏在跟踪链接后面
 */
function unwrap(url: URL, depth = 0): URL {
  if (depth > 2) return url;
  try {
    const host = url.hostname.toLowerCase();
    let inner: string | null = null;
    if (under(host, 'safelinks.protection.outlook.com')) inner = url.searchParams.get('url');
    else if ((host === 'www.google.com' || host === 'google.com') && url.pathname === '/url') inner = url.searchParams.get('q') ?? url.searchParams.get('url');
    else {
      const encoded = /https?(?::|%3A)%2F%2F[^&/?#\s]+/i.exec(url.pathname + url.search)?.[0];
      if (encoded) inner = decodeURIComponent(encoded);
      else for (const v of url.searchParams.values()) if (/^https?:\/\/[^\s]+$/i.test(v)) {
        inner = v;
        break;
      }
    }
    if (inner && /^https?:\/\//i.test(inner)) return unwrap(new URL(inner), depth + 1);
  } catch {
    // 拆不出来就按原地址算
  }
  return url;
}

// 链接文字本身看起来是个网址或域名
const SHOWN_URL = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]\S*)?$/i;

// 邮件营销平台的点击跟踪：链接文字是网址、实际地址是跟踪域名，属于正常情况
const TRACKERS = [
  'list-manage.com', 'mailchimp.com', 'sendgrid.net', 'mandrillapp.com', 'mailgun.org', 'sparkpostmail.com', 'hubspotlinks.com',
  'hs-sites.com', 'hubspotemail.net', 'exacttarget.com', 'rs6.net', 'awstrack.me', 'mjt.lu', 'sendibt3.com', 'sendinblue.com',
  'brevo.com', 'klaviyomail.com', 'urldefense.com', 'mimecastprotect.com', 'cmail19.com', 'cmail20.com', 'createsend.com',
  'mailjet.com', 'postmarkapp.com', 'customeriomail.com', 'substack.com', 'beehiiv.com', 'convertkit-mail.com', 'ck.page',
];
const isTracker = (host: string) => TRACKERS.some((d) => under(host, d)) || /^(click|links?|email|e|t|track|trk|url\d*)\./.test(host);

function inspectLink(raw: RawLink): SecurityLink | null {
  let url: URL;
  try {
    url = new URL(raw.href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const hadUserinfo = Boolean(url.username || url.password);
  url = unwrap(url);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const flags: LinkFlag[] = [];
  if (net.isIP(host)) flags.push('ip');
  if (hadUserinfo || url.username || url.password) flags.push('userinfo');
  if (host.split('.').some((l) => l.startsWith('xn--'))) flags.push('punycode');
  if (isHosted(host)) flags.push('hosted');
  if (SHORTENERS.has(host)) flags.push('shortener');
  if (lookalikeBrand(host)) flags.push('lookalike');
  const shown = SHOWN_URL.exec(raw.text)?.[1]?.toLowerCase();
  if (shown && baseDomain(shown) !== baseDomain(host) && !isTracker(host)) flags.push('mismatch');
  return { href: url.href.slice(0, 1000), host, text: raw.text.slice(0, 200), flags };
}

// ---------------- 正文 ----------------

const URGENCY =
  /\b(within|in) (24|48|72|\d{1,2}) ?(hours|hrs|days)\b|\b(will be|has been|have been) (suspended|deactivated|locked|terminated|closed|disabled)\b|\bunusual (sign[- ]?in|activity)\b|\bverify your (account|identity)\b|\bimmediate(ly)? action\b|\bfinal (notice|warning)\b|(\d+|二十四|四十八)\s*小时内|(冻结|停用|暂停|封禁|锁定|注销)(你的|您的)?(账户|账号|帐户|帐号)|(账户|账号|帐户|帐号)(已被|将被|即将)(冻结|停用|暂停|封禁|锁定|注销)|立即(验证|核实|更新|处理)|异常登录/i;
const SENSITIVE =
  /\b(sign[- ]?in|log[- ]?in|password|passcode|update (your )?(payment|billing|card)|payment (method|information|details)|billing (information|details)|credit card|bank account|confirm your (account|identity|password)|verify your)\b|登录|登陆|密码|银行卡|信用卡|支付方式|付款方式|账单信息|身份验证/i;

const EXECUTABLE = /\.(exe|scr|com|pif|bat|cmd|js|jse|vbs|vbe|wsf|wsh|hta|lnk|iso|img|vhdx?|msi|ps1|jar|apk|reg|cpl|msc|appx|dmg|pkg)$/i;
const HTML_FILE = /\.(html?|shtml|xhtml|svg|mht|mhtml)$/i;
const MACRO = /\.(docm|dotm|xlsm|xltm|xlam|pptm|potm|ppam|sldm)$/i;
const DOUBLE_EXT = /\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|gif|txt|csv|rtf|zip)\s*\.(exe|scr|com|pif|bat|cmd|js|jse|vbs|vbe|wsf|hta|lnk|iso|img|html?|svg)$/i;

/** HTML 的可见文字（粗略）：去掉 style/script 和标签，解开常见实体 */
function htmlText(html: string | null) {
  if (!html) return '';
  return html
    .slice(0, MAX_HTML)
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .slice(0, 20000);
}

// ---------------- 汇总 ----------------

export function analyzeSecurity(input: AnalyzeInput): SecurityReport {
  const signals: SecuritySignal[] = [];
  const add = (code: SignalCode, weight: number, params?: Record<string, string>) => {
    if (!signals.some((s) => s.code === code)) signals.push(params ? { code, weight, params } : { code, weight });
  };

  const fromDomain = domainOf(input.fromAddress);
  const fromName = (input.fromName ?? '').trim();
  const body = input.textBody ?? '';
  // 不少 HTML 邮件的纯文本部分只有一句「请用 HTML 查看」，催促、索要登录的话只在 HTML 里
  const wording = `${input.subject}\n${body.slice(0, 20000)}\n${htmlText(input.htmlBody)}`;
  const sensitive = SENSITIVE.test(wording);

  // 发件人：显示名、主题自称品牌，但发件域名不是品牌的
  const nameBrand = BRANDS.find((b) => b.name.test(fromName));
  const officialSender = fromDomain ? BRANDS.some((b) => isOfficialSender(fromDomain, b)) : false;
  if (fromDomain && nameBrand && !isOfficialSender(fromDomain, nameBrand)) {
    add('brand_name', 40, { brand: nameBrand.label, domain: fromDomain });
  } else if (fromDomain && !nameBrand && sensitive) {
    const subjectBrand = BRANDS.find((b) => b.name.test(input.subject));
    if (subjectBrand && !isOfficialSender(fromDomain, subjectBrand)) add('brand_subject', 20, { brand: subjectBrand.label, domain: fromDomain });
  }
  // 显示名里写了另一个邮箱地址："support@paypal.com" <x@evil.example>
  const shownAddress = /[a-z0-9._%+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i.exec(fromName);
  if (fromDomain && shownAddress && baseDomain(shownAddress[1]!) !== baseDomain(fromDomain)) {
    add('display_address', 35, { shown: shownAddress[0]!.toLowerCase(), domain: fromDomain });
  }
  const senderLookalike = fromDomain ? lookalikeBrand(fromDomain) : null;
  if (senderLookalike) add('sender_lookalike', 35, { brand: senderLookalike.label, domain: fromDomain });

  // 认证结果
  const auth = parseAuthResults(input.headers);
  const authBad = auth?.dmarc === 'fail' || ((auth?.spf === 'fail' || auth?.spf === 'softfail') && auth?.dkim !== 'pass');
  if (auth?.dmarc === 'fail') add('auth_dmarc_fail', 35, { domain: auth.domain ?? fromDomain });
  else if (authBad) add('auth_fail', 20, { domain: fromDomain });

  // Reply-To 换成了免费邮箱
  const replyDomain = input.replyTo.map((a) => domainOf(a.address)).find((d) => d && d !== fromDomain && baseDomain(d) !== baseDomain(fromDomain));
  if (replyDomain && FREEMAIL.has(replyDomain) && !FREEMAIL.has(fromDomain)) add('reply_to_freemail', 20, { domain: replyDomain });

  // 链接：品牌官方发件人（且认证没失败）发来的邮件，托管、短链接、文字不符这类弱信号不算
  const trustedSender = officialSender && !authBad;
  const raw = input.htmlBody ? linksFromHtml(input.htmlBody) : linksFromText(body);
  const seen = new Set<string>();
  const links: SecurityLink[] = [];
  for (const r of raw) {
    const link = inspectLink(r);
    if (!link || seen.has(link.href)) continue;
    seen.add(link.href);
    if (trustedSender) link.flags = link.flags.filter((f) => f !== 'hosted' && f !== 'shortener' && f !== 'mismatch');
    if (link.flags.length) links.push(link);
  }
  const first = (flag: LinkFlag) => links.find((l) => l.flags.includes(flag));
  const hosted = first('hosted');
  if (hosted) add('link_hosted', sensitive ? 35 : 25, { host: hosted.host });
  const lookalike = first('lookalike');
  if (lookalike) add('link_lookalike', 35, { host: lookalike.host, brand: lookalikeBrand(lookalike.host)!.label });
  const userinfo = first('userinfo');
  if (userinfo) add('link_userinfo', 30, { host: userinfo.host });
  const ip = first('ip');
  if (ip) add('link_ip', 25, { host: ip.host });
  const puny = first('punycode');
  if (puny) add('link_punycode', 20, { host: puny.host });
  const mismatch = first('mismatch');
  if (mismatch) add('link_mismatch', 20, { shown: SHOWN_URL.exec(mismatch.text)?.[1]?.toLowerCase() ?? mismatch.text, host: mismatch.host });
  const short = first('shortener');
  if (short) add('link_shortener', 10, { host: short.host });

  // 附件
  for (const a of input.attachments) {
    const name = (a.filename ?? '').trim();
    if (!name) continue;
    if (DOUBLE_EXT.test(name)) add('attachment_double_ext', 40, { filename: name });
    else if (EXECUTABLE.test(name)) add('attachment_executable', 40, { filename: name });
    else if (HTML_FILE.test(name) && !a.inline) add('attachment_html', 30, { filename: name });
    else if (MACRO.test(name)) add('attachment_macro', 20, { filename: name });
  }

  // 催促、陌生发件人：单独不足以判断，只在叠加时起作用
  if (URGENCY.test(wording)) add('urgency', 10);
  if (input.firstContact) add('first_contact', 10);

  const score = Math.min(100, signals.reduce((s, x) => s + x.weight, 0));
  // 只有陌生发件人、催促这类弱信号时不算可疑
  const strong = signals.some((s) => s.code !== 'urgency' && s.code !== 'first_contact');
  const verdict = strong ? verdictOf(score) : 'safe';
  return { verdict, score, signals: signals.sort((a, b) => b.weight - a.weight), links: links.slice(0, 20), auth };
}
