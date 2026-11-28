/**
 * 钓鱼检测用的品牌目录：常被冒充的品牌，以及它们真正用来发信、放网页的域名。
 *
 * - name：显示名或主题里出现这些词，就认为邮件自称来自这个品牌（按单词匹配，不区分大小写）
 * - domains：品牌自己的域名，发件域名或链接域名等于它或是它的子域名才算官方
 * - tokens：用来发现仿冒域名（paypa1.com、amazon-billing.com），只写不容易和普通单词混淆的
 *
 * 注意：amazonaws.com、googleapis.com、windows.net 这些虽然属于大厂，但上面放的是任何人都能上传的内容，
 * 不能当成品牌官方域名，见 HOSTED_CONTENT。
 */
export type Brand = { key: string; label: string; name: RegExp; domains: string[]; tokens: string[] };

export const BRANDS: Brand[] = [
  {
    key: 'aws',
    label: 'AWS',
    name: /\bAWS\b|\bAmazon Web Services\b/i,
    // .aws 是 Amazon 自己的顶级域名（signin.aws），AWS 通知现在也从 aws.com 发出
    domains: ['amazon.com', 'amazon.cn', 'amazonaws.cn', 'aws.com', 'aws'],
    tokens: [],
  },
  {
    key: 'amazon',
    label: 'Amazon',
    name: /\bAmazon\b|亚马逊/i,
    domains: ['amazon.com', 'aws.com', 'aws', 'amazon.co.uk', 'amazon.de', 'amazon.co.jp', 'amazon.cn', 'amazon.fr', 'amazon.it', 'amazon.es', 'amazon.ca', 'amazon.com.au', 'amazon.in', 'amazon.sg', 'amazon.nl', 'amazon.com.mx', 'amazon.com.br', 'amazonpay.com', 'primevideo.com', 'audible.com', 'kindle.com'],
    tokens: ['amazon'],
  },
  {
    key: 'apple',
    label: 'Apple',
    name: /\bApple\b|\biCloud\b|\bApple ID\b|\bApp Store\b|\biTunes\b|苹果/i,
    domains: ['apple.com', 'icloud.com', 'me.com', 'mac.com', 'apple.com.cn', 'icloud.com.cn', 'itunes.com'],
    tokens: ['apple', 'icloud', 'itunes'],
  },
  {
    key: 'microsoft',
    label: 'Microsoft',
    name: /\bMicrosoft\b|\bOffice ?365\b|\bMicrosoft ?365\b|\bOutlook\b|\bOneDrive\b|\bSharePoint\b|\bHotmail\b|微软/i,
    domains: ['microsoft.com', 'microsoftonline.com', 'office.com', 'office365.com', 'outlook.com', 'live.com', 'hotmail.com', 'onedrive.com', 'sharepoint.com', 'microsoft365.com', 'azure.com', 'msn.com', 'skype.com', 'xbox.com'],
    tokens: ['microsoft', 'office365', 'onedrive', 'sharepoint', 'hotmail'],
  },
  {
    key: 'google',
    label: 'Google',
    name: /\bGoogle\b|\bGmail\b|\bGoogle Workspace\b|谷歌/i,
    domains: ['google.com', 'gmail.com', 'googlemail.com', 'youtube.com', 'accounts.google.com', 'google.cn', 'googleplay.com'],
    tokens: ['google', 'gmail'],
  },
  {
    key: 'paypal',
    label: 'PayPal',
    name: /\bPayPal\b|贝宝/i,
    domains: ['paypal.com', 'paypal.co.uk', 'paypal.de', 'paypal.fr', 'paypal.it', 'paypal.es', 'paypal.com.au', 'paypal.ca', 'paypal.cn', 'paypal-communication.com', 'xoom.com'],
    tokens: ['paypal'],
  },
  {
    key: 'netflix',
    label: 'Netflix',
    name: /\bNetflix\b/i,
    domains: ['netflix.com', 'mailer.netflix.com'],
    tokens: ['netflix'],
  },
  {
    key: 'meta',
    label: 'Meta',
    name: /\bFacebook\b|\bInstagram\b|\bWhatsApp\b|\bMeta for Business\b/i,
    domains: ['facebook.com', 'facebookmail.com', 'meta.com', 'instagram.com', 'mail.instagram.com', 'whatsapp.com', 'fb.com'],
    tokens: ['facebook', 'instagram', 'whatsapp'],
  },
  {
    key: 'linkedin',
    label: 'LinkedIn',
    name: /\bLinkedIn\b|领英/i,
    domains: ['linkedin.com', 'linkedin.cn'],
    tokens: ['linkedin'],
  },
  {
    key: 'github',
    label: 'GitHub',
    name: /\bGitHub\b/i,
    domains: ['github.com'],
    tokens: ['github'],
  },
  {
    key: 'dropbox',
    label: 'Dropbox',
    name: /\bDropbox\b/i,
    domains: ['dropbox.com', 'dropboxmail.com'],
    tokens: ['dropbox'],
  },
  {
    key: 'docusign',
    label: 'DocuSign',
    name: /\bDocuSign\b/i,
    domains: ['docusign.com', 'docusign.net'],
    tokens: ['docusign'],
  },
  {
    key: 'adobe',
    label: 'Adobe',
    name: /\bAdobe\b/i,
    domains: ['adobe.com', 'adobesign.com', 'mail.adobe.com'],
    tokens: [],
  },
  {
    key: 'stripe',
    label: 'Stripe',
    name: /\bStripe\b/i,
    domains: ['stripe.com'],
    tokens: [],
  },
  {
    key: 'coinbase',
    label: 'Coinbase',
    name: /\bCoinbase\b/i,
    domains: ['coinbase.com'],
    tokens: ['coinbase'],
  },
  {
    key: 'binance',
    label: 'Binance',
    name: /\bBinance\b|币安/i,
    domains: ['binance.com', 'mailer.binance.com', 'binance.info'],
    tokens: ['binance'],
  },
  {
    key: 'cloudflare',
    label: 'Cloudflare',
    name: /\bCloudflare\b/i,
    domains: ['cloudflare.com', 'notify.cloudflare.com'],
    tokens: ['cloudflare'],
  },
  {
    key: 'dhl',
    label: 'DHL',
    name: /\bDHL\b/i,
    domains: ['dhl.com', 'dhl.de', 'dhl.co.uk', 'dhl.cn', 'dpdhl.com'],
    tokens: [],
  },
  {
    key: 'fedex',
    label: 'FedEx',
    name: /\bFedEx\b/i,
    domains: ['fedex.com'],
    tokens: ['fedex'],
  },
  {
    key: 'ups',
    label: 'UPS',
    name: /\bUPS\b(?= *(?:Delivery|Shipping|My Choice|Notification|Billing|Customer|快递))/i,
    domains: ['ups.com'],
    tokens: [],
  },
  {
    key: 'alipay',
    label: '支付宝',
    name: /支付宝|\bAlipay\b/i,
    domains: ['alipay.com', 'alipay.cn', 'mail.alipay.com', 'antgroup.com'],
    tokens: ['alipay'],
  },
  {
    key: 'alibaba',
    label: '阿里巴巴',
    name: /阿里云|淘宝|天猫|\bAlibaba Cloud\b|\bAliyun\b|\bTaobao\b|\bTmall\b/i,
    domains: ['aliyun.com', 'alibabacloud.com', 'alibaba.com', 'taobao.com', 'tmall.com', 'alibaba-inc.com', 'service.alibaba.com'],
    tokens: ['aliyun', 'taobao', 'alibaba'],
  },
  {
    key: 'tencent',
    label: '腾讯',
    name: /腾讯|微信支付|\bWeChat\b|\bTencent\b|QQ ?邮箱/i,
    domains: ['tencent.com', 'qq.com', 'wechat.com', 'weixin.qq.com', 'tenpay.com', 'mail.qq.com', 'cloud.tencent.com'],
    tokens: ['tencent', 'wechat'],
  },
  {
    key: 'jd',
    label: '京东',
    name: /京东/,
    domains: ['jd.com', 'jd.hk', 'jdpay.com'],
    tokens: [],
  },
];

/**
 * 任何人都能上传内容的托管域名：链接指向这里，只能说明内容放在这家云上，不能说明是品牌官方发布的。
 * 钓鱼邮件常把登录页放在这些地方（S3 存储桶、Azure Blob、Firebase、Cloudflare Pages……），借大厂域名骗过检查。
 */
export const HOSTED_CONTENT: RegExp[] = [
  /(^|\.)s3[.-]([a-z0-9-]+\.)*amazonaws\.com$/,
  /^s3\.amazonaws\.com$/,
  /\.s3-website[.-][a-z0-9-]+\.amazonaws\.com$/,
  /(^|\.)cloudfront\.net$/,
  /(^|\.)amplifyapp\.com$/,
  /(^|\.)(blob|web|file)\.core\.windows\.net$/,
  /(^|\.)azurewebsites\.net$/,
  /(^|\.)azurestaticapps\.net$/,
  /(^|\.)azureedge\.net$/,
  /^storage\.googleapis\.com$/,
  /^storage\.cloud\.google\.com$/,
  /^firebasestorage\.googleapis\.com$/,
  /(^|\.)firebaseapp\.com$/,
  /(^|\.)web\.app$/,
  /(^|\.)appspot\.com$/,
  /^sites\.google\.com$/,
  /^forms\.gle$/,
  /(^|\.)pages\.dev$/,
  /(^|\.)workers\.dev$/,
  /(^|\.)r2\.dev$/,
  /(^|\.)trycloudflare\.com$/,
  /(^|\.)github\.io$/,
  /(^|\.)gitlab\.io$/,
  /^raw\.githubusercontent\.com$/,
  /(^|\.)netlify\.app$/,
  /(^|\.)vercel\.app$/,
  /(^|\.)herokuapp\.com$/,
  /(^|\.)glitch\.me$/,
  /(^|\.)replit\.(app|dev)$/,
  /(^|\.)repl\.co$/,
  /(^|\.)ngrok(-free)?\.(io|app|dev)$/,
  /(^|\.)ipfs\.io$/,
  /(^|\.)dweb\.link$/,
  /(^|\.)(wixsite|weebly|webflow|000webhostapp|blogspot|notion|framer)\.(com|io|site|app)$/,
  /(^|\.)square\.site$/,
  /(^|\.)myqcloud\.com$/,
  /(^|\.)aliyuncs\.com$/,
];

/** 短链接：看不到真正的目的地 */
export const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly', 'cutt.ly', 'shorturl.at', 'rb.gy', 't.ly',
  's.id', 'tiny.cc', 'bit.do', 'v.gd', 'dwz.cn', 'suo.im', 'url.cn', 'shorturl.ac', 'qr.co', 'tiny.one', 'urlz.fr',
]);

/** 免费邮箱：Reply-To 被换成免费邮箱，常见于冒充公司的诈骗 */
export const FREEMAIL = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'yahoo.co.jp', 'aol.com', 'icloud.com',
  'me.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.de', 'mail.com', 'yandex.com', 'yandex.ru', 'mail.ru', 'zoho.com',
  'qq.com', '163.com', '126.com', 'yeah.net', 'sina.com', 'sohu.com', 'foxmail.com', 'aliyun.com', '139.com',
]);
