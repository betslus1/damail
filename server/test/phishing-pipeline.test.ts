/**
 * 钓鱼邮件流水线集成测试：
 * - 即使假 AI 把冒充 AWS 的钓鱼邮件判成 high + 需要回复 + 带验证码，入库处理后会被 guardInsight 降级为 normal、不需回复、清空验证码、替换待办；
 * - 危险邮件不推送 message.important 和 message.verification，普通推送开头附警示语；
 * - 详情查询返回 security 字段，且对规则上线前已有的高优先级旧摘要同样在读取时降级；
 * - 发件人是自己账户时直接判为 safe，不触发误报。
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { and, eq } from 'drizzle-orm';
import { after, before, describe, test } from 'node:test';
import { setup, type Env } from './helpers.js';

let env: Env;
let jobsMod: typeof import('../src/services/jobs.js');
let mailMod: typeof import('../src/services/mail.js');
let aiServer: http.Server;
let channelId: number;
let inboxId: number;

function startFakeAi() {
  aiServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const out = {
        category: 'finance',
        priority: 'high',
        summary: 'AWS 账户将在 48 小时内停用，需更新支付方式',
        needs_reply: true,
        verification_codes: ['998877'],
        amounts: [],
        due_date: null,
        tracking_numbers: [],
        action_items: ['登录 AWS 账户检查支付方式'],
        labels: [],
      };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
    });
  });
  return new Promise<number>((r) => aiServer.listen(0, '127.0.0.1', () => r((aiServer.address() as AddressInfo).port)));
}

let uid = 3000;
async function addPhishingMessage(overrides: Partial<typeof env.schema.messages.$inferInsert> = {}) {
  const n = uid++;
  const [m] = await env.db
    .insert(env.schema.messages)
    .values({
      accountId: env.accounts.work.id,
      folderId: inboxId,
      uid: n,
      threadId: `phish-t-${n}`,
      messageId: `<phish-${n}@unrelated-au.example.com.au>`,
      subject: 'Your AWS account will be suspended within 48 hours',
      fromName: 'AWS Billing',
      fromAddress: 'billing@unrelated-au.example.com.au',
      textBody: 'Your payment method failed. Sign in within 48 hours. Verification code: 998877.',
      htmlBody:
        '<p>Your AWS account will be suspended within 48 hours. Please update your payment method.</p>' +
        '<a href="https://us-east-1-xxxx.s3.us-east-1.amazonaws.com/login">Sign in</a>',
      date: new Date(Date.now() - 60_000),
      ...overrides,
    })
    .returning();
  return m!;
}

async function processMessage(id: number) {
  await jobsMod.enqueue('process_message', { messageId: id });
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    const rows = await env.db
      .select()
      .from(env.schema.jobs)
      .where(and(eq(env.schema.jobs.type, 'process_message'), eq(env.schema.jobs.status, 'done')));
    const job = rows.find((j) => Number(j.payload.messageId) === id);
    if (job) return job.result as Record<string, unknown>;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`等待超时：邮件 ${id} 处理完成`);
}

const notifyJobs = async () =>
  (await env.db.select().from(env.schema.jobs).where(eq(env.schema.jobs.type, 'notify')))
    .filter((j) => Number(j.payload.channelId) === channelId)
    .map((j) => j.payload.notice as { event: string; body: string });

before(async () => {
  env = await setup();
  const port = await startFakeAi();
  const aiMod = await import('../src/services/ai.js');
  jobsMod = await import('../src/services/jobs.js');
  mailMod = await import('../src/services/mail.js');
  await import('../src/services/pipeline.js');
  await aiMod.saveAiSettings({
    enabled: true,
    channels: [
      {
        id: 't',
        name: 'fake',
        provider: 'openai',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        apiKey: 'x',
        models: ['fake'],
        modelsSyncedAt: null,
        prices: {},
        priceRate: 1,
      },
    ],
    channelId: 't',
    model: 'fake',
    effort: 'low',
    assistantChannelId: null,
    assistantModel: null,
    assistantEffort: null,
    translateChannelId: null,
    translateModel: null,
    translateLanguage: '',
    analysisEnabled: true,
    accountIds: null,
  });
  const { encryptChannelConfig } = await import('../src/services/notify.js');
  const [ch] = await env.db
    .insert(env.schema.channels)
    .values({
      name: 'test',
      type: 'dingtalk',
      configEnc: encryptChannelConfig({ webhook: 'http://127.0.0.1:9/robot' }),
      events: ['message.verification', 'message.important', 'message.received'],
    })
    .returning();
  channelId = ch!.id;
  const inbox = await env.db.query.folders.findFirst({ where: (f, { eq }) => eq(f.accountId, env.accounts.work.id) });
  inboxId = inbox!.id;
  await jobsMod.startJobs();
});

after(async () => {
  jobsMod?.stopJobs();
  aiServer?.close();
  await env?.close();
});

describe('钓鱼邮件流水线防护', () => {
  test('钓鱼邮件入库处理后降级摘要、清空验证码，不推送 important / verification，正文带警示语', async () => {
    const m = await addPhishingMessage();
    const before = (await notifyJobs()).length;
    const result = await processMessage(m.id);

    assert.equal(result.security, 'dangerous');
    assert.equal(result.category, 'finance');

    const [storedInsight] = await env.db.select().from(env.schema.messageInsights).where(eq(env.schema.messageInsights.messageId, m.id));
    assert.ok(storedInsight);
    assert.equal(storedInsight.priority, 'normal');
    assert.equal(storedInsight.needsReply, false);
    assert.deepEqual(storedInsight.extracted.codes, []);
    assert.equal(storedInsight.extracted.actionItems.length, 1);
    assert.match(storedInsight.extracted.actionItems[0]!, /不要点击邮件里的链接/);

    const sent = (await notifyJobs()).slice(before);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.event, 'message.received', '危险邮件不推送 message.important 和 message.verification');
    assert.ok(sent[0]!.body.startsWith('⚠️ 疑似钓鱼邮件，不要点击其中的链接'));

    const detail = await mailMod.getMessage({ accountIds: null }, m.id);
    assert.equal(detail?.security?.verdict, 'dangerous');
    assert.ok(detail?.security?.signals.some((s) => s.code === 'brand_name'));
    assert.ok(detail?.security?.links.some((l) => l.flags.includes('hosted')));
  });

  test('规则上线前已有的高优先级摘要，在读取邮件详情时也会被降级', async () => {
    const m = await addPhishingMessage({ fromAddress: 'legacy@unrelated-au.example.com.au' });
    await env.db.insert(env.schema.messageInsights).values({
      messageId: m.id,
      category: 'finance',
      priority: 'high',
      summary: '旧摘要',
      needsReply: true,
      extracted: { codes: ['112233'], amounts: [], dueDate: null, trackingNumbers: [], actionItems: ['去链接登录'] },
      model: 'fake',
    });

    const detail = await mailMod.getMessage({ accountIds: null }, m.id);
    assert.equal(detail?.security?.verdict, 'dangerous');
    assert.equal(detail?.insight?.priority, 'normal');
    assert.equal(detail?.insight?.needsReply, false);
    assert.deepEqual(detail?.insight?.extracted.codes, []);
    assert.match(detail?.insight?.extracted.actionItems[0] ?? '', /不要点击邮件里的链接/);
  });

  test('发件人是自己的账户时直接给 safe、没有信号', async () => {
    const m = await addPhishingMessage({ fromAddress: env.accounts.work.email, fromName: 'AWS Billing' });
    const detail = await mailMod.getMessage({ accountIds: null }, m.id);
    assert.equal(detail?.security?.verdict, 'safe');
    assert.deepEqual(detail?.security?.signals, []);
    assert.deepEqual(detail?.security?.links, []);
  });
});
