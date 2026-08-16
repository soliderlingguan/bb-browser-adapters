/**
 * Read-only command contracts for the two Baidu Yijing shells observed with
 * bb-browser: the legacy hash application and the /domesticvideo application.
 *
 * This module intentionally contains no transport or credential handling. The
 * CLI supplies postJson so unit tests can prove request bodies without reading
 * a real cookie file.
 */

export const SITE_ROUTES = Object.freeze([
  { id: 'home', label: '首页', url: 'https://yijing.baidu.com/#/home', shell: 'legacy' },
  { id: 'live-rooms', label: '直播间', url: 'https://yijing.baidu.com/#/script', shell: 'legacy' },
  { id: 'qa', label: '互动配置', url: 'https://yijing.baidu.com/#/faq', shell: 'legacy' },
  { id: 'knowledge', label: '知识库', url: 'https://yijing.baidu.com/#/knowledge', shell: 'legacy' },
  { id: 'video-tools', label: '视频工具', url: 'https://yijing.baidu.com/#/video/tools', shell: 'legacy' },
  { id: 'video-works', label: '视频作品', url: 'https://yijing.baidu.com/#/video/works', shell: 'legacy' },
  { id: 'smart-video', label: '智能视频创作', url: 'https://yijing.baidu.com/domesticvideo', shell: 'domesticvideo' },
  { id: 'agent', label: '万能Agent', url: 'https://yijing.baidu.com/domesticvideo/agent', shell: 'domesticvideo' },
  { id: 'mine', label: '我的', url: 'https://yijing.baidu.com/domesticvideo/mine', shell: 'domesticvideo' },
  { id: 'drama', label: '剧本写作', url: 'https://yijing.baidu.com/domesticvideo/drama', shell: 'domesticvideo' },
  { id: 'digital-human', label: '互动数字人/形象', url: 'https://yijing.baidu.com/domesticvideo/digital-human', shell: 'domesticvideo' },
  { id: 'voice', label: '音色/声音', url: 'https://yijing.baidu.com/domesticvideo/voice', shell: 'domesticvideo' },
  { id: 'tool-hot-clone', label: '视频参考', url: 'https://yijing.baidu.com/domesticvideo/tools/hot_clone', shell: 'domesticvideo' },
  { id: 'tool-product-image-video', label: '商品图生视频', url: 'https://yijing.baidu.com/domesticvideo/tools/product_image_video', shell: 'domesticvideo' },
  { id: 'tool-video-translate', label: '视频翻译', url: 'https://yijing.baidu.com/domesticvideo/tools/video_translate', shell: 'domesticvideo' },
  { id: 'tool-avatar-talk', label: '数字人口播对口型', url: 'https://yijing.baidu.com/domesticvideo/tools/avatar_talk', shell: 'domesticvideo' },
  { id: 'tool-generate-video', label: '视频生成', url: 'https://yijing.baidu.com/domesticvideo/tools/generate_video', shell: 'domesticvideo' },
  { id: 'subscription', label: '我的订阅', url: 'https://yijing.baidu.com/#/coin-center?coin_tab=benefit', shell: 'legacy' },
]);

export const SITE_ENDPOINTS = Object.freeze({
  account: '/ai_anchor/basis/account_info',
  balance: '/ai_anchor/coin_center/balance',
  liveRooms: '/ai_anchor/script/get_list',
  qaTypes: '/ai_anchor/qa/v2/question_type/list',
  qaList: '/ai_anchor/qa/v2/list',
  qaRecommend: '/ai_anchor/qa/v2/recommend/list',
  qaTotal: '/ai_anchor/qa/v2/ai_answer/total_num',
  knowledge: '/ai_anchor/script/ai/knowledge/list',
  videoWorks: '/ai_video/b_platform/video/list',
  videoTools: '/ai_anchor/agility/get_template',
  dramaProjects: '/wizvideo/drama/project/list',
  voicePrivate: '/wizvideo/tts/private/search',
  voiceTags: '/wizvideo/tts/tag/list',
  chatLanguages: '/wizvideo/video/agent/chat_language/list',
  benefits: '/ai_anchor/coin_center/benefits/list',
  rechargePackages: '/ai_anchor/coin_center/recharge/package',
  agreement: '/ai_anchor/coin_center/agreement/get',
  products: '/ai_anchor/order/product_list',
});

const MAX_PAGE = 10000;
const MAX_PAGE_SIZE = 100;
const DEFAULT_QA_TYPE_ID = 612098;

const FIELD_ALLOWLIST = Object.freeze({
  liveRooms: ['id', 'name', 'title', 'script_title', 'status', 'channel_type', 'internal_live_type', 'ctime', 'mtime'],
  qa: ['id', 'question', 'answer', 'question_type_id', 'question_type_name', 'answer_type', 'status', 'create_time', 'update_time'],
  qaTypes: ['id', 'name', 'question_type', 'question_type_id', 'question_type_key', 'total_num'],
  qaRecommend: ['question', 'recomend_id'],
  knowledge: ['anchor_id', 'file_type', 'goods_type_knowledge', 'knowledge_id', 'knowledge_status', 'mtime', 'name'],
  videoWorks: ['id', 'title', 'status', 'type', 'version', 'ctime', 'mtime', 'duration', 'width', 'height'],
  videoTools: ['isPop'],
  dramaProjects: ['id', 'name', 'title', 'status', 'stage', 'mode', 'create_time', 'update_time'],
  voices: ['id', 'name', 'display_name', 'description', 'category_list', 'tts_mid', 'tts_per', 'tts_pdt', 'user_type', 'gender', 'age', 'language', 'scene'],
  voiceTags: ['tag_age', 'tag_gender', 'tag_language', 'tag_scene'],
  chatLanguages: ['language_list'],
  benefits: ['benefits_describe', 'benefits_id', 'benefits_name', 'charge_unit', 'unit_coin'],
  rechargePackages: ['coin_quantity', 'product_code', 'purchase_amount'],
  agreement: ['has_agree'],
  products: ['coin_amount', 'cost', 'discount', 'price', 'real_coin_total', 'real_price', 'real_unit_price', 'rights_product_code', 'rights_product_name', 'total_price', 'unit_price', 'unit_time'],
  balance: ['balance'],
  account: ['account_type', 'channel_type', 'internal_live_type', 'internal_live_type_status', 'is_agreement', 'is_promotion_rights_effective', 'live_mount_rights', 'promotion_rights'],
  qaTotal: ['left_num', 'page_ids', 'total_num', 'total_page'],
});

const KIND_ALIASES = Object.freeze({
  'live-rooms': 'liveRooms',
  'qa-types': 'qaTypes',
  'qa-recommend': 'qaRecommend',
  'video-works': 'videoWorks',
  'video-tools': 'videoTools',
  'drama-projects': 'dramaProjects',
  'voice-tags': 'voiceTags',
  'chat-languages': 'chatLanguages',
});

function integer(value, name, { min = 1, max = MAX_PAGE } = {}) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new RangeError(`${name} must be an integer between ${min} and ${max}`);
  }
  return number;
}

function optionalString(value) {
  return value == null || value === true ? '' : String(value);
}

function optionalInteger(value, fallback, name, options) {
  return value == null || value === true || value === ''
    ? fallback
    : integer(value, name, options);
}

function pageAndSize(args, pageName = 'page', sizeName = 'size') {
  return {
    page: optionalInteger(args?.[pageName], 1, pageName, { max: MAX_PAGE }),
    size: optionalInteger(args?.[sizeName], 20, sizeName, { max: MAX_PAGE_SIZE }),
  };
}

export function buildSiteRequest(command, args = {}) {
  const normalized = String(command || '');
  if (normalized === 'live-rooms') {
    const { page, size } = pageAndSize(args, 'page', 'size');
    return {
      endpoint: SITE_ENDPOINTS.liveRooms,
      body: {
        without_content: true,
        page: String(page),
        rn: String(size),
        start_time: optionalString(args['start-date']),
        end_time: optionalString(args['end-date']),
        channel_type: optionalInteger(args['channel-type'], -1, 'channel-type', { min: -1, max: 100 }),
        internal_live_type: optionalInteger(args['internal-live-type'], 0, 'internal-live-type', { min: 0, max: 100 }),
      },
    };
  }
  if (normalized === 'qa-types') return { endpoint: SITE_ENDPOINTS.qaTypes, body: {} };
  if (normalized === 'qa') {
    return {
      endpoint: SITE_ENDPOINTS.qaList,
      body: { question_type_id: optionalInteger(args['type-id'], DEFAULT_QA_TYPE_ID, 'type-id', { max: 1000000000 }) },
    };
  }
  if (normalized === 'qa-recommend') {
    const { page, size } = pageAndSize(args, 'page', 'size');
    return {
      endpoint: SITE_ENDPOINTS.qaRecommend,
      body: {
        page,
        size,
        question_type_id: optionalInteger(args['type-id'], DEFAULT_QA_TYPE_ID, 'type-id', { max: 1000000000 }),
      },
    };
  }
  if (normalized === 'qa-total') return { endpoint: SITE_ENDPOINTS.qaTotal, body: {} };
  if (normalized === 'knowledge') {
    const { page, size } = pageAndSize(args, 'page', 'size');
    return {
      endpoint: SITE_ENDPOINTS.knowledge,
      body: { page, num: size, sorts: [{ field_name: 'mtime', sort_type: 2 }] },
    };
  }
  if (normalized === 'video-works') {
    const page = optionalInteger(args.page, 1, 'page', { max: MAX_PAGE });
    const size = optionalInteger(args.size, 70, 'size', { max: MAX_PAGE_SIZE });
    return {
      endpoint: SITE_ENDPOINTS.videoWorks,
      body: {
        pn: page,
        rn: size,
        title: optionalString(args.title),
        type: optionalInteger(args.type, 1, 'type', { min: 0, max: 100 }),
        version: optionalInteger(args.version, 4, 'version', { min: 0, max: 100 }),
      },
    };
  }
  if (normalized === 'video-tools') {
    return {
      endpoint: SITE_ENDPOINTS.videoTools,
      body: {
        request_resource: optionalInteger(args['request-resource'], 9, 'request-resource', { min: 0, max: 100 }),
        show_type: optionalInteger(args['show-type'], 1, 'show-type', { min: 0, max: 100 }),
      },
    };
  }
  if (normalized === 'drama-projects') {
    const { page, size } = pageAndSize(args, 'page', 'size');
    return { endpoint: SITE_ENDPOINTS.dramaProjects, body: { page_num: page, page_size: size } };
  }
  if (normalized === 'voice-private') {
    const page = optionalInteger(args.page, 1, 'page', { max: MAX_PAGE });
    const size = optionalInteger(args.size, 24, 'size', { max: MAX_PAGE_SIZE });
    return { endpoint: SITE_ENDPOINTS.voicePrivate, body: { pn: page, rn: size } };
  }
  if (normalized === 'voice-tags') return { endpoint: SITE_ENDPOINTS.voiceTags, body: {} };
  if (normalized === 'chat-languages') {
    return { endpoint: SITE_ENDPOINTS.chatLanguages, body: { language_code: optionalString(args['language-code']) || 'zh-CN' } };
  }
  throw new TypeError(`unknown site read command: ${normalized}`);
}

export function buildSiteRequests(command, args = {}) {
  const normalized = String(command || '');
  if (normalized === 'home') return [{ name: 'balance', endpoint: SITE_ENDPOINTS.balance, body: {} }];
  if (normalized === 'subscription') {
    return [
      { name: 'benefits', endpoint: SITE_ENDPOINTS.benefits, body: {} },
      { name: 'rechargePackages', endpoint: SITE_ENDPOINTS.rechargePackages, body: {} },
      { name: 'agreement', endpoint: SITE_ENDPOINTS.agreement, body: {} },
      { name: 'products', endpoint: SITE_ENDPOINTS.products, body: {} },
    ];
  }
  if (normalized === 'voices-catalog') {
    return [
      { name: 'private', ...buildSiteRequest('voice-private', args) },
      { name: 'tags', ...buildSiteRequest('voice-tags', args) },
      { name: 'languages', ...buildSiteRequest('chat-languages', args) },
    ];
  }
  if (normalized === 'account') {
    return [
      { name: 'account', endpoint: SITE_ENDPOINTS.account, body: {} },
      { name: 'balance', endpoint: SITE_ENDPOINTS.balance, body: {} },
    ];
  }
  return [buildSiteRequest(normalized, args)];
}

function safeValue(value, depth = 0) {
  if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    if (typeof value === 'string' && /^(?:https?:\/\/|data:)/i.test(value)) return undefined;
    return value;
  }
  // Keep a bounded JSON shape even when an allowlisted field contains an
  // unexpected nested object. Primitive leaves remain useful; deep objects do
  // not become an accidental credential or URL side channel.
  if (depth > 2) return undefined;
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => safeValue(item, depth + 1)).filter((item) => item !== undefined);
  if (typeof value !== 'object') return undefined;
  const output = {};
  for (const [key, item] of Object.entries(value)) {
    if (/cookie|token|secret|password|authorization|signature|sign|session|url|key/i.test(key)) continue;
    const safe = safeValue(item, depth + 1);
    if (safe !== undefined) output[key] = safe;
  }
  return output;
}

export function sanitizeSiteData(kind, value) {
  if (Array.isArray(value)) return value.map((item) => sanitizeSiteData(kind, item));
  if (!value || typeof value !== 'object') return value;
  const fields = FIELD_ALLOWLIST[KIND_ALIASES[kind] || kind] || [];
  const output = {};
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(value, field)) continue;
    const safe = safeValue(value[field]);
    if (safe !== undefined) output[field] = safe;
  }
  return output;
}

function listItems(data) {
  return Array.isArray(data) ? data : (Array.isArray(data?.list) ? data.list : []);
}

function countFor(data, items) {
  for (const field of ['count', 'total']) {
    if (Number.isFinite(Number(data?.[field]))) return Number(data[field]);
  }
  return items.length;
}

export function summarizeSiteResponse(kind, response) {
  const data = response?.data ?? response ?? {};
  if (kind === 'qa-types') return { types: sanitizeSiteData('qaTypes', data?.type_list || []) };
  if (kind === 'qa-total') return sanitizeSiteData('qaTotal', data);
  if (kind === 'voice-tags') return sanitizeSiteData('voiceTags', data);
  if (kind === 'chat-languages') return sanitizeSiteData('chatLanguages', data);
  if (kind === 'video-tools') return sanitizeSiteData('videoTools', data);
  if (kind === 'agreement') return sanitizeSiteData('agreement', data);
  if (kind === 'balance') return sanitizeSiteData('balance', data);
  if (kind === 'account') return sanitizeSiteData('account', data);
  const items = listItems(data);
  const listKind = kind === 'private' ? 'voices'
    : kind === 'benefits' ? 'benefits'
      : kind === 'rechargePackages' ? 'rechargePackages'
        : kind === 'products' ? 'products'
          : kind === 'qa-recommend' ? 'qaRecommend'
            : kind;
  return { count: countFor(data, items), items: sanitizeSiteData(listKind, items) };
}

export function siteCommandHelp() {
  return {
    commands: [
      'site routes',
      'site home',
      'site account',
      'site live-rooms [--page N --size N --start-date YYYY-MM-DD --end-date YYYY-MM-DD]',
      'site qa|qa-types|qa-recommend|qa-total',
      'site knowledge',
      'site video-works',
      'site video-tools',
      'site drama-projects',
      'site voices-catalog',
      'site subscription',
    ],
    note: 'site commands are read-only; content creation, uploads, purchases, cloning, and video generation remain explicit workflows.',
  };
}
