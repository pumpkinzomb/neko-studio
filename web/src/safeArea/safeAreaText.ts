import type {Locale} from '../i18n';
import type {SafeInsets, SafePlatform} from './safeModel';

// UI chrome for the safe-area preview. Platform names are product names and
// stay untranslated; no logos are drawn anywhere.

const en = {
  label: 'Safe area preview',
  platform: 'Platform guide',
  off: 'Off',
  shorts: 'YouTube Shorts',
  reels: 'Instagram Reels',
  tiktok: 'TikTok',
  margin: 'Extra margin',
  approx: 'Approximate {name} UI · preview only, not exported',
  landscape: 'Wide frame: vertical apps will crop or letterbox this cut.',
  summary: 'Keep text and faces inside: top {top}%, bottom {bottom}%, left {left}%, right {right}% reserved.',
  offSummary: 'Safe area overlay is off.',
};

const ko: typeof en = {
  label: '세이프 영역 미리보기',
  platform: '플랫폼 가이드',
  off: '끄기',
  shorts: 'YouTube Shorts',
  reels: 'Instagram Reels',
  tiktok: 'TikTok',
  margin: '추가 여백',
  approx: '{name} UI 근사치 · 미리보기 전용, 내보내기에 포함되지 않음',
  landscape: '가로 화면: 세로 앱에서는 잘리거나 레터박스가 생겨요.',
  summary: '자막과 얼굴은 안쪽에 두세요: 위 {top}%, 아래 {bottom}%, 왼쪽 {left}%, 오른쪽 {right}% 예약.',
  offSummary: '세이프 영역 오버레이가 꺼져 있어요.',
};

export type SafeText = typeof en;
export function safeText(locale: Locale): SafeText {
  return locale === 'ko' ? ko : en;
}

export function platformName(text: SafeText, platform: SafePlatform) {
  return text[platform];
}

const pct = (n: number) => String(Math.round(n * 100));

export function describeInsets(text: SafeText, platform: SafePlatform, insets: SafeInsets) {
  if (platform === 'off') return text.offSummary;
  return text.summary
    .replace('{top}', pct(insets.top))
    .replace('{bottom}', pct(insets.bottom))
    .replace('{left}', pct(insets.left))
    .replace('{right}', pct(insets.right));
}
