/**
 * 钓鱼检测纯函数单测：不依赖数据库和网络，覆盖品牌冒充、托管空间链接、认证头伪造、
 * 跟踪链接白名单、仿冒域名、危险附件、Reply-To 劫持、Outlook SafeLinks 拆包和正常邮件。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { analyzeSecurity, baseDomain, lookalikeBrand, parseAuthResults, type AnalyzeInput } from '../src/lib/phishing.js';

function input(patch: Partial<AnalyzeInput> = {}): AnalyzeInput {
  return {
    fromName: null,
    fromAddress: 'friend@example.com',
    replyTo: [],
    subject: 'Hello',
    textBody: 'Just checking in.',
    htmlBody: null,
    attachments: [],
    headers: null,
    firstContact: false,
    ...patch,
  };
}

const codes = (r: ReturnType<typeof analyzeSecurity>) => r.signals.map((s) => s.code);

describe('钓鱼规则检测', () => {
  test('冒充 AWS 账单 + 无关域名 + S3 链接 + 48 小时催促判为 dangerous', () => {
    const r = analyzeSecurity(
      input({
        fromName: 'AWS Billing',
        fromAddress: 'billing@unrelated-au.example.com.au',
        subject: 'Action Required: Your AWS account will be suspended within 48 hours',
        textBody: 'Your payment method failed. Sign in within 48 hours to avoid account deactivation.',
        htmlBody:
          '<p>Your AWS account will be suspended within 48 hours. Please update your payment method.</p>' +
          '<a href="https://us-east-1-xxxx.s3.us-east-1.amazonaws.com/signin/index.html">Sign in to AWS</a>',
        firstContact: true,
      }),
    );
    assert.equal(r.verdict, 'dangerous');
    assert.ok(r.score >= 60);
    assert.ok(codes(r).includes('brand_name'));
    assert.ok(codes(r).includes('link_hosted'));
    assert.ok(codes(r).includes('urgency'));
    assert.ok(codes(r).includes('first_contact'));
    assert.equal(r.links.length, 1);
    assert.deepEqual(r.links[0]!.flags, ['hosted']);
  });

  test('真正的 AWS 官方邮件判为 safe', () => {
    const r = analyzeSecurity(
      input({
        fromName: 'Amazon Web Services',
        fromAddress: 'no-reply-aws@amazon.com',
        subject: 'Your AWS Billing Statement is Available',
        textBody: 'Your monthly AWS billing statement is available. Sign in to view details.',
        htmlBody: '<p>Sign in to <a href="https://aws.amazon.com/billing/">AWS Billing Console</a>.</p>',
        headers: 'Authentication-Results: mx.example.net; spf=pass smtp.mailfrom=amazon.com; dkim=pass header.d=amazon.com; dmarc=pass header.from=amazon.com',
        firstContact: true,
      }),
    );
    assert.equal(r.verdict, 'safe');
    assert.equal(r.links.length, 0);
    assert.deepEqual(r.auth, { spf: 'pass', dkim: 'pass', dmarc: 'pass', domain: 'amazon.com' });
  });

  test('多条 Authentication-Results 时只认最上面那条，忽略下面伪造的 pass', () => {
    const headers = [
      'Received: from mail.evil.example by mx.example.net',
      'Authentication-Results: mx.example.net; spf=fail; dkim=fail; dmarc=fail header.from=paypal.com',
      'Authentication-Results: forged.example; spf=pass; dkim=pass; dmarc=pass header.from=paypal.com',
      'From: PayPal <service@paypal.com>',
    ].join('\r\n');

    const auth = parseAuthResults(headers);
    assert.equal(auth?.dmarc, 'fail');
    assert.equal(auth?.spf, 'fail');
    assert.equal(auth?.dkim, 'fail');
    assert.equal(auth?.domain, 'paypal.com');

    const r = analyzeSecurity(input({ fromName: 'PayPal', fromAddress: 'service@paypal.com', headers }));
    assert.ok(codes(r).includes('auth_dmarc_fail'));
    assert.equal(r.verdict, 'suspicious');
  });

  test('Mailchimp 点击跟踪链接（文字 www.shop.example 指向 list-manage.com）不算 mismatch', () => {
    const r = analyzeSecurity(
      input({
        fromName: 'Shop Newsletter',
        fromAddress: 'news@shop.example',
        subject: 'Weekly Deals',
        htmlBody: '<a href="https://shop.us1.list-manage.com/track/click?u=abc&id=123">www.shop.example</a>',
      }),
    );
    assert.equal(r.verdict, 'safe');
    assert.ok(!codes(r).includes('link_mismatch'));
    assert.equal(r.links.length, 0);
  });

  test('非跟踪域名的链接文字与目标域名不一致时判为 link_mismatch', () => {
    const r = analyzeSecurity(
      input({
        fromAddress: 'notice@other.example',
        htmlBody: '<a href="https://evil-phish.example/login">https://www.shop.example/account</a>',
      }),
    );
    assert.ok(codes(r).includes('link_mismatch'));
    assert.deepEqual(r.links[0]?.flags, ['mismatch']);
  });

  test('paypa1-secure.example 判为仿冒 PayPal', () => {
    assert.equal(lookalikeBrand('paypa1-secure.example')?.key, 'paypal');
    assert.equal(lookalikeBrand('www.paypal.com'), null);
    assert.equal(baseDomain('mail.example.com.au'), 'example.com.au');

    const r = analyzeSecurity(
      input({
        fromAddress: 'alert@paypa1-secure.example',
        subject: 'Account notice',
        htmlBody: '<a href="https://login.paypa1-secure.example/verify">Verify</a>',
      }),
    );
    assert.equal(r.verdict, 'dangerous');
    assert.ok(codes(r).includes('sender_lookalike'));
    assert.ok(codes(r).includes('link_lookalike'));
  });

  test('双扩展名附件 invoice.pdf.exe 被识别为 attachment_double_ext', () => {
    const r = analyzeSecurity(
      input({
        fromAddress: 'accounting@vendor.example',
        subject: 'Invoice #1042',
        attachments: [{ filename: 'invoice.pdf.exe', inline: false }],
      }),
    );
    assert.equal(r.verdict, 'suspicious');
    assert.ok(codes(r).includes('attachment_double_ext'));
    assert.equal(r.signals.find((s) => s.code === 'attachment_double_ext')?.params?.filename, 'invoice.pdf.exe');
  });

  test('企业域名发件但 Reply-To 换成 gmail 触发 reply_to_freemail', () => {
    const r = analyzeSecurity(
      input({
        fromName: 'Finance Dept',
        fromAddress: 'finance@corp.example',
        replyTo: [{ address: 'finance.urgent@gmail.com' }],
        subject: 'Wire transfer',
        textBody: 'Please reply immediately.',
      }),
    );
    assert.ok(codes(r).includes('reply_to_freemail'));
    assert.equal(r.signals.find((s) => s.code === 'reply_to_freemail')?.params?.domain, 'gmail.com');
  });

  test('Outlook SafeLinks 能拆出真实目标地址并检测其中的托管/仿冒风险', () => {
    const inner = 'https://bucket.s3.us-east-1.amazonaws.com/login';
    const safeLink = `https://nam01.safelinks.protection.outlook.com/?url=${encodeURIComponent(inner)}&data=abc`;
    const r = analyzeSecurity(
      input({
        fromAddress: 'notice@random.example',
        subject: 'Please sign in',
        textBody: 'Please sign in to verify your account.',
        htmlBody: `<a href="${safeLink}">Sign in</a>`,
      }),
    );
    assert.ok(codes(r).includes('link_hosted'));
    assert.equal(r.links[0]?.href, inner);
    assert.equal(r.links[0]?.host, 'bucket.s3.us-east-1.amazonaws.com');
  });

  test('正常的个人来信（即使是首次联系或含催促词）判为 safe', () => {
    const r = analyzeSecurity(
      input({
        fromName: 'Alice',
        fromAddress: 'alice@example.org',
        subject: '明天下午两点开会',
        textBody: '你好，明天下午两点在会议室聊一下项目进度，麻烦 24 小时内确认一下时间。',
        htmlBody: '<p>你好，资料在 <a href="https://docs.example.org/notes">这里</a>。</p>',
        firstContact: true,
      }),
    );
    assert.equal(r.verdict, 'safe');
    assert.equal(r.links.length, 0);
  });
  // 真实攻击的写法：借 Amazon SES 发出，「登录」链接是 awstrack.me 点击跟踪，S3 地址编码后藏在路径里
  test('点击跟踪链接里藏着的 S3 地址也能拆出来（真实钓鱼邮件的结构）', () => {
    const target = 'https://us-east-1-0a1b2c3d4e5f.s3.us-east-1.amazonaws.com/7f3e9c1d2b4a';
    const tracked = `https://abc123.r.us-east-1.awstrack.me/L0/${target.replace(/\//g, '%2F')}/1/0100-abcd/sig=473`;
    const r = analyzeSecurity(
      input({
        fromName: 'AWS Billing',
        fromAddress: 'billing@unrelated-au.example.com.au',
        subject: 'Payment issue on your AWS account',
        textBody: 'We could not process the payment for your AWS account. Sign in to update your payment method within 48 hours.',
        htmlBody: `<p>Sign in to your AWS account:</p><a href="${tracked}">${target}</a>`,
        firstContact: true,
      }),
    );
    assert.equal(r.verdict, 'dangerous');
    assert.ok(codes(r).includes('link_hosted'));
    assert.equal(r.links[0]!.host, 'us-east-1-0a1b2c3d4e5f.s3.us-east-1.amazonaws.com');
    // 拆开后显示的地址和真实地址一致，不应再报「文字与地址不符」
    assert.ok(!codes(r).includes('link_mismatch'));
  });

  test('只差一个字母的正常公司域名不算仿冒（ucloud.cn 不是 icloud）', () => {
    assert.equal(lookalikeBrand('notice.ucloud.cn'), null);
    const r = analyzeSecurity(input({ fromName: 'UCloud', fromAddress: 'noreply@notice.ucloud.cn', subject: 'UCloud资源即将到期告警' }));
    assert.equal(r.verdict, 'safe');
  });

  test('AWS 从 aws.com 和 .aws 顶级域名发出的通知算官方', () => {
    for (const fromAddress of ['no-reply@aws.com', 'no-reply@signin.aws', 'no-reply@verify.signin.aws']) {
      const r = analyzeSecurity(input({ fromName: 'Amazon Web Services', fromAddress, subject: 'Your AWS password was updated', textBody: 'Sign in to the console.' }));
      assert.ok(!codes(r).includes('brand_name') && !codes(r).includes('brand_subject'), fromAddress);
    }
  });
});
