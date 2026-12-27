"""
Fast English -> Simplified Chinese translator with plant biology post-processing.
Uses requests.Session inside asyncio.to_thread so Windows system proxy settings work automatically.
"""

import asyncio
import re
from typing import Dict, List, Optional

import requests

TRANSLATE_URL = "https://translate.googleapis.com/translate_a/single"

_SESSION = requests.Session()
_SESSION.headers.update({"User-Agent": "Mozilla/5.0"})

# Post-processing fixes for common plant biology terms
PLANT_GLOSSARY_FIXES = [
    (r"硅果|长角果", "角果"),
    (r"莲座状叶", "莲座叶"),
    (r"内胚层", "内皮层"),
    (r"质外质", "质外体"),
    (r"木栓素", "木栓质"),
    (r"卡斯帕里带|凯氏条带", "凯氏带"),
    (r"静止中心", "静止中心 (QC)"),
]


def postprocess_zh(text: str) -> str:
    if not text:
        return ""
    out = text.strip()
    out = re.sub(r"\.{2,}", "。", out)
    for pat, repl in PLANT_GLOSSARY_FIXES:
        out = re.sub(pat, repl, out)
    return out


def _translate_sync(text: str) -> str:
    params = {
        "client": "gtx",
        "sl": "en",
        "tl": "zh-CN",
        "dt": "t",
        "q": text,
    }
    try:
        resp = _SESSION.get(TRANSLATE_URL, params=params, timeout=8)
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, list) and data and isinstance(data[0], list):
                joined = "".join(seg[0] for seg in data[0] if seg and seg[0])
                return postprocess_zh(joined)
    except Exception:
        return ""
    return ""


async def translate_text(
    session=None, text: str = "", sem: Optional[asyncio.Semaphore] = None
) -> str:
    text = (text or "").strip()
    if not text:
        return ""

    # Split very long text into chunks under 1500 chars
    if len(text) > 1500:
        sentences = re.split(r"(?<=[.!?])\s+", text)
        chunks = []
        cur = ""
        for s in sentences:
            if len(cur) + len(s) + 1 > 1400 and cur:
                chunks.append(cur)
                cur = s
            else:
                cur = f"{cur} {s}".strip() if cur else s
        if cur:
            chunks.append(cur)
        translated_chunks = await asyncio.gather(
            *(translate_text(None, ch, sem) for ch in chunks)
        )
        return " ".join(c for c in translated_chunks if c)

    if sem is not None:
        async with sem:
            return await asyncio.to_thread(_translate_sync, text)
    return await asyncio.to_thread(_translate_sync, text)


async def translate_batch_lines(
    session=None, items: List[str] = None, sem: Optional[asyncio.Semaphore] = None
) -> Dict[str, str]:
    """Translate a list of short strings (like GO terms or protein names) in grouped requests."""
    items = items or []
    unique_items = list(dict.fromkeys(x.strip() for x in items if x and x.strip()))
    if not unique_items:
        return {}

    result: Dict[str, str] = {}
    batches: List[List[str]] = []
    cur_batch: List[str] = []
    cur_len = 0
    for item in unique_items:
        clean_item = item.replace("\n", " ")
        if (len(cur_batch) >= 20 or cur_len + len(clean_item) + 1 > 1300) and cur_batch:
            batches.append(cur_batch)
            cur_batch = []
            cur_len = 0
        cur_batch.append(clean_item)
        cur_len += len(clean_item) + 1
    if cur_batch:
        batches.append(cur_batch)

    async def _run_batch(batch: List[str]):
        joined = "\n".join(batch)
        translated = await translate_text(None, joined, sem)
        if not translated:
            return
        lines = [ln.strip() for ln in translated.split("\n") if ln.strip()]
        if len(lines) == len(batch):
            for src, dst in zip(batch, lines):
                result[src] = postprocess_zh(dst)
        else:
            singles = await asyncio.gather(*(translate_text(None, s, sem) for s in batch))
            for src, dst in zip(batch, singles):
                if dst:
                    result[src] = postprocess_zh(dst)

    await asyncio.gather(*(_run_batch(b) for b in batches))
    return result
