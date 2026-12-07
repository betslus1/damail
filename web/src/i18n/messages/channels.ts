type Field = { label: string; placeholder?: string; extra?: string };
type TypeText = { label: string; desc: string; steps: string[]; fields: Record<string, Field> };
type Types = Record<'bark' | 'wecom' | 'dingtalk' | 'feishu' | 'telegram' | 'webhook', TypeText>;

// 步骤里 **文字** 加粗、`文字` 显示为代码
const zhTypes: Types = {
  bark: {
    label: 'Bark',
    desc: 'iPhone 系统推送',
    steps: ['在 iPhone 上安装 Bark App', '首页复制推送地址，形如 https://api.day.app/XXXX/', '把其中的 XXXX 填到下面的 Key'],
    fields: {
      key: { label: 'Key', placeholder: '推送地址里 api.day.app/ 后面那段' },
      server: { label: '服务器', placeholder: 'https://api.day.app', extra: '自建 Bark 服务时才需要修改' },
    },
  },
  wecom: {
    label: '企业微信',
    desc: '推送到企业微信群',
    steps: ['打开要接收通知的群聊，点右上角「…」', '选择「消息推送」（或「群机器人」）→ 添加机器人', '复制机器人的 Webhook 地址'],
    fields: { webhook: { label: 'Webhook 地址', placeholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…' } },
  },
  dingtalk: {
    label: '钉钉',
    desc: '推送到钉钉群',
    steps: [
      '群设置 → 机器人 → 添加机器人 → 自定义（通过 Webhook 接入）',
      '安全设置二选一：**自定义关键词**填 DaMail，或者选**加签**并复制 SEC 开头的密钥',
      '完成后复制 Webhook 地址',
    ],
    fields: {
      webhook: { label: 'Webhook 地址', placeholder: 'https://oapi.dingtalk.com/robot/send?access_token=…' },
      secret: { label: '加签密钥', placeholder: 'SEC…', extra: '安全设置用的是「自定义关键词」时留空' },
    },
  },
  feishu: {
    label: '飞书',
    desc: '推送到飞书群',
    steps: ['群设置 → 群机器人 → 添加机器人 → 自定义机器人', '复制 Webhook 地址', '如果开启了「签名校验」，同时复制密钥'],
    fields: {
      webhook: { label: 'Webhook 地址', placeholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/…' },
      secret: { label: '签名密钥', extra: '没开启签名校验时留空' },
    },
  },
  telegram: {
    label: 'Telegram',
    desc: 'Telegram 机器人推送',
    steps: ['找 @BotFather 发送 /newbot 创建机器人，复制 Token', '给你的机器人发一条消息', '打开 api.telegram.org/bot<Token>/getUpdates，找到 chat.id'],
    fields: {
      botToken: { label: 'Bot Token', placeholder: '123456:ABC-DEF…' },
      chatId: { label: 'Chat ID', placeholder: '个人是数字，群组以 - 开头' },
      apiBase: { label: 'API 地址', placeholder: 'https://api.telegram.org', extra: '服务器无法直连 Telegram 时可以填反向代理' },
    },
  },
  webhook: {
    label: 'Webhook',
    desc: '推送到你自己的服务',
    steps: [
      '请求体：`{ event, title, body, url, data, timestamp }`',
      '请求头 `x-damail-event` 是事件名',
      '填了密钥时带 `x-damail-signature: sha256=HMAC(密钥, 原始请求体)`',
    ],
    fields: {
      url: { label: 'URL', placeholder: 'https://example.com/hooks/damail' },
      secret: { label: '签名密钥', extra: '用来校验请求来自 DaMail，可以留空' },
    },
  },
};

const enTypes: Types = {
  bark: {
    label: 'Bark',
    desc: 'iPhone push notifications',
    steps: [
      'Install the Bark app on your iPhone',
      'Copy the push URL from its home screen, like https://api.day.app/XXXX/',
      'Enter the XXXX part as the Key below',
    ],
    fields: {
      key: { label: 'Key', placeholder: 'The part after api.day.app/ in the push URL' },
      server: { label: 'Server', placeholder: 'https://api.day.app', extra: 'Only change this for a self-hosted Bark server' },
    },
  },
  wecom: {
    label: 'WeCom',
    desc: 'Post to a WeCom group',
    steps: ['Open the group chat and tap "…" in the top right', 'Choose "Message push" (or "Group robot") → Add robot', "Copy the robot's webhook URL"],
    fields: { webhook: { label: 'Webhook URL', placeholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…' } },
  },
  dingtalk: {
    label: 'DingTalk',
    desc: 'Post to a DingTalk group',
    steps: [
      'Group settings → Robots → Add robot → Custom (via webhook)',
      'Pick one security option: **Custom keywords** with DaMail, or **Signature** and copy the secret starting with SEC',
      'Copy the webhook URL when done',
    ],
    fields: {
      webhook: { label: 'Webhook URL', placeholder: 'https://oapi.dingtalk.com/robot/send?access_token=…' },
      secret: { label: 'Signing secret', placeholder: 'SEC…', extra: 'Leave blank if you chose "Custom keywords"' },
    },
  },
  feishu: {
    label: 'Feishu / Lark',
    desc: 'Post to a Feishu group',
    steps: ['Group settings → Bots → Add bot → Custom bot', 'Copy the webhook URL', 'If "Signature verification" is on, copy the secret too'],
    fields: {
      webhook: { label: 'Webhook URL', placeholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/…' },
      secret: { label: 'Signing secret', extra: 'Leave blank if signature verification is off' },
    },
  },
  telegram: {
    label: 'Telegram',
    desc: 'Telegram bot messages',
    steps: [
      'Message @BotFather with /newbot to create a bot and copy the token',
      'Send your bot a message',
      'Open api.telegram.org/bot<Token>/getUpdates and find chat.id',
    ],
    fields: {
      botToken: { label: 'Bot token', placeholder: '123456:ABC-DEF…' },
      chatId: { label: 'Chat ID', placeholder: 'A number for people; groups start with -' },
      apiBase: { label: 'API base URL', placeholder: 'https://api.telegram.org', extra: "Use a reverse proxy if the server can't reach Telegram directly" },
    },
  },
  webhook: {
    label: 'Webhook',
    desc: 'Post to your own service',
    steps: [
      'Request body: `{ event, title, body, url, data, timestamp }`',
      'The `x-damail-event` header carries the event name',
      'With a secret set, requests include `x-damail-signature: sha256=HMAC(secret, raw body)`',
    ],
    fields: {
      url: { label: 'URL', placeholder: 'https://example.com/hooks/damail' },
      secret: { label: 'Signing secret', extra: 'Lets you verify requests come from DaMail. Optional' },
    },
  },
};

const zh = {
  types: zhTypes,
  groups: { received: '收信', sending: '发信', reports: '日报周报', system: '系统', other: '其他' },
  delivery: { queued: '排队中', running: '发送中', done: '成功', failed: '失败' },
  testSent: '测试消息已发出，请检查是否收到',
  sendFailed: '发送失败',
  title: '通知渠道',
  desc: '订阅事件后自动推送；也可以在收信规则里用「推送通知」动作指定渠道。',
  add: '添加渠道',
  name: '名称',
  events: '订阅事件',
  rulesOnly: '仅规则触发',
  enabled: '启用',
  history: '推送记录',
  deleteTitle: '删除这个渠道？引用它的规则动作将失效',
  addTitle: '添加通知渠道',
  editTitle: '编辑通知渠道',
  sendTest: '发送测试',
  type: '渠道类型',
  connection: '连接信息',
  nameRequired: '请填写名称',
  namePlaceholder: (label: string) => `例如：我的${label}`,
  masked: '显示为遮盖值时表示保持不变',
  extraSep: '；',
  fieldRequired: (label: string) => `请填写${label}`,
  pushEvents: '推送事件',
  pushEventsExtra: '都不勾选时，只有收信规则的「推送通知」动作会用到这个渠道。同一封邮件对一个渠道只推送一次。',
  recommended: '推荐',
  all: '全选',
  clear: '清空',
  historyTitle: (name: string) => `推送记录：${name}`,
  content: '内容',
  status: '状态',
  // 不在订阅列表里的触发事件（如规则推送、测试通知）
  extraEvents: {
    'rule.matched': '收信规则触发',
    test: '测试通知',
  } as Record<string, string>,
  deliveries: {
    title: '推送记录',
    desc: '通知渠道的发送记录，保留最近 14 天。',
    allChannels: '全部渠道',
    allStatus: '全部状态',
    allEvents: '全部事件',
    time: '时间',
    channel: '渠道',
    event: '事件',
    deletedChannel: (id: number | null) => (id != null ? `已删除的渠道 #${id}` : '已删除的渠道'),
    empty: '暂无推送记录',
    loadMore: '加载更多',
    noMore: '没有更多记录了',
    loadedCount: (n: number) => `已加载 ${n} 条`,
  },
};

const en: typeof zh = {
  types: enTypes,
  groups: { received: 'Incoming', sending: 'Outgoing', reports: 'Reports', system: 'System', other: 'Other' },
  delivery: { queued: 'Queued', running: 'Sending', done: 'Sent', failed: 'Failed' },
  testSent: 'Test message sent. Check whether it arrived',
  sendFailed: 'Send failed',
  title: 'Notification channels',
  desc: 'Subscribed events are pushed automatically. Inbox rules can also target a channel with the "Send notification" action.',
  add: 'Add channel',
  name: 'Name',
  events: 'Events',
  rulesOnly: 'Rules only',
  enabled: 'Enabled',
  history: 'Delivery history',
  deleteTitle: 'Delete this channel? Rule actions using it will stop working',
  addTitle: 'Add notification channel',
  editTitle: 'Edit notification channel',
  sendTest: 'Send test',
  type: 'Channel type',
  connection: 'Connection',
  nameRequired: 'Enter a name',
  namePlaceholder: (label: string) => `e.g. My ${label}`,
  masked: 'A masked value means it stays unchanged',
  extraSep: '. ',
  fieldRequired: (label: string) => `Enter the ${label}`,
  pushEvents: 'Events',
  pushEventsExtra:
    'With none selected, this channel is only used by the "Send notification" action in inbox rules. Each email is pushed to a channel at most once.',
  recommended: 'Recommended',
  all: 'All',
  clear: 'Clear',
  historyTitle: (name: string) => `Delivery history: ${name}`,
  content: 'Content',
  status: 'Status',
  extraEvents: {
    'rule.matched': 'Inbox rule matched',
    test: 'Test notification',
  },
  deliveries: {
    title: 'Delivery log',
    desc: 'Notification delivery history across all channels, kept for 14 days.',
    allChannels: 'All channels',
    allStatus: 'All statuses',
    allEvents: 'All events',
    time: 'Time',
    channel: 'Channel',
    event: 'Event',
    deletedChannel: (id: number | null) => (id != null ? `Deleted channel #${id}` : 'Deleted channel'),
    empty: 'No delivery records',
    loadMore: 'Load more',
    noMore: 'No more records',
    loadedCount: (n: number) => `${n} loaded`,
  },
};

const ru: typeof zh = { ...en,
  deliveries: { title: 'Журнал доставки', desc: 'История уведомлений по всем каналам за 14 дней.', allChannels: 'Все каналы', allStatus: 'Все статусы', allEvents: 'Все события', time: 'Время', channel: 'Канал', event: 'Событие', deletedChannel: (id: number | null) => id != null ? `Удалённый канал #${id}` : 'Удалённый канал', empty: 'Нет записей', loadMore: 'Загрузить ещё', noMore: 'Больше нет записей', loadedCount: (n: number) => `Загружено: ${n}` },
  types: {
    bark: { ...enTypes.bark, desc: 'Push-уведомления на iPhone', steps: ['Установите Bark на iPhone', 'Скопируйте URL уведомлений с главного экрана, например https://api.day.app/XXXX/', 'Введите часть XXXX в поле ключа ниже'], fields: { key: { ...enTypes.bark.fields.key!, label: 'Ключ', placeholder: 'Часть URL после api.day.app/' }, server: { ...enTypes.bark.fields.server!, label: 'Сервер', extra: 'Меняйте только при использовании собственного сервера Bark' } } },
    wecom: { ...enTypes.wecom, desc: 'Уведомления в группу WeCom', steps: ['Откройте групповой чат и нажмите «…» вверху справа', 'Выберите «Message push» или «Group robot» → добавить робота', 'Скопируйте URL вебхука робота'], fields: { webhook: { ...enTypes.wecom.fields.webhook!, label: 'URL вебхука' } } },
    dingtalk: { ...enTypes.dingtalk, desc: 'Уведомления в группу DingTalk', steps: ['Настройки группы → Robots → Add robot → Custom (через webhook)', 'Выберите **Custom keywords** и укажите DaMail либо **Signature** и скопируйте секрет с префиксом SEC', 'Скопируйте URL вебхука'], fields: { webhook: { ...enTypes.dingtalk.fields.webhook!, label: 'URL вебхука' }, secret: { ...enTypes.dingtalk.fields.secret!, label: 'Секрет подписи', extra: 'Оставьте пустым при выборе Custom keywords' } } },
    feishu: { ...enTypes.feishu, desc: 'Уведомления в группу Feishu', steps: ['Настройки группы → Bots → Add bot → Custom bot', 'Скопируйте URL вебхука', 'Если включена проверка подписи, скопируйте также секрет'], fields: { webhook: { ...enTypes.feishu.fields.webhook!, label: 'URL вебхука' }, secret: { ...enTypes.feishu.fields.secret!, label: 'Секрет подписи', extra: 'Оставьте пустым, если проверка подписи выключена' } } },
    telegram: { ...enTypes.telegram, desc: 'Уведомления через Telegram-бота', steps: ['Отправьте @BotFather команду /newbot, создайте бота и скопируйте токен', 'Отправьте сообщение своему боту', 'Откройте api.telegram.org/bot<Token>/getUpdates и найдите chat.id'], fields: { botToken: { ...enTypes.telegram.fields.botToken!, label: 'Токен бота' }, chatId: { ...enTypes.telegram.fields.chatId!, placeholder: 'Число; у групп начинается с минуса' }, apiBase: { ...enTypes.telegram.fields.apiBase!, label: 'Базовый URL API', extra: 'Используйте обратный прокси, если сервер не может подключиться к Telegram напрямую' } } },
    webhook: { ...enTypes.webhook, desc: 'Уведомления в собственный сервис', steps: ['Тело запроса: `{ event, title, body, url, data, timestamp }`', 'Заголовок `x-damail-event` содержит имя события', 'Если задан секрет, запрос содержит `x-damail-signature: sha256=HMAC(secret, raw body)`'], fields: { url: enTypes.webhook.fields.url!, secret: { ...enTypes.webhook.fields.secret!, label: 'Секрет подписи', extra: 'Позволяет убедиться, что запрос пришёл от DaMail. Необязательно' } } },
  },
  groups: { received: 'Входящие', sending: 'Исходящие', reports: 'Отчёты', system: 'Система', other: 'Прочее' }, delivery: { queued: 'В очереди', running: 'Отправка', done: 'Отправлено', failed: 'Ошибка' }, testSent: 'Тестовое сообщение отправлено. Проверьте получение', sendFailed: 'Ошибка отправки', title: 'Каналы уведомлений', desc: 'Уведомления о подписанных событиях отправляются автоматически. Правила входящих могут использовать действие «Отправить уведомление».', add: 'Добавить канал', name: 'Название', events: 'События', rulesOnly: 'Только правила', enabled: 'Включено', history: 'История доставки', deleteTitle: 'Удалить канал? Использующие его действия правил перестанут работать', addTitle: 'Добавить канал уведомлений', editTitle: 'Изменить канал уведомлений', sendTest: 'Отправить тест', type: 'Тип канала', connection: 'Подключение', nameRequired: 'Введите название', namePlaceholder: (label: string) => `Например, мой ${label}`, masked: 'Скрытое значение останется без изменений', fieldRequired: (label: string) => `Заполните поле «${label}»`, pushEvents: 'События', pushEventsExtra: 'Если ничего не выбрано, канал используется только действием «Отправить уведомление» в правилах входящих. Каждое письмо отправляется в канал не более одного раза.', recommended: 'Рекомендуемые', all: 'Все', clear: 'Очистить', historyTitle: (name: string) => `История доставки: ${name}`, content: 'Содержимое', status: 'Статус'
};

export default { zh, en, ru };
