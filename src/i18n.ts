import { resolveTerminalMessages } from './messages';
import type { TerminalMessages } from './messages';

/**
 * 语言 / 地区注册表：locale 元数据（标签、书写方向、Intl locale、文案目录映射）。
 *
 * 目前只有中文 / 英文两套完整文案；其它语言先登记元数据并回退到英文目录，
 * 新增翻译时在 descriptor 上挂 `messages`（片片段或预设）即可。
 */

export type LocaleDirection = 'ltr' | 'rtl';

export interface LocaleDescriptor {
  code: string;
  label: string;
  dir: LocaleDirection;
  /** Intl 用的 locale（数字 / 日期格式化）；默认同 code。 */
  intlLocale?: string;
  /** 文案目录：'zh' / 'en' 预设或片段；不给回退英文。 */
  messages?: Partial<TerminalMessages> | 'zh' | 'en';
}

const registry = new Map<string, LocaleDescriptor>();

export function registerLocale(descriptor: LocaleDescriptor): void {
  if (!descriptor || !descriptor.code) throw new Error('[ice-trading-chart] registerLocale：需要 code');
  registry.set(String(descriptor.code).toLowerCase(), {
    ...descriptor,
    dir: descriptor.dir === 'rtl' ? 'rtl' : 'ltr',
  });
}

function normalize(code: string): string {
  return String(code || '').trim().replace(/_/g, '-').toLowerCase();
}

/** 按精确匹配 → 前缀匹配（zh-CN → zh）→ 英文 回退解析。 */
export function resolveLocale(code: string | undefined | null): LocaleDescriptor | null {
  const key = normalize(code || '');
  if (!key) return null;
  const exact = registry.get(key);
  if (exact) return exact;
  // zh-hant / zh-tw 之类的繁体映射
  if (key.startsWith('zh')) {
    if (/hant|tw|hk|mo/.test(key)) return registry.get('zh-tw') || registry.get('zh') || null;
    return registry.get('zh') || null;
  }
  const prefix = key.split('-')[0];
  return registry.get(prefix) || null;
}

export function getLocale(code: string): LocaleDescriptor | null {
  return registry.get(normalize(code)) || resolveLocale(code);
}

export function listLocales(): LocaleDescriptor[] {
  return Array.from(registry.values());
}

export function isRtlLocale(code: string): boolean {
  const found = resolveLocale(code);
  return !!found && found.dir === 'rtl';
}

/** 把 locale 写到根元素（lang / dir），返回解析出的描述符；未知 locale 回退英文。 */
export function applyLocale(code: string, root?: HTMLElement | null): LocaleDescriptor | null {
  const found = resolveLocale(code) || registry.get('en') || null;
  if (!found) return null;
  const target = root || (typeof document !== 'undefined' ? document.documentElement : null);
  if (target) {
    target.setAttribute('lang', found.code);
    target.setAttribute('dir', found.dir);
  }
  return found;
}

/** 按 locale 取文案目录（未知回退英文；中文系走中文目录）。 */
export function messagesForLocale(code: string | undefined): TerminalMessages {
  const found = resolveLocale(code);
  if (!found) return resolveTerminalMessages('en');
  if (found.messages) return resolveTerminalMessages(found.messages);
  return resolveTerminalMessages(found.dir === 'ltr' && /^zh/.test(normalize(found.code)) ? 'zh' : 'en');
}

const BUILTIN_LOCALES: LocaleDescriptor[] = [
  { code: 'zh', label: '简体中文', dir: 'ltr', intlLocale: 'zh-CN', messages: 'zh' },
  { code: 'zh-TW', label: '繁體中文', dir: 'ltr', intlLocale: 'zh-TW', messages: 'zh' },
  { code: 'en', label: 'English', dir: 'ltr', intlLocale: 'en-US', messages: 'en' },
  { code: 'ja', label: '日本語', dir: 'ltr', intlLocale: 'ja-JP', messages: 'en' },
  { code: 'ko', label: '한국어', dir: 'ltr', intlLocale: 'ko-KR', messages: 'en' },
  { code: 'es', label: 'Español', dir: 'ltr', intlLocale: 'es-ES', messages: 'en' },
  { code: 'ar', label: 'العربية', dir: 'rtl', intlLocale: 'ar-SA', messages: 'en' },
  { code: 'he', label: 'עברית', dir: 'rtl', intlLocale: 'he-IL', messages: 'en' },
];

for (const locale of BUILTIN_LOCALES) registerLocale(locale);
