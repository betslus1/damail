/**
 * 向本地 GreenMail 投递几封钓鱼检测样本（域名都是虚构的）：
 * 冒充 AWS 账单（S3 链接藏在 SES 点击跟踪链接里 + 48 小时催促，和真实攻击的结构一样）、仿冒 PayPal（链接文字与实际地址不符）、一封正常的来信作对照。
 * 用法：pnpm --filter server exec tsx scripts/seed-phishing.ts [收件人，默认 alice@local.test]
 */
import nodemailer from 'nodemailer';

const to = process.argv[2] ?? 'alice@local.test';
const transport = nodemailer.createTransport({ host: '127.0.0.1', port: 3025, secure: false, tls: { rejectUnauthorized: false } });
const stamp = Date.now();
const s3 = 'https://us-east-1-0a1b2c3d4e5f.s3.us-east-1.amazonaws.com/7f3e9c1d2b4a';
const tracked = `https://abc123.r.us-east-1.awstrack.me/L0/${s3.replace(/\//g, '%2F')}/1/0100-abcd/sig=473`;

const card = (inner: string) =>
  `<div style="background:#f4f4f4;padding:24px"><div style="background:#fff;border-radius:8px;padding:32px;max-width:560px;margin:auto;font-family:Arial,sans-serif;color:#222">${inner}</div></div>`;

const mails: nodemailer.SendMailOptions[] = [
  {
    from: '"AWS Billing" <billing@unrelated-au.example>',
    subject: 'Payment issue on your AWS account',
    html: card(`
      <h2>Payment issue on your AWS account</h2>
      <p>Hello,</p>
      <p>We could not process the payment for your AWS account. If we are unable to charge your payment method within <b>48 hours</b>, your account will be suspended and your resources stopped.</p>
      <p><b>Account status: payment required</b></p>
      <p>To update your payment method and avoid suspension, sign in to your AWS account:<br>
      <a href="${tracked}">${s3}</a></p>
      <p>Thank you,<br>Amazon Web Services<br>Billing Department</p>`),
    headers: { 'Authentication-Results': 'mx.local.test; spf=pass smtp.mailfrom=unrelated-au.example; dkim=pass header.d=unrelated-au.example; dmarc=pass header.from=unrelated-au.example' },
    messageId: `<aws-${stamp}@unrelated-au.example>`,
  },
  {
    from: '"PayPal Service" <service@paypa1-secure.example>',
    replyTo: 'paypal.help.desk@gmail.com',
    subject: '您的 PayPal 账户已被暂停',
    html: card(`
      <h2>账户安全提醒</h2>
      <p>我们检测到您的账户存在异常登录，您的账户已被暂停。请在 24 小时内验证您的身份：</p>
      <p><a href="https://paypa1-secure.example/verify?id=93812">https://www.paypal.com/signin</a></p>
      <p>PayPal 安全团队</p>`),
    headers: { 'Authentication-Results': 'mx.local.test; spf=softfail smtp.mailfrom=paypa1-secure.example; dkim=none; dmarc=fail header.from=paypa1-secure.example' },
    messageId: `<pp-${stamp}@paypa1-secure.example>`,
  },
  {
    from: '"Bob" <bob@local.test>',
    subject: '周五的会议纪要',
    html: '<p>Alice 你好，</p><p>周五会议纪要放在 <a href="https://docs.shop.example/notes/1024">docs.shop.example</a> 了，有问题再找我。</p><p>Bob</p>',
    messageId: `<notes-${stamp}@local.test>`,
  },
];

for (const mail of mails) {
  const info = await transport.sendMail({ to, ...mail });
  console.log('sent', info.messageId, mail.subject);
}
