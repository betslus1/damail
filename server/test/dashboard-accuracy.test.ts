import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setup, type Env } from './helpers.js';

let env: Env;
before(async () => { env = await setup(); });
after(async () => { await env?.close(); });

test('only explicit payment requests appear in the live list and regenerated reports', async () => {
  const { listPayableBills, collectReportData } = await import('../src/services/reports.js');
  const { messages, messageInsights } = env.schema;
  const accountId = env.accounts.work.id;
  const folderId = env.messages.work.folderId;
  const date = new Date();
  const cases = [
    { subject: 'Unpaid tax demand', paymentStatus: 'due' as const, amountDue: null },
    { subject: 'Unpaid invoice', paymentStatus: 'due' as const, amountDue: { value: 100, currency: 'RUB' } },
    { subject: 'Cash receipt', paymentStatus: 'paid' as const, amountDue: null },
    { subject: 'Refund confirmation', paymentStatus: 'refund' as const, amountDue: null },
    { subject: 'Payment notification', paymentStatus: 'informational' as const, amountDue: null },
    { subject: 'Legacy financial insight', paymentStatus: undefined, amountDue: undefined },
  ];
  for (const [i, item] of cases.entries()) {
    const [m] = await env.db.insert(messages).values({ accountId, folderId, uid: 100 + i, threadId: 'bill-' + i, subject: item.subject, fromAddress: 'billing@example.test', date }).returning();
    await env.db.insert(messageInsights).values({
      messageId: m!.id, category: 'finance', priority: 'normal', summary: item.subject, needsReply: false, model: 'test',
      extracted: { codes: [], amounts: [{ value: 2000, currency: 'RUB' }], dueDate: null, trackingNumbers: [], actionItems: [], paymentStatus: item.paymentStatus, amountDue: item.amountDue },
    });
  }
  const bills = await listPayableBills();
  assert.deepEqual(bills.map((b) => b.subject).sort(), ['Unpaid invoice', 'Unpaid tax demand']);
  assert.equal(bills.find((b) => b.subject === 'Unpaid tax demand')?.amount, null);
  const report = await collectReportData(new Date(date.getTime() - 60_000), new Date(date.getTime() + 60_000), new Date(date.getTime() - 120_000));
  assert.deepEqual(report.bills.map((b) => b.subject).sort(), ['Unpaid invoice', 'Unpaid tax demand']);
});

test('a later sent reply resolves an earlier request but not a new incoming request', async () => {
  const { listThreads } = await import('../src/services/mail.js');
  const { collectReportData } = await import('../src/services/reports.js');
  const { messages, folders, messageInsights } = env.schema;
  const accountId = env.accounts.work.id;
  const folderId = env.messages.work.folderId;
  const [sent] = await env.db.insert(folders).values({ accountId, path: 'Sent', name: 'Sent', specialUse: '\\Sent', syncEnabled: true }).returning();
  const now = Date.now();
  const threadId = 'reply-state-regression';
  const [first] = await env.db.insert(messages).values({ accountId, folderId, uid: 200, threadId, messageId: '<first@example.test>', subject: 'Please respond', fromAddress: 'sender@example.test', date: new Date(now - 3000), answered: false }).returning();
  const insight = (messageId: number) => ({ messageId, category: 'work', priority: 'normal', summary: 'Please respond', needsReply: true, model: 'test', extracted: { codes: [], amounts: [], dueDate: null, trackingNumbers: [], actionItems: [] } });
  await env.db.insert(messageInsights).values(insight(first!.id));
  const pending = async () => (await listThreads({ scope: { accountIds: null }, view: 'inbox', q: 'is:needs-reply -is:answered' })).items.filter((t) => t.threadId === threadId);
  assert.equal((await pending()).length, 1);
  await env.db.insert(messages).values({ accountId, folderId: sent!.id, uid: 201, threadId, messageId: '<reply@example.test>', inReplyTo: first!.messageId, subject: 'Re: Please respond', fromAddress: env.accounts.work.email, date: new Date(now - 2000) });
  assert.equal((await pending()).length, 0);
  const [next] = await env.db.insert(messages).values({ accountId, folderId, uid: 202, threadId, messageId: '<next@example.test>', subject: 'One more question', fromAddress: 'sender@example.test', date: new Date(now - 1000), answered: false }).returning();
  await env.db.insert(messageInsights).values(insight(next!.id));
  const items = await pending();
  assert.equal(items.length, 1);
  assert.equal(items[0]!.latestMessageId, next!.id);
  const data = await collectReportData(new Date(now - 60_000), new Date(now + 60_000), new Date(now - 120_000));
  assert.deepEqual(data.needsReply.filter((i) => i.threadId === threadId).map((i) => i.id), [next!.id]);
});
