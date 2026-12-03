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
    const sec = { verdict: 'dangerous' as const, score: 85, signals: [], links: [], auth: null, source: 'rules' as const };
    const hit = checkLinkClick('https://example.org/help', 'Help', sec);
    assert.ok(hit);
    assert.equal(hit.href, 'https://example.org/help');
    assert.equal(hit.host, 'example.org');
    assert.equal(hit.mainDomain, 'example.org');
    assert.equal(hit.target, undefined);
    assert.equal(hit.isDangerousMail, true);
    assert.equal(checkLinkClick('mailto:test@example.org', 'Mail', sec), null);
  });

  test('客户端不再自行计算 mismatch，也不拆包任意查询参数中的网址', () => {
    const safe = { verdict: 'safe' as const, score: 0, signals: [], links: [], auth: null, source: 'rules' as const };
    assert.equal(checkLinkClick('https://docs.example.org/page', 'Docs', safe), null);
    // 即使文字像域名（例如 Next.js 或外部网址），服务端未标记时也不误拦
    assert.equal(checkLinkClick('https://newsletter.example.org/click', 'Next.js', safe), null);
    assert.equal(checkLinkClick('https://evil.example/login', 'https://www.paypal.com/signin', safe), null);

    // 攻击者附加 ?x=https://www.paypal.com 不会改变 href/host/mainDomain，也不会拆包去匹配 paypal.com
    const spoofHref = 'https://evil.example/login?x=https://www.paypal.com';
    const dangerous = { verdict: 'dangerous' as const, score: 90, signals: [], links: [], auth: null, source: 'rules' as const };
    const hit = checkLinkClick(spoofHref, 'Sign in', dangerous);
    assert.ok(hit);
    assert.equal(hit.href, spoofHref);
    assert.equal(hit.host, 'evil.example');
    assert.equal(hit.mainDomain, 'evil.example');
    assert.equal(hit.target, undefined);

    const onlyPaypalFlagged = {
      verdict: 'suspicious' as const,
      score: 40,
      signals: [],
      links: [{ href: 'https://www.paypal.com/', host: 'www.paypal.com', text: 'PayPal', flags: ['hosted' as const] }],
      auth: null,
      source: 'rules' as const,
    };
    assert.equal(checkLinkClick(spoofHref, 'PayPal', onlyPaypalFlagged), null);
  });

  test('按原始 href 匹配服务端标记并保留原始 href 与服务端 target', () => {
    const inner = 'https://bucket.s3.us-east-1.amazonaws.com/login';
    const wrapped = `https://nam01.safelinks.protection.outlook.com/?url=${encodeURIComponent(inner)}`;
    const hit = checkLinkClick(wrapped, 'https://www.paypal.com/signin', {
      verdict: 'suspicious',
      score: 35,
      signals: [],
      links: [
        {
          href: wrapped,
          target: inner,
          host: 'bucket.s3.us-east-1.amazonaws.com',
          text: 'https://www.paypal.com/signin',
          flags: ['hosted', 'mismatch'],
        },
      ],
      auth: null,
      source: 'rules',
    });
    assert.ok(hit);
    assert.equal(hit.href, wrapped);
    assert.equal(hit.target, inner);
    assert.equal(hit.host, 'bucket.s3.us-east-1.amazonaws.com');
    assert.equal(hit.mainDomain, 'amazonaws.com');
    assert.equal(hit.shownHost, 'www.paypal.com');
    assert.deepEqual(hit.flags, ['hosted', 'mismatch']);
  });

  test('协议相对链接 // 补全为 https: 后匹配服务端记录', () => {
    const resolved = 'https://bucket.s3.us-east-1.amazonaws.com/login';
    const hit = checkLinkClick('//bucket.s3.us-east-1.amazonaws.com/login', 'Sign in', {
      verdict: 'suspicious',
      score: 35,
      signals: [],
      links: [{ href: resolved, host: 'bucket.s3.us-east-1.amazonaws.com', text: 'Sign in', flags: ['hosted'] }],
      auth: null,
      source: 'rules',
    });
    assert.ok(hit);
    assert.equal(hit.href, resolved);
    assert.equal(hit.host, 'bucket.s3.us-east-1.amazonaws.com');
    assert.deepEqual(hit.flags, ['hosted']);
  });

  test('超长链接按前 1000 字符匹配服务端记录但返回完整原始 href', () => {
    const longHref = `https://evil.example/path?p=${'a'.repeat(1200)}`;
    const hit = checkLinkClick(longHref, 'Click', {
      verdict: 'suspicious',
      score: 35,
      signals: [],
      links: [{ href: longHref.slice(0, 1000), host: 'evil.example', text: 'Click', flags: ['lookalike'] }],
      auth: null,
      source: 'rules',
    });
    assert.ok(hit);
    assert.equal(hit.href, longHref);
    assert.deepEqual(hit.flags, ['lookalike']);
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
});
