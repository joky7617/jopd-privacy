#!/usr/bin/env python3
"""자기앞엽서 「축제가 열린 날」 우표용 전국 축제 목록 만들기.

한국관광공사 TourAPI(국문 관광정보 서비스) 행사정보조회(searchFestival2)를 받아
fest/<해>.tsv 로 쓴다. 앱은 이 파일을 통째로 받아 기기 안에서만 맞춰 본다 (위치를 보내지 않는다).

- 인증키는 저장소 비밀값 TOUR_API_KEY (공공데이터포털 '일반 인증키(Decoding)'). 없으면 아무것도 하지 않는다.
- 이미 있는 줄은 지우지 않는다: 지난 축제가 API 에서 빠져도 기록이 남게 (같은 id 는 새 값으로 바꾼다).
- 형식: 첫 줄 "#jagiap-fest v1 ...", 그다음 "id\t이름\t시작(yyyyMMdd)\t끝\t위도\t경도" (앱 Festival.parse 와 같게).
"""
import datetime as dt
import json
import os
import sys
import time
import urllib.parse
import urllib.error
import urllib.request

API = "https://apis.data.go.kr/B551011/KorService2/searchFestival2"
HEADER = "#jagiap-fest v1"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "fest")
ROWS = 500
# [확정] 45일 넘게 이어지는 행사(상설 공연·연중 프로그램·수문장 교대식 등)는 뺀다.
# "축제가 열린 날"이 날마다 붙으면 우표가 특별하지 않으므로.
MAX_DAYS = 45


def fetch(key, start):
    """eventStartDate 이후 행사 전부 (쪽마다 받아 모은다)"""
    items, page = [], 1
    while True:
        q = urllib.parse.urlencode({
            "serviceKey": key, "MobileOS": "ETC", "MobileApp": "jagiap", "_type": "json",
            "numOfRows": ROWS, "pageNo": page, "arrange": "A", "eventStartDate": start,
        })
        req = urllib.request.Request(f"{API}?{q}", headers={"User-Agent": "Mozilla/5.0 (jagiap festival list)", "Accept": "application/json"})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    raw = r.read().decode("utf-8", "replace")
                try:
                    data = json.loads(raw)
                except ValueError:
                    # 인증 오류 등은 JSON 이 아니라 XML 로 온다 → 그대로 보여 준다
                    raise RuntimeError(f"JSON 이 아닌 응답: {raw[:400]}")
                break
            except urllib.error.HTTPError as e:
                detail = e.read().decode("utf-8", "replace")[:400]
                print(f"HTTP {e.code} {e.reason} / 응답: {detail}", file=sys.stderr)
                if attempt == 2:
                    raise
                time.sleep(5)
            except Exception as e:  # 잠깐 끊긴 것은 다시
                if attempt == 2:
                    raise
                print(f"다시 시도 ({e})", file=sys.stderr)
                time.sleep(5)
        body = data.get("response", {}).get("body", {})
        if not body:
            raise RuntimeError(f"응답이 이상해요: {str(data)[:300]}")
        got = body.get("items") or {}
        got = got.get("item", []) if isinstance(got, dict) else []
        if isinstance(got, dict):
            got = [got]
        items += got
        total = int(body.get("totalCount") or 0)
        if page * ROWS >= total or not got:
            return items
        page += 1


def ymd(s):
    s = str(s or "").strip()
    try:
        return dt.date(int(s[:4]), int(s[4:6]), int(s[6:8])) if len(s) == 8 else None
    except ValueError:
        return None


def clean(s):
    return " ".join(str(s or "").replace("\t", " ").split())


def rows_of(items):
    out = {}
    for it in items:
        cid, name = clean(it.get("contentid")), clean(it.get("title"))
        s, e = ymd(it.get("eventstartdate")), ymd(it.get("eventenddate"))
        try:
            lat, lon = float(it.get("mapy")), float(it.get("mapx"))
        except (TypeError, ValueError):
            continue
        if not cid or not name or s is None or not (33 <= lat <= 39 and 124 <= lon <= 132):
            continue
        e = e if e and e >= s else s
        if (e - s).days + 1 > MAX_DAYS:
            continue
        out[cid] = (cid, name, s, e, round(lat, 5), round(lon, 5))
    return out


def read(path):
    rows = {}
    if not os.path.exists(path):
        return rows
    with open(path, encoding="utf-8") as f:
        for line in f.read().splitlines()[1:]:
            p = line.split("\t")
            if len(p) >= 6 and ymd(p[2]):
                rows[p[0]] = (p[0], p[1], ymd(p[2]), ymd(p[3]) or ymd(p[2]), float(p[4]), float(p[5]))
    return rows


def write(path, year, rows, today):
    lines = [f"{HEADER} year={year} updated={today.isoformat()} source=한국관광공사 TourAPI"]
    for r in sorted(rows.values(), key=lambda r: (r[2], r[0])):
        lines.append("\t".join([r[0], r[1], r[2].strftime("%Y%m%d"), r[3].strftime("%Y%m%d"), f"{r[4]:.5f}", f"{r[5]:.5f}"]))
    text = "\n".join(lines) + "\n"
    old = open(path, encoding="utf-8").read() if os.path.exists(path) else None
    # 날짜만 바뀐 머리줄 때문에 커밋이 생기지 않게: 내용이 같으면 그대로 둔다
    if old is not None and old.split("\n", 1)[-1] == text.split("\n", 1)[-1]:
        return False
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    return True


def main():
    key = os.environ.get("TOUR_API_KEY", "").strip()
    # 공공데이터포털 'Encoding' 키(%2B·%3D 가 든 것)를 넣었으면 풀어서 쓴다 (그대로 두면 두 번 인코딩돼 거절된다)
    if "%" in key:
        key = urllib.parse.unquote(key)
        print("Encoding 키로 보여 풀어서 씀")
    print(f"키 길이 {len(key)}")
    if not key:
        print("TOUR_API_KEY 가 없어 건너뜀")
        return 0
    today = dt.date.today()
    years = {today.year} | ({today.year - 1} if today.month == 1 else set()) | ({today.year + 1} if today.month == 12 else set())
    fresh = rows_of(fetch(key, f"{min(years) - 1}1201"))
    print(f"받은 행사 {len(fresh)}개")
    os.makedirs(OUT, exist_ok=True)
    for y in sorted(years):
        path = os.path.join(OUT, f"{y}.tsv")
        rows = {k: r for k, r in read(path).items() if (r[3] - r[2]).days + 1 <= MAX_DAYS}
        lo, hi = dt.date(y, 1, 1), dt.date(y, 12, 31)
        for cid, r in fresh.items():
            if r[2] <= hi and r[3] >= lo:
                rows[cid] = r
        changed = write(path, y, rows, today)
        print(f"{y}: {len(rows)}개{' (바뀜)' if changed else ''}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
