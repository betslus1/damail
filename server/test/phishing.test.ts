/**
 * 钓鱼检测纯函数单测：不依赖数据库和网络，覆盖品牌冒充、托管空间链接、认证头伪造、
 * 跟踪链接白名单、仿冒域名、危险附件、Reply-To 劫持、Outlook SafeLinks 拆包和正常邮件。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { analyzeSecurity, baseDomain, htmlText, lookalikeBrand, parseAuthResults, type AnalyzeInput } from '../src/lib/phishing.js';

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

  test('经认证的列表退订地址保留托管标记，正文其他操作不会为它加重计分', () => {
    const unsubscribe = 'https://dm-cn.aliyuncs.com/trace/list/unsubscribe';
    const header = `List-Unsubscribe: <${unsubscribe}>\r\nAuthentication-Results: mx.example; dmarc=pass header.from=example.com`;
    const footer = `<a href="${unsubscribe}">Unsubscribe</a>`;
    const msg = input({
      fromAddress: 'news@example.com',
      replyTo: [{ address: 'help@gmail.com' }],
      firstContact: true,
      headers: header,
      subject: 'Update your payment method',
      htmlBody: `<a href="https://example.com/account">Update payment method</a>${footer}`,
    });
    const report = analyzeSecurity(msg);
    assert.equal(report.verdict, 'suspicious');
    assert.equal(report.signals.find((s) => s.code === 'link_hosted')?.weight, 25);
    assert.deepEqual(report.links[0]?.flags, ['hosted']);
    const sameTarget = analyzeSecurity({ ...msg, htmlBody: footer + `<a href="${unsubscribe}">Sign in</a>` });
    assert.equal(sameTarget.signals.find((s) => s.code === 'link_hosted')?.weight, 35);
    assert.equal(analyzeSecurity({ ...msg, headers: null }).verdict, 'dangerous');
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
    assert.equal(r.links[0]?.href, new URL(safeLink).href);
    assert.equal(r.links[0]?.target, inner);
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

  test('AWS 从 aws.com、amazonaws.com、amazon.co.jp 和 .aws 发出的通知算官方，不被误报', () => {
    for (const fromAddress of ['no-reply@aws.com', 'no-reply@signin.aws', 'no-reply@verify.signin.aws', 'no-reply@amazonaws.com', 'no-reply@amazon.co.jp']) {
      const r = analyzeSecurity(input({ fromName: 'Amazon Web Services', fromAddress, subject: 'Your AWS password was updated', textBody: 'Sign in to the console.' }));
      assert.ok(!codes(r).includes('brand_name') && !codes(r).includes('brand_subject'), fromAddress);
    }
    const spoof = analyzeSecurity(input({ fromName: 'Amazon Web Services', fromAddress: 'no-reply@evil.example', subject: 'Account notice' }));
    assert.ok(codes(spoof).includes('brand_name'));
  });

  // ---- S1: 仅已知跳转和跟踪域名拆包 + 协议相对链接 ----

  test('S1: 恶意链接附带 ?x=https://www.paypal.com 不会被拆包绕过', () => {
    const cases: Array<{ href: string; flag: 'ip' | 'lookalike' | 'punycode' | 'hosted' }> = [
      { href: 'http://198.51.100.10/login?x=https://www.paypal.com', flag: 'ip' },
      { href: 'https://paypa1-secure.example/login?x=https://www.paypal.com', flag: 'lookalike' },
      { href: 'https://xn--pypal-4ve.example/login?x=https://www.paypal.com', flag: 'punycode' },
      { href: 'https://bucket.s3.us-east-1.amazonaws.com/login?x=https://www.paypal.com', flag: 'hosted' },
    ];
    for (const c of cases) {
      const r = analyzeSecurity(input({ htmlBody: `<a href="${c.href}">Sign in</a>` }));
      assert.equal(r.links.length, 1, c.href);
      assert.ok(r.links[0]!.flags.includes(c.flag), `${c.href} should keep ${c.flag}`);
      assert.equal(r.links[0]!.target, undefined, `${c.href} must not be unwrapped`);
    }
  });

  test('S1: click.、t. 这类按主机名认出的跟踪主机不拆包，和发件人主域名不同时文字不符照样标记', () => {
    const html = '<a href="https://click.evil.example/r?u=https://www.paypal.com">www.paypal.com</a>';
    const r = analyzeSecurity(input({ fromAddress: 'news@shop.example', htmlBody: html }));
    assert.equal(r.links[0]?.target, undefined);
    assert.ok(r.links[0]?.flags.includes('mismatch'));
    // 发件人自己的跟踪子域名照常放过
    const own = analyzeSecurity(input({ fromAddress: 'news@evil.example', htmlBody: html }));
    assert.ok(!own.links.some((l) => l.flags.includes('mismatch')));
  });

  test('S1: Google /url、UrlDefense 和协议相对链接 //host/path 均正确检查', () => {
    const gTarget = 'https://paypa1-secure.example/login';
    const gUrl = `https://www.google.com/url?q=${encodeURIComponent(gTarget)}`;
    const rGoogle = analyzeSecurity(input({ htmlBody: `<a href="${gUrl}">Verify</a>` }));
    assert.ok(codes(rGoogle).includes('link_lookalike'));
    assert.equal(rGoogle.links[0]?.href, gUrl);
    assert.equal(rGoogle.links[0]?.target, gTarget);
    assert.equal(rGoogle.links[0]?.host, 'paypa1-secure.example');

    const ppUrl = 'https://urldefense.com/v3/__https://bucket.s3.us-east-1.amazonaws.com/x__;!!abc$';
    const rPp = analyzeSecurity(input({ htmlBody: `<a href="${ppUrl}">Open</a>` }));
    assert.ok(codes(rPp).includes('link_hosted'));
    assert.equal(rPp.links[0]?.target, 'https://bucket.s3.us-east-1.amazonaws.com/x');

    const rProtoRel = analyzeSecurity(input({ htmlBody: '<a href="//paypa1-secure.example/login">Sign in</a>' }));
    assert.ok(codes(rProtoRel).includes('link_lookalike'));
    assert.equal(rProtoRel.links[0]?.href, 'https://paypa1-secure.example/login');
    assert.equal(rProtoRel.links[0]?.target, undefined);
    assert.equal(rProtoRel.links[0]?.host, 'paypa1-secure.example');
  });

  // ---- S3: 线性 htmlText 性能与语义 ----

  test('S3: htmlText 在极端畸形输入（200k < 与 200k <style）下线性完成且保持语义', () => {
    const t0 = performance.now();
    htmlText('<'.repeat(200_000));
    const d1 = performance.now() - t0;
    assert.ok(d1 < 300, `200k < took ${d1.toFixed(1)}ms`);

    const t1 = performance.now();
    htmlText('<style'.repeat(200_000));
    const d2 = performance.now() - t1;
    assert.ok(d2 < 300, `200k <style took ${d2.toFixed(1)}ms`);

    const text = htmlText('<head><title>T</title></head><style>.a{color:red}</style><script>alert(1)</script><p>Hello&nbsp;&amp;&nbsp;World</p>');
    assert.equal(text, 'Hello & World');
  });

  // ---- S6: 官方发件人豁免与 sharepoint.com ----

  test('S6: 官方发件人冒充其他品牌或缺少正向认证时不抑制链接标记；有正向认证且未冒充时才抑制', () => {
    const link = '<a href="https://bit.ly/abc">Click</a>';
    const passAuth = 'Authentication-Results: mx.example.net; spf=pass; dkim=pass; dmarc=pass header.from=paypal.com';

    // 缺少认证头：即使是 paypal.com 也不抑制短链接标记
    const noAuth = analyzeSecurity(input({ fromName: 'PayPal', fromAddress: 'service@paypal.com', htmlBody: link, headers: null }));
    assert.ok(codes(noAuth).includes('link_shortener'));

    // 官方域名但显示名冒充 Apple：不抑制短链接标记
    const spoofOther = analyzeSecurity(input({ fromName: 'Apple Support', fromAddress: 'service@paypal.com', htmlBody: link, headers: passAuth }));
    assert.ok(codes(spoofOther).includes('brand_name'));
    assert.ok(codes(spoofOther).includes('link_shortener'));

    // 正向认证且未冒充其他品牌：抑制弱链接标记
    const legit = analyzeSecurity(input({ fromName: 'PayPal', fromAddress: 'service@paypal.com', htmlBody: link, headers: passAuth }));
    assert.ok(!codes(legit).includes('link_shortener'));
  });

  test('S6: tenant.sharepoint.com 不算 Microsoft 官方发件人，且链接标为 hosted', () => {
    const r = analyzeSecurity(
      input({
        fromName: 'Microsoft SharePoint',
        fromAddress: 'share@contoso.sharepoint.com',
        subject: 'Please sign in to view document',
        htmlBody: '<a href="https://contoso.sharepoint.com/sites/phish/login.aspx">Sign in</a>',
      }),
    );
    assert.ok(codes(r).includes('brand_name'));
    assert.ok(codes(r).includes('link_hosted'));
    assert.ok(!codes(r).includes('link_lookalike'));
    assert.deepEqual(r.links[0]?.flags, ['hosted']);
  });

  // ---- S7: Authentication-Results 折行与多条同 authserv-id 合并 ----

  test('S7: 折行的 Gmail 认证头、同 authserv-id 合并及忽略不同 authserv-id', () => {
    const gmail = [
      'Authentication-Results: mx.google.com;',
      '       dkim=pass header.i=@example.com header.s=s1;',
      '       spf=pass (google.com: domain of a@example.com) smtp.mailfrom=a@example.com;',
      '       dmarc=pass (p=REJECT) header.from=example.com',
    ].join('\r\n');
    assert.deepEqual(parseAuthResults(gmail), { spf: 'pass', dkim: 'pass', dmarc: 'pass', domain: 'example.com' });

    // 顶上先有 arc=none，同 authserv-id 下方有 fail，再下方有伪造 authserv-id 的 pass
    const multi = [
      'Authentication-Results: mx.example.net; arc=none',
      'Authentication-Results: mx.example.net; spf=fail; dkim=fail; dmarc=fail header.from=paypal.com',
      'Authentication-Results: forged.attacker; spf=pass; dkim=pass; dmarc=pass header.from=paypal.com',
    ].join('\r\n');
    assert.deepEqual(parseAuthResults(multi), { spf: 'fail', dkim: 'fail', dmarc: 'fail', domain: 'paypal.com' });

    const r = analyzeSecurity(input({ fromName: 'PayPal', fromAddress: 'service@paypal.com', headers: multi }));
    assert.ok(codes(r).includes('auth_dmarc_fail'));

    // 顶上只有 arc=none，下方不同 authserv-id 里的 pass 必须被忽略
    const onlyOther = [
      'Authentication-Results: mx.example.net; arc=none',
      'Authentication-Results: forged.attacker; spf=pass; dkim=pass; dmarc=pass header.from=paypal.com',
    ].join('\r\n');
    assert.equal(parseAuthResults(onlyOther), null);
  });

  // ---- P1: SHOWN_URL 文件扩展名白名单与仿冒词归一化 ----

  test('P1: 链接文字为常见文件或技术后缀（Next.js、invoice.pdf 等）不误报 link_mismatch', () => {
    for (const label of ['Next.js', 'invoice.pdf', 'README.md', 'report.html', 'archive.zip', 'photo.png', 'main.tsx']) {
      const r = analyzeSecurity(input({ htmlBody: `<a href="https://docs.other.example/file">${label}</a>` }));
      assert.ok(!codes(r).includes('link_mismatch'), `${label} should not trigger link_mismatch`);
    }
    // 明确带协议或 www. 前缀时照常检查
    const explicit = analyzeSecurity(input({ htmlBody: '<a href="https://evil.example/x">https://next.js/docs</a>' }));
    assert.ok(codes(explicit).includes('link_mismatch'));
  });

  test('P1: 品牌仿冒词编译时做同形归一化（office365-login.com → Microsoft）', () => {
    assert.equal(lookalikeBrand('office365-login.com')?.key, 'microsoft');
    const r = analyzeSecurity(input({ htmlBody: '<a href="https://office365-login.com/auth">Sign in</a>' }));
    assert.ok(codes(r).includes('link_lookalike'));
  });
});
