export interface LocalizedText {
  en: string;
  zh: string;
}

export interface FeaturedPartner {
  id: 'kimi-work';
  name: LocalizedText;
  eyebrow: LocalizedText;
  status: LocalizedText;
  headline: LocalizedText;
  summary: LocalizedText;
  cta: LocalizedText;
  poster: string;
  posterAlt: LocalizedText;
  href: {
    en: string;
    zh: string;
  };
}

export interface SponsorItem {
  id: 'openlux' | 'packycode' | 'infistar';
  index: string;
  name: LocalizedText;
  category: LocalizedText;
  summary: LocalizedText;
  highlight: LocalizedText;
  cta: LocalizedText;
  href: string;
}

export const featuredPartner: FeaturedPartner = {
  id: 'kimi-work',
  name: {
    en: 'Kimi Work',
    zh: 'Kimi Work',
  },
  eyebrow: {
    en: 'FEATURED COLLABORATION · ARCHIFY × KIMI WORK',
    zh: '旗舰合作 · ARCHIFY × KIMI WORK',
  },
  status: {
    en: 'OFFICIAL PLUGIN STORE',
    zh: '插件商店已上架',
  },
  headline: {
    en: 'Interactive Architecture Diagram in Kimi Work.',
    zh: '在 Kimi Work 插件商店，一句话生成可交互架构图。',
  },
  summary: {
    en: 'Find Archify in the Kimi Work plugin store as "Interactive Architecture Diagram". Describe your system in one sentence to create an interactive diagram directly inside your Kimi Work workspace.',
    zh: '在 Kimi Work 插件商店搜索「可交互架构图」，用一句话描述你的系统，即可直接生成可探索、可验证的交互式图。',
  },
  cta: {
    en: 'Try it in Kimi Work',
    zh: '在 Kimi Work 中使用',
  },
  poster: 'assets/sponsors/archify-kimi-work.webp',
  posterAlt: {
    en: 'Archify × Kimi Work collaboration banner',
    zh: 'Archify × Kimi Work 合作海报',
  },
  href: {
    en: 'https://www.kimi.ai/?aff=archify',
    zh: 'https://www.kimi.com/?aff=archify',
  },
};

/**
 * Strictly ordered to match the README.md / README_ZH.md sponsors table:
 * 1. OpenLux
 * 2. PackyCode
 * 3. Infistar.cc
 */
export const sponsorsList: SponsorItem[] = [
  {
    id: 'openlux',
    index: '01',
    name: {
      en: 'OpenLux',
      zh: 'OpenLux',
    },
    category: {
      en: 'ENTERPRISE AI PLATFORM',
      zh: '企业级一站式 AI 聚合平台',
    },
    summary: {
      en: 'An all-in-one AI platform for businesses bringing together Claude, OpenAI, and Gemini models from major providers with fast, reliable service and responsive technical support.',
      zh: '面向企业的一站式 AI 聚合平台，汇集 Claude、OpenAI、Gemini 等全球主流大模型，提供高效稳定的服务与及时的技术支持。',
    },
    highlight: {
      en: 'Exclusive · up to 7.5% off credit top-ups',
      zh: '专属福利 · 充值最高可享 7.5% 优惠',
    },
    cta: {
      en: 'Get started with OpenLux',
      zh: '立即体验 OpenLux',
    },
    href: 'https://www.openlux.ai/register?channel=c_qdvanbpc',
  },
  {
    id: 'packycode',
    index: '02',
    name: {
      en: 'PackyCode',
      zh: 'PackyCode',
    },
    category: {
      en: 'UNIFIED API & HIGH-SPEED ROUTES',
      zh: '统一密钥与智能容灾通道',
    },
    summary: {
      en: 'Access leading AI models through PackyCode with one API endpoint, one key, automatic failover, and dedicated high-speed routes for Codex and Claude Code.',
      zh: '提供统一域名、统一密钥和智能容灾切换，一句话接入主流大模型，配备专属 Codex / Claude Code 高速通道。',
    },
    highlight: {
      en: '$1 free credits · 1st top-up discount',
      zh: '新用户获 $1 体验额度 · 首充享折扣',
    },
    cta: {
      en: 'Get started with PackyCode',
      zh: '立即体验 PackyCode',
    },
    href: 'https://www.packyapi.ai/register?aff=bN97',
  },
  {
    id: 'infistar',
    index: '03',
    name: {
      en: 'Infistar.cc',
      zh: 'Infistar.cc 无限星河',
    },
    category: {
      en: 'MULTIMODAL CREATION API',
      zh: '全模态创作与大模型 API',
    },
    summary: {
      en: 'Infistar provides access to Claude, GPT, Gemini and DeepSeek with one API key for text, image and video creation. Model API pricing starts at 1% of official rates.',
      zh: 'Infistar 用一个 API Key 接入 Claude、GPT、Gemini 和 DeepSeek，支持文本、图像和视频创作。模型 API 价格低至官方的 1%。',
    },
    highlight: {
      en: 'CNY 5 in trial credit when signing up through this link',
      zh: '通过此链接注册可获得 5 元人民币试用额度',
    },
    cta: {
      en: 'Try Infistar',
      zh: '试用 Infistar',
    },
    href: 'https://www.infistar.cc/register?aff=9N89LEMV&ref_source=link',
  },
];

/**
 * Unpaid Devin Ambassador mark. Shown in the sponsors section, but not a
 * paid sponsor — keep it out of sponsorsList so the paid 01–03 list stays intact
 * and paid cards can keep rel="sponsored".
 */
export const devinAmbassador = {
  id: 'devin' as const,
  name: {
    en: 'Devin',
    zh: 'Devin',
  },
  category: {
    en: 'DEVIN AMBASSADOR',
    zh: 'DEVIN AMBASSADOR',
  },
  headline: {
    en: 'Devin Ambassador.',
    zh: 'Devin Ambassador.',
  },
  summary: {
    en: "Archify's maintainer is a Devin Ambassador. We added Devin here on our own initiative to show our support and help more developers discover Devin.",
    zh: 'Archify 的维护者是 Devin Ambassador。我们自发将 Devin 挂在此处，以表示支持，并帮助更多开发者了解 Devin。',
  },
  highlight: {
    en: 'Added on our own initiative',
    zh: '自发展示支持',
  },
  cta: {
    en: 'Visit Devin',
    zh: '了解 Devin',
  },
  href: 'https://devin.ai',
  logo: {
    light: 'assets/sponsors/Devin_Primary_Logo.svg',
    dark: 'assets/sponsors/Devin_Primary_Logo_Light.svg',
  },
};
