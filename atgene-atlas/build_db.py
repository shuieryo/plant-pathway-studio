"""
Build local SQLite database (arabidopsis.db) for Arabidopsis Gene Hub (AtGeneAtlas).
Integrates:
  1. UniProtKB Arabidopsis thaliana reference proteome (UP000006548)
  2. EMBL-EBI Expression Atlas E-MTAB-7978 (Mergner et al., Nature 2020 - 54 tissues, 18 key organs)
  3. Nanjing University scPlantDB unified single-cell atlases:
     - Root tip: SRP285040 (8 cell types, 23,270 genes)
     - Rosette leaf: DRP009643 (6 cell types, 22,883 genes)
     - Inflorescence / Flower (stage 4-5): SRP320285 (9 cell types, 31,573 genes)
Automatically preserves cached Chinese translations (*_zh, go_translations) and Ensembl lookups if arabidopsis.db exists.
"""

import csv
import gzip
import json
import os
import re
import sqlite3

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RAW_DIR = os.path.join(BASE_DIR, "data_raw")
DB_PATH = os.path.join(BASE_DIR, "arabidopsis.db")

UNIPROT_PATH = os.path.join(RAW_DIR, "uniprot_ath_UP000006548.tsv.gz")
ATLAS_PATH = os.path.join(RAW_DIR, "E-MTAB-7978-tpms.tsv")
ROOT_SC_PATH = os.path.join(RAW_DIR, "srp285040_root_sc_expr.tsv")
LEAF_SC_PATH = os.path.join(RAW_DIR, "drp009643_leaf_sc_expr.tsv")
FLOWER_SC_PATH = os.path.join(RAW_DIR, "srp320285_flower_sc_expr.tsv")

ORGAN_SPEC = [
    ("g48", "root_tip", "Root tip (seedling)", "根尖", "root"),
    ("g7", "root", "Root (adult)", "成熟根", "root"),
    ("g46", "hypocotyl", "Hypocotyl", "下胚轴", "stem"),
    ("g45", "cotyledon", "Cotyledon", "子叶", "leaf"),
    ("g47", "shoot_apex", "Shoot apex", "茎尖分生区", "shoot"),
    ("g17", "rosette_leaf", "Rosette leaf", "莲座叶", "leaf"),
    ("g2", "cauline_leaf", "Cauline leaf", "茎生叶", "leaf"),
    ("g22", "stem", "Stem internode", "茎节间", "stem"),
    ("g35", "flower", "Flower (stage 13)", "花 (盛开期)", "flower"),
    ("g41", "sepal", "Sepal", "萼片", "flower"),
    ("g39", "petal", "Petal", "花瓣", "flower"),
    ("g42", "stamen", "Stamen", "雄蕊", "flower"),
    ("g40", "pollen", "Pollen", "花粉", "flower"),
    ("g36", "carpel", "Carpel", "心皮", "flower"),
    ("g52", "silique", "Silique", "角果", "silique"),
    ("g29", "embryo_seed", "Developing seed", "发育中种子", "seed"),
    ("g26", "dry_seed", "Dry seed", "成熟干种子", "seed"),
    ("g24", "callus", "Callus", "愈伤组织", "other"),
]

TAIR_RE = re.compile(r"\b(AT[1-5MC]G\d{5})\b", re.IGNORECASE)

SUBCELL_RULES = [
    ("Nucleus", "细胞核", r"\bnucleus\b|\bnuclear\b|\bchromatin\b|\bnucleolus\b"),
    ("Plasma membrane", "质膜", r"\bplasma membrane\b|\bcell membrane\b|\bcasparian strip\b"),
    ("Chloroplast", "叶绿体", r"\bchloroplast\b|\bplastid\b|\bthylakoid\b|\bstroma\b"),
    ("Mitochondrion", "线粒体", r"\bmitochondri"),
    ("Cytoplasm", "细胞质", r"\bcytoplasm\b|\bcytosol\b"),
    ("Cell wall", "细胞壁", r"\bcell wall\b|\bapoplast\b"),
    ("Vacuole", "液泡", r"\bvacuol|\btonoplast\b"),
    ("Endoplasmic reticulum", "内质网", r"\bendoplasmic reticulum\b"),
    ("Golgi apparatus", "高尔基体", r"\bgolgi\b"),
    ("Peroxisome", "过氧化物酶体", r"\bperoxisom"),
    ("Extracellular / Secreted", "胞外/分泌", r"\bsecreted\b|\bextracellular\b"),
]


def infer_chromosome(tair_id: str) -> str:
    for p, label in [
        ("AT1G", "Chr1"), ("AT2G", "Chr2"), ("AT3G", "Chr3"),
        ("AT4G", "Chr4"), ("AT5G", "Chr5"),
        ("ATMG", "ChrM (线粒体)"), ("ATCG", "ChrC (叶绿体)"),
    ]:
        if tair_id.startswith(p):
            return label
    return "Unknown"


def clean_cc(text: str, prefix: str) -> str:
    if not text:
        return ""
    text = text.strip()
    if text.upper().startswith(prefix.upper()):
        text = text[len(prefix):].strip()
    text = re.sub(r"\s*\{ECO:[^}]+\}", "", text)
    return re.sub(r"\s{2,}", " ", text).strip()


def parse_go_terms(raw: str, limit: int = 12):
    if not raw:
        return []
    out, seen = [], set()
    for part in raw.split(";"):
        p = part.strip()
        if not p:
            continue
        m = re.match(r"^(.*?)\s*\[(GO:\d+)\]$", p)
        if m:
            term, go_id = m.group(1).strip(), m.group(2)
            if go_id not in seen:
                seen.add(go_id)
                out.append({"id": go_id, "term": term})
        elif p not in seen:
            seen.add(p)
            out.append({"id": "", "term": p})
        if len(out) >= limit:
            break
    return out


def extract_subcell_tags(subcell_cc: str, go_cc_list: list):
    combined_low = ((subcell_cc or "") + " " + " ".join(x["term"] for x in go_cc_list)).lower()
    return [{"en": en, "zh": zh} for en, zh, pat in SUBCELL_RULES if re.search(pat, combined_low)]


def parse_median_tpm(val: str) -> float:
    if not val or val == "NA":
        return 0.0
    parts = val.split(",")
    try:
        return float(parts[2]) if len(parts) >= 3 else float(parts[0])
    except ValueError:
        return 0.0


def empty_gene_record(tid: str, symbol: str = "") -> dict:
    return {
        "_score": 0,
        "tair_id": tid,
        "symbol": symbol,
        "aliases_set": set(),
        "protein_name": "",
        "uniprot_id": "",
        "reviewed": 0,
        "length": 0,
        "chromosome": infer_chromosome(tid),
        "function_cc": "",
        "tissue_specificity": "",
        "dev_stage": "",
        "subcellular_loc": "",
        "subcellular_tags": [],
        "go_bp": [],
        "go_mf": [],
        "go_cc": [],
        "top_organ_en": "",
        "top_organ_zh": "",
        "max_tpm": 0.0,
        "top_root_celltype": "",
        "top_leaf_celltype": "",
        "top_flower_celltype": "",
    }


def load_sc_table(tsv_path: str, genes: dict, top_field: str, skip_cts=("Unknown", "Unknow", "NA", "")):
    if not os.path.exists(tsv_path):
        print(f"   [WARN] Optional single-cell file missing: {tsv_path}")
        return [], 0
    rows = []
    best = {}
    skip_set = {s.lower() for s in skip_cts}
    with open(tsv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for row in reader:
            tid = row["tair_id"].strip().upper()
            ct = row["celltype"].strip()
            if ct.lower() in skip_set:
                continue
            avg_e = float(row["avg_expr"])
            pct_e = float(row["pct_expr"])
            rows.append((tid, ct, avg_e, pct_e))
            if tid not in best or avg_e > best[tid][0]:
                best[tid] = (avg_e, ct)
            if tid not in genes and TAIR_RE.fullmatch(tid):
                genes[tid] = empty_gene_record(tid)
    for tid, (_, ct) in best.items():
        if tid in genes:
            genes[tid][top_field] = ct
    return rows, len(best)


def load_existing_caches(db_path: str):
    gene_cache = {}
    go_cache = []
    if not os.path.exists(db_path):
        return gene_cache, go_cache
    try:
        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        cur = conn.cursor()
        cols = {r["name"] for r in cur.execute("PRAGMA table_info(genes)").fetchall()}
        zh_cols = [c for c in ["ensembl_json", "protein_name_zh", "function_cc_zh", "tissue_specificity_zh", "dev_stage_zh", "subcellular_loc_zh"] if c in cols]
        if zh_cols:
            sel = "tair_id, " + ", ".join(zh_cols)
            for r in cur.execute(f"SELECT {sel} FROM genes").fetchall():
                if any(r[c] for c in zh_cols):
                    gene_cache[r["tair_id"]] = {c: r[c] for c in zh_cols}
        tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        if "go_translations" in tables:
            go_cache = [(r["go_key"], r["term_en"], r["term_zh"]) for r in cur.execute("SELECT go_key, term_en, term_zh FROM go_translations").fetchall()]
        conn.close()
        print(f"   -> Preserved {len(gene_cache)} cached gene translations/Ensembl records and {len(go_cache)} GO translations")
    except Exception as e:
        print(f"   [WARN] Could not read existing cache: {e}")
    return gene_cache, go_cache


def main():
    print("0/5 Checking existing translation cache...")
    gene_cache, go_cache = load_existing_caches(DB_PATH)
    genes = {}

    print("1/5 Loading UniProt Arabidopsis proteome...")
    with gzip.open(UNIPROT_PATH, "rt", encoding="utf-8") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for row in reader:
            oln_field = row.get("Gene Names (ordered locus)", "") or ""
            syn_field = row.get("Gene Names (synonym)", "") or ""
            prim_field = row.get("Gene Names (primary)", "") or ""
            matches = TAIR_RE.findall(oln_field) or TAIR_RE.findall(prim_field + " " + syn_field)
            if not matches:
                continue

            reviewed = 1 if (row.get("Reviewed", "").strip().lower() == "reviewed") else 0
            length_str = row.get("Length", "0").strip()
            length = int(length_str) if length_str.isdigit() else 0
            func_cc = clean_cc(row.get("Function [CC]", ""), "FUNCTION:")
            tissue_cc = clean_cc(row.get("Tissue specificity", ""), "TISSUE SPECIFICITY:")
            dev_cc = clean_cc(row.get("Developmental stage", ""), "DEVELOPMENTAL STAGE:")
            subcell_cc = clean_cc(row.get("Subcellular location [CC]", ""), "SUBCELLULAR LOCATION:")
            go_bp = parse_go_terms(row.get("Gene Ontology (biological process)", ""))
            go_mf = parse_go_terms(row.get("Gene Ontology (molecular function)", ""))
            go_cc = parse_go_terms(row.get("Gene Ontology (cellular component)", ""))
            subcell_tags = extract_subcell_tags(subcell_cc, go_cc)

            primary = prim_field.strip()
            if TAIR_RE.fullmatch(primary):
                primary = ""
            alias_tokens = [tok.strip(",;") for tok in (syn_field + " " + oln_field).split() if tok.strip(",;") and tok.strip(",;").upper() != primary.upper()]

            score = (
                reviewed * 10000
                + (2000 if func_cc else 0)
                + (1000 if tissue_cc else 0)
                + (500 if subcell_cc else 0)
                + (300 if primary else 0)
                + min(length, 5000) / 100.0
            )

            for raw_id in dict.fromkeys(m.upper() for m in matches):
                existing = genes.get(raw_id)
                if existing is None or score > existing["_score"]:
                    prev_aliases = existing["aliases_set"] if existing else set()
                    rec = empty_gene_record(raw_id, primary or (existing["symbol"] if existing else ""))
                    rec.update({
                        "_score": score,
                        "aliases_set": prev_aliases | {t for t in alias_tokens if t.upper() != raw_id},
                        "protein_name": row.get("Protein names", "").strip(),
                        "uniprot_id": row.get("Entry", "").strip(),
                        "reviewed": reviewed,
                        "length": length,
                        "function_cc": func_cc,
                        "tissue_specificity": tissue_cc,
                        "dev_stage": dev_cc,
                        "subcellular_loc": subcell_cc,
                        "subcellular_tags": subcell_tags,
                        "go_bp": go_bp,
                        "go_mf": go_mf,
                        "go_cc": go_cc,
                    })
                    genes[raw_id] = rec
                else:
                    existing["aliases_set"].update(t for t in alias_tokens if t.upper() != raw_id)
                    if not existing["symbol"] and primary:
                        existing["symbol"] = primary

    print(f"   -> Loaded {len(genes)} TAIR loci from UniProt")

    print("2/5 Loading EMBL-EBI Expression Atlas E-MTAB-7978 (18 key organs)...")
    organ_rows = []
    atlas_gene_count = 0
    with open(ATLAS_PATH, "r", encoding="utf-8") as f:
        header = f.readline().rstrip("\n").split("\t")
        col_idx = {name: i for i, name in enumerate(header)}
        spec_indices = [(col_idx[g_id], key, en, zh, grp) for g_id, key, en, zh, grp in ORGAN_SPEC if g_id in col_idx]
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 3:
                continue
            tid = parts[0].strip().upper()
            if not TAIR_RE.fullmatch(tid):
                continue
            gname = parts[1].strip()
            if TAIR_RE.fullmatch(gname):
                gname = ""
            if tid not in genes:
                genes[tid] = empty_gene_record(tid, gname)
            elif gname:
                if not genes[tid]["symbol"]:
                    genes[tid]["symbol"] = gname
                elif gname.upper() != genes[tid]["symbol"].upper():
                    genes[tid]["aliases_set"].add(gname)

            best_tpm, best_en, best_zh, has_any = -1.0, "", "", False
            for idx, key, en, zh, grp in spec_indices:
                if idx < len(parts):
                    tpm = parse_median_tpm(parts[idx])
                    if tpm > 0:
                        has_any = True
                        organ_rows.append((tid, key, en, zh, grp, round(tpm, 2)))
                        if tpm > best_tpm:
                            best_tpm, best_en, best_zh = tpm, en, zh
            if has_any:
                atlas_gene_count += 1
                genes[tid]["top_organ_en"] = best_en
                genes[tid]["top_organ_zh"] = best_zh
                genes[tid]["max_tpm"] = round(best_tpm, 2)

    print(f"   -> Loaded {len(organ_rows)} organ expression rows across {atlas_gene_count} genes")

    print("3/5 Loading scPlantDB Root / Leaf / Flower single-cell atlases...")
    root_sc_rows, root_n = load_sc_table(ROOT_SC_PATH, genes, "top_root_celltype")
    print(f"   -> Root (SRP285040): {len(root_sc_rows)} rows across {root_n} genes")
    leaf_sc_rows, leaf_n = load_sc_table(LEAF_SC_PATH, genes, "top_leaf_celltype")
    print(f"   -> Leaf (DRP009643): {len(leaf_sc_rows)} rows across {leaf_n} genes")
    flower_sc_rows, flower_n = load_sc_table(FLOWER_SC_PATH, genes, "top_flower_celltype")
    print(f"   -> Flower (SRP320285): {len(flower_sc_rows)} rows across {flower_n} genes")

    print("4/5 Writing unified SQLite database with FTS5 index...")
    tmp_db = DB_PATH + ".new"
    if os.path.exists(tmp_db):
        os.remove(tmp_db)

    conn = sqlite3.connect(tmp_db)
    cur = conn.cursor()
    cur.executescript(
        """
        PRAGMA journal_mode = OFF;
        PRAGMA synchronous = OFF;

        CREATE TABLE genes (
            tair_id TEXT PRIMARY KEY,
            symbol TEXT,
            symbol_upper TEXT,
            aliases TEXT,
            protein_name TEXT,
            uniprot_id TEXT,
            reviewed INTEGER,
            length INTEGER,
            chromosome TEXT,
            function_cc TEXT,
            tissue_specificity TEXT,
            dev_stage TEXT,
            subcellular_loc TEXT,
            subcellular_tags TEXT,
            go_bp TEXT,
            go_mf TEXT,
            go_cc TEXT,
            top_organ_en TEXT,
            top_organ_zh TEXT,
            max_tpm REAL,
            top_root_celltype TEXT,
            top_leaf_celltype TEXT,
            top_flower_celltype TEXT,
            ensembl_json TEXT,
            protein_name_zh TEXT,
            function_cc_zh TEXT,
            tissue_specificity_zh TEXT,
            dev_stage_zh TEXT,
            subcellular_loc_zh TEXT
        );

        CREATE INDEX idx_genes_symbol_upper ON genes(symbol_upper);
        CREATE INDEX idx_genes_reviewed ON genes(reviewed);

        CREATE VIRTUAL TABLE genes_fts USING fts5(
            tair_id,
            symbol,
            aliases,
            protein_name,
            function_cc,
            tissue_specificity,
            subcellular_loc,
            tokenize = "unicode61 tokenchars '-_.;'"
        );

        CREATE TABLE organ_expr (
            tair_id TEXT NOT NULL,
            organ_key TEXT NOT NULL,
            organ_en TEXT NOT NULL,
            organ_zh TEXT NOT NULL,
            organ_group TEXT NOT NULL,
            tpm REAL NOT NULL
        );
        CREATE INDEX idx_organ_expr_tair ON organ_expr(tair_id);

        CREATE TABLE root_sc_expr (
            tair_id TEXT NOT NULL,
            celltype TEXT NOT NULL,
            avg_expr REAL NOT NULL,
            pct_expr REAL NOT NULL
        );
        CREATE INDEX idx_root_sc_tair ON root_sc_expr(tair_id);

        CREATE TABLE leaf_sc_expr (
            tair_id TEXT NOT NULL,
            celltype TEXT NOT NULL,
            avg_expr REAL NOT NULL,
            pct_expr REAL NOT NULL
        );
        CREATE INDEX idx_leaf_sc_tair ON leaf_sc_expr(tair_id);

        CREATE TABLE flower_sc_expr (
            tair_id TEXT NOT NULL,
            celltype TEXT NOT NULL,
            avg_expr REAL NOT NULL,
            pct_expr REAL NOT NULL
        );
        CREATE INDEX idx_flower_sc_tair ON flower_sc_expr(tair_id);

        CREATE TABLE go_translations (
            go_key TEXT PRIMARY KEY,
            term_en TEXT NOT NULL,
            term_zh TEXT NOT NULL
        );
        """
    )

    gene_records, fts_records = [], []
    for tid, g in sorted(genes.items()):
        aliases_str = " ".join(sorted(a for a in g["aliases_set"] if a))
        cached = gene_cache.get(tid, {})
        gene_records.append((
            tid, g["symbol"], g["symbol"].upper(), aliases_str,
            g["protein_name"], g["uniprot_id"], g["reviewed"], g["length"], g["chromosome"],
            g["function_cc"], g["tissue_specificity"], g["dev_stage"], g["subcellular_loc"],
            json.dumps(g["subcellular_tags"], ensure_ascii=False),
            json.dumps(g["go_bp"], ensure_ascii=False),
            json.dumps(g["go_mf"], ensure_ascii=False),
            json.dumps(g["go_cc"], ensure_ascii=False),
            g["top_organ_en"], g["top_organ_zh"], g["max_tpm"],
            g["top_root_celltype"], g["top_leaf_celltype"], g["top_flower_celltype"],
            cached.get("ensembl_json"),
            cached.get("protein_name_zh"),
            cached.get("function_cc_zh"),
            cached.get("tissue_specificity_zh"),
            cached.get("dev_stage_zh"),
            cached.get("subcellular_loc_zh"),
        ))
        fts_records.append((
            tid, g["symbol"], aliases_str, g["protein_name"],
            g["function_cc"], g["tissue_specificity"], g["subcellular_loc"],
        ))

    cur.executemany("INSERT INTO genes VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", gene_records)
    cur.executemany("INSERT INTO genes_fts VALUES (?,?,?,?,?,?,?)", fts_records)
    cur.executemany("INSERT INTO organ_expr VALUES (?,?,?,?,?,?)", organ_rows)
    cur.executemany("INSERT INTO root_sc_expr VALUES (?,?,?,?)", root_sc_rows)
    cur.executemany("INSERT INTO leaf_sc_expr VALUES (?,?,?,?)", leaf_sc_rows)
    cur.executemany("INSERT INTO flower_sc_expr VALUES (?,?,?,?)", flower_sc_rows)
    if go_cache:
        cur.executemany("INSERT OR REPLACE INTO go_translations VALUES (?,?,?)", go_cache)

    conn.commit()
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.close()

    # Atomically swap tmp_db -> DB_PATH
    for suffix in ("-wal", "-shm"):
        if os.path.exists(DB_PATH + suffix):
            try:
                os.remove(DB_PATH + suffix)
            except OSError:
                pass
    os.replace(tmp_db, DB_PATH)

    size_mb = os.path.getsize(DB_PATH) / (1024 * 1024)
    print(f"5/5 DONE! Built {DB_PATH} ({size_mb:.2f} MB) with {len(gene_records)} genes (Root + Leaf + Flower scPlantDB)!")


if __name__ == "__main__":
    main()
