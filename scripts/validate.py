"""질문 데이터 형식 검사: python3 scripts/validate.py <공개_dir> [<비공개_dir> ...]
예: python3 scripts/validate.py data/questions data/private/questions
공개 dir 하나만 주면 옆의 ../private/questions 가 있을 때 자동으로 함께 검사한다.
유료 팩 원문은 data/private (gitignore) 에만 있으므로, 비공개 dir 가 없으면 유료 팩은 건너뛴다(경고)."""
import json, sys, re, pathlib, collections, difflib

EXPECTED = {"daily": 120, "friends": 120, "work": 121, "family": 120, "church": 120, "couple": 120}
KEYS = {"id", "pack", "level", "a", "b", "followWrong", "followTarget"}
BANNED = ["술", "섹시", "키스", "야한", "정치", "대통령", "자살", "죽어", "살인", "외모", "못생"]

dirs = [pathlib.Path(a) for a in sys.argv[1:]]
if not dirs:
    sys.exit(__doc__)
if len(dirs) == 1:
    auto = dirs[0].parent / "private" / "questions"
    if auto.is_dir():
        dirs.append(auto)


def locate(pack):
    """그 팩의 ko 파일이 있는 dir (없으면 None)"""
    for d in dirs:
        if (d / f"{pack}.json").exists():
            return d
    return None


errors, warns = [], []
all_items = []

for pack, n in EXPECTED.items():
    root = locate(pack)
    if root is None:
        if pack != "daily" and len(dirs) == 1:
            warns.append(f"{pack}: 비공개 dir 가 없어 검사 건너뜀")
        else:
            errors.append(f"{pack}: 파일 없음")
        continue
    f = root / f"{pack}.json"
    data = json.loads(f.read_text(encoding="utf-8"))
    if len(data) != n:
        errors.append(f"{pack}: {len(data)}개 (기대 {n})")
    levels = collections.Counter()
    for i, q in enumerate(data, 1):
        qid = q.get("id", f"#{i}")
        if set(q) != KEYS:
            errors.append(f"{qid}: 키 불일치 {sorted(set(q) ^ KEYS)}")
        if q.get("id") != f"{pack}-{i:03d}":
            errors.append(f"{qid}: id 순서 오류 (기대 {pack}-{i:03d})")
        if q.get("pack") != pack:
            errors.append(f"{qid}: pack 값 오류")
        if q.get("level") not in (1, 2, 3):
            errors.append(f"{qid}: level 오류")
        levels[q.get("level")] += 1
        for k in ("a", "b"):
            if len(q.get(k, "")) > 20:
                errors.append(f"{qid}: {k} {len(q[k])}자 > 20")
        for k in ("followWrong", "followTarget"):
            if len(q.get(k, "")) > 40:
                warns.append(f"{qid}: {k} {len(q[k])}자 > 40")
        text = " ".join(str(q.get(k, "")) for k in ("a", "b", "followWrong", "followTarget"))
        for w in BANNED:
            if w in text:
                warns.append(f"{qid}: 금지어 의심 '{w}' → {text[:60]}")
        all_items.append(q)
    print(f"{pack}: {len(data)}개, 수위 {dict(sorted(levels.items()))}")

# ── 영어 번역 (data/questions/en/<팩>.json): 없으면 경고, 있으면 id/순서/키/한글/글자 수 검사 ──
EN_KEYS = {"id", "a", "b", "followWrong", "followTarget"}
HANGUL = re.compile(r"[가-힣ㄱ-ㅎㅏ-ㅣ]")
for pack in EXPECTED:
    root = locate(pack)
    if root is None:
        continue
    f = root / "en" / f"{pack}.json"
    if not f.exists():
        warns.append(f"en/{pack}: 영어 파일 없음 (한국어로 대체됨)")
        continue
    ko_data = json.loads((root / f"{pack}.json").read_text(encoding="utf-8"))
    en_data = json.loads(f.read_text(encoding="utf-8"))
    if len(en_data) != len(ko_data):
        errors.append(f"en/{pack}: {len(en_data)}개 (한국어 {len(ko_data)}개)")
    for i, q in enumerate(en_data):
        qid = q.get("id", f"#{i + 1}")
        if set(q) != EN_KEYS:
            errors.append(f"en/{qid}: 키 불일치 {sorted(set(q) ^ EN_KEYS)}")
        if i < len(ko_data) and q.get("id") != ko_data[i]["id"]:
            errors.append(f"en/{qid}: id 순서 오류 (기대 {ko_data[i]['id']})")
        for k in ("a", "b", "followWrong", "followTarget"):
            v = q.get(k, "")
            if not isinstance(v, str) or not v.strip():
                errors.append(f"en/{qid}: {k} 비어 있음")
                continue
            if HANGUL.search(v):
                errors.append(f"en/{qid}: {k} 에 한글 포함 → {v[:40]}")
        for k in ("a", "b"):
            if len(q.get(k, "")) > 32:
                errors.append(f"en/{qid}: {k} {len(q[k])}자 > 32")
        for k in ("followWrong", "followTarget"):
            if len(q.get(k, "")) > 80:
                errors.append(f"en/{qid}: {k} {len(q[k])}자 > 80")
    print(f"en/{pack}: {len(en_data)}개")

# 꼬리 질문 반복
fw = collections.Counter(q["followWrong"] for q in all_items if "followWrong" in q)
for s, c in fw.items():
    if c > 2:
        warns.append(f"followWrong 반복 {c}회: {s}")

# 선택지 중복·유사
pairs = [(q["id"], f'{q.get("a","")} / {q.get("b","")}') for q in all_items]
for i in range(len(pairs)):
    for j in range(i + 1, len(pairs)):
        r = difflib.SequenceMatcher(None, pairs[i][1], pairs[j][1]).ratio()
        if r > 0.8:
            warns.append(f"유사 질문 {r:.2f}: {pairs[i][0]} [{pairs[i][1]}] ~ {pairs[j][0]} [{pairs[j][1]}]")

print(f"\n오류 {len(errors)}개")
for e in errors: print("  ✗", e)
print(f"경고 {len(warns)}개")
for w in warns: print("  !", w)
sys.exit(1 if errors else 0)
