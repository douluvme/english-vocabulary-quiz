// 주차 관련 순수 함수. 날짜는 'YYYY-MM-DD' 문자열로만 다룬다(타임존 이슈 방지).

export function parseIsoDate(iso: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const date = new Date(Date.UTC(y, m - 1, d));
  // 2월 30일 같은 존재하지 않는 날짜 거르기
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return { y, m, d };
}

export function isMonday(iso: string): boolean {
  const p = parseIsoDate(iso);
  if (!p) return false;
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() === 1;
}

/** 시작 월요일 기준 "N월 M주". 월은 월요일이 속한 달, 주차는 ceil(일자 / 7). */
export function weekLabel(startIso: string): string {
  const p = parseIsoDate(startIso);
  if (!p) return startIso;
  return `${p.m}월 ${Math.ceil(p.d / 7)}주`;
}

/** 화면 표시용: "12월 1주 (12/1~)" */
export function weekLabelWithDate(startIso: string): string {
  const p = parseIsoDate(startIso);
  if (!p) return startIso;
  return `${weekLabel(startIso)} (${p.m}/${p.d}~)`;
}

/** 오늘 또는 그 이전의 가장 가까운 월요일 (업로드 화면 기본값). */
export function mostRecentMonday(now: Date = new Date()): string {
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const back = (d.getUTCDay() + 6) % 7; // 월=0, 일=6
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}
