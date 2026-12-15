// Operational vocabulary, independent of the repository. Keep aliases out
// of --terms: a translation is much weaker than an author-supplied symbol.
const concepts = [
  [/通知|提醒|\bnotifications?\b/i, 'notify notification'],
  [/回调|钩子|外部通知|\b(?:webhooks?|callbacks?)\b/i, 'webhook hook callback'],
  [/投递|\bdelivery\b/i, 'deliver delivery'],
  [/作业|自动化|任务|\b(?:jobs?|tasks?|automation)\b/i, 'job task'],
  [/运行器|执行器|\b(?:runner|executor)s?\b/i, 'runner executor'],
  [/工作流|\bworkflows?\b/i, 'workflow'],
  [/通道|流式|一边.{0,32}一边|\b(?:stream|channel|pipe)s?\b/i, 'channel stream pipe'],
  [/队列|排队|\b(?:queues?|queued|queuing)\b/i, 'queue enqueue'],
  [/调度|定时|\b(?:scheduler|scheduled|cron)\b/i, 'scheduler schedule cron'],
  [/事件|\bevents?\b/i, 'event'],
  [/消息|\bmessages?\b/i, 'message'],
  [/发送|发出|\bsend(?:s|ing)?\b/i, 'send'],
  [/分派|分发|\bdispatch\b/i, 'dispatch worker queue task enqueue poll'],
  [/收件人|接收者|\brecipients?\b/i, 'recipient receiver'],
  [/聊天|对话|\b(?:chat|conversation)s?\b/i, 'chat conversation'],
  [/助手|智能体|\b(?:assistant|chatbot)s?\b/i, 'assistant ai tool'],
  [/推荐|相似|\b(?:recommend\w*|similarity)\b/i, 'recommend similarity vector'],
  [/协作|协同|多人|同时编辑|\b(?:collaborat\w*|co-edit\w*)\b/i, 'collaboration collaborative collab'],
  [/同步|\bsync(?:hroni[sz]\w*)?\b/i, 'sync'],
  [/搜索|检索|全文|\b(?:search|full.?text)\b/i, 'search fulltext'],
  [/索引|\bindexing\b/i, 'index'],
  [/存储|存放|存入|存在哪|保存|落在哪|\b(?:storage|stores?|saving)\b/i, 'store storage persist persistence'],
  [/上传|\bupload\w*\b/i, 'upload multipart'],
  [/下载|\bdownload\w*\b/i, 'download'],
  [/归档|打包|压缩|\b(?:archiv\w*|zip|compress\w*)\b/i, 'archive zip tar compress'],
  [/文件夹|目录|\b(?:folder|directory|listing)\b/i, 'directory dir listing'],
  [/挂载|远程文件|\b(?:mount\w*|remote files?)\b/i, 'mount filesystem webdav'],
  [/文件系统|磁盘|\b(?:disk|filesystem)\b/i, 'filesystem fs'],
  [/附件|\battachments?\b/i, 'attachment'],
  [/导入|采集|接入|\b(?:ingest\w*|importing)\b/i, 'ingest ingestion import consume consumer'],
  [/入库/, 'ingest upload post consume consumer'],
  [/导出|\bexporting\b/i, 'export'],
  [/工具|\btools?\b/i, 'tool'],
  [/访问|浏览(?!器)|\b(?:browse|visit)\b/i, 'access visit'],
  [/进度|\bprogress\b/i, 'progress status'],
  [/邮件|邮箱|\b(?:mail|emails?)\b/i, 'mail email smtp'],
  [/订阅|\bsubscri(?:be|ber|ption)s?\b/i, 'subscribe subscriber subscription'],
  [/推送|\bpush\b/i, 'push broadcast'],
  [/邀请|\binvit(?:e|ation)s?\b/i, 'invite invitation'],
  [/令牌|\btokens?\b/i, 'token jwt'],
  [/会话|\bsessions?\b/i, 'session'],
  [/缓存|\bcach(?:e|ing)\b/i, 'cache caching'],
  [/登录|身份验证|认证|\b(?:login|sign.in|authentication)\b/i, 'login auth authentication'],
  [/权限|鉴权|授权|\b(?:permission|authorization)s?\b/i, 'permission authorization'],
  [/网关|代理|\b(?:gateway|proxy)\b/i, 'gateway proxy'],
  [/客户(?!端)|\bcustomers?\b/i, 'customer'],
  [/主人|所有者|\bowners?\b/i, 'owner'],
  [/详情|明细|\bdetails?\b/i, 'details'],
  [/注册|登记|\bregistration\b/i, 'register registration create'],
  [/购物车|\bcarts?\b/i, 'cart basket'],
  [/结账|结算|\bcheckout\b/i, 'checkout'],
  [/库存|\b(?:inventory|stock)\b/i, 'stock inventory'],
  [/订单|下单|\borders?\b/i, 'order'],
  [/支付|付款|\bpayments?\b/i, 'payment'],
  [/日志|\blogging\b/i, 'log logging'],
  [/监控|指标|\b(?:monitoring|metrics)\b/i, 'monitor metrics'],
];

// A short global hint still needs the subject of the request. Keep
// scoped clauses, identifiers, paths and explicit entries authoritative.
export function naturalArchitecture({ type, entry, terms = [] }) {
  if (type !== 'architecture' || entry?.length) return false;
  const hints = terms.flatMap(value => value.split(','));
  return hints.length <= 2 && hints.every(value => /^(?:[a-z]+|[A-Z]+|\p{Script=Han}+)$/u.test(value.trim()));
}

export function splitRequest(text) {
  return text.split(/(?:不必展开|可以不展开|无需展开|\bexcluding\b|\bexclude\b)/i, 2);
}

export function architectureWords(text) {
  const words = new Set();
  for (const [pattern, names] of concepts) {
    if (pattern.test(text)) for (const word of names.split(' ')) words.add(word);
  }
  return words;
}
