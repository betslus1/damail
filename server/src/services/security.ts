import { open } from 'node:fs/promises';
import path from 'node:path';
import { and, eq, inArray, lt, not, sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { accounts, messageSecurity, messages, type Message, type MessageInsight, type MessageSecurity } from '../db/schema.js';
import { L } from '../i18n/index.js';
import { headerBlock } from '../lib/list-headers.js';
import { analyzeSecurity, ENGINE_VERSION, type SecurityReport, type SecurityVerdict } from '../lib/phishing.js';
import { stripNul } from '../lib/strip-nul.js';

const HEAD_BYTES = 128 * 1024;
const SAFE_REPORT: SecurityReport = { verdict: 'safe', score: 0, signals: [], links: [], auth: null };

/** 只读原始邮件前 128KB，取出展开折行后的邮件头；文件不存在或没有原始邮件时返回 null */
async function readHeaders(rawPath: string | null): Promise<string | null> {
  if (!rawPath) return null;
  try {
    const file = await open(path.join(config.rawDir, rawPath));
    try {
      const buf = Buffer.alloc(HEAD_BYTES);
      const { bytesRead } = await file.read(buf, 0, buf.length, 0);
      return headerBlock(buf.subarray(0, bytesRead));
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}

async function ownAccountEmails(): Promise<Set<string>> {
  const rows = await db.select({ email: accounts.email }).from(accounts);
  return new Set(rows.map((r) => r.email.toLowerCase()));
}

/** 除这封外，以前是否收到过同一发件地址的邮件（跨所有账户查） */
async function isFirstContact(m: Message): Promise<boolean> {
  if (!m.fromAddress) return false;
  const [prior] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(not(eq(messages.id, m.id)), lt(messages.date, m.date), sql`lower(${messages.fromAddress}) = lower(${m.fromAddress})`))
    .limit(1);
  return !prior;
}

async function computeAndSave(m: Message, ownEmails: Set<string>): Promise<MessageSecurity> {
  const fromLower = m.fromAddress?.toLowerCase() ?? '';
  let report: SecurityReport;
  if (fromLower && ownEmails.has(fromLower)) {
    // 自己账户发来的邮件不做钓鱼分析，直接视为安全
    report = SAFE_REPORT;
  } else {
    const [headers, firstContact] = await Promise.all([readHeaders(m.rawPath), isFirstContact(m)]);
    report = analyzeSecurity({
      fromName: m.fromName,
      fromAddress: m.fromAddress,
      replyTo: m.replyTo,
      subject: m.subject,
      textBody: m.textBody,
      htmlBody: m.htmlBody,
      attachments: m.attachments,
      headers,
      firstContact,
    });
  }
  const clean = stripNul(report);
  const values = {
    verdict: clean.verdict,
    score: clean.score,
    signals: clean.signals,
    links: clean.links,
    auth: clean.auth,
    version: ENGINE_VERSION,
    createdAt: new Date(),
  };
  const [row] = await db
    .insert(messageSecurity)
    .values({ messageId: m.id, ...values })
    .onConflictDoUpdate({ target: messageSecurity.messageId, set: values })
    .returning();
  return row!;
}

/** 已有当前版本的检测记录就直接返回，否则当场计算并写入 */
export async function ensureSecurity(m: Message): Promise<MessageSecurity> {
  const [existing] = await db.select().from(messageSecurity).where(eq(messageSecurity.messageId, m.id));
  if (existing && existing.version === ENGINE_VERSION) return existing;
  return computeAndSave(m, await ownAccountEmails());
}

/** 批量取邮件的安全检测结果；缺失或规则版本过期的当场补算 */
export async function securityFor(list: Message[]): Promise<Map<number, MessageSecurity>> {
  const out = new Map<number, MessageSecurity>();
  if (!list.length) return out;
  const rows = await db
    .select()
    .from(messageSecurity)
    .where(
      inArray(
        messageSecurity.messageId,
        list.map((m) => m.id),
      ),
    );
  for (const r of rows) out.set(r.messageId, r);
  const stale = list.filter((m) => out.get(m.id)?.version !== ENGINE_VERSION);
  if (stale.length) {
    const ownEmails = await ownAccountEmails();
    for (const m of stale) out.set(m.id, await computeAndSave(m, ownEmails));
  }
  return out;
}

/**
 * 停止放大钓鱼邮件：可疑或危险邮件的 AI 摘要不允许标成高优先级、需要回复，待办替换成核实提醒；
 * 危险邮件同时清空验证码，避免推送或突出显示钓鱼邮件里的假验证码。
 */
export function guardInsight<T extends Pick<MessageInsight, 'priority' | 'needsReply' | 'extracted'>>(insight: T, verdict: SecurityVerdict): T;
export function guardInsight<T extends Pick<MessageInsight, 'priority' | 'needsReply' | 'extracted'>>(insight: T | null, verdict: SecurityVerdict): T | null;
export function guardInsight<T extends Pick<MessageInsight, 'priority' | 'needsReply' | 'extracted'>>(
  insight: T | null,
  verdict: SecurityVerdict,
): T | null {
  if (!insight || verdict === 'safe') return insight;
  return {
    ...insight,
    priority: insight.priority === 'high' ? 'normal' : insight.priority,
    needsReply: false,
    extracted: {
      ...insight.extracted,
      ...(verdict === 'dangerous' ? { codes: [] } : {}),
      actionItems: [L('不要点击邮件里的链接，自己打开官网登录核实', "Don't click links in this email; sign in through the official website yourself")],
    },
  };
}
