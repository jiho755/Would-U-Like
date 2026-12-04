import { getLang } from './i18n';

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** ko: YYYY.MM.DD / en: Dec 4, 2026 (결과 페이지/카드 공통. 캔버스 코드와 분리해 가볍게 둔다) */
export const formatDate = (d: Date): string =>
  getLang() === 'en'
    ? `${MONTHS_EN[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
    : `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
