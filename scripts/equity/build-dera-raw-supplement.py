#!/usr/bin/env python3
"""
Stream official SEC DERA Financial Statement Data Sets (YYYYqN.zip) into compact per-CIK
RawXbrlStatementFact[] JSON files consumed by src/lib/equity/secXbrlRawSupplement.ts.

Design principles:
- Zero date guessing: exact (start, end) duration spans and instant dates are anchored
  against SEC companyfacts.zip for the same (cik, accn, filed, rounded_end, qtrs).
- Low disk footprint: downloads and processes one quarterly archive at a time and deletes
  the raw zip afterward unless --keep-zips is set (peak disk < 250 MB).
- Resumable per quarter: writes a per-quarter .done marker + compact .jsonl shard, then
  merges all shards into per-CIK CIK##########.json files at the end.
"""
import argparse
import collections
import csv
import datetime
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

csv.field_size_limit(8 * 1024 * 1024)

UA = {"User-Agent": os.environ.get("SEC_USER_AGENT", "finance-site/1.0 (ops@finance-site.local)")}
DERA_BASE = "https://www.sec.gov/files/dera/data/financial-statement-data-sets"

SHARE_EPS_TAGS = {
    "EarningsPerShareDiluted",
    "EarningsPerShareBasic",
    "EarningsPerShareBasicAndDiluted",
    "IncomeLossFromContinuingOperationsPerDilutedShare",
    "IncomeLossFromContinuingOperationsPerBasicShare",
    "WeightedAverageNumberOfDilutedSharesOutstanding",
    "WeightedAverageNumberOfSharesOutstandingBasic",
    "WeightedAverageNumberOfShareOutstandingBasicAndDiluted",
    "WeightedAverageLimitedPartnershipUnitsOutstandingDiluted",
    "WeightedAverageLimitedPartnershipUnitsOutstanding",
    "CommonStockSharesOutstanding",
    "EntityCommonStockSharesOutstanding",
}
DIM_DEBT_TAGS = {"LongTermDebt", "LongTermDebtNoncurrent"}

RE_CF_DA = re.compile(r"depreciation|amortization|depletion", re.I)
RE_CF_CAPEX = re.compile(r"capital\s+expend|property|plant|equipment|productive\s+asset", re.I)
RE_BS_DEBT = re.compile(r"long[- ]term\s+debt|senior\s+notes|long[- ]term\s+borrowings", re.I)
RE_IS_REV = re.compile(r"^(?:total\s+(?:net\s+|operating\s+)?revenues?|net\s+(?:revenues?|sales)|operating\s+revenues?|revenues?)$", re.I)


def iso8(s: str) -> str:
    return f"{s[:4]}-{s[4:6]}-{s[6:8]}"


def rounded_end(value: str) -> str:
    d = datetime.date.fromisoformat(value)
    next_month = d.replace(day=28) + datetime.timedelta(days=4)
    this_end = next_month.replace(day=1) - datetime.timedelta(days=1)
    prev_end = d.replace(day=1) - datetime.timedelta(days=1)
    return min((prev_end, this_end), key=lambda e: abs((e - d).days)).isoformat()


def duration_q(start: str, end: str) -> int | None:
    try:
        days = (datetime.date.fromisoformat(end) - datetime.date.fromisoformat(start)).days
    except ValueError:
        return None
    for q, lo, hi in ((1, 69, 125), (2, 140, 205), (3, 230, 300), (4, 330, 385)):
        if lo <= days <= hi:
            return q
    return None


def parse_single_axis(seg: str) -> tuple[str, str] | None:
    if not seg:
        return None
    parts = [p.strip() for p in seg.split(";") if p.strip()]
    if len(parts) != 1 or "=" not in parts[0]:
        return None
    axis, member = parts[0].split("=", 1)
    return axis.strip(), member.strip()


def quarter_list(start_q: str, end_q: str) -> list[str]:
    sy, sq = int(start_q[:4]), int(start_q[5])
    ey, eq = int(end_q[:4]), int(end_q[5])
    out = []
    y, q = sy, sq
    while (y, q) <= (ey, eq):
        out.append(f"{y}q{q}")
        q += 1
        if q > 4:
            q = 1
            y += 1
    return out


def download_zip(q: str, dest: Path) -> bool:
    url = f"{DERA_BASE}/{q}.zip"
    tmp = dest.with_suffix(".zip.part")
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=120) as resp:
                with tmp.open("wb") as f:
                    while True:
                        chunk = resp.read(1024 * 1024)
                        if not chunk:
                            break
                        f.write(chunk)
            tmp.replace(dest)
            return True
        except urllib.error.HTTPError as e:
            if e.code == 404:
                tmp.unlink(missing_ok=True)
                return False
            print(f"  WARN download {q} attempt {attempt+1}: HTTP {e.code}", flush=True)
            time.sleep(2 * (attempt + 1))
        except Exception as e:
            print(f"  WARN download {q} attempt {attempt+1}: {e}", flush=True)
            time.sleep(2 * (attempt + 1))
    tmp.unlink(missing_ok=True)
    raise RuntimeError(f"Failed to download {url}")


def scan_quarter_zip(q: str, zip_path: Path, target_ciks: set[str], shard_path: Path) -> int:
    url = f"{DERA_BASE}/{q}.zip"
    sha = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    count = 0
    tmp = shard_path.with_suffix(".jsonl.part")
    with zipfile.ZipFile(zip_path) as zf:
        def reader(name: str):
            return csv.DictReader(io.TextIOWrapper(zf.open(name), encoding="utf8", errors="replace"), delimiter="\t")

        subs: dict[str, dict[str, str]] = {}
        for r in reader("sub.txt"):
            cik = r.get("cik", "").lstrip("0") or "0"
            if cik in target_ciks and r.get("form") in ("10-K", "10-Q", "10-K/A", "10-Q/A"):
                subs[r["adsh"]] = r
        if not subs:
            tmp.write_text("", encoding="utf8")
            tmp.replace(shard_path)
            return 0

        pre: dict[tuple[str, str, str], list[tuple[str, str]]] = {}
        for r in reader("pre.txt"):
            adsh = r.get("adsh", "")
            if adsh not in subs or r.get("inpth") != "0":
                continue
            stmt = r.get("stmt", "")
            if stmt not in ("IS", "BS", "CF", "EQ"):
                continue
            pre.setdefault((adsh, r["tag"], r["version"]), []).append((stmt, r.get("plabel", "")))

        with tmp.open("w", encoding="utf8") as out:
            for r in reader("num.txt"):
                adsh = r.get("adsh", "")
                if adsh not in subs or r.get("coreg") or not r.get("value"):
                    continue
                uom = r.get("uom", "")
                if uom not in ("USD", "shares"):
                    continue
                tag = r["tag"]
                ver = r["version"]
                seg = r.get("segments", "")
                qtrs = r.get("qtrs", "")
                pinfo = pre.get((adsh, tag, ver))

                emit_stmts: list[tuple[str, str]] = []
                if not seg:
                    # Un-dimensioned custom issuer extension tags on IS / BS / CF
                    if uom != "USD" or not pinfo or ver.startswith("us-gaap/") or ver.startswith("dei/"):
                        continue
                    for stmt, plbl in pinfo:
                        lbl = " ".join(plbl.split())
                        if stmt == "CF" and qtrs != "0" and (RE_CF_DA.search(lbl) or RE_CF_DA.search(tag) or RE_CF_CAPEX.search(lbl)):
                            emit_stmts.append((stmt, lbl))
                        elif stmt == "BS" and qtrs == "0" and RE_BS_DEBT.search(lbl):
                            emit_stmts.append((stmt, lbl))
                        elif stmt == "IS" and qtrs != "0" and RE_IS_REV.match(lbl):
                            emit_stmts.append((stmt, lbl))
                else:
                    dim = parse_single_axis(seg)
                    if not dim:
                        continue
                    axis, member = dim
                    if axis in ("RecourseStatus", "ConsolidatedEntities"):
                        if uom == "USD" and qtrs == "0" and tag in DIM_DEBT_TAGS and pinfo:
                            for stmt, plbl in pinfo:
                                if stmt == "BS":
                                    emit_stmts.append(("BS", " ".join(plbl.split())))
                    elif axis == "EquityComponents":
                        if uom == "shares" and qtrs == "0" and tag in ("CommonStockSharesOutstanding", "EntityCommonStockSharesOutstanding"):
                            stmt = pinfo[0][0] if pinfo else "EQ"
                            lbl = " ".join(pinfo[0][1].split()) if pinfo else tag
                            emit_stmts.append((stmt, lbl))
                    elif axis == "ClassOfStock":
                        if tag not in SHARE_EPS_TAGS:
                            continue
                        if tag in ("CommonStockSharesOutstanding", "EntityCommonStockSharesOutstanding") and uom == "shares" and qtrs == "0":
                            stmt = pinfo[0][0] if pinfo else "CP"
                            lbl = " ".join(pinfo[0][1].split()) if pinfo else tag
                            emit_stmts.append((stmt, lbl))
                        elif pinfo and qtrs != "0":
                            for stmt, plbl in pinfo:
                                if stmt == "IS":
                                    emit_stmts.append(("IS", " ".join(plbl.split())))

                if not emit_stmts:
                    continue
                try:
                    val = float(r["value"])
                except ValueError:
                    continue
                s = subs[adsh]
                unit_out = "USD/shares" if (uom == "USD" and ("PerShare" in tag or "PerDilutedShare" in tag or "PerBasicShare" in tag or "EarningsPerShare" in tag)) else uom
                seen_stmt = set()
                for stmt, lbl in emit_stmts:
                    if stmt in seen_stmt:
                        continue
                    seen_stmt.add(stmt)
                    rec = {
                        "cik": int(s["cik"]),
                        "accn": adsh,
                        "filed": iso8(s["filed"]),
                        "form": s["form"],
                        "stmt": stmt,
                        "tag": tag,
                        "taxonomy": ver,
                        "label": lbl[:400],
                        "segments": seg,
                        "unit": unit_out,
                        "ddate": iso8(r["ddate"]),
                        "qtrs": int(qtrs) if qtrs.isdigit() else 0,
                        "val": val,
                        "fp": s.get("fp") or None,
                        "fy": int(s["fy"]) if (s.get("fy") or "").isdigit() else None,
                        "source": url,
                        "sha256": sha,
                        "sourceType": "sec-dera",
                    }
                    out.write(json.dumps(rec, separators=(",", ":")) + "\n")
                    count += 1
    tmp.replace(shard_path)
    return count


def build_cik_date_index(cf_zip: zipfile.ZipFile, cik_int: int) -> tuple[dict, dict]:
    """
    Build exact date anchor maps from companyfacts.zip for a CIK:
      dur_map[(accn, filed, rounded_end, qtrs)] -> set of (start, end)
      inst_map[(accn, filed, rounded_end)] -> set of exact end
    """
    dur_map: dict[tuple, set[tuple[str, str]]] = collections.defaultdict(set)
    dur_prio: dict[tuple, int] = {}
    inst_map: dict[tuple, set[str]] = collections.defaultdict(set)
    fn = f"CIK{str(cik_int).zfill(10)}.json"
    if fn not in cf_zip.namelist():
        return dur_map, inst_map
    data = json.loads(cf_zip.read(fn))
    gaap = data.get("facts", {}).get("us-gaap", {})
    for tag, obj in gaap.items():
        pr = (
            0
            if tag in ("NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations")
            else 1
            if tag in ("NetIncomeLoss", "ProfitLoss", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax")
            else 2
        )
        for u, pts in obj.get("units", {}).items():
            if u not in ("USD", "shares", "USD/shares"):
                continue
            for p in pts:
                accn = p.get("accn")
                filed = p.get("filed")
                end = p.get("end")
                if not accn or not filed or not end or len(end) != 10:
                    continue
                rend = rounded_end(end)
                start = p.get("start")
                if not start:
                    inst_map[(accn, filed, rend)].add(end)
                elif len(start) == 10:
                    q = duration_q(start, end)
                    if not q:
                        continue
                    key = (accn, filed, rend, q)
                    old_pr = dur_prio.get(key)
                    if old_pr is None or pr < old_pr:
                        dur_prio[key] = pr
                        dur_map[key] = {(start, end)}
                    elif pr == old_pr:
                        dur_map[key].add((start, end))
    return dur_map, inst_map


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ciks-file", required=True, help="File with one CIK per line (raw int or zero-padded)")
    ap.add_argument("--facts-zip", required=True, help="Path to SEC companyfacts.zip")
    ap.add_argument("--work-dir", required=True, help="Working directory for shards & output by-cik/")
    ap.add_argument("--from-quarter", default="2018q1")
    ap.add_argument("--to-quarter", default="2026q3")
    ap.add_argument("--keep-zips", action="store_true")
    args = ap.parse_args()

    work = Path(args.work_dir)
    zips_dir = work / "zips"
    shards_dir = work / "shards"
    out_dir = work / "by-cik"
    for d in (zips_dir, shards_dir, out_dir):
        d.mkdir(parents=True, exist_ok=True)

    target_ciks = {
        line.strip().lstrip("0") or "0"
        for line in Path(args.ciks_file).read_text(encoding="utf8").splitlines()
        if line.strip().isdigit()
    }
    print(f"Loaded {len(target_ciks)} target CIKs", flush=True)

    quarters = quarter_list(args.from_quarter, args.to_quarter)
    for q in quarters:
        shard = shards_dir / f"{q}.jsonl"
        done_marker = shards_dir / f"{q}.done"
        if done_marker.exists() and shard.exists():
            print(f"SKIP {q} (already indexed)", flush=True)
            continue
        zp = zips_dir / f"{q}.zip"
        if not zp.exists():
            print(f"DOWNLOAD {q}.zip ...", flush=True)
            ok = download_zip(q, zp)
            if not ok:
                print(f"SKIP {q}.zip (404 not published)", flush=True)
                continue
        t0 = time.time()
        n = scan_quarter_zip(q, zp, target_ciks, shard)
        done_marker.write_text(str(n), encoding="utf8")
        if not args.keep_zips:
            zp.unlink(missing_ok=True)
        print(f"DONE {q}: {n} candidate facts in {time.time()-t0:.1f}s", flush=True)

    print("Grouping shards by CIK...", flush=True)
    by_cik: dict[int, list[dict]] = collections.defaultdict(list)
    for shard in sorted(shards_dir.glob("*.jsonl")):
        with shard.open(encoding="utf8") as f:
            for line in f:
                if not line.strip():
                    continue
                rec = json.loads(line)
                by_cik[rec["cik"]].append(rec)
    print(f"Grouped {sum(len(v) for v in by_cik.values())} raw facts across {len(by_cik)} CIKs", flush=True)

    resolved_total = 0
    skipped_date = 0
    written_ciks = 0
    with zipfile.ZipFile(args.facts_zip) as cf_zip:
        for idx, (cik_int, recs) in enumerate(sorted(by_cik.items()), 1):
            dur_map, inst_map = build_cik_date_index(cf_zip, cik_int)
            out_recs: list[dict] = []
            seen = set()
            for rec in recs:
                ddate = rec["ddate"]
                filed = rec["filed"]
                qtrs = rec["qtrs"]
                if qtrs == 0:
                    ends = inst_map.get((rec["accn"], filed, ddate))
                    if ends and len(ends) == 1:
                        end = next(iter(ends))
                    else:
                        end = ddate
                    start = None
                else:
                    spans = dur_map.get((rec["accn"], filed, ddate, qtrs))
                    if not spans or len(spans) != 1:
                        skipped_date += 1
                        continue
                    start, end = next(iter(spans))
                if end > filed:
                    continue
                dedup_key = (rec["accn"], rec["stmt"], rec["tag"], rec["segments"], rec["unit"], start, end)
                if dedup_key in seen:
                    continue
                seen.add(dedup_key)
                final = {
                    "cik": cik_int,
                    "accn": rec["accn"],
                    "filed": filed,
                    "form": rec["form"],
                    "stmt": rec["stmt"],
                    "tag": rec["tag"],
                    "taxonomy": rec["taxonomy"],
                    "label": rec["label"],
                    "segments": rec["segments"],
                    "unit": rec["unit"],
                    "end": end,
                    "val": rec["val"],
                    "source": rec["source"],
                    "sha256": rec["sha256"],
                    "sourceType": "sec-dera",
                }
                if start is not None:
                    final["start"] = start
                if rec.get("fp"):
                    final["fp"] = rec["fp"]
                if rec.get("fy") is not None:
                    final["fy"] = rec["fy"]
                out_recs.append(final)

            if out_recs:
                # Cap at 25000 most recent facts per CIK (matching secXbrlRawSupplement guard)
                if len(out_recs) > 25000:
                    out_recs.sort(key=lambda x: (x["end"], x["filed"]))
                    out_recs = out_recs[-25000:]
                dest = out_dir / f"CIK{str(cik_int).zfill(10)}.json"
                dest.write_text(json.dumps(out_recs, separators=(",", ":")), encoding="utf8")
                written_ciks += 1
                resolved_total += len(out_recs)
            if idx % 500 == 0:
                print(f"  anchored {idx}/{len(by_cik)} CIKs ({resolved_total} facts)", flush=True)

    print(
        f"COMPLETE: wrote {written_ciks} CIK files, {resolved_total} anchored raw XBRL facts (skipped_date={skipped_date})",
        flush=True,
    )


if __name__ == "__main__":
    main()
