"""질문 데이터 형식 검사: python3 validate.py <questions_dir>"""
import json, sys, re, pathlib, collections, difflib

EXPECTED = {"daily": 120, "friends": 120, "work": 121, "family": 120, "church": 120, "couple": 120}
KEYS = {"id", "pack", "level", "a", "b", "followWrong", "followTarget"}
BANNED = ["술", "섹시", "키스", "야한", "정치", "대통령", "자살", "죽어", "살인", "외모", "못생"]

root = pathlib.Path(sys.argv[1])
errors, warns = [], []
all_items = []

for pack, n in EXPECTED.items():
    f = root / f"{pack}.json"
    if not f.exists():
        errors.append(f"{pack}: 파일 없음")
        continue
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
