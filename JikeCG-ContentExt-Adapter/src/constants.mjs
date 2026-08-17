export const JIKECG_SITE_URL = 'https://jikecg.com';
export const JIKECG_API_BASE = 'https://api.jikecg.com/api/v1';
export const JIKECG_API_ORIGIN = 'https://api.jikecg.com';

export const JIKECG_ROUTES = Object.freeze([
  {
    id: 'content-ext',
    label: '文案提取',
    url: `${JIKECG_SITE_URL}/home/contentExt`,
    shell: 'spa',
    visible_entry: '文案提取',
  },
  {
    id: 'extract-input',
    label: '提取输入',
    url: `${JIKECG_SITE_URL}/home/contentExt`,
    shell: 'spa',
    visible_entry: '分享链接 / 文件上传',
  },
  {
    id: 'extract-logs',
    label: '提取记录',
    url: `${JIKECG_SITE_URL}/home/contentExt`,
    shell: 'spa',
    visible_entry: '提取记录',
  },
]);

export const JIKECG_ENDPOINTS = Object.freeze({
  capability: '/user/getUserFunctionPackage',
  logs: '/text/getContentExtLogList',
  detail: '/text/getContentExtLogDetail',
  deleteLog: '/text/deleteContentExtLog',
  submitUrl: '/text/urlGetText',
  uploadToken: '/common/getQiniuUploadToken',
  submitFile: '/text/uploadFileGetText',
});

export const JIKECG_ALLOWED_EXTENSIONS = Object.freeze(['.mp3', '.mp4', '.wav', '.mov']);
export const JIKECG_MAX_FILE_BYTES = 300 * 1024 * 1024;
export const JIKECG_MAX_PAGE = 10000;
export const JIKECG_MAX_PAGE_SIZE = 100;
export const JIKECG_MAX_CONTENT_CHARS = 100000;
export const JIKECG_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
export const JIKECG_DEFAULT_TIMEOUT_MS = 30000;
export const JIKECG_DEFAULT_WATCH_TIMEOUT_SECONDS = 180;
export const JIKECG_DEFAULT_WATCH_INTERVAL_SECONDS = 3;
export const JIKECG_MAX_WATCH_TIMEOUT_SECONDS = 3600;
export const JIKECG_MAX_WATCH_INTERVAL_SECONDS = 60;
