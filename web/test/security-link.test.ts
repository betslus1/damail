/**
 * 前端链接拦截判断和主域名高亮拆分（web/src/lib/securityLink.ts）
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { baseDomain, checkLinkClick, splitUrlHighlight } from '../src/lib/securityLink.ts';

describe('securityLink', () => {
  test('baseDomain 正确保留二级公共后缀', () => {
    assert.equal(baseDomain('mail.example.com.au'), 'example.com.au');
    assert.equal(baseDomain('aws.amazon.com'), 'amazon.com');
    assert.equal(baseDomain('192.0.2.1'), '192.0.2.1');
  });

  test('dangerous 邮件里的任意 http(s) 链接都拦截，非 http 链接不拦截', () => {
    const sec = { verdict: 'dangerous' as const, score: 85, signals: [], links: [], auth: null };
    const hit = checkLinkClick('https://example.org/help', 'Help', sec);
    assert.ok(hit);
    assert.equal(hit.isDangerousMail, true);
    assert.equal(checkLinkClick('mailto:test@example.org', 'Mail', sec), null);
  });

  test('safe 邮件里普通链接放行，带服务端风险标记或文字与目标域名不符的链接拦截', () => {
    const safe = { verdict: 'safe' as const, score: 0, signals: [], links: [], auth: null };
    assert.equal(checkLinkClick('https://docs.example.org/page', 'Docs', safe), null);
    assert.equal(checkLinkClick('https://sub.example.org/page', 'www.example.org', safe), null);

    const mismatch = checkLinkClick('https://evil.example/login', 'https://www.paypal.com/signin', safe);
    assert.ok(mismatch);
    assert.deepEqual(mismatch.flags, ['mismatch']);
    assert.equal(mismatch.shownHost, 'www.paypal.com');

    const flagged = checkLinkClick('https://bucket.s3.us-east-1.amazonaws.com/login', 'Sign in', {
      verdict: 'suspicious',
      score: 35,
      signals: [],
      links: [{ href: 'https://bucket.s3.us-east-1.amazonaws.com/login', host: 'bucket.s3.us-east-1.amazonaws.com', text: 'Sign in', flags: ['hosted'] }],
      auth: null,
    });
    assert.ok(flagged);
    assert.deepEqual(flagged.flags, ['hosted']);
  });

  test('Outlook SafeLinks 拆出真实地址并命中服务端标记', () => {
    const inner = 'https://bucket.s3.us-east-1.amazonaws.com/login';
    const wrapped = `https://nam01.safelinks.protection.outlook.com/?url=${encodeURIComponent(inner)}`;
    const hit = checkLinkClick(wrapped, 'Sign in', {
      verdict: 'suspicious',
      score: 35,
      signals: [],
      links: [{ href: inner, host: 'bucket.s3.us-east-1.amazonaws.com', text: 'Sign in', flags: ['hosted'] }],
      auth: null,
    });
    assert.ok(hit);
    assert.equal(hit.href, inner);
    assert.deepEqual(hit.flags, ['hosted']);
  });

  test('splitUrlHighlight 高亮主域名且不被 @ userinfo 误导', () => {
    assert.deepEqual(splitUrlHighlight('https://aws.amazon.com.evil.example/login?a=1'), {
      before: 'https://',
      sub: 'aws.amazon.com.',
      main: 'evil.example',
      after: '/login?a=1',
    });
    assert.deepEqual(splitUrlHighlight('https://evil.example@evil.example/login'), {
      before: 'https://evil.example@',
      sub: '',
      main: 'evil.example',
      after: '/login',
    });
  });
  test('点击跟踪链接里编码的目标地址能拆出来并命中服务端标记', () => {
    const target = 'https://us-east-1-0a1b2c3d4e5f.s3.us-east-1.amazonaws.com/7f3e9c1d2b4a';
    const tracked = `https://abc123.r.us-east-1.awstrack.me/L0/${target.replace(/\//g, '%2F')}/1/0100-abcd/sig=473`;
    const security = {
      verdict: 'suspicious' as const,
      score: 40,
      signals: [],
      links: [{ href: target, host: 'us-east-1-0a1b2c3d4e5f.s3.us-east-1.amazonaws.com', text: target, flags: ['hosted' as const] }],
      auth: null,
    };
    const info = checkLinkClick(tracked, target, security);
    assert.ok(info);
    assert.equal(info.href, target);
    assert.deepEqual(info.flags, ['hosted']);
  });
});
