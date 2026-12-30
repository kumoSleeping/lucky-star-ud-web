#!/usr/bin/env python3
"""Strict validator & maintenance gate for LSUD l10n artifacts (zero external deps)."""
import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

DEFAULT_ROOT = Path(__file__).resolve().parent.parent

CONTROL_RE = re.compile(r"\\[NnVvCcGg]\[\d+\]|\\[.|!><^$]|%\d*\$?[sd]")
REDIRECT_RE = re.compile(r"vertexaisearch\.cloud\.google\.com|grounding-api-redirect", re.I)
BLOG_ONLY_RE = re.compile(r"qwer194\.blog59\.fc2\.com", re.I)

ALLOWED_CATEGORIES = {
    "meme_2ch", "niconico", "gundam_seed", "lucky_star",
    "anime_game_parody", "cameo", "net_slang_2008",
    "original_typo", "language_pun", "mechanics_note",
}
ALLOWED_CONFIDENCE = {"verified", "partial", "needs_check"}

PLAYER_ID_RE = re.compile(r"(?:DB|SYS|MAPINFO|SCRIPT):[A-Za-z0-9_:]+|Map\d{3}(?::E\d{3})?|(?:CE|TR)\d{3}(?::P\d+)?|E\d{3}:P\d+|C\d{4}")
PLAYER_MD_RE = re.compile(r"\*\*|`")
PLAYER_FILE_RE = re.compile(r"\.(?:png|rvdata|json|txt|wav|mp3|ogg|mid)\b|Graphics/|Audio/|lsud説明書|image_l10n_manifest|cast\d|tukasaset|lsuded22|384x192", re.I)
STALE_TERMS = (
    "贫化铀", "戴亚先生", "百吨之王", "星光爆裂炮", "击锤妙尔尼",
    "康德神殿", "索利杜斯光盾", "鼓鸣之云", "序列魔法", "靠睡觉重来",
    "平胸枪手", "平胸猎人", "賢者の舞", "马呜马呜", "结局开发室",
)
EDITOR_TONE_RE = re.compile(r"务必|严禁|切勿误作|待补外部链接|建议译|推荐译|子代理|拍板|Shiori|Ayano|Botan|Sakichi|勿改春日部|禁脑补|待核|待查|\bpartial\b|\bneeds_check\b")

# Known visible script strings (Vocab idx 2 + 9 battle/system messages + Main:8 optional)
VISIBLE_CUSTOM_SCRIPT_LINES = {
    (98, 15), (98, 16), (98, 17),
    (100, 15),
    (105, 21),
    (106, 16), (106, 18), (106, 22), (106, 27),
}


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def build_source_maps(src: Path):
    ids: dict[str, str | list[str]] = {}
    required_db_ids: set[str] = set()
    required_ce_tr_script_ids: set[str] = set()
    jp_to_db_name_keys: dict[str, list[str]] = {}

    db = load_json(src / "db.json")
    for k, v in db.get("map_infos", {}).items():
        key = f"MAPINFO:{k}:name"
        ids[key] = v["name"]
        if v["name"].strip():
            required_db_ids.add(key)
            jp_to_db_name_keys.setdefault(v["name"], []).append(key)

    for tbl in ("actors", "classes", "skills", "items", "weapons", "armors", "enemies", "states"):
        for rec in db.get(tbl, []):
            oid = rec["id"]
            for field, val in rec.items():
                if field != "id" and isinstance(val, str):
                    key = f"DB:{tbl.capitalize()}:{oid}:{field}"
                    ids[key] = val
                    if val.strip():
                        required_db_ids.add(key)
                        if field == "name":
                            jp_to_db_name_keys.setdefault(val, []).append(key)

    sys_d = db.get("system", {})
    if "game_title" in sys_d:
        ids["SYS:game_title"] = sys_d["game_title"]
        if sys_d["game_title"].strip():
            required_db_ids.add("SYS:game_title")
    for k, v in sys_d.get("terms", {}).items():
        key = f"SYS:term:{k}"
        ids[key] = v
        if v.strip():
            required_db_ids.add(key)
    for i, v in enumerate(sys_d.get("elements", [])):
        if v:
            key = f"SYS:element:{i}"
            ids[key] = v
            required_db_ids.add(key)
    for i, v in enumerate(sys_d.get("weapon_types", [])):
        if v:
            ids[f"SYS:weapon_type:{i}"] = v
    for i, v in enumerate(sys_d.get("armor_types", [])):
        if v:
            ids[f"SYS:armor_type:{i}"] = v

    for ce in load_json(src / "common_events.json"):
        for e in ce["entries"]:
            val = e.get("lines") or e.get("choices") or e.get("name", "")
            ids[e["id"]] = val
            required_ce_tr_script_ids.add(e["id"])
    for tr in load_json(src / "troops.json"):
        for pg in tr["pages"]:
            for e in pg["entries"]:
                val = e.get("lines") or e.get("choices") or e.get("name", "")
                ids[e["id"]] = val
                required_ce_tr_script_ids.add(e["id"])
    for sc in load_json(src / "scripts_strings.json"):
        idx = sc["script_idx"]
        for h in sc["hits"]:
            key = f"SCRIPT:{idx}:L{h['line']}"
            ids[key] = h["literal"]
            if idx == 2 or (idx, h["line"]) in VISIBLE_CUSTOM_SCRIPT_LINES:
                required_ce_tr_script_ids.add(key)
    for mp in sorted((src / "maps").glob("Map*.json")):
        data = load_json(mp)
        for ev in data["events"]:
            for pg in ev["pages"]:
                for e in pg["entries"]:
                    ids[e["id"]] = e.get("lines") or e.get("choices") or e.get("name", "")

    return ids, required_db_ids, required_ce_tr_script_ids, jp_to_db_name_keys


def extract_controls(val) -> Counter:
    if isinstance(val, list):
        val = "\n".join(str(x) for x in val)
    return Counter(CONTROL_RE.findall(str(val)))


def check_urls(obj, label: str, errors: list[str]):
    raw = json.dumps(obj, ensure_ascii=False)
    for m in REDIRECT_RE.finditer(raw):
        errors.append(f"{label}: contains temporary redirect URL marker '{m.group(0)}'")
        break


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT, help="Path to l10n/ directory")
    parser.add_argument("--source", type=Path, default=None, help="Path to source/ directory (defaults to <root>/source)")
    args = parser.parse_args()

    root: Path = args.root.resolve()
    src: Path = (args.source or (root / "source")).resolve()

    errors: list[str] = []
    warnings: list[str] = []

    src_ids, req_db, req_ce_tr, jp_to_db = build_source_maps(src)
    print(f"[INFO] root={root}")
    print(f"[INFO] Loaded {len(src_ids)} valid source IDs (req_db={len(req_db)}, req_ce_tr_script={len(req_ce_tr)}).")

    # 1. style_table.json
    banned: list[str] = []
    st_path = root / "style_table.json"
    if st_path.exists():
        try:
            st = load_json(st_path)
            for req in ("version", "era_target", "references", "global_rules", "characters", "banned_modern_slang"):
                if req not in st:
                    errors.append(f"style_table.json missing required key: {req}")
            check_urls(st, "style_table.json", errors)
            banned = [x["term"] for x in st.get("banned_modern_slang", []) if isinstance(x, dict) and x.get("term")]
            print(f"[OK] style_table.json: {len(st.get('characters', []))} characters, {len(st.get('references', []))} refs, {len(banned)} banned slang")
        except Exception as e:
            errors.append(f"style_table.json parse error: {e}")

    # 2. Load db_zh early for cross-check with glossary
    db_zh_entries = {}
    db_zh_path = root / "translations" / "db_zh.json"
    if db_zh_path.exists():
        try:
            db_zh_entries = load_json(db_zh_path).get("entries", {})
            missing_db = sorted(req_db - set(db_zh_entries.keys()))
            if missing_db:
                errors.append(f"db_zh.json missing {len(missing_db)} required keys (e.g. {missing_db[:5]})")
        except Exception as e:
            errors.append(f"db_zh.json parse error: {e}")
    else:
        errors.append("Missing translations/db_zh.json")

    ce_tr_path = root / "translations" / "ce_tr_scripts_zh.json"
    if ce_tr_path.exists():
        try:
            ce_entries = load_json(ce_tr_path).get("entries", {})
            missing_ce = sorted(req_ce_tr - set(ce_entries.keys()))
            if missing_ce:
                errors.append(f"ce_tr_scripts_zh.json missing {len(missing_ce)} required keys (e.g. {missing_ce[:5]})")
        except Exception as e:
            errors.append(f"ce_tr_scripts_zh.json parse error: {e}")
    else:
        errors.append("Missing translations/ce_tr_scripts_zh.json")

    # 3. master_glossary.json (redirect gate + blog-only gate + db_zh consistency gate!)
    gl_path = root / "master_glossary.json"
    gl_count = 0
    forbidden_name_pairs: list[tuple[str, str, str]] = []  # (jp_term, bad_zh, canonical_zh)
    if gl_path.exists():
        try:
            mg = load_json(gl_path)
            check_urls(mg, "master_glossary.json", errors)
            gl_mm = 0
            gl_conf = Counter()
            for g in mg.get("entries", []):
                gl_count += 1
                gid = g.get("id", f"<idx {gl_count}>")
                urls = [s.get("url", "") for s in g.get("sources", []) if isinstance(s, dict)]
                if g.get("confidence") == "verified":
                    if not urls:
                        errors.append(f"{gid} (glossary) marked verified with no sources")
                    elif all(BLOG_ONLY_RE.search(u) for u in urls):
                        errors.append(f"{gid} (glossary) marked verified using only author blog URL")
                gl_conf[g.get("confidence")] += 1
                jp = g.get("jp", "")
                gzh = g.get("zh_recommended", "")
                if jp in jp_to_db and db_zh_entries:
                    db_vals = {str(db_zh_entries[k]["zh"]) for k in jp_to_db[jp] if k in db_zh_entries}
                    if db_vals and gzh not in db_vals:
                        gl_mm += 1
                        errors.append(f"{gid} glossary mismatch for '{jp}': glossary='{gzh}' vs db_zh={sorted(db_vals)}")
                # Split compound jp terms ("こなた（泉こなた）" / "陵桜学園 / 桜藤祭 / 糟日部") and strip notes from zh_forbidden
                jp_tokens = [t.strip() for t in re.split(r"[（）()/／、]", jp) if t.strip() and len(t.strip()) >= 2]
                for bad in g.get("zh_forbidden", []):
                    if not isinstance(bad, str):
                        continue
                    bad_clean = re.sub(r"[（(].*?[）)]", "", bad).strip()
                    if len(bad_clean) >= 2 and jp_tokens:
                        for jt in jp_tokens:
                            forbidden_name_pairs.append((jt, bad_clean, gzh))
            print(f"[OK] master_glossary.json: {gl_count} entries | conf={dict(gl_conf)} | db_mismatch={gl_mm}")
        except Exception as e:
            errors.append(f"master_glossary.json parse error: {e}")

    # 4. master_annotations.json
    an_path = root / "annotations" / "master_annotations.json"
    known_an_ids = set()
    if an_path.exists():
        try:
            an = load_json(an_path)
            check_urls(an, "master_annotations.json", errors)
            conf_cnt = Counter()
            cat_cnt = Counter()
            for idx, e in enumerate(an.get("entries", [])):
                eid = e.get("id", f"<idx {idx}>")
                if not re.match(r"^AN-\d{4,}$", str(eid)):
                    errors.append(f"Annotation bad id: {eid}")
                if eid in known_an_ids:
                    errors.append(f"Duplicate annotation id: {eid}")
                known_an_ids.add(eid)
                for req in ("id", "term_jp", "term_zh", "category", "brief", "detail", "refs", "confidence", "sources"):
                    if req not in e:
                        errors.append(f"{eid} missing {req}")
                if e.get("category") not in ALLOWED_CATEGORIES:
                    errors.append(f"{eid} invalid category: {e.get('category')}")
                if e.get("confidence") not in ALLOWED_CONFIDENCE:
                    errors.append(f"{eid} invalid confidence: {e.get('confidence')}")
                if len(str(e.get("brief", ""))) > 80:
                    errors.append(f"{eid} brief > 80 chars ({len(e['brief'])})")
                urls = [s.get("url", "") for s in e.get("sources", []) if isinstance(s, dict)]
                if e.get("confidence") == "verified":
                    if not urls:
                        errors.append(f"{eid} marked verified without sources")
                    elif all(BLOG_ONLY_RE.search(u) for u in urls):
                        errors.append(f"{eid} marked verified using only author blog URL")
                for ref in e.get("refs", []):
                    base_ref = ref.split("#")[0]
                    if base_ref not in src_ids and not ref.startswith(("README:", "AUDIO:", "GRAPHIC:", "SCRIPT_FILE:")):
                        errors.append(f"{eid} unknown ref: {ref}")
                # Player-facing cleanliness gates!
                for pf in ("term_zh", "brief", "detail", "translation_note"):
                    pv = str(e.get(pf, ""))
                    if not pv:
                        continue
                    if pf != "term_zh":
                        if (m := PLAYER_ID_RE.search(pv)):
                            errors.append(f"{eid}.{pf} leaks internal ID '{m.group(0)}'")
                        if (m := PLAYER_MD_RE.search(pv)):
                            errors.append(f"{eid}.{pf} leaks markdown '{m.group(0)}'")
                        if (m := PLAYER_FILE_RE.search(pv)):
                            errors.append(f"{eid}.{pf} leaks filename/path '{m.group(0)}'")
                    if (m := EDITOR_TONE_RE.search(pv)):
                        errors.append(f"{eid}.{pf} has editor/internal note '{m.group(0)}'")
                    for st_term in STALE_TERMS:
                        if st_term in pv:
                            errors.append(f"{eid}.{pf} uses stale term '{st_term}'")
                conf_cnt[e.get("confidence")] += 1
                cat_cnt[e.get("category")] += 1
            print(f"[OK] master_annotations.json: {len(known_an_ids)} entries | conf={dict(conf_cnt)} | cats={dict(cat_cnt)}")
        except Exception as e:
            errors.append(f"master_annotations.json parse error: {e}")

    # 4b. Translated maps manifest check (bidirectional: detects both deleted and unregistered maps!)
    maps_manifest_path = root / "translations" / "maps" / "manifest.json"
    if maps_manifest_path.exists():
        try:
            mm = load_json(maps_manifest_path)
            listed = set(mm.get("completed_maps", []))
            on_disk = {p.name for p in (root / "translations" / "maps").glob("Map*_zh.json")}
            for fn in sorted(listed - on_disk):
                errors.append(f"translations/maps/{fn} listed in manifest.json is missing!")
            for fn in sorted(on_disk - listed):
                errors.append(f"translations/maps/{fn} exists on disk but is not listed in manifest.json!")
        except Exception as e:
            errors.append(f"translations/maps/manifest.json parse error: {e}")

    # 5. All translation JSON files (hard errors on bad_id, ctrl_mismatch, banned slang, stale/forbidden names!)
    trans_files = [p for p in sorted((root / "translations").rglob("*.json")) if p.name != "manifest.json"] if (root / "translations").exists() else []
    total_tr = 0
    for tf in trans_files:
        try:
            td = load_json(tf)
            ents = td.get("entries", {})
            total_tr += len(ents)
            bad_id = 0
            ctrl_mismatch = 0
            slang_hits = 0
            name_hits = 0
            for k, v in ents.items():
                if isinstance(v, dict) and "annotations" in v:
                    errors.append(f"{tf.name}: forbidden inline 'annotations' field at {k} (use master_annotations.json refs only)")
                zh_txt = "\n".join(v.get("zh", [])) if isinstance(v.get("zh"), list) else str(v.get("zh", ""))
                if k not in src_ids:
                    bad_id += 1
                    errors.append(f"{tf.name}: unknown ID {k}")
                else:
                    src_val = src_ids[k]
                    src_txt = "\n".join(src_val) if isinstance(src_val, list) else str(src_val)
                    sc = extract_controls(src_val)
                    zc = extract_controls(v.get("zh", ""))
                    if sc != zc:
                        ctrl_mismatch += 1
                        errors.append(f"{tf.name}: control/placeholder mismatch at {k}: src={dict(sc)} zh={dict(zc)}")
                    for jp_term, bad_zh, canon in forbidden_name_pairs:
                        if jp_term in src_txt and bad_zh in zh_txt:
                            name_hits += 1
                            errors.append(f"{tf.name}: forbidden name '{bad_zh}' for '{jp_term}' (use '{canon}') at {k}")
                for term in banned:
                    if term and term in zh_txt:
                        slang_hits += 1
                        errors.append(f"{tf.name}: banned slang '{term}' at {k}")
                for st_term in STALE_TERMS:
                    if st_term in zh_txt:
                        name_hits += 1
                        errors.append(f"{tf.name}: stale term '{st_term}' at {k}")
            print(f"[OK] {tf.relative_to(root)}: {len(ents)} entries (bad_id={bad_id}, ctrl_mismatch={ctrl_mismatch}, slang={slang_hits}, name_err={name_hits})")
        except Exception as e:
            errors.append(f"{tf.name} parse error: {e}")

    print(f"\n[SUMMARY] translations={total_tr}, glossary={gl_count}, annotations={len(known_an_ids)}, errors={len(errors)}, warnings={len(warnings)}")
    for er in errors[:40]:
        print("  ERROR:", er)
    for wr in warnings[:20]:
        print("  WARN:", wr)
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
