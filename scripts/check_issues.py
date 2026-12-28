"""issues.json 점검 스크립트

사용법:
  python scripts/check_issues.py            # 전체 점검 (형식·필수 필드·중복 id·링크·최신성)
  python scripts/check_issues.py --summary  # 호 목록만 요약
  python scripts/check_issues.py --topics   # 주제어(topics) 표기 목록 (표기 통일 확인용)

종료 코드: 오류가 있으면 1, 경고만 있으면 0
"""
import json
import sys
import datetime as dt
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATS = {'daily', 'weekly', 'monthly', 'outlook'}
LINK_TYPES = {'기사', '논문', '공식', '기고', '보도자료', '보고서'}


def kst_today():
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=9)).date()


def load():
    return json.loads((ROOT / 'issues.json').read_text(encoding='utf-8'))


def cid(c, iss, i):
    return c.get('id') or f"{iss['id']}-{i}"


def summary(d):
    for iss in sorted(d['issues'], key=lambda i: (i['cat'], i['key'])):
        n = sum(1 for c in iss.get('cards', []) if not c.get('cover'))
        print(f"{iss['cat']:8} {iss['id']:22} {iss.get('label',''):24} 카드 {n:2}장  업데이트 {iss.get('updated','')}")


def topics(d):
    cnt = Counter()
    for iss in d['issues']:
        for c in iss.get('cards', []):
            cnt.update(c.get('topics', []))
    low = defaultdict(set)
    for t in cnt:
        low[t.lower().replace(' ', '')].add(t)
    for t, n in cnt.most_common():
        print(f"{n:3}  {t}")
    dup = [v for v in low.values() if len(v) > 1]
    if dup:
        print('\n[경고] 같은 주제의 다른 표기:', '; '.join(' / '.join(sorted(v)) for v in dup))


def check(d):
    errs, warns = [], []
    ids, cids = Counter(), Counter()
    for iss in d.get('issues', []):
        iid = iss.get('id', '?')
        ids[iid] += 1
        for f in ('id', 'cat', 'key', 'label', 'updated', 'cards'):
            if f not in iss:
                errs.append(f'{iid}: 호에 `{f}` 없음')
        if iss.get('cat') not in CATS:
            errs.append(f"{iid}: cat 값이 이상함 ({iss.get('cat')})")
        if iss.get('cat') and not iid.startswith(iss['cat'] + '-'):
            warns.append(f'{iid}: id가 cat으로 시작하지 않음')
        cards = iss.get('cards', [])
        if not cards or not cards[0].get('cover'):
            warns.append(f'{iid}: 첫 카드가 요약 카드(cover)가 아님')
        for i, c in enumerate(cards):
            if c.get('cover'):
                continue
            k = cid(c, iss, i)
            cids[f'{iid}/{k}'] += 1
            where = f'{iid}/{k}'
            if not c.get('id'):
                warns.append(f'{where}: 카드 id 없음 (알림 중복 위험)')
            if not c.get('title'):
                errs.append(f'{where}: 제목 없음')
            if not c.get('topics'):
                warns.append(f'{where}: topics 없음 (관심 알림 매칭 불가)')
            links = c.get('links', [])
            if not links:
                warns.append(f'{where}: 원문 링크 없음')
            for l in links:
                u = str(l.get('url', ''))
                if not u.startswith(('https://', 'http://')):
                    errs.append(f"{where}: 잘못된 링크 {u}")
                if l.get('type') and l['type'] not in LINK_TYPES:
                    warns.append(f"{where}: 링크 type '{l['type']}'")
    for k, n in ids.items():
        if n > 1:
            errs.append(f'호 id 중복: {k} ({n}번)')
    for k, n in cids.items():
        if n > 1:
            errs.append(f'카드 id 중복: {k} ({n}번)')

    today = kst_today()
    have = set(ids)
    if f'daily-{today:%Y-%m-%d}' not in have:
        warns.append(f'오늘({today}) 일간 호 없음 (09:00 이전이면 정상)')
    # 최근 14일 중 빠진 일간 (첫 일간 호 이후만)
    first = min((k[6:] for k in have if k.startswith('daily-')), default=f'{today}')
    days = [today - dt.timedelta(days=n) for n in range(1, 15)]
    gaps = [f'{x:%m-%d}' for x in days if f'{x}' > first and f'daily-{x:%Y-%m-%d}' not in have]
    if gaps:
        warns.append('최근 14일 중 일간 호가 없는 날: ' + ', '.join(reversed(gaps)))
    y, w, _ = (today - dt.timedelta(days=today.weekday() + 1)).isocalendar()
    if f'weekly-{y}-W{w:02d}' not in have:
        warns.append(f'지난주 주간 호(weekly-{y}-W{w:02d}) 없음')
    return errs, warns


def main():
    d = load()
    if '--summary' in sys.argv:
        return summary(d)
    if '--topics' in sys.argv:
        return topics(d)
    errs, warns = check(d)
    for e in errs:
        print('[오류]', e)
    for w in warns:
        print('[경고]', w)
    print(f'\n호 {len(d["issues"])}개 · 오류 {len(errs)} · 경고 {len(warns)}')
    sys.exit(1 if errs else 0)


if __name__ == '__main__':
    main()
