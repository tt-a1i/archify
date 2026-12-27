// Operational vocabulary, independent of the repository. Keep aliases out
// of --terms: a translation is much weaker than an author-supplied symbol.
const concepts = [
  [/通知|提醒|\b(?:notifications?|notify|notified)\b/i, 'notify notification'],
  [/回调|钩子|外部通知|\b(?:webhooks?|callbacks?|external notifications?)\b/i, 'webhook hook callback'],
  [/投递|\bdeliver(?:y|ies|ing|ed)?\b/i, 'deliver delivery'],
  [/作业|自动化|任务|\b(?:jobs?|tasks?|automation|automated)\b/i, 'job task'],
  [/运行器|执行器|\b(?:runner|executor)s?\b/i, 'runner executor'],
  [/工作流|\bworkflows?\b/i, 'workflow'],
  [/通道|流式|一边.{0,32}一边|\b(?:streaming|(?:stream|channel|pipe)s?)\b/i, 'channel stream pipe'],
  [/队列|排队|\b(?:queues?|queued|queuing)\b/i, 'queue enqueue'],
  [/调度|定时|\b(?:scheduler|scheduled|cron)\b/i, 'scheduler schedule cron'],
  [/事件|\bevents?\b/i, 'event'],
  [/消息|\bmessages?\b/i, 'message'],
  [/发送|发出|\bsend(?:s|ing)?\b/i, 'send'],
  [/分派|分发|\bdispatch(?:es|ed|ing)?\b/i, 'dispatch worker queue task enqueue poll'],
  [/收件人|接收者|\brecipients?\b/i, 'recipient receiver'],
  [/聊天|对话|\b(?:chat|conversation)s?\b/i, 'chat conversation'],
  [/助手|智能体|\b(?:assistant|chatbot)s?\b/i, 'assistant ai tool'],
  [/推荐|相似|\b(?:recommend\w*|similarity)\b/i, 'recommend similarity vector'],
  [/协作|协同|多人|同时编辑|\b(?:collaborat\w*|co-edit\w*|edit\w*\b.{0,48}\btogether)\b/i, 'collaboration collaborative collab'],
  [/同步|\bsync(?:hroni[sz]\w*)?\b/i, 'sync'],
  [/搜索|搜尋|检索|全文|\b(?:search\w*|full.?text)\b/i, 'search fulltext'],
  [/索引|\bindexing\b/i, 'index'],
  [/存储|储存|存放|存入|存在哪|保存|落在哪|\b(?:storage|stores?|stored|storing|saved?|saving|persist\w*)\b/i, 'store storage persist persistence'],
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
  [/缓存|\bcach(?:e|ed|ing)\b/i, 'cache caching'],
  [/登录|登入|身[份分]验证|认证|\b(?:login|sign.in|authentication)\b/i, 'login auth authentication'],
  [/权限|鉴权|授权|\b(?:permission|authorization)s?\b/i, 'permission authorization'],
  [/网关|代理|\b(?:gateway|proxy)\b/i, 'gateway proxy'],
  [/客户(?!端)|\bcustomers?\b/i, 'customer'],
  [/主人|所有者|\bowners?\b/i, 'owner'],
  [/详情|明细|\bdetails?\b/i, 'details'],
  [/注册|登记|\b(?:registration|register\w*)\b/i, 'register registration create'],
  [/购物车|\bcarts?\b/i, 'cart basket'],
  [/结账|结算|\bcheckout\b/i, 'checkout'],
  [/库存|\b(?:inventory|stock)\b/i, 'stock inventory'],
  [/订单|下单|\borders?\b/i, 'order'],
  [/支付|付款|\bpayments?\b/i, 'payment'],
  [/日志|\blogging\b/i, 'log logging'],
  [/监控|指标|\b(?:monitoring|metrics)\b/i, 'monitor metrics'],
];

// These terms describe wiring shared by many features. They should help
// find relevant source, but should not become the focus of a feature query.
const wiring = [
  [/启动|初始化|进程入口|引导程序|\b(?:start-?up|bootstrap|initiali[zs]ation|entry points?)\b/i, 'main program init start startup bootstrap entrypoint application'],
  [/依赖注入|服务注册|自动装配|服务发现|\b(?:dependency injection|service (?:registration|discovery)|wiring|di)\b/i, 'register registry provide provider inject container services singleton scoped bind discovery'],
  [/环境变量|配置项|配置文件|默认值|\b(?:environment variables?|configuration files?|defaults?)\b/i, 'config configuration options settings defaults environment env getenv'],
  [/路由|中间件|接口挂载|\b(?:routing|routers?|routes?|middleware)\b/i, 'route router routes mount middleware controller handler endpoint'],
  [/部署|容器编排|编排文件|\b(?:deploy(?:ment|ed)?|orchestration|containers?)\b/i, 'deploy deployment dockerfile compose procfile execstart manifests ingress'],
  [/反向代理|负载均衡|\b(?:reverse proxy|load balanc\w+)\b/i, 'proxy upstream nginx ingress gateway balancer'],
  [/数据源|连接池|存储驱动|\b(?:data[ -]?source|database connection|connection pool|storage driver)s?\b/i, 'db database datasource connection repository driver'],
  [/出站|下游服务|远程调用|\b(?:outbound|downstream|remote calls?)\b/i, 'client http rpc grpc request'],
  [/消息中间件|消息总线|消息代理|\b(?:message (?:bus|broker)|pub.?sub)\b/i, 'broker bus topic publish subscribe producer consumer'],
];

// Keep test harnesses out of inferred production wiring even when their
// module names or function bodies are nearly identical.
export const testSupport = /(?:^|[_.\/-])(?:mocks?|fakes?|generated|gen|devtest|devcontainer|testing|conftest|test(?:s|data|kit|utils?|helpers?)?|fixtures?|e2e|benchmarks?|replaytest\w*|playwright|vitest|jest|pytest|cypress)(?:[_.\/-]|$)|\w+test\/\w+test\./i;
export const framing = /^(?:why|where|when|who|which|while|my|please|would|could|you|into|through|behind|using|each|components?|services?|modules?|system|architecture|overview|works?)$/;

// A short global hint still needs the subject of the request. Keep
// scoped clauses, identifiers, paths and explicit entries authoritative.
export function naturalArchitecture({ type, entry, terms = [] }) {
  if (type !== 'architecture' || entry?.length) return false;
  const hints = terms.flatMap(value => value.split(','));
  return hints.length <= 2 && hints.every(value => /^(?:[a-z]+|[A-Z]+|\p{Script=Han}+)$/u.test(value.trim()));
}

export function splitRequest(text) {
  return text.split(/(?:(?:不必|可以不|[无無]需)展[开開]|\bexcluding\b|\bexclude\b)/i, 2);
}

// Match common traditional spellings in the search vocabulary without
// rewriting the user's clauses, literal identifiers, or Git paths.
const simplified = {
  資料庫: '数据库', 資料夾: '文件夹', 設定: '配置', 檔案: '文件', 叢集: '集群', 佇列: '队列',
  快取: '缓存', 訊息: '消息', 閘道: '网关',
  傳: '传', 載: '载', 訂: '订', 單: '单', 業: '业', 務: '务', 動: '动', 執: '执', 運: '运',
  隊: '队', 調: '调', 時: '时', 發: '发', 遞: '递', 話: '话', 對: '对', 體: '体', 編: '编', 輯: '辑',
  協: '协', 儲: '储', 檢: '检', 權: '权', 驗: '验', 證: '证', 認: '认', 緩: '缓', 註: '注', 冊: '册',
  瀏: '浏', 覽: '览', 錄: '录', 進: '进', 導: '导', 庫: '库', 網: '网', 關: '关', 統: '统',
  購: '购', 車: '车', 結: '结', 帳: '账', 戶: '户', 閱: '阅', 郵: '邮', 會: '会',
  開: '开', 無: '无', 請: '请', 啟: '启', 後: '后', 處: '处', 寫: '写', 構: '构', 畫: '画',
  依賴: '依赖', 環境變數: '环境变量', 預設值: '默认值', 連線: '连接',
  裝: '装', 間: '间', 負: '负', 驅: '驱', 遠: '远', 變: '变',
};
const variants = new RegExp(Object.keys(simplified).join('|'), 'gu');

export function architectureText(text) {
  return text.replace(variants, word => simplified[word]);
}

function expand(text, rules) {
  const words = new Set();
  for (const [pattern, names] of rules) {
    if (pattern.test(text)) for (const word of names.split(' ')) words.add(word);
  }
  return words;
}

export const architectureWords = text => expand(architectureText(text), concepts);
export const wiringWords = text => expand(architectureText(text), wiring);
