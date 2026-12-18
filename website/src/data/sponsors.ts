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
  href: {
    en: string;
    zh: string;
  };
}

export interface SponsorItem {
  id: 'openlux' | 'yuzuapi' | 'modelflare';
  index: string;
  name: LocalizedText;
  category: LocalizedText;
  headline?: LocalizedText;
  summary: LocalizedText;
  highlight: LocalizedText;
  cta: LocalizedText;
  href: string;
  domain?: string;
}

/**
 * Kimi Work featured partner. Paused on 2026-12-07 and not rendered by
 * SponsorsSection / SponsorsStrip; kept here so it can be restored later.
 */
export const featuredPartner: FeaturedPartner = {
  id: 'kimi-work',
  name: {
    en: 'Kimi Work',
    zh: 'Kimi Work',
  },
  eyebrow: {
    en: 'KIMI AMBASSADOR',
    zh: 'KIMI AMBASSADOR',
  },
  status: {
    en: 'OFFICIAL PLUGIN STORE',
    zh: '插件商店已上架',
  },
  headline: {
    en: 'Interactive diagrams, right inside Kimi Work.',
    zh: '在 Kimi Work 里，一句话生成架构图。',
  },
  summary: {
    en: 'Archify’s author is a Kimi Ambassador. Search "Interactive Architecture Diagram" in the Kimi Work plugin store and describe your system in one sentence to get an explorable diagram.',
    zh: 'Archify 作者是 Kimi Ambassador。在 Kimi Work 插件商店搜索「可交互架构图」，用一句话描述你的系统，即可在工作区生成可探索的交互式图。',
  },
  cta: {
    en: 'Try it in Kimi Work',
    zh: '在 Kimi Work 中使用',
  },
  href: {
    en: 'https://www.kimi.ai/?aff=archify',
    zh: 'https://www.kimi.com/?aff=archify',
  },
};

/**
 * Strictly ordered to match the README.md / README_ZH.md sponsors table:
 * 1. Modelflare
 * 2. OpenLux
 * 3. Yuzuapi
 */
export const sponsorsList: SponsorItem[] = [
  {
    id: 'modelflare',
    index: '01',
    name: {
      en: 'Modelflare',
      zh: 'Modelflare',
    },
    category: {
      en: 'RELIABLE AI GATEWAY',
      zh: '满血稳定 AI 模型网关',
    },
    headline: {
      en: 'Leading AI models at lower cost, without compromising performance.',
      zh: '满血稳定不掺水，低成本享受全球 SOTA 模型。',
    },
    summary: {
      en: 'Operated by Havenbyte LLC (U.S.). Access 80+ models (GPT, Claude, Gemini, Grok, image & video) with 65%–85% daily cache hit-rate guarantees on select OpenAI groups and shortfall credits.',
      zh: '美国 Havenbyte LLC 运营，支持 GPT、Claude、Gemini、Grok 及图/视频等 80+ 模型；部分 OpenAI 分组享 65%–85% 缓存命中率保障，未达标自动补偿差额。',
    },
    highlight: {
      en: 'US$0.25 sign-up credit · 0.015× GPT / 0.1× Claude special groups',
      zh: '专属注册领 $0.25 · 充 $20 解锁 0.015× GPT / 充 $50 解锁 0.1× Claude',
    },
    cta: {
      en: 'Get started with Modelflare',
      zh: '立即体验 Modelflare',
    },
    href: 'https://modelflare.dev/sign-up?utm_source=github&utm_campaign=archify',
    domain: 'modelflare.dev',
  },
  {
    id: 'openlux',
    index: '02',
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
    id: 'yuzuapi',
    index: '03',
    name: {
      en: 'Yuzuapi',
      zh: '柚子API（Yuzuapi）',
    },
    category: {
      en: 'API RELAY FOR DEVELOPERS',
      zh: '为开发而生的 API 中转服务',
    },
    summary: {
      en: 'Yuzu API: an API relay built for developers, with enterprise-grade reliability and support you can trace back to every request. Claude models start at 0.2x the official price, and Codex models at 0.1x.',
      zh: '柚子api中转服务，本站主打企业级稳定及可追溯售后，为开发而生。Claude系列低至0.2x，Codex系列低至0.1x。',
    },
    highlight: {
      en: 'Sign up through Archify to get an exclusive $0.5 trial credit',
      zh: '由Archify 点击进入独享0.5$体验赠金',
    },
    cta: {
      en: 'Get started with Yuzuapi',
      zh: '立即体验 Yuzuapi',
    },
    href: 'https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF',
  },
];

/**
 * Unpaid Devin Ambassador mark. Shown in the sponsors section, but not a
 * paid sponsor — keep it out of sponsorsList so the paid 01–02 list stays intact
 * and paid cards can keep rel="sponsored".
 */
export const devinAmbassador = {
  id: 'devin' as const,
  name: {
    en: 'Devin',
    zh: 'Devin',
  },
  category: {
    en: 'DEVIN',
    zh: 'DEVIN',
  },
  headline: {
    en: 'Meet Devin, the AI software engineer.',
    zh: '认识 Devin，AI 软件工程师。',
  },
  summary: {
    en: "Much of Archify’s development and automated PR review runs on Devin, so we feature it here on our own initiative to help more developers discover it.",
    zh: 'Archify 的很多开发和自动 PR review 都是用 Devin 完成的，我们主动在这里推荐它，帮助更多开发者认识 Devin。',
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
