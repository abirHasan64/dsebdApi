"""
Private NLP microservice for DSE news relevance and company-targeted sentiment.
Set NLP_API_KEY in both Node and Python environments for shared-secret authentication.
"""
import os
import hmac
import re
import asyncio
from pathlib import Path
from dotenv import load_dotenv
from typing import List, Dict

# Always load the repository-root .env, independent of the process working directory.
ROOT_ENV = Path(__file__).resolve().parent.parent / '.env'
load_dotenv(ROOT_ENV)

import numpy as np
import uvicorn
from fastapi import FastAPI, HTTPException, Header
from pydantic import BaseModel, Field
from sentence_transformers import SentenceTransformer
from transformers import pipeline

app = FastAPI(title="DSEBD News NLP", docs_url=None if os.getenv("NLP_DISABLE_DOCS", "true").lower() == "true" else "/docs",
              redoc_url=None)

EMBED_MODEL_NAME = os.getenv("EMBED_MODEL_NAME", "sentence-transformers/all-MiniLM-L6-v2")
# Finance-specific model supports positive, negative and neutral labels.
SENTIMENT_MODEL = os.getenv("SENTIMENT_MODEL", "ProsusAI/finbert")
NLP_API_KEY = os.getenv("NLP_API_KEY")

print("Loading embedding model...")
embed_model = SentenceTransformer(EMBED_MODEL_NAME)
print("Loading finance sentiment model...")
sentiment_pipe = pipeline("sentiment-analysis", model=SENTIMENT_MODEL)

alias_cache: Dict[str, np.ndarray] = {}
cache_lock = asyncio.Lock()


class BatchItem(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    aliases: List[str] = Field(default_factory=list, max_length=20)


class BatchRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    candidates: List[BatchItem] = Field(max_length=600)


class BatchResponseItem(BaseModel):
    code: str
    relevance_score: float
    relevant: bool
    sentiment_label: str
    sentiment_score: float


def cosine_sim(a: np.ndarray, b: np.ndarray) -> float:
    denom = np.linalg.norm(a) * np.linalg.norm(b)
    return float(np.dot(a, b) / denom) if denom else 0.0


async def get_alias_embedding(alias: str) -> np.ndarray:
    key = alias.strip().lower()
    async with cache_lock:
        if key not in alias_cache:
            alias_cache[key] = embed_model.encode(alias, convert_to_numpy=True, normalize_embeddings=True)
        return alias_cache[key]


def sentiment_analysis(text: str):
    try:
        result = sentiment_pipe(text[:4000], truncation=True)[0]
        label = str(result["label"]).lower()
        if label not in {"positive", "negative", "neutral"}:
            label = "neutral"
        return label, float(result["score"])
    except Exception:
        return "neutral", 0.0


def is_alias_in_text(text: str, aliases: List[str]) -> bool:
    normalized = text.casefold()
    for alias in aliases:
        candidate = alias.strip().casefold()
        if len(candidate) < 2:
            continue
        # Avoid accidental matches inside unrelated words (e.g. "ACI" in "social").
        pattern = r"(?<![\w])" + re.escape(candidate) + r"(?![\w])"
        if re.search(pattern, normalized):
            return True
    return False


@app.post("/analyze_batch", response_model=List[BatchResponseItem])
async def analyze_batch(req: BatchRequest, x_api_key: str | None = Header(default=None)):
    if NLP_API_KEY and not hmac.compare_digest(x_api_key or "", NLP_API_KEY):
        raise HTTPException(status_code=401, detail="Unauthorized")
    if not req.candidates:
        return []

    text_emb = embed_model.encode(req.text, convert_to_numpy=True, normalize_embeddings=True)
    results = []

    for candidate in req.candidates:
        aliases = list(dict.fromkeys([a.strip() for a in candidate.aliases if a.strip()]))
        if candidate.code.upper() not in [a.upper() for a in aliases]:
            aliases.append(candidate.code)

        sims = []
        for alias in aliases:
            emb = await get_alias_embedding(alias)
            sims.append(cosine_sim(text_emb, emb))
        max_sim = max(sims) if sims else 0.0
        relevant = max_sim >= float(os.getenv("NEWS_RELEVANCE_THRESHOLD", "0.4")) and is_alias_in_text(req.text, aliases)
        # Score only the sentence(s) that mention this issuer where possible.
        sentences = re.split(r"(?<=[.!?])\s+", req.text)
        target_context = " ".join(sentence for sentence in sentences if is_alias_in_text(sentence, aliases))
        label, score = sentiment_analysis(target_context or req.text) if relevant else ("neutral", 0.0)

        results.append({
            "code": candidate.code.upper(),
            "relevance_score": round(max_sim, 3),
            "relevant": relevant,
            "sentiment_label": label,
            "sentiment_score": score
        })
    return results


if __name__ == "__main__":
    uvicorn.run("nlpService:app", host=os.getenv("NLP_BIND_HOST", "127.0.0.1"),
                port=int(os.getenv("NLP_PORT", "8000")), log_level="info")
