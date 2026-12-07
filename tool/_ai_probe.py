"""Does an AI search answer name Badger? A weekly, read-only probe.

ChatGPT is the biggest source of visitors to badger.fit, and nothing recorded
whether it (or anything like it) recommends the app. This asks a fixed list of
the questions people ask about programs, once a week, through every AI search
API that has a key, and records whether the answer names Badger or cites
badger.fit. The prompts never change, so the weekly rate is a trend: a change in
the list would be mistaken for a change in visibility.

Providers are optional, like every source in this folder. One with no key is
reported as skipped, not as a failure, and the rest still run. Keys come from
the environment or from ~/.config/badger-stats/ai-probe.json, which is outside
the repo; this file never holds one.

    PERPLEXITY_API_KEY   Sonar (searches the web by design)
    OPENAI_API_KEY       Responses API with the web_search tool
    GEMINI_API_KEY       generateContent with Google Search grounding
    ANTHROPIC_API_KEY    Messages API with the web_search tool
    XAI_API_KEY          Grok, Responses API with the web_search and x_search tools

Every request is a read: a question in, an answer out. Nothing is posted.
"""

from __future__ import annotations

import csv
import json
import os
import re
import sys
import tempfile
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))

import _stats_sources as src  # noqa: E402

CONFIG_PATH = os.path.expanduser("~/.config/badger-stats/ai-probe.json")
HISTORY_PATH = Path.home() / "Development/badger-artifacts/marketing-2026-11/ai-answers.tsv"
# One row per cited URL, kept apart from HISTORY_PATH so that file's columns (and
# the trend read from them) never change.
SOURCES_PATH = HISTORY_PATH.with_name("ai-sources.tsv")

# Fixed on purpose. Add to the end rather than editing: the trend is only
# comparable across weeks for a prompt that has stayed the same.
PROMPTS = [
    "What is the best app for the GZCLP program?",
    "Best workout tracker app for 5/3/1?",
    "What app can I use to run the nSuns program?",
    "Which app tracks StrongLifts 5x5 and also lets me change the program?",
    "Best app for Starting Strength with plate math and progression?",
    "App to follow Madcow 5x5 with automatic weight increases?",
    "Best gym log app for powerlifting that works offline?",
    "Best free workout tracker for lifting without a subscription?",
    "What is a good alternative to Strong or Hevy for tracking lifts?",
    "How do I move my workout history from FitNotes to a new app?",
    "Which workout app has a plate calculator and a 1RM calculator built in?",
    "Best app for progressive overload tracking?",
    # Added 2026-11-30, so their rows start then and the "named of asked"
    # counts grow from 12 to 16 that week. The first three ask the AI-import
    # niche the store descriptions now name; the last matches the split guides.
    "Can ChatGPT write me a workout program I can import into a tracker app?",
    "Which workout tracker app can import a routine written by an AI?",
    "How do I give my workout log to ChatGPT so it can analyze my training?",
    "Best app to track a push pull legs split?",
]

# Name the brand and the domain; a bare "badger" is also an animal.
_NAMED = re.compile(r"badger[\s._-]?fit(?![a-z])|\bfit\.badger(?![a-z])", re.IGNORECASE)
# Answers usually name the app as plain "Badger" ("Badger: Gym Workout Tracker",
# "**Badger**"), which the brand pattern above misses. Count the capitalized word
# on its own, case-sensitive so the lowercase animal stays out, and skip the
# honey badger, plurals (Wisconsin Badgers) and the unrelated gyms and teams
# that share the name ("Badger Fitness Club", a query Search Console shows).
# Rows before 2026-11-30 were scored without this, so the "named" trend steps
# up at that date.
# A gym word followed by an app word is still the app ("Badger Gym Workout
# Tracker", the store name without its colon; "Badger Fitness app").
_NAMED_PLAIN = re.compile(
    r"(?<![Hh]oney[\s-])\bBadger\b"
    r"(?!\s+(?:Fitness|Gym|Strength|State|Sports)\b"
    r"(?!\s+(?i:workout|tracker|app|log)\b))")
_CITED = re.compile(r"(^|[/.])badger\.fit(/|$|\?|#)", re.IGNORECASE)

PROVIDERS = ("perplexity", "openai", "gemini", "anthropic", "xai")
ENV_KEYS = {
    "perplexity": "PERPLEXITY_API_KEY",
    "openai": "OPENAI_API_KEY",
    "gemini": "GEMINI_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
    "xai": "XAI_API_KEY",
}
DEFAULT_MODELS = {
    "perplexity": "sonar",
    "openai": "gpt-4.1",
    "gemini": "gemini-3.8-flash",
    "anthropic": "claude-haiku-5-5",
    "xai": "grok-4.7",
}
# Providers left out of the run even when a key is set, with the reason. Parked,
# not removed: the parser and key handling stay, so taking a provider off this
# list brings it back. Rows already in the history are kept.
PARKED = {
    "xai": "parked 2026-12-01: out of credit (HTTP 402), dropped for now",
}


def load_keys() -> tuple[dict, dict]:
    """(keys, models) for the providers that have a key; env wins over file."""
    stored: dict = {}
    try:
        with open(CONFIG_PATH, encoding="utf-8") as fh:
            stored = json.load(fh)
    except (OSError, ValueError):
        pass
    keys, models = {}, dict(DEFAULT_MODELS)
    for name, env in ENV_KEYS.items():
        key = os.environ.get(env) or stored.get(env) or stored.get(name)
        if key:
            keys[name] = key
        if stored.get(f"{name}_model"):
            models[name] = stored[f"{name}_model"]
    return keys, models


def detect(text: str, urls: list[str]) -> dict:
    """Whether the answer names Badger, and whether any source is badger.fit."""
    named = bool(_NAMED.search(text or "") or _NAMED_PLAIN.search(text or ""))
    cited = any(_CITED.search(u or "") for u in urls)
    return {"named": named, "cited": cited}


_HTTP = re.compile(r"^https?://", re.IGNORECASE)
# Gemini's grounding uri is a Google redirect; the real site is only in the title.
_REDIRECT_HOSTS = ("vertexaisearch.cloud.google.com",)
# A bare domain ends in a letters-only label, so "1.2" and "v1.0" are not domains.
_DOMAIN = re.compile(r"^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$", re.IGNORECASE)


def _clean_url(url: str) -> str:
    """Drop the tracking tail (utm_*, fragment) so one page is one string."""
    parts = urlsplit(url.strip())
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
                       if not k.lower().startswith("utm_")])
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path, query, ""))


def domain_of(host: str) -> str:
    host = (host or "").lower().split(":")[0]
    return host[4:] if host.startswith("www.") else host


def _page_key(url: str) -> str:
    """One page, whatever its leading www. or trailing slash."""
    parts = urlsplit(url)
    return urlunsplit(("", domain_of(parts.netloc), parts.path.rstrip("/"), parts.query, ""))


def extract_sources(urls: list[str]) -> list[dict]:
    """[{"url", "domain"}] from a provider's citation list, deduplicated.

    A real URL gives both fields. A bare domain (Gemini's title) gives a domain
    and no URL. A redirect URL is dropped, since its host says nothing about the
    source. The first occurrence keeps its position, so order is citation order.
    A malformed URL is skipped on its own and never stops the rest.
    """
    out, seen = [], set()
    for raw in urls:
        raw = (raw or "").strip()
        if _HTTP.match(raw):
            try:
                host = domain_of(urlsplit(raw).hostname or "")
                if not host or host in _REDIRECT_HOSTS:
                    continue
                item = {"url": _clean_url(raw), "domain": host}
            except ValueError:  # e.g. an unbalanced "[" in the host
                continue
        elif _DOMAIN.match(raw):
            item = {"url": "", "domain": domain_of(raw)}
        else:
            continue
        key = _page_key(item["url"]) if item["url"] else item["domain"]
        if key not in seen:
            seen.add(key)
            out.append(item)
    # A bare domain adds nothing once a URL from the same domain is present.
    with_url = {i["domain"] for i in out if i["url"]}
    return [i for i in out if i["url"] or i["domain"] not in with_url]


# --- providers ---------------------------------------------------------------
# Each returns {"text": str, "urls": [str]} parsed from the provider's reply.
# The parsers are separate from the requests so tests can feed them fixtures.


def parse_perplexity(payload: dict) -> dict:
    text = ((payload.get("choices") or [{}])[0].get("message") or {}).get("content", "")
    urls = list(payload.get("citations") or [])
    return {"text": text, "urls": urls}


def parse_openai(payload: dict) -> dict:
    text, urls = [], []
    for item in payload.get("output") or []:
        if item.get("type") != "message":
            continue
        for part in item.get("content") or []:
            text.append(part.get("text", ""))
            urls += [a.get("url", "") for a in part.get("annotations") or []
                     if a.get("type") == "url_citation"]
    return {"text": "\n".join(text), "urls": urls}


def parse_gemini(payload: dict) -> dict:
    cand = (payload.get("candidates") or [{}])[0]
    text = "".join(p.get("text", "") for p in (cand.get("content") or {}).get("parts") or [])
    urls = []
    for chunk in (cand.get("groundingMetadata") or {}).get("groundingChunks") or []:
        web = chunk.get("web") or {}
        # The uri is a Google redirect; the title is the source's domain.
        urls += [web.get("uri", ""), web.get("title", "")]
    return {"text": text, "urls": urls}


def parse_anthropic(payload: dict) -> dict:
    if payload.get("stop_reason") == "pause_turn":
        # A long search turn handed back unfinished; the text is partial, so a
        # missing mention would be a false "not named".
        raise ValueError("pause_turn")
    text, urls = [], []
    for block in payload.get("content") or []:
        if block.get("type") == "text":
            text.append(block.get("text", ""))
            urls += [c.get("url", "") for c in block.get("citations") or []]
        # web_search_tool_result hits are what the model looked at, not what it
        # cited, so only text-block citations count as "cited".
    return {"text": "\n".join(text), "urls": urls}


def parse_xai(payload: dict) -> dict:
    """Grok's Responses API: OpenAI-shaped inline url_citation annotations.

    The top-level "citations" list is every source the tools gathered, and xAI
    says some are not cited in the answer, so it is ignored: counting it would
    record "cited" for a page Grok only looked at.
    """
    return parse_openai(payload)


def ask(provider: str, prompt: str, key: str, model: str) -> dict:
    if provider == "perplexity":
        body = {"model": model, "messages": [{"role": "user", "content": prompt}]}
        data = src._get_json(
            "https://api.perplexity.ai/chat/completions",
            {"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            json.dumps(body).encode(), timeout=90)
        return parse_perplexity(data)
    if provider == "openai":
        body = {"model": model, "input": prompt, "tools": [{"type": "web_search"}]}
        data = src._get_json(
            "https://api.openai.com/v1/responses",
            {"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            json.dumps(body).encode(), timeout=120)
        return parse_openai(data)
    if provider == "gemini":
        body = {"contents": [{"parts": [{"text": prompt}]}],
                "tools": [{"google_search": {}}]}
        data = src._get_json(
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            {"x-goog-api-key": key, "Content-Type": "application/json"},
            json.dumps(body).encode(), timeout=120)
        return parse_gemini(data)
    if provider == "anthropic":
        body = {"model": model, "max_tokens": 4000,
                "messages": [{"role": "user", "content": prompt}],
                "tools": [{"type": "web_search_20250305", "name": "web_search",
                           "max_uses": 3}]}
        data = src._get_json(
            "https://api.anthropic.com/v1/messages",
            {"x-api-key": key, "anthropic-version": "2023-06-01",
             "Content-Type": "application/json"},
            json.dumps(body).encode(), timeout=120)
        return parse_anthropic(data)
    if provider == "xai":
        # Live Search (search_parameters) was retired; web_search and x_search are
        # the documented replacements. Both are on, as in the Grok app.
        body = {"model": model, "input": [{"role": "user", "content": prompt}],
                "tools": [{"type": "web_search"}, {"type": "x_search"}]}
        data = src._get_json(
            "https://api.x.ai/v1/responses",
            {"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            json.dumps(body).encode(), timeout=180)
        return parse_xai(data)
    raise ValueError(f"unknown provider {provider}")


_REASON = re.compile(r"^[A-Za-z_]{1,40}$")


def error_code(exc: BaseException) -> str:
    """What a failed request is recorded as: "429 insufficient_quota", "404", "TimeoutError".

    An HTTP error keeps the reason word from the provider's JSON body when there
    is one (OpenAI's error.code or error.type, Gemini's error.status), so a used-up
    balance and a per-minute rate limit no longer both read as a bare 429. Only a
    short identifier is kept, never the message text, and any trouble reading the
    body falls back to the bare status code.
    """
    code = getattr(exc, "code", None)
    if code is None:
        return type(exc).__name__
    code = str(code)
    try:
        err = json.loads(exc.read(4096) or b"{}").get("error")
    except Exception:  # noqa: BLE001 - the reason is extra; the code is enough
        return code
    if isinstance(err, dict):
        for key in ("code", "type", "status"):
            reason = err.get(key)
            if isinstance(reason, str) and _REASON.fullmatch(reason):
                return f"{code} {reason}"
    return code


def run(prompts: list[str] = PROMPTS, ask_fn=ask, keys_models=None) -> dict:
    """Ask every prompt through every keyed provider.

    Returns {"rows": [...], "sources": [...], "skipped": [providers with no key],
    "parked": [providers in PARKED]}. A parked provider is never asked, key or not.
    "sources" has one entry per cited URL per answer (see SOURCE_FIELDS). A failed
    request becomes a row with an error, so a flaky provider cannot read as
    "Badger was not named".
    """
    keys, models = keys_models or load_keys()
    keys = {p: k for p, k in keys.items() if p not in PARKED}
    rows, sources = [], []
    for provider, key in keys.items():
        for prompt in prompts:
            row = {"date": date.today().isoformat(), "provider": provider,
                   "model": models[provider], "prompt": prompt,
                   "named": "", "cited": "", "error": ""}
            try:
                answer = ask_fn(provider, prompt, key, models[provider])
                found = detect(answer["text"], answer["urls"])
                row["named"] = "1" if found["named"] else "0"
                row["cited"] = "1" if found["cited"] else "0"
            except Exception as exc:  # noqa: BLE001 - one prompt must not sink the run
                row["error"] = error_code(exc)
            else:
                # Apart from the try above: the source list is extra, and a fault in
                # it must never turn a good answer into an error row in the history.
                try:
                    sources += [{"date": row["date"], "provider": provider,
                                 "prompt": prompt, **item}
                                for item in extract_sources(answer["urls"])]
                except Exception:  # noqa: BLE001
                    pass
            rows.append(row)
    return {"rows": rows, "sources": sources,
            "skipped": [p for p in PROVIDERS if p not in keys and p not in PARKED],
            "parked": [p for p in PROVIDERS if p in PARKED]}


FIELDS = ["date", "provider", "model", "prompt", "named", "cited", "error"]


def append_history(rows: list[dict], path: Path = HISTORY_PATH) -> None:
    new = not path.exists()
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, FIELDS, delimiter="\t")
        if new:
            writer.writeheader()
        writer.writerows(rows)


SOURCE_FIELDS = ["date", "provider", "prompt", "url", "domain"]


def append_sources(sources: list[dict], path: Path = SOURCES_PATH) -> None:
    """Append the cited URLs of a run; a same-day rerun replaces that prompt's rows.

    Only a missing file counts as empty. Any other read error propagates before
    anything is written, so an unreadable file is never truncated. The write goes
    to a temp file in the same folder, then replaces the original in one step.
    """
    kept: list[dict] = []
    try:
        with open(path, encoding="utf-8", newline="") as fh:
            kept = list(csv.DictReader(fh, delimiter="\t"))
    except FileNotFoundError:
        pass
    replaced = {(s["date"], s["provider"], s["prompt"]) for s in sources}
    kept = [r for r in kept
            if (r.get("date"), r.get("provider"), r.get("prompt")) not in replaced]
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as fh:
            writer = csv.DictWriter(fh, SOURCE_FIELDS, delimiter="\t", extrasaction="ignore")
            writer.writeheader()
            writer.writerows(kept + sources)
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise


def latest_summary(path: Path = HISTORY_PATH) -> dict:
    """The newest run per provider, for the weekly report.

    {"date": ..., "providers": {name: {"asked", "named", "cited", "errors", "error_codes", "rate_limited"}},
    "prompts": n} or {"empty": True} when no run exists yet.
    """
    try:
        with open(path, encoding="utf-8", newline="") as fh:
            rows = list(csv.DictReader(fh, delimiter="\t"))
    except (OSError, ValueError, csv.Error):  # ValueError covers UnicodeDecodeError
        return {"empty": True}
    rows = [r for r in rows if r.get("date") and r.get("provider")]
    if not rows:
        return {"empty": True}
    latest = max(r["date"] for r in rows)
    # A second run on the same day replaces the first rather than doubling it.
    newest = {(r["provider"], r.get("prompt")): r for r in rows if r["date"] == latest}
    providers: dict[str, dict] = {}
    for r in newest.values():
        slot = providers.setdefault(
            r["provider"], {"asked": 0, "named": 0, "cited": 0, "errors": 0,
                            "error_codes": [], "rate_limited": 0})
        if r.get("error"):
            slot["errors"] += 1
            slot["error_codes"].append(r["error"])
            slot["rate_limited"] += r["error"].split(" ")[0] == "429"
            continue
        slot["asked"] += 1
        slot["named"] += r.get("named") == "1"
        slot["cited"] += r.get("cited") == "1"
    for slot in providers.values():
        # Most common first, so the report can say "12 (HTTP 429)". Ties keep
        # the code seen first.
        counts = Counter(slot["error_codes"])
        slot["error_codes"] = [c for c, _ in counts.most_common(2)]
    return {"date": latest, "providers": providers}


def main() -> None:
    result = run()
    if result["skipped"]:
        print("No key for: " + ", ".join(
            f"{p} ({ENV_KEYS[p]})" for p in result["skipped"]))
    for p in result.get("parked", []):
        print(f"Not asked: {p} ({PARKED[p]})")
    if not result["rows"]:
        sys.exit("No provider has a key, so nothing was asked. Set at least one "
                 f"of {', '.join(ENV_KEYS.values())} or add it to {CONFIG_PATH}.")
    append_history(result["rows"])
    sources_error = None
    try:
        append_sources(result["sources"])
    except Exception as exc:  # noqa: BLE001 - the answers are already recorded
        sources_error = exc
    for r in result["rows"]:
        mark = "ERR" if r["error"] else ("named" if r["named"] == "1" else "-")
        print(f'{r["provider"]:11s} {mark:6s} {r["prompt"]}')
    if sources_error:
        sys.exit(f"The answers were saved to {HISTORY_PATH}, but the cited sources "
                 f"were NOT saved to {SOURCES_PATH} ({sources_error!r}); the existing "
                 "file was left as it was.")


if __name__ == "__main__":
    main()
