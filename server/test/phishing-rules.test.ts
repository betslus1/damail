/**
 * 钓鱼检测规则包：内置规则包格式正确，管理员覆盖（阈值、信号分数、受信任发件人）生效，
 * 任何一处变化都会改变指纹，旧检测结果因此重算。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { analyzeSecurity, resolveSecurity, securityFacts, type AnalyzeInput } from '../src/lib/phishing.js';
import {
  compileRules,
  DEFAULT_PACK,
  DEFAULT_RULES,
  rulePackSchema,
  securitySettingsSchema,
  SIGNAL_CODES,
} from '../src/lib/phishing-rules.js';

// 冒充 AWS + S3 登录页 + 催促：默认规则下 40 + 35 + 10 = 85，dangerous
const phish: AnalyzeInput = {
  fromName: 'AWS Billing',
  fromAddress: 'billing@unrelated.example',
  replyTo: [],
  subject: 'Payment issue on your AWS account',
  textBody: null,
  htmlBody:
    '<p>Update your payment method within 48 hours or your account will be suspended.</p>' +
    '<a href="https://bucket-1.s3.us-east-1.amazonaws.com/login">Sign in</a>',
  attachments: [],
  headers: null,
  firstContact: false,
};
const rules = (settings: unknown) => compileRules(DEFAULT_PACK, securitySettingsSchema.parse(settings));
const codes = (r: ReturnType<typeof analyzeSecurity>) => r.signals.map((s) => s.code);

describe('钓鱼检测规则包', () => {
  test('内置规则包通过校验，每条信号都有分数', () => {
    assert.ok(rulePackSchema.safeParse(DEFAULT_PACK).success);
    for (const code of SIGNAL_CODES) assert.equal(typeof DEFAULT_PACK.weights[code], 'number', code);
  });

  test('规则包里的坏正则会被拒绝', () => {
    const bad = { ...DEFAULT_PACK, hostedContent: ['(unclosed'] };
    assert.equal(rulePackSchema.safeParse(bad).success, false);
  });

  test('默认规则：托管链接在要求登录付款时按加重分数计', () => {
    const r = analyzeSecurity(phish);
    assert.equal(r.verdict, 'dangerous');
    assert.equal(r.signals.find((s) => s.code === 'link_hosted')?.weight, DEFAULT_PACK.credentialWeights.link_hosted);
  });

  test('信号分数改为 0 即关闭这条信号；覆盖分数后不再套用加重分数', () => {
    const r = analyzeSecurity(phish, rules({ weights: { brand_name: 0, link_hosted: 15 } }));
    assert.ok(!codes(r).includes('brand_name'));
    assert.equal(r.signals.find((s) => s.code === 'link_hosted')?.weight, 15);
    assert.equal(r.verdict, 'safe', '只剩 15 + 10 分，低于可疑线');
  });

  test('自定义阈值', () => {
    const r = analyzeSecurity(phish, rules({ thresholds: { suspicious: 50, dangerous: 90 } }));
    assert.equal(r.verdict, 'suspicious');
  });

  test('阈值必须可疑线低于危险线', () => {
    assert.equal(securitySettingsSchema.safeParse({ thresholds: { suspicious: 60, dangerous: 60 } }).success, false);
  });

  test('受信任的发件人（域名含子域名、完整地址）仅在有正向发件认证时豁免', () => {
    const passHeaders =
      'Authentication-Results: mx.local.test; spf=pass smtp.mailfrom=unrelated.example; dkim=pass header.d=unrelated.example; dmarc=pass header.from=unrelated.example';
    const byDomain = rules({ trustedSenders: ['*.Unrelated.example'] });
    assert.deepEqual(byDomain.trustedSenders, ['unrelated.example']);
    assert.equal(analyzeSecurity({ ...phish, fromAddress: 'billing@mail.unrelated.example', headers: passHeaders }, byDomain).verdict, 'safe');
    // 缺少认证头时不能豁免（防止伪造）
    assert.equal(analyzeSecurity({ ...phish, fromAddress: 'billing@mail.unrelated.example', headers: null }, byDomain).verdict, 'dangerous');
    const byAddress = rules({ trustedSenders: ['billing@unrelated.example'] });
    assert.equal(analyzeSecurity({ ...phish, headers: passHeaders }, byAddress).verdict, 'safe');
    assert.equal(analyzeSecurity({ ...phish, fromAddress: 'other@unrelated.example', headers: passHeaders }, byAddress).verdict, 'dangerous');
  });

  test('受信任的发件人认证失败时照常检测（发件人可能是伪造的）', () => {
    const headers = 'Authentication-Results: mx.local.test; spf=fail smtp.mailfrom=unrelated.example; dkim=none; dmarc=fail header.from=unrelated.example';
    const r = analyzeSecurity({ ...phish, headers }, rules({ trustedSenders: ['unrelated.example'] }));
    assert.equal(r.verdict, 'dangerous');
    assert.ok(codes(r).includes('auth_dmarc_fail'));
  });

  test('非法的受信任发件人被拒绝', () => {
    assert.equal(securitySettingsSchema.safeParse({ trustedSenders: ['not a domain'] }).success, false);
  });

  test('设置变化会改变规则指纹，相同设置指纹相同', () => {
    assert.equal(rules({}).fingerprint, DEFAULT_RULES.fingerprint);
    assert.notEqual(rules({ weights: { urgency: 5 } }).fingerprint, DEFAULT_RULES.fingerprint);
    assert.equal(rules({ trustedSenders: ['b.example', 'a.example'] }).fingerprint, rules({ trustedSenders: ['a.example', 'b.example', 'a.example'] }).fingerprint);
  });

  test('联合检测保留规则危险结果，只有 AI 告警时仅提示可疑', () => {
    const report = analyzeSecurity(phish);
    assert.equal(report.verdict, 'dangerous');
    const aiSafe = { verdict: 'safe' as const, score: 3, reasons: [] };
    const aiBad = { verdict: 'dangerous' as const, score: 90, reasons: ['链接指向 S3'] };

    assert.equal(resolveSecurity(report, aiSafe, 'rules').source, 'rules');
    assert.equal(resolveSecurity(report, null, 'ai').source, 'rules', 'AI 没判断过就退回规则');

    const onlyAi = resolveSecurity(report, aiSafe, 'ai');
    assert.equal(onlyAi.verdict, 'safe');
    assert.deepEqual(onlyAi.signals, []);
    assert.deepEqual(onlyAi.links, report.links, 'S8: ai 模式保留规则标出的可疑链接');

    const hybrid = resolveSecurity(report, aiSafe, 'hybrid');
    assert.equal(hybrid.verdict, 'dangerous', 'AI 判为安全不能把规则的危险调低');
    assert.equal(hybrid.source, 'rules');

    const safeReport = analyzeSecurity({ ...phish, fromName: 'Friend', htmlBody: '<p>hi</p>', subject: 'hi' });
    const raised = resolveSecurity(safeReport, aiBad, 'hybrid');
    assert.equal(raised.verdict, 'suspicious');
    assert.equal(raised.source, 'ai');
    assert.equal(raised.score, 90);
    assert.deepEqual(raised.signals.at(-1), { code: 'ai_reason', weight: 0, params: { reason: '链接指向 S3' } });
    const supported = resolveSecurity({ ...report, verdict: 'suspicious' }, aiBad, 'hybrid');
    assert.equal(supported.verdict, 'dangerous');
    assert.equal(supported.source, 'hybrid');
  });

  test('交给 AI 的事实：拆开跟踪链接后的真实域名与外层跳转域、认证结果；受信任发件人需正向认证才跳过', () => {
    const s3 = 'https://bucket-1.s3.us-east-1.amazonaws.com/login';
    const passHeaders =
      'Authentication-Results: mx.local.test; spf=pass smtp.mailfrom=unrelated.example; dkim=pass header.d=unrelated.example; dmarc=pass header.from=unrelated.example';
    const facts = securityFacts({
      ...phish,
      htmlBody: `<a href="https://abc.r.us-east-1.awstrack.me/L0/${s3.replace(/\//g, '%2F')}/1/x">Sign in</a>`,
      headers: passHeaders,
      firstContact: true,
    });
    assert.ok(facts);
    assert.match(facts, /"Sign in" → bucket-1\.s3\.us-east-1\.amazonaws\.com/);
    assert.match(facts, /abc\.r\.us-east-1\.awstrack\.me/);
    assert.match(facts, /dmarc=pass/);
    assert.match(facts, /第一次来信/);
    const opaque = securityFacts({ ...phish, htmlBody: '<a href="https://mandrillapp.com/track/click/123/abc">Manage subscription</a>' });
    assert.match(opaque ?? '', /mandrillapp\.com（邮件平台域名，最终目标未核实）/);
    const trusted = rules({ trustedSenders: ['unrelated.example'] });
    assert.equal(securityFacts({ ...phish, headers: passHeaders }, trusted), null);
    assert.notEqual(securityFacts({ ...phish, headers: null }, trusted), null, '无认证头时受信任名单不生效');
  });

  test('切换检测方式不改变规则指纹（规则结果不用重算）', () => {
    assert.equal(rules({ mode: 'ai' }).fingerprint, DEFAULT_RULES.fingerprint);
    assert.equal(rules({ mode: 'hybrid' }).mode, 'hybrid');
  });

  test('自定义品牌：显示名命中、官方子域名放行、仿冒链接命中', () => {
    const custom = rules({
      customBrands: [
        {
          key: 'custom-cmb',
          label: '招商银行',
          names: ['招商银行', 'CMB'],
          domains: ['https://*.CMBChina.com/login'],
          tokens: ['cmbchina'],
        },
      ],
    });
    const base: AnalyzeInput = {
      fromName: '招商银行信用卡中心',
      fromAddress: 'notice@evil.example',
      replyTo: [],
      subject: '账单通知',
      textBody: null,
      htmlBody: '<p>你好</p>',
      attachments: [],
      headers: null,
      firstContact: false,
    };

    const spoof = analyzeSecurity(base, custom);
    assert.ok(codes(spoof).includes('brand_name'));
    assert.equal(spoof.signals.find((s) => s.code === 'brand_name')?.params?.brand, '招商银行');

    const official = analyzeSecurity({ ...base, fromAddress: 'notice@mail.cmbchina.com' }, custom);
    assert.ok(!codes(official).includes('brand_name'));
    assert.equal(official.verdict, 'safe');

    const lookalikeLink = analyzeSecurity(
      {
        ...base,
        fromName: 'Notice',
        htmlBody: '<a href="https://cmbchina-secure.example/login">Verify</a>',
      },
      custom,
    );
    assert.ok(codes(lookalikeLink).includes('link_lookalike'));
    assert.equal(lookalikeLink.signals.find((s) => s.code === 'link_lookalike')?.params?.brand, '招商银行');
  });

  test('自定义品牌关键词边界与正则特殊字符：CMB 不误命中 CMBX，含元字符按字面匹配不抛错', () => {
    const custom = rules({
      customBrands: [
        { key: 'custom-cmb', label: '招商银行', names: ['CMB'], domains: ['cmbchina.com'], tokens: [] },
        { key: 'custom-cpp', label: 'C++ Bank', names: ['C++ Bank (HK)'], domains: ['cppbank.example'], tokens: [] },
      ],
    });
    const base: AnalyzeInput = {
      fromName: 'CMBX Support',
      fromAddress: 'notice@evil.example',
      replyTo: [],
      subject: 'Hello',
      textBody: 'Hi',
      htmlBody: null,
      attachments: [],
      headers: null,
      firstContact: false,
    };

    assert.ok(!codes(analyzeSecurity(base, custom)).includes('brand_name'), 'CMB 不应命中 CMBX');
    assert.ok(codes(analyzeSecurity({ ...base, fromName: 'CMB Credit' }, custom)).includes('brand_name'));
    assert.ok(codes(analyzeSecurity({ ...base, fromName: 'C++ Bank (HK) Alert' }, custom)).includes('brand_name'));
  });

  test('停用内置品牌与补充内置品牌官方域名', () => {
    const paypalMail: AnalyzeInput = {
      fromName: 'PayPal Support',
      fromAddress: 'notice@evil.example',
      replyTo: [],
      subject: 'Notice',
      textBody: 'Hi',
      htmlBody: null,
      attachments: [],
      headers: null,
      firstContact: false,
    };
    assert.ok(codes(analyzeSecurity(paypalMail)).includes('brand_name'));

    const disabled = rules({ disabledBrands: ['paypal', 'unknown-removed-brand'] });
    assert.ok(!codes(analyzeSecurity(paypalMail, disabled)).includes('brand_name'));

    const extended = rules({ brandDomains: { paypal: ['https://*.paypal-example.com/path'] } });
    assert.ok(!codes(analyzeSecurity({ ...paypalMail, fromAddress: 'notice@mail.paypal-example.com' }, extended)).includes('brand_name'));
  });

  test('自定义品牌变化会改变规则指纹', () => {
    const withCustom = rules({
      customBrands: [{ key: 'custom-1', label: 'Acme', names: ['Acme'], domains: ['acme.example'], tokens: [] }],
    });
    assert.notEqual(withCustom.fingerprint, DEFAULT_RULES.fingerprint);
  });

  test('自定义品牌 schema 校验拒绝非法域名、重复 key、重复名称和非法 key 格式', () => {
    const baseBrand = { key: 'custom-a', label: 'Acme', names: ['Acme'], domains: ['acme.example'], tokens: [] };

    assert.equal(securitySettingsSchema.safeParse({ customBrands: [{ ...baseBrand, domains: ['not a domain'] }] }).success, false);
    assert.equal(
      securitySettingsSchema.safeParse({
        customBrands: [baseBrand, { ...baseBrand, label: 'Other' }],
      }).success,
      false,
    );
    assert.equal(
      securitySettingsSchema.safeParse({
        customBrands: [baseBrand, { ...baseBrand, key: 'custom-b', label: 'acme' }],
      }).success,
      false,
    );
    assert.equal(securitySettingsSchema.safeParse({ customBrands: [{ ...baseBrand, key: 'bad-key' }] }).success, false);
    assert.equal(securitySettingsSchema.safeParse({ brandDomains: { paypal: ['not a domain'] } }).success, false);
    // S6: 禁止填写单段顶级域名（如 com）
    assert.equal(securitySettingsSchema.safeParse({ customBrands: [{ ...baseBrand, domains: ['com'] }] }).success, false);
    assert.equal(securitySettingsSchema.safeParse({ brandDomains: { paypal: ['com'] } }).success, false);
  });

  test('P1: 自定义品牌含数字/易混淆字符的仿冒词在编译时归一化', () => {
    const custom = rules({
      customBrands: [{ key: 'custom-bank', label: 'Bank365', names: ['Bank365'], domains: ['bank365.example'], tokens: ['bank365'] }],
    });
    const r = analyzeSecurity(
      { ...phish, fromName: 'Notice', htmlBody: '<a href="https://bank365-verify.example/login">Verify</a>' },
      custom,
    );
    assert.ok(codes(r).includes('link_lookalike'));
  });
});
