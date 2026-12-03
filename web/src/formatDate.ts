/** YYYY.MM.DD (결과 페이지/카드 공통. 캔버스 코드와 분리해 가볍게 둔다) */
export const formatDate = (d: Date): string =>
  `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
