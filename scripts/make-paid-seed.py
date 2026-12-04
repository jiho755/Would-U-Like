#!/usr/bin/env python3
"""유료 팩 시드 SQL 생성: python3 scripts/make-paid-seed.py <private_questions_dir>
ko 는 <dir>/<팩>.json, en 은 <dir>/en/<팩>.json. upsert 한 문장을 stdout 으로 출력한다 (커밋하지 않는다)."""
import json, pathlib, sys

PACKS = ["friends", "work", "family", "church", "couple"]
KO_KEYS = ("a", "b", "followWrong", "followTarget")


def lit(obj):
    """jsonb 리터럴: 작은따옴표를 두 번 써서 이스케이프 (standard_conforming_strings=on 이면 백슬래시는 그대로)."""
    s = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    return "'" + s.replace("'", "''") + "'::jsonb"


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    root = pathlib.Path(sys.argv[1])
    rows = []
    for pack in PACKS:
        ko = json.loads((root / f"{pack}.json").read_text(encoding="utf-8"))
        en_file = root / "en" / f"{pack}.json"
        en = {q["id"]: q for q in json.loads(en_file.read_text(encoding="utf-8"))} if en_file.exists() else {}
        for q in ko:
            e = en.get(q["id"])
            en_sql = lit({k: e[k] for k in KO_KEYS}) if e else "null"
            id_sql = "'" + q["id"].replace("'", "''") + "'"
            rows.append(f"({id_sql}, '{pack}', {int(q['level'])}, {lit({k: q[k] for k in KO_KEYS})}, {en_sql})")
    print("insert into public.pack_questions (id, pack, level, ko, en) values")
    print(",\n".join(rows))
    print("on conflict (id) do update set pack = excluded.pack, level = excluded.level,"
          " ko = excluded.ko, en = excluded.en, updated_at = now();")


main()
