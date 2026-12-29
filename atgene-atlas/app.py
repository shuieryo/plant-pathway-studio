"""
AtGeneAtlas — FastAPI Backend for Arabidopsis thaliana Gene Search, Annotation & Multi-Organ Single-Cell Atlas.
Integrates UniProtKB, EMBL-EBI Expression Atlas (18 organs), and scPlantDB Unified Single-Cell Atlases:
  - Root tip (SRP285040)
  - Rosette leaf (DRP009643)
  - Flower / Inflorescence stage 4-5 (SRP320285)
Includes automatic English -> Simplified Chinese translation with SQLite persistent caching.
"""

import asyncio
import json
import os
import re
import sqlite3
from typing import Dict, List, Optional

import requests
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from translator import translate_batch_lines, translate_text

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "arabidopsis.db")
STATIC_DIR = os.path.join(BASE_DIR, "static")

app = FastAPI(title="AtGeneAtlas — 拟南芥基因速查与多器官单细胞图谱", version="1.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

ORGAN_ORDER = [
    ("root_tip", "Root tip (seedling)", "根尖", "root"),
    ("root", "Root (adult)", "成熟根", "root"),
    ("hypocotyl", "Hypocotyl", "下胚轴", "stem"),
    ("cotyledon", "Cotyledon", "子叶", "leaf"),
    ("shoot_apex", "Shoot apex", "茎尖分生区", "shoot"),
    ("rosette_leaf", "Rosette leaf", "莲座叶", "leaf"),
    ("cauline_leaf", "Cauline leaf", "茎生叶", "leaf"),
    ("stem", "Stem internode", "茎节间", "stem"),
    ("flower", "Flower (stage 13)", "花 (盛开期)", "flower"),
    ("sepal", "Sepal", "萼片", "flower"),
    ("petal", "Petal", "花瓣", "flower"),
    ("stamen", "Stamen", "雄蕊", "flower"),
    ("pollen", "Pollen", "花粉", "flower"),
    ("carpel", "Carpel", "心皮", "flower"),
    ("silique", "Silique", "角果", "silique"),
    ("embryo_seed", "Developing seed", "发育中种子", "seed"),
    ("dry_seed", "Dry seed", "成熟干种子", "seed"),
    ("callus", "Callus", "愈伤组织", "other"),
]

ROOT_SC_ORDER = [
    ("Root hair", "根毛细胞"),
    ("Non-hair", "非根毛表皮"),
    ("Root cap", "根冠"),
    ("Root cortex", "皮层"),
    ("Root endodermis", "内皮层"),
    ("Pericycle", "中柱鞘"),
    ("Root procambium", "原形成层"),
    ("G2/M phase", "G2/M 分裂期"),
]

LEAF_SC_ORDER = [
    ("Mesophyll", "叶肉细胞"),
    ("Leaf pavement cell", "叶表皮铺路细胞"),
    ("Leaf guard cell", "气孔保卫细胞"),
    ("Vascular tissue", "叶脉维管组织"),
    ("Companion cell", "韧皮部伴胞"),
    ("Sieve element", "韧皮部筛管分子"),
]

FLOWER_SC_ORDER = [
    ("Flower meristem", "花分生组织"),
    ("Shoot system epidermis", "花序表皮细胞"),
    ("Cortex", "花序皮层细胞"),
    ("Vascular cambium", "维管形成层"),
    ("Phloem", "花序韧皮部"),
    ("Xylem", "花序木质部"),
    ("Mesophyll", "花萼/苞片叶肉"),
    ("S phase", "S 期复制细胞"),
    ("G2/M phase", "G2/M 分裂期细胞"),
]

ROOT_CT_ZH = dict(ROOT_SC_ORDER)
LEAF_CT_ZH = dict(LEAF_SC_ORDER)
FLOWER_CT_ZH = dict(FLOWER_SC_ORDER)
CELLTYPE_ZH_MAP = {**FLOWER_CT_ZH, **LEAF_CT_ZH, **ROOT_CT_ZH}

TAIR_RE = re.compile(r"^AT[1-5MC]G\d{5}$", re.IGNORECASE)
TRANSLATE_SEM = asyncio.Semaphore(8)


def get_conn():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def ensure_translation_schema():
    if not os.path.exists(DB_PATH):
        return
    conn = get_conn()
    try:
        cur = conn.cursor()
        existing_cols = {r["name"] for r in cur.execute("PRAGMA table_info(genes)").fetchall()}
        for col in [
            "top_leaf_celltype",
            "top_flower_celltype",
            "protein_name_zh",
            "function_cc_zh",
            "tissue_specificity_zh",
            "dev_stage_zh",
            "subcellular_loc_zh",
        ]:
            if col not in existing_cols:
                cur.execute(f"ALTER TABLE genes ADD COLUMN {col} TEXT")

        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS go_translations (
                go_key TEXT PRIMARY KEY,
                term_en TEXT NOT NULL,
                term_zh TEXT NOT NULL
            )
            """
        )
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS leaf_sc_expr (
                tair_id TEXT NOT NULL,
                celltype TEXT NOT NULL,
                avg_expr REAL NOT NULL,
                pct_expr REAL NOT NULL
            )
            """
        )
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS flower_sc_expr (
                tair_id TEXT NOT NULL,
                celltype TEXT NOT NULL,
                avg_expr REAL NOT NULL,
                pct_expr REAL NOT NULL
            )
            """
        )
        conn.commit()
    finally:
        conn.close()


ensure_translation_schema()


def ct_zh(ct: Optional[str], organ: str = "") -> str:
    if not ct:
        return ""
    if organ == "root":
        return ROOT_CT_ZH.get(ct, CELLTYPE_ZH_MAP.get(ct, ct))
    if organ == "leaf":
        return LEAF_CT_ZH.get(ct, CELLTYPE_ZH_MAP.get(ct, ct))
    if organ == "flower":
        return FLOWER_CT_ZH.get(ct, CELLTYPE_ZH_MAP.get(ct, ct))
    return CELLTYPE_ZH_MAP.get(ct, ct)


def summarize_row(r: sqlite3.Row) -> dict:
    tags = json.loads(r["subcellular_tags"]) if r["subcellular_tags"] else []
    keys = r.keys()
    top_root = r["top_root_celltype"] or ""
    top_leaf = (r["top_leaf_celltype"] or "") if "top_leaf_celltype" in keys else ""
    top_flower = (r["top_flower_celltype"] or "") if "top_flower_celltype" in keys else ""
    return {
        "tair_id": r["tair_id"],
        "symbol": r["symbol"] or "",
        "aliases": r["aliases"] or "",
        "protein_name": r["protein_name"] or "",
        "protein_name_zh": r["protein_name_zh"] or "",
        "uniprot_id": r["uniprot_id"] or "",
        "reviewed": bool(r["reviewed"]),
        "chromosome": r["chromosome"] or "",
        "top_organ_en": r["top_organ_en"] or "",
        "top_organ_zh": r["top_organ_zh"] or "",
        "max_tpm": r["max_tpm"] or 0.0,
        "top_root_celltype": top_root,
        "top_root_celltype_zh": ct_zh(top_root, "root"),
        "top_leaf_celltype": top_leaf,
        "top_leaf_celltype_zh": ct_zh(top_leaf, "leaf"),
        "top_flower_celltype": top_flower,
        "top_flower_celltype_zh": ct_zh(top_flower, "flower"),
        "subcellular_tags": tags,
        "function_snippet": (r["function_cc_zh"] or r["function_cc"] or "")[:160],
    }


async def translate_and_cache_gene(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    tid = row["tair_id"]
    fields = {
        "protein_name": (row["protein_name"] or "", row["protein_name_zh"] or ""),
        "function_cc": (row["function_cc"] or "", row["function_cc_zh"] or ""),
        "tissue_specificity": (row["tissue_specificity"] or "", row["tissue_specificity_zh"] or ""),
        "dev_stage": (row["dev_stage"] or "", row["dev_stage_zh"] or ""),
        "subcellular_loc": (row["subcellular_loc"] or "", row["subcellular_loc_zh"] or ""),
    }

    go_bp = json.loads(row["go_bp"]) if row["go_bp"] else []
    go_mf = json.loads(row["go_mf"]) if row["go_mf"] else []
    go_cc = json.loads(row["go_cc"]) if row["go_cc"] else []
    all_go = go_bp + go_mf + go_cc

    cur = conn.cursor()
    go_keys = list({(item["id"] or item["term"]) for item in all_go if item.get("term")})
    go_cache: Dict[str, str] = {}
    if go_keys:
        placeholders = ",".join("?" for _ in go_keys)
        for r in cur.execute(
            f"SELECT go_key, term_zh FROM go_translations WHERE go_key IN ({placeholders})",
            go_keys,
        ).fetchall():
            go_cache[r["go_key"]] = r["term_zh"]

    missing_fields = {k: src for k, (src, zh) in fields.items() if src and not zh}
    missing_go_terms = [
        item["term"]
        for item in all_go
        if item.get("term") and (item["id"] or item["term"]) not in go_cache
    ]

    if missing_fields or missing_go_terms:
        tasks = [translate_text(None, missing_fields[k], TRANSLATE_SEM) for k in missing_fields]
        go_task = translate_batch_lines(None, missing_go_terms, TRANSLATE_SEM) if missing_go_terms else None
        field_results = await asyncio.gather(*tasks) if tasks else []
        go_results = await go_task if go_task is not None else {}

        updates = {}
        for k, zh_val in zip(list(missing_fields.keys()), field_results):
            if zh_val:
                fields[k] = (fields[k][0], zh_val)
                updates[f"{k}_zh"] = zh_val

        if updates:
            set_clause = ", ".join(f"{col} = ?" for col in updates)
            cur.execute(f"UPDATE genes SET {set_clause} WHERE tair_id = ?", list(updates.values()) + [tid])

        if go_results:
            new_go_rows = []
            for item in all_go:
                term_en = item.get("term", "")
                key = item.get("id") or term_en
                zh_val = go_results.get(term_en)
                if key and zh_val and key not in go_cache:
                    go_cache[key] = zh_val
                    new_go_rows.append((key, term_en, zh_val))
            if new_go_rows:
                cur.executemany("INSERT OR REPLACE INTO go_translations (go_key, term_en, term_zh) VALUES (?, ?, ?)", new_go_rows)

        if updates or go_results:
            conn.commit()

    def attach_zh(go_list: list) -> list:
        return [
            {
                "id": item.get("id", ""),
                "term": item.get("term", ""),
                "term_zh": go_cache.get(item.get("id") or item.get("term", ""), item.get("term", "")),
            }
            for item in go_list
        ]

    return {
        "protein_name_zh": fields["protein_name"][1],
        "function_cc_zh": fields["function_cc"][1],
        "tissue_specificity_zh": fields["tissue_specificity"][1],
        "dev_stage_zh": fields["dev_stage"][1],
        "subcellular_loc_zh": fields["subcellular_loc"][1],
        "go_bp": attach_zh(go_bp),
        "go_mf": attach_zh(go_mf),
        "go_cc": attach_zh(go_cc),
    }


@app.get("/")
async def index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


@app.get("/api/stats")
async def get_stats():
    conn = get_conn()
    try:
        cur = conn.cursor()
        total_genes = cur.execute("SELECT COUNT(*) FROM genes").fetchone()[0]
        reviewed_genes = cur.execute("SELECT COUNT(*) FROM genes WHERE reviewed = 1").fetchone()[0]
        organ_genes = cur.execute("SELECT COUNT(DISTINCT tair_id) FROM organ_expr").fetchone()[0]
        root_sc_genes = cur.execute("SELECT COUNT(DISTINCT tair_id) FROM root_sc_expr").fetchone()[0]
        leaf_sc_genes = cur.execute("SELECT COUNT(DISTINCT tair_id) FROM leaf_sc_expr").fetchone()[0]
        flower_sc_genes = cur.execute("SELECT COUNT(DISTINCT tair_id) FROM flower_sc_expr").fetchone()[0]
        union_sc_genes = cur.execute(
            """
            SELECT COUNT(*) FROM (
                SELECT tair_id FROM root_sc_expr
                UNION SELECT tair_id FROM leaf_sc_expr
                UNION SELECT tair_id FROM flower_sc_expr
            )
            """
        ).fetchone()[0]
        return {
            "total_genes": total_genes,
            "reviewed_genes": reviewed_genes,
            "organ_genes": organ_genes,
            "sc_genes": union_sc_genes,
            "root_sc_genes": root_sc_genes,
            "leaf_sc_genes": leaf_sc_genes,
            "flower_sc_genes": flower_sc_genes,
        }
    finally:
        conn.close()


@app.get("/api/search")
async def search_genes(q: str = Query(..., min_length=1), limit: int = Query(20, ge=1, le=50)):
    q_clean = q.strip()
    if not q_clean:
        return {"query": q, "results": []}

    q_upper = q_clean.upper()
    conn = get_conn()
    results, seen = [], set()

    def add_rows(rows):
        for r in rows:
            tid = r["tair_id"]
            if tid not in seen:
                seen.add(tid)
                results.append(summarize_row(r))
                if len(results) >= limit:
                    return True
        return False

    try:
        cur = conn.cursor()
        rows = cur.execute(
            "SELECT * FROM genes WHERE tair_id = ? OR symbol_upper = ? ORDER BY reviewed DESC, max_tpm DESC LIMIT ?",
            (q_upper, q_upper, limit),
        ).fetchall()
        if add_rows(rows):
            return {"query": q_clean, "results": results}

        rows = cur.execute(
            """
            SELECT * FROM genes
            WHERE tair_id LIKE ? OR symbol_upper LIKE ?
            ORDER BY CASE WHEN tair_id LIKE ? THEN 0 ELSE 1 END, reviewed DESC, LENGTH(symbol) ASC, max_tpm DESC
            LIMIT ?
            """,
            (q_upper + "%", q_upper + "%", q_upper + "%", limit),
        ).fetchall()
        if add_rows(rows):
            return {"query": q_clean, "results": results}

        rows = cur.execute(
            """
            SELECT * FROM genes
            WHERE (' ' || UPPER(aliases) || ' ') LIKE ? OR (' ' || UPPER(aliases) || ' ') LIKE ?
            ORDER BY reviewed DESC, max_tpm DESC LIMIT ?
            """,
            (f"% {q_upper} %", f"% {q_upper}%", limit),
        ).fetchall()
        if add_rows(rows):
            return {"query": q_clean, "results": results}

        tokens = [re.sub(r'["\'*():^]', "", tok) for tok in q_clean.split() if tok.strip()]
        tokens = [t for t in tokens if t]
        if tokens:
            fts_query = " AND ".join(f'"{t}"*' for t in tokens)
            try:
                rows = cur.execute(
                    """
                    SELECT g.* FROM genes_fts f
                    JOIN genes g ON g.tair_id = f.tair_id
                    WHERE genes_fts MATCH ?
                    ORDER BY bm25(genes_fts, 12.0, 10.0, 8.0, 4.0, 2.0, 2.0, 2.0), g.reviewed DESC
                    LIMIT ?
                    """,
                    (fts_query, limit),
                ).fetchall()
                add_rows(rows)
            except sqlite3.OperationalError:
                pass

        return {"query": q_clean, "results": results}
    finally:
        conn.close()


def _fetch_ensembl_sync(tair_id: str) -> Optional[dict]:
    url = f"https://rest.ensembl.org/lookup/id/{tair_id}?content-type=application/json"
    try:
        resp = requests.get(url, timeout=5)
        if resp.status_code == 200:
            data = resp.json()
            return {
                "assembly": data.get("assembly_name", "TAIR10"),
                "chr": str(data.get("seq_region_name", "")),
                "start": data.get("start"),
                "end": data.get("end"),
                "strand": data.get("strand"),
                "biotype": data.get("biotype", ""),
                "display_name": data.get("display_name", ""),
                "description": data.get("description", ""),
                "canonical_transcript": data.get("canonical_transcript", ""),
            }
    except Exception:
        return None
    return None


async def fetch_ensembl_info(tair_id: str) -> Optional[dict]:
    return await asyncio.to_thread(_fetch_ensembl_sync, tair_id)


def _fetch_sc_profile(cur: sqlite3.Cursor, table_name: str, order_spec: list, tid: str):
    sc_map = {
        r["celltype"]: (r["avg_expr"], r["pct_expr"])
        for r in cur.execute(
            f"SELECT celltype, avg_expr, pct_expr FROM {table_name} WHERE tair_id = ?",
            (tid,),
        ).fetchall()
    }
    profile = [
        {
            "celltype": ct,
            "zh": zh,
            "avg_expr": round(float(sc_map.get(ct, (0.0, 0.0))[0]), 3),
            "pct_expr": round(float(sc_map.get(ct, (0.0, 0.0))[1]), 2),
        }
        for ct, zh in order_spec
    ]
    has_data = any(x["pct_expr"] > 0 or x["avg_expr"] > 0 for x in profile)
    return profile, has_data


@app.get("/api/gene/{tair_id}")
async def get_gene_detail(tair_id: str):
    tid = tair_id.strip().upper()
    conn = get_conn()
    try:
        cur = conn.cursor()
        row = cur.execute("SELECT * FROM genes WHERE tair_id = ?", (tid,)).fetchone()
        if not row:
            row = cur.execute("SELECT * FROM genes WHERE symbol_upper = ? ORDER BY reviewed DESC LIMIT 1", (tid,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail=f"Gene not found: {tair_id}")

        tid = row["tair_id"]

        organ_map = {
            r["organ_key"]: r["tpm"]
            for r in cur.execute("SELECT organ_key, tpm FROM organ_expr WHERE tair_id = ?", (tid,)).fetchall()
        }
        organ_profile = [
            {"key": key, "en": en, "zh": zh, "group": grp, "tpm": round(float(organ_map.get(key, 0.0)), 2)}
            for key, en, zh, grp in ORGAN_ORDER
        ]
        has_organ_data = any(x["tpm"] > 0 for x in organ_profile)

        root_sc_profile, has_root_sc = _fetch_sc_profile(cur, "root_sc_expr", ROOT_SC_ORDER, tid)
        leaf_sc_profile, has_leaf_sc = _fetch_sc_profile(cur, "leaf_sc_expr", LEAF_SC_ORDER, tid)
        flower_sc_profile, has_flower_sc = _fetch_sc_profile(cur, "flower_sc_expr", FLOWER_SC_ORDER, tid)

        ensembl_data = None
        if row["ensembl_json"]:
            try:
                ensembl_data = json.loads(row["ensembl_json"])
            except Exception:
                ensembl_data = None

        need_ensembl = ensembl_data is None and bool(TAIR_RE.match(tid))
        if need_ensembl:
            ensembl_data, zh_bundle = await asyncio.gather(
                fetch_ensembl_info(tid),
                translate_and_cache_gene(conn, row),
            )
            if ensembl_data is not None:
                cur.execute("UPDATE genes SET ensembl_json = ? WHERE tair_id = ?", (json.dumps(ensembl_data, ensure_ascii=False), tid))
                conn.commit()
        else:
            zh_bundle = await translate_and_cache_gene(conn, row)

        aliases_list = [a for a in (row["aliases"] or "").split() if a]
        row_keys = row.keys()
        top_root = row["top_root_celltype"] or ""
        top_leaf = (row["top_leaf_celltype"] or "") if "top_leaf_celltype" in row_keys else ""
        top_flower = (row["top_flower_celltype"] or "") if "top_flower_celltype" in row_keys else ""

        return {
            "tair_id": tid,
            "symbol": row["symbol"] or (ensembl_data.get("display_name", "") if ensembl_data else ""),
            "aliases": aliases_list,
            "protein_name": row["protein_name"] or "",
            "protein_name_zh": zh_bundle["protein_name_zh"] or row["protein_name"] or "",
            "uniprot_id": row["uniprot_id"] or "",
            "reviewed": bool(row["reviewed"]),
            "length": row["length"] or 0,
            "chromosome": row["chromosome"] or "",
            "function_cc": row["function_cc"] or "",
            "function_cc_zh": zh_bundle["function_cc_zh"] or row["function_cc"] or "",
            "tissue_specificity": row["tissue_specificity"] or "",
            "tissue_specificity_zh": zh_bundle["tissue_specificity_zh"] or row["tissue_specificity"] or "",
            "dev_stage": row["dev_stage"] or "",
            "dev_stage_zh": zh_bundle["dev_stage_zh"] or row["dev_stage"] or "",
            "subcellular_loc": row["subcellular_loc"] or "",
            "subcellular_loc_zh": zh_bundle["subcellular_loc_zh"] or row["subcellular_loc"] or "",
            "subcellular_tags": json.loads(row["subcellular_tags"]) if row["subcellular_tags"] else [],
            "go_bp": zh_bundle["go_bp"],
            "go_mf": zh_bundle["go_mf"],
            "go_cc": zh_bundle["go_cc"],
            "top_organ_en": row["top_organ_en"] or "",
            "top_organ_zh": row["top_organ_zh"] or "",
            "max_tpm": row["max_tpm"] or 0.0,
            "top_root_celltype": top_root,
            "top_root_celltype_zh": ct_zh(top_root, "root"),
            "top_leaf_celltype": top_leaf,
            "top_leaf_celltype_zh": ct_zh(top_leaf, "leaf"),
            "top_flower_celltype": top_flower,
            "top_flower_celltype_zh": ct_zh(top_flower, "flower"),
            "ensembl": ensembl_data,
            "organ_profile": organ_profile,
            "has_organ_data": has_organ_data,
            "root_sc_profile": root_sc_profile,
            "has_sc_data": has_root_sc,
            "has_root_sc_data": has_root_sc,
            "leaf_sc_profile": leaf_sc_profile,
            "has_leaf_sc_data": has_leaf_sc,
            "flower_sc_profile": flower_sc_profile,
            "has_flower_sc_data": has_flower_sc,
            "links": {
                "tair": f"https://www.arabidopsis.org/locus?name={tid}",
                "eplant": f"https://bar.utoronto.ca/eplant/?ActiveSpecies=Arabidopsis%20thaliana&Genes={tid}",
                "scplantdb": "https://biobigdata.nju.edu.cn/scplantdb/",
                "ensembl": f"https://plants.ensembl.org/Arabidopsis_thaliana/Gene/Summary?g={tid}",
                "uniprot": f"https://www.uniprot.org/uniprotkb/{row['uniprot_id']}" if row["uniprot_id"] else "",
                "ncbi": f"https://www.ncbi.nlm.nih.gov/gene/?term={tid}[Gene+Name]+AND+Arabidopsis+thaliana[Organism]",
            },
        }
    finally:
        conn.close()


class BatchRequest(BaseModel):
    queries: List[str]


@app.post("/api/batch")
async def batch_lookup(req: BatchRequest):
    raw_items = [q.strip() for q in req.queries if q.strip()][:200]
    conn = get_conn()
    out, missing_names = [], []
    matched_tids_by_name: Dict[str, List[str]] = {}
    try:
        cur = conn.cursor()
        for q in raw_items:
            qu = q.upper()
            row = cur.execute("SELECT * FROM genes WHERE tair_id = ? OR symbol_upper = ? ORDER BY reviewed DESC LIMIT 1", (qu, qu)).fetchone()
            if not row:
                row = cur.execute("SELECT * FROM genes WHERE (' ' || UPPER(aliases) || ' ') LIKE ? ORDER BY reviewed DESC LIMIT 1", (f"% {qu} %",)).fetchone()
            if row:
                item = summarize_row(row)
                item["input"] = q
                item["found"] = True
                out.append(item)
                if item["protein_name"] and not item["protein_name_zh"]:
                    pname = item["protein_name"]
                    missing_names.append(pname)
                    matched_tids_by_name.setdefault(pname, []).append(item["tair_id"])
            else:
                out.append({"input": q, "found": False, "tair_id": "", "symbol": ""})

        if missing_names:
            zh_map = await translate_batch_lines(None, missing_names, TRANSLATE_SEM)
            if zh_map:
                for item in out:
                    if item.get("found") and not item.get("protein_name_zh"):
                        zh = zh_map.get(item["protein_name"], "")
                        if zh:
                            item["protein_name_zh"] = zh
                update_rows = [(zh, tid) for pname, zh in zh_map.items() for tid in matched_tids_by_name.get(pname, []) if zh]
                if update_rows:
                    cur.executemany("UPDATE genes SET protein_name_zh = ? WHERE tair_id = ?", update_rows)
                    conn.commit()

        return {"count": len(out), "results": out}
    finally:
        conn.close()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app:app", host="127.0.0.1", port=8765, reload=False)
