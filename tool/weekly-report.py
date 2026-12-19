#!/usr/bin/env python3
"""Build the weekly badger.fit stats page and open it.

Meant to run unattended on a timer, so it has no dependencies beyond the Python
standard library and never fails the whole report because one source is down: a
source that cannot answer says so in its own panel and the rest still render.

Every headline figure is shown against the four weeks before it. On a site this
size a single forum post can make one week look ten times better than the last,
and a bare number invites reading that as growth.

Usage:
    tool/weekly-report.py              # build and open it
    tool/weekly-report.py --no-open    # build only (what the timer runs)
    tool/weekly-report.py --out PATH   # somewhere other than the default
"""

from __future__ import annotations

import html
import json
import subprocess
import sys
from urllib.parse import urlsplit
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from _ai_probe import PARKED, PROMPTS, PROVIDERS, latest_summary  # noqa: E402
from _apple_analytics import installs_and_deletions  # noqa: E402
from _stats_sources import (  # noqa: E402
    search_console_detail,
    STORE_EVENTS, app_store, app_store_listing, app_store_ratings,
    app_store_reviews, apple_watch_beta, goatcounter, play, play_error_counts, play_quality, play_ratings, play_releases,
    search_console, wear_beta,
)
from _rival_watch import panel as build_rivals  # noqa: E402
from _search_health import bing_health, google_health  # noqa: E402
from _tracking_check import check as tracking_check, zero_run, zero_run_line  # noqa: E402

DEFAULT_OUT = Path.home() / "Development/badger-artifacts/site-stats/weekly.html"
NEAR_MIN_POS, NEAR_MAX_POS = 4.0, 20.0  # "near win": ranks just off page one or on page two
NEAR_MIN_IMPRESSIONS = 20  # over the report window (5 weeks), so small-site noise stays out
DECLINE_WEEKS = 4  # consecutive weekly drops in clicks
PANEL_ROWS = 10
WEEKS = 5  # this week plus the four it is measured against
# App Store ratings carry no date anywhere Apple exposes, so "new this week" is
# the change in the worldwide count since an earlier run. Kept beside the page.
RATINGS_HISTORY = DEFAULT_OUT.parent / "app-store-ratings.json"


def archive(page: str, day: date, history_dir: Path) -> None:
    """Keep a dated copy, so past weeks stay readable after the page is overwritten.

    A later build on the same day replaces it, so a re-run after a half-failed
    report is what next week compares with.
    """
    target = history_dir / f"weekly-{day.isoformat()}.html"
    try:
        history_dir.mkdir(parents=True, exist_ok=True)
        target.write_text(page, encoding="utf-8")
    except OSError as exc:
        print(f"Could not keep a copy in {history_dir}: {exc}")


def esc(value: object) -> str:
    return html.escape(str(value))


def weekly_buckets(daily: list[tuple[str, int]]) -> list[tuple[str, int]]:
    """Fold a run of days into trailing 7-day buckets, newest last."""
    counts = [count for _, count in daily]
    labels = [day for day, _ in daily]
    out = []
    for end in range(len(counts), 0, -7):
        start = max(0, end - 7)
        if end - start < 7 and out:
            break  # a part-week at the far end would read as a collapse
        out.append((labels[start], sum(counts[start:end])))
    return list(reversed(out))


def sparkline(buckets: list[tuple[str, int]]) -> str:
    """A bar per week, sized against the largest. Plain divs, no chart library."""
    if not buckets:
        return ""
    peak = max(count for _, count in buckets) or 1
    bars = []
    for i, (label, count) in enumerate(buckets):
        height = max(3, round(count / peak * 46))
        current = " current" if i == len(buckets) - 1 else ""
        bars.append(
            f'<div class="bar{current}" title="week of {esc(label)}: {count}">'
            f'<span style="height:{height}px"></span><em>{count}</em></div>'
        )
    return f'<div class="spark">{"".join(bars)}</div>'


def trend(buckets: list[tuple[str, int]], fallback: int) -> tuple[int, str]:
    """This week's figure and one sentence putting it against the weeks before.

    Both panels need this and they must phrase it identically, or the reader has
    to work out whether two differently-worded comparisons mean the same thing.
    """
    this_week = buckets[-1][1] if buckets else fallback
    prior = [c for _, c in buckets[:-1]]
    if not prior:
        return this_week, "No earlier weeks to compare against yet."

    average = round(sum(prior) / len(prior))
    if average == 0:
        return this_week, "Nothing in the weeks before this one."

    change = (this_week - average) / average
    if this_week == average:
        return this_week, f"The same as the previous {len(prior)}-week average."
    direction = "above" if change > 0 else "below"
    return this_week, (f"{abs(change):.0%} {direction} the previous "
                       f"{len(prior)}-week average of {average}.")


def rows_table(headers: list[str], rows: list[list[str]], empty: str) -> str:
    if not rows:
        return f'<p class="empty">{esc(empty)}</p>'
    head = "".join(f"<th>{esc(h)}</th>" for h in headers)
    body = "".join(
        "<tr>" + "".join(f"<td>{cell}</td>" for cell in row) + "</tr>" for row in rows
    )
    return f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>"


def panel(title: str, subtitle: str, inner: str) -> str:
    sub = f'<p class="sub">{esc(subtitle)}</p>' if subtitle else ""
    return f'<section><h2>{esc(title)}</h2>{sub}{inner}</section>'


def error_panel(title: str, message: str) -> str:
    return panel(title, "", f'<p class="error">{esc(message)}</p>')


def guarded(source, label: str, *args) -> dict:
    """Call a data source; an unexpected exception becomes the error dict the
    panels already show, so one source can never take the report down."""
    try:
        return source(*args)
    except Exception as exc:  # noqa: BLE001 - never cost the rest of the report
        return {"error": f"{label} failed ({type(exc).__name__})."}


def build_goatcounter(days: int) -> str:
    gc = guarded(goatcounter, "Website stats", days)
    if "error" in gc:
        return error_panel("Website", gc["error"])

    buckets = weekly_buckets(gc["daily"])
    this_week, context = trend(buckets, gc["views"])

    parts = [
        f'<p class="figure">{this_week}<span> page views this week</span></p>',
        f'<p class="sub">{esc(context)}</p>',
        sparkline(buckets),
        tracking_line(gc["daily"]),
    ]

    parts.append("<h3>Pages</h3>")
    parts.append(rows_table(
        ["Views", "Page"],
        [[str(c), esc(p)] for p, c in gc["pages"][:15]],
        "No pages recorded in this window."))

    parts.append("<h3>Came from</h3>")
    parts.append(rows_table(
        ["Visits", "Source"],
        [[str(c), esc(n)] for n, c in gc["referrers"][:10]],
        "No referrers. Everyone typed the address or followed a private link."))

    parts.append("<h3>Countries</h3>")
    parts.append(rows_table(
        ["Visits", "Country"],
        [[str(c), esc(n)] for n, c in gc["countries"][:10]],
        "Nothing yet."))

    taps = [(label, gc["events"].get(path, 0)) for path, label in STORE_EVENTS.items()]
    taps = [t for t in taps if t[1] or "retired" not in t[0]]
    views = gc["views"] or 0
    parts.append("<h3>Store link taps</h3>")
    parts.append(rows_table(
        ["Taps", "Store", "Share of views"],
        [[str(c), esc(label), f"{c / views:.1%}" if views else "n/a"] for label, c in taps],
        "Nobody has tapped through to a store in this window."))

    return panel("Website", f"{gc['start']} to {gc['end']} UTC", "".join(parts))


def tracking_line(daily: list[tuple[str, int]]) -> str:
    """Is GoatCounter still counting? Zero-day run first, then Search Console."""
    lines = []
    run = zero_run(daily)
    if run:
        lines.append(f'<p class="error">{esc(zero_run_line(run))}</p>')
    try:
        r = tracking_check()
    except Exception as exc:  # noqa: BLE001 - never cost the Website panel
        r = {"error": f"Tracking check failed ({type(exc).__name__})."}
    if "error" in r:
        lines.append(f'<p class="sub">{esc(r["error"])}</p>')
    else:
        lines.append(f'<p class="{"error" if r["flag"] else "sub"}">{esc(r["line"])}</p>')
    return "".join(lines)


def build_search_console(days: int) -> str:
    sc = guarded(search_console, "Google search stats", days)
    if "error" in sc:
        return error_panel("Google search", sc["error"])

    parts = [
        f'<p class="figure">{sc["clicks"]}<span> clicks from search</span></p>',
        f'<p class="sub">Shown in results {sc["impressions"]} times. '
        f'Google\'s data lags a couple of days, so this window ends earlier than the website one.</p>',
    ]

    parts.append("<h3>What people searched for</h3>")
    parts.append('<p class="sub">Google hides rare searches, so these rows can add up to '
                 'less than the totals above.</p>')
    parts.append(rows_table(
        ["Clicks", "Shown", "Avg position", "Query"],
        [[str(r["clicks"]), str(r["impressions"]), f'#{r["position"]:.1f}', esc(r["key"])]
         for r in sc["queries"][:20]],
        "Google named no searches in this window."))

    parts.append("<h3>Pages found in search</h3>")
    parts.append(rows_table(
        ["Clicks", "Shown", "Page"],
        [[str(r["clicks"]), str(r["impressions"]), esc(r["key"])] for r in sc["pages"][:10]],
        "Nothing yet."))

    return panel("Google search", f"{sc['start']} to {sc['end']}", "".join(parts))


def canonical_page(url: str) -> str:
    """Host plus path, lowercase, no scheme, www, query, fragment or trailing slash,
    so /guides/x, /guides/x/ and /guides/x?utm=1 count as one page."""
    u = urlsplit(url.strip())
    host = u.netloc.lower().removeprefix("www.")
    return f"{host}{u.path.rstrip('/')}" or host


def merge_query_pages(rows: list[dict]) -> list[dict]:
    """Fold rows that differ only by URL spelling; position is impression-weighted."""
    merged: dict[tuple[str, str], dict] = {}
    for r in rows:
        key = (r["query"], canonical_page(r["page"]))
        m = merged.setdefault(key, {"query": key[0], "page": key[1], "clicks": 0,
                                    "impressions": 0, "_pos": 0.0})
        m["clicks"] += r["clicks"]
        m["impressions"] += r["impressions"]
        m["_pos"] += r["position"] * r["impressions"]
    for m in merged.values():
        m["position"] = m.pop("_pos") / m["impressions"] if m["impressions"] else 0.0
    return list(merged.values())


def near_wins(rows: list[dict]) -> list[dict]:
    hits = [r for r in rows
            if NEAR_MIN_POS <= r["position"] <= NEAR_MAX_POS
            and r["impressions"] >= NEAR_MIN_IMPRESSIONS]
    return sorted(hits, key=lambda r: -r["impressions"])[:PANEL_ROWS]


def declining_pages(page_date: list[dict], merged: list[dict], end: date) -> list[dict]:
    """Pages whose weekly clicks fell DECLINE_WEEKS weeks running (needs
    DECLINE_WEEKS + 1 full weeks, oldest first), with their top query."""
    need = DECLINE_WEEKS + 1
    weekly: dict[str, list[int]] = {}
    for r in page_date:
        age = (end - date.fromisoformat(r["date"])).days // 7  # 0 = newest week
        if age >= need:
            continue
        weekly.setdefault(canonical_page(r["page"]), [0] * need)[need - 1 - age] += r["clicks"]
    top: dict[str, dict] = {}
    for m in merged:
        if m["page"] not in top or m["impressions"] > top[m["page"]]["impressions"]:
            top[m["page"]] = m
    out = []
    for page, w in weekly.items():
        if w[0] > 0 and all(w[i] > w[i + 1] for i in range(need - 1)):
            t = top.get(page, {"query": "", "position": 0.0, "impressions": 0})
            out.append({"page": page, "query": t["query"], "position": t["position"],
                        "impressions": t["impressions"], "clicks": sum(w), "weekly": w})
    return sorted(out, key=lambda r: -r["impressions"])[:PANEL_ROWS]


def overlaps(rows: list[dict]) -> list[dict]:
    """Queries where 2+ distinct pages got impressions. Stronger = more clicks,
    then better (lower) position."""
    by_query: dict[str, list[dict]] = {}
    for r in rows:
        by_query.setdefault(r["query"], []).append(r)
    out = []
    for q, pages in by_query.items():
        if len(pages) < 2:
            continue
        pages = sorted(pages, key=lambda r: (-r["clicks"], r["position"]))
        out.append({"query": q, "pages": pages, "impressions": sum(p["impressions"] for p in pages)})
    return sorted(out, key=lambda r: -r["impressions"])[:PANEL_ROWS]


def build_near_wins(detail: dict) -> str:
    # Action: refresh these pages (title, intro, headings, internal links, fresh
    # facts) before writing new guides. Near wins are close to page one; a
    # declining page is losing ground it already held.
    sub = (f"Refresh these before writing new guides. {detail['start']} to {detail['end']}; "
           f"position {NEAR_MIN_POS:.0f} to {NEAR_MAX_POS:.0f}, at least "
           f"{NEAR_MIN_IMPRESSIONS} impressions.")
    merged = merge_query_pages(detail["query_page"])
    wins = near_wins(merged)
    dec = declining_pages(detail["page_date"], merged, date.fromisoformat(detail["end"]))
    parts = ["<h3>Near wins</h3>", rows_table(
        ["Page", "Query", "Position", "Shown", "Clicks"],
        [[esc(r["page"]), esc(r["query"]), f'#{r["position"]:.1f}',
          str(r["impressions"]), str(r["clicks"])] for r in wins],
        "none yet")]
    parts.append(f"<h3>Clicks fell {DECLINE_WEEKS} weeks in a row</h3>")
    parts.append(rows_table(
        ["Page", "Top query", "Query position", "Query shown", "Page clicks", "Weekly clicks"],
        [[esc(r["page"]), esc(r["query"]), f'#{r["position"]:.1f}' if r["position"] else "",
          str(r["impressions"]), str(r["clicks"]), " > ".join(map(str, r["weekly"]))]
         for r in dec],
        "none yet"))
    return panel("Near wins and declines", sub, "".join(parts))


def build_overlap(detail: dict) -> str:
    # Action: for each query, make the stronger page the one answer (point
    # internal links at it, differentiate or merge/redirect the weaker one).
    sub = ("Queries where two or more of our pages were shown. Strengthen the stronger "
           "page, then differentiate or merge the other.")
    found = overlaps(merge_query_pages(detail["query_page"]))
    rows = []
    for o in found:
        urls = "<br>".join(
            f'{esc(p["page"])} (#{p["position"]:.1f}, {p["clicks"]} clicks)' for p in o["pages"])
        rows.append([esc(o["query"]), urls, esc(o["pages"][0]["page"])])
    return panel("Overlap", sub, rows_table(["Query", "Pages", "Looks stronger"], rows, "none yet"))


def build_search_detail_panels(days: int) -> str:
    detail = guarded(search_console_detail, "Search Console detail", days, 7 * (DECLINE_WEEKS + 1))
    if "error" in detail:
        return (error_panel("Near wins and declines", detail["error"])
                + error_panel("Overlap", detail["error"]))
    out = ""
    for title, builder in (("Near wins and declines", build_near_wins), ("Overlap", build_overlap)):
        try:
            out += builder(detail)
        except Exception as exc:  # noqa: BLE001 - never cost the rest of the report
            out += error_panel(title, f"{title} failed ({type(exc).__name__}).")
    return out


def search_health_lines(google: dict, bing: dict) -> tuple[list[str], list[str]]:
    """(flags, ok_lines) for the Search health panel; flags go first.

    Every failure is one line. Nothing here raises.
    """
    flags: list[str] = []
    oks: list[str] = []
    if "error" in google:
        flags.append(google["error"])
    else:
        sm = google.get("sitemaps", {})
        if "error" in sm:
            flags.append(sm["error"])
        else:
            flags += sm["flags"]
            if sm.get("notes"):
                oks += sm["notes"]
            elif not sm["flags"]:
                oks.append(f'Google sitemaps: OK, {len(sm["sitemaps"])} read and '
                           f'fresh, no errors.')
        ins = google.get("inspection", {})
        if "error" in ins:
            flags.append(ins["error"])
        else:
            flags += ins["flags"]
            for url, state in ins["not_indexed"][:10]:
                flags.append(f"Not indexed: {url} ({state})")
            if len(ins["not_indexed"]) > 10:
                flags.append(f'...and {len(ins["not_indexed"]) - 10} more not indexed.')
            for url, why in ins["failed"][:5]:
                flags.append(f"Could not inspect {url}: {why}")
            if not ins["flags"]:
                oks.append(f'Google indexing: OK, all {ins["total"]} sitemap URLs indexed.')
            else:
                counts = ", ".join(f"{n} {s}" for s, n in sorted(ins["states"].items()))
                oks.append(f'Google indexing of {ins["total"]} URLs: {counts}.')
    if "no_key" in bing:
        oks.append(bing["no_key"])
    elif "error" in bing:
        flags.append(bing["error"])
    else:
        flags += bing["flags"]
        oks += bing.get("notes", [])
        c = bing["crawl"]
        crawl = (f'{c["crawled"]} pages crawled and {c["errors"]} crawl errors on '
                 f'{c["date"]}' + (f', {c["in_index"]} in index' if c["in_index"] is not None else "")
                 if c else "no crawl stats")
        feeds = ", ".join(f'{f["url"]} crawled {f["age"]}d ago' for f in bing["feeds"]
                          if f["age"] is not None)
        oks.append(("Bing: OK, " if not bing["flags"] else "Bing: ") + crawl
                   + (f"; {feeds}" if feeds else "") + ".")
    return flags, oks


def build_search_health() -> str:
    """Is Google/Bing reading the sitemap and indexing pages? Quiet when fine."""
    try:
        flags, oks = search_health_lines(google_health(), bing_health())
    except Exception as exc:  # noqa: BLE001 - never cost the rest of the report
        return error_panel("Search health", f"Search health failed ({type(exc).__name__}).")
    inner = ""
    if flags:
        inner += "<h3>Needs attention</h3>" + "".join(
            f'<p class="error">{esc(f)}</p>' for f in flags)
    inner += "".join(f'<p class="sub">{esc(o)}</p>' for o in oks)
    return panel("Search health", "", inner)


def build_play(days: int) -> str:
    p = guarded(play, "Play Store stats", days)
    if "error" in p:
        return error_panel("Play Store", p["error"])

    buckets = weekly_buckets(p["daily"])
    this_week, context = trend(buckets, p["installs"])

    parts = [
        f'<p class="figure">{this_week}<span> installs this week</span></p>',
        f'<p class="sub">{esc(context)} {p["active"]} devices have Badger installed right now, '
        f'and {p["uninstalls"]} uninstalled over the window.</p>',
        sparkline(buckets),
    ]

    conv = p["listing_conversion"]
    parts.append(
        f'<p class="sub">{p["listing_visitors"]} people visited the store listing and '
        f'{p["listing_acquisitions"]} installed from it'
        + (f' ({conv:.0%} conversion).' if conv is not None else '.') + '</p>')

    parts.append("<h3>Where store visits came from</h3>")
    parts.append(rows_table(
        ["Acquisitions", "Traffic source"],
        [[str(c), esc(name)] for name, c in p["sources"]],
        "No store acquisitions recorded in this window."))

    parts.append(play_ratings_section(days))

    q = guarded(play_quality, "Play quality stats")
    parts.append("<h3>Quality</h3>")
    if "error" in q:
        parts.append(f'<p class="error">{esc(q["error"])}</p>')
    elif "empty" in q:
        parts.append(f'<p class="empty">{esc(q["empty"])}</p>')
    else:
        parts.append(rows_table(
            ["Rate", "Metric"],
            [[f"{v:.2%}", esc(k)] for k, v in q.items()],
            "Nothing reported."))

    parts.append(play_builds_section())

    note = ""
    if p["missing"]:
        # Play publishes a month's file once it has something to put in it, so a
        # gap early in the month is normal. Say so rather than showing a dip.
        note = (" Play has not published " + ", ".join(p["missing"])
                + " yet, so the newest days may be missing.")

    return panel("Play Store", f"{p['start']} to {p['end']}.{note}", "".join(parts))


def play_builds_section() -> str:
    """Which build Play is really serving, and crashes per build."""
    parts = ["<h3>Releases and crashes</h3>"]
    rel = guarded(play_releases, "Play releases")
    if "error" in rel:
        parts.append(f'<p class="error">{esc(rel["error"])}</p>')
    else:
        parts.append(rows_table(
            ["Release", "Build", "State"],
            [[esc(r["name"]), esc(r["code"]), esc(r["state"].replace("_", " ").lower())]
             for r in rel["releases"]], "No releases."))
    counts = guarded(play_error_counts, "Play crash counts")
    if "error" in counts:
        parts.append(f'<p class="error">{esc(counts["error"])}</p>')
    else:
        parts.append(rows_table(
            ["Build", "Type", "Reports", "People (busiest day)"],
            [[esc(c["code"]), esc(c["kind"]), esc(c["reports"]), esc(c["users"])]
             for c in counts["counts"]],
            f'Play reported no crashes or ANRs from {counts["start"]} to {counts["end"]}. '
            "On an app this size that can still miss one."))
    return "".join(parts)


def play_ratings_section(days: int) -> str:
    """Ratings and reviews, star-only ones included, newest first."""
    try:
        r = play_ratings(days)
    except Exception as exc:  # noqa: BLE001 - the rest of the panel still stands
        r = {"error": f"Play ratings failed ({type(exc).__name__})."}
    parts = ["<h3>Ratings and reviews</h3>"]
    if "error" in r:
        parts.append(f'<p class="error">{esc(r["error"])}</p>')
        return "".join(parts)
    average = (f'{stars(round(r["average"]))} {r["average"]:.1f} average, '
               if r["average"] else "")
    word = "rating" if r["lifetime"] == 1 else "ratings"
    unfiled = (f' plus {r["unfiled"]} newer written review'
               f'{"" if r["unfiled"] == 1 else "s"} Play has not filed yet'
               if r["unfiled"] else "")
    parts.append(f'<p class="sub">{esc(average)}{r["lifetime"]} {word} in Play\'s '
                 f'files{esc(unfiled)}. {r["this_week"]} new or updated in the '
                 f'last 7 days.'
                 + (f' {esc(r["note"])}' if r["note"] else "") + "</p>")

    if r.get("by_country"):
        parts.append('<p class="sub">Ratings by country: '
                     + esc(", ".join(f"{c} {v:.1f}" for c, v in r["by_country"]))
                     + ". Each figure is that country's average rating.</p>")
    if r.get("country_note"):
        parts.append(f'<p class="error">{esc(r["country_note"])}</p>')

    def where(row: dict) -> str:
        if r.get("country_note"):
            place = "not known"
        else:
            place = " or ".join(row.get("countries") or []) or "not known"
        lang = (f' <span class="empty">{esc(row["language"])}</span>'
                if row.get("language") else "")
        return esc(place) + lang

    def text(row: dict) -> str:
        body = esc(row["text"][:400]) if row["text"] else '<span class="empty">Stars only</span>'
        if row.get("edited"):
            body += (f' <span class="empty">(probably an edit of the review '
                     f'from {esc(row["date"])}, same device)</span>')
        elif row["fresh"]:
            body += (' <span class="empty">(from the last week; '
                     'not in Play\'s monthly file yet)</span>')
        return body

    parts.append(rows_table(
        ["Stars", "Date", "Country", "Version", "Review"],
        [[esc(stars(row["rating"])), esc(row["updated"] or row["date"]),
          where(row), esc(row["version"]), text(row)] for row in r["ratings"][:15]],
        "Nobody rated Badger on Play in this window."))
    return "".join(parts)


def ratings_change(total: int, history_path: Path = RATINGS_HISTORY,
                   today: date | None = None,
                   record: bool = True) -> tuple[int, str] | None:
    """Record today's App Store count and return (change, since-date).

    Compares against the newest earlier count at least six days old, so running
    the report by hand mid-week does not reset "new this week" to zero. With no
    count that old yet, it uses the oldest one it has; with none at all, None.
    """
    today = today or datetime.now(timezone.utc).date()
    try:
        loaded = json.loads(history_path.read_text())
    except (OSError, ValueError):
        loaded = {}
    # A hand-edited or truncated file must cost the delta, never the report.
    history = {d: n for d, n in (loaded.items() if isinstance(loaded, dict) else [])
               if isinstance(d, str) and isinstance(n, int)}
    earlier = sorted(d for d in history if d < today.isoformat())
    old_enough = [d for d in earlier
                  if d <= (today - timedelta(days=6)).isoformat()]
    base = (old_enough[-1] if old_enough else earlier[0]) if earlier else None
    if not record:
        # An incomplete count would become next week's baseline and show a
        # swing that never happened, so it is compared but not kept.
        return (total - history[base], base) if base else None
    history[today.isoformat()] = total
    try:
        history_path.parent.mkdir(parents=True, exist_ok=True)
        history_path.write_text(json.dumps(history, indent=1, sort_keys=True))
    except OSError:
        pass  # a read-only disk costs next week's delta, not this report
    if base is None:
        return None
    return total - history[base], base


def stars(rating: object) -> str:
    """A rating as filled and empty stars, so the shape reads before the number."""
    try:
        n = int(rating)
    except (TypeError, ValueError):
        return "?"
    n = max(0, min(5, n))
    return "\u2605" * n + "\u2606" * (5 - n)


def ios_deletions_section(days: int) -> str:
    """Installs against deletions, from Apple's Analytics Reports API.

    Play's panel shows uninstalls; this is the iOS counterpart. It degrades to
    a sentence, never a dead panel: the request may not exist yet, or Apple may
    not have written a file yet.
    """
    data = guarded(installs_and_deletions, "App Store deletions", days)
    if "error" in data:
        return f'<h3>Deletions</h3><p class="error">{esc(data["error"])}</p>'
    if "pending" in data:
        return f'<h3>Deletions</h3><p class="empty">{esc(data["pending"])}</p>'
    parts = ["<h3>Deletions</h3>"]
    rate = f' ({data["deletes"] / data["installs"]:.0%} of installs)' if data["installs"] else ""
    parts.append(f'<p class="sub">{data["deletes"]} deletions against '
                 f'{data["installs"]} installs, {esc(data["start"])} to '
                 f'{esc(data["end"])}{esc(rate)}. Apple counts only people who '
                 f'share analytics, so both figures run low.</p>')
    parts.append(sparkline(weekly_buckets(data["daily"])))
    parts.append(rows_table(
        ["Deletions", "Territory"],
        [[str(c), esc(name)] for name, c in data["territories"][:10]],
        "No deletions recorded in this window."))
    return "".join(parts)


def error_label(code: str) -> str:
    """An error code as the reader should see it.

    HTTP 429, HTTP 429 insufficient_quota, or TimeoutError as is.
    """
    return f"HTTP {code}" if code.split(" ")[0].isdigit() else code


def build_ai_answers() -> str:
    """Whether AI search answers name Badger, from the last probe run.

    Reads the history file the weekly probe (tool/_ai_probe.py) appends to; it
    makes no API calls itself, so a report never spends money or waits on a
    provider. Empty until the probe has run once.
    """
    summary = latest_summary()
    if summary.get("empty"):
        return panel("AI answers", "", '<p class="empty">The probe has not run '
                     'yet. Run <code>python3 tool/_ai_probe.py</code> with at '
                     'least one provider key.</p>')
    rows = []
    quota = False
    for name, v in summary["providers"].items():
        failed = str(v["errors"])
        codes = v.get("error_codes") or []
        if codes:
            failed += " (" + ", ".join(error_label(c) for c in codes) + ")"
        quota = quota or v.get("rate_limited", 0) > 0
        rows.append([esc(name), f'{v["named"]} of {v["asked"]}',
                     f'{v["cited"]} of {v["asked"]}', esc(failed)])
    missing = [p for p in PROVIDERS
               if p not in summary["providers"] and p not in PARKED]
    note = ""
    if missing:
        note = (f'<p class="sub">No key for {esc(", ".join(missing))}, so they '
                f'were not asked.</p>')
    parked = [p for p in PROVIDERS if p in PARKED and p not in summary["providers"]]
    if parked:
        note += (f'<p class="sub">Parked, not asked: '
                 f'{esc("; ".join(f"{p} ({PARKED[p]})" for p in parked))}.</p>')
    if quota:
        note += ('<p class="sub">429 means the provider refused for quota or rate '
                 'limits; check the account\'s plan.</p>')
    return panel(
        "AI answers", summary["date"],
        f'<p class="sub">{len(PROMPTS)} fixed prompts, each asked once. '
        f'"Named" counts answers that mention Badger; "cited" counts answers '
        f'that list badger.fit as a source.</p>'
        + rows_table(["Provider", "Named", "Cited", "Failed"], rows, "No answers.")
        + note)


def build_app_store(days: int) -> str:
    """The iOS panel.

    Three sources with three different failure modes, so each degrades on its
    own: downloads need a vendor number that lives only in a local config,
    reviews need the API key, and the storefront record needs neither. A panel
    that vanished because one of them was missing would hide the other two.
    """
    listing = guarded(app_store_listing, "App Store listing")
    subtitle = ""
    parts: list[str] = []

    store = guarded(app_store, "App Store downloads", days)
    if "error" in store:
        # Not a dead panel: the ratings and reviews below still stand.
        parts.append(f'<p class="error">{esc(store["error"])}</p>')
    else:
        pending = ""
        if store["pending_days"]:
            days_word = "day" if store["pending_days"] == 1 else "days"
            pending = (f' Apple has not published the last {store["pending_days"]} '
                       f'{days_word} yet, so they are left out rather than drawn '
                       f'as zero.')
        if not store["daily"]:
            # Everything in range is still unpublished, which is the state for a
            # day or two after a launch. A confident zero here would read as
            # nobody downloading it.
            parts.append('<p class="empty">Apple has not published a sales '
                         'report for any day in this window yet.</p>')
        else:
            buckets = weekly_buckets(store["daily"])
            this_week, context = trend(buckets, store["downloads"])
            parts.append(f'<p class="figure">{this_week}'
                         f'<span> downloads this week</span></p>')
            parts.append(f'<p class="sub">{esc(context)} {store["updates"]} updates '
                         f'over the window.{esc(pending)}</p>')
            parts.append(sparkline(buckets))
            subtitle = f'{store["start"]} to {store["end"]}'

    try:
        ratings = app_store_ratings()
    except Exception as exc:  # noqa: BLE001 - downloads and reviews still stand
        ratings = {"error": f"App Store ratings failed ({type(exc).__name__})."}
    parts.append("<h3>Ratings</h3>")
    if "error" in ratings:
        parts.append(f'<p class="error">{esc(ratings["error"])}</p>')
    elif not ratings["total"]:
        parts.append('<p class="empty">No star ratings in any storefront yet.</p>')
    else:
        word = "rating" if ratings["total"] == 1 else "ratings"
        summary = (f'{stars(round(ratings["average"]))} {ratings["average"]:.1f} from '
                   f'{ratings["total"]} {word} across all storefronts.')
        change = ratings_change(ratings["total"], record=not ratings["failed"])
        if change is None:
            summary += " First count, so the change shows from next week."
        else:
            delta, since = change
            summary += f' {delta:+d} since {since}.'
        if ratings["failed"]:
            summary += (f' {len(ratings["failed"])} storefronts did not answer, '
                        f'so this may be low.')
        parts.append(f'<p class="sub">{esc(summary)} Apple gives no date for a '
                     f'rating, so the change is measured between reports.</p>')
        parts.append(rows_table(
            ["Ratings", "Average", "Storefront"],
            [[str(n), f"{avg:.1f}", esc(c)] for c, n, avg in ratings["countries"]],
            "None yet."))

    if "error" in listing:
        parts.append(f'<p class="error">{esc(listing["error"])}</p>')
    else:
        parts.append("<h3>Listing</h3>")
        parts.append(f'<p class="sub">Live version '
                     f'{esc(listing["version"])}, released {esc(listing["released"])}, '
                     f'iOS {esc(listing["minimum_os"])} and up.</p>')

    reviews = guarded(app_store_reviews, "App Store reviews", days)
    parts.append("<h3>Written reviews</h3>")
    if "error" in reviews:
        parts.append(f'<p class="error">{esc(reviews["error"])}</p>')
    else:
        if reviews["new"]:
            parts.append(f'<p class="sub">{reviews["new"]} new this window, '
                         f'{reviews["lifetime"]} in total.</p>')
        parts.append(rows_table(
            ["Stars", "Date", "Where", "Review"],
            [[esc(stars(r["rating"])), esc(r["date"]), esc(r["territory"]),
              f'<strong>{esc(r["title"])}</strong><br>{esc(r["body"][:400])}'
              if r["title"] else esc(r["body"][:400])]
             for r in reviews["reviews"][:10]],
            "Nobody has left a review in this window."))

    if "error" not in store:
        parts.append("<h3>Where downloads came from</h3>")
        parts.append(rows_table(
            ["Downloads", "Country"],
            [[str(c), esc(name)] for name, c in store["countries"][:10]],
            "No downloads recorded in this window."))
        if store["devices"]:
            parts.append("<h3>Devices</h3>")
            parts.append(rows_table(
                ["Downloads", "Device"],
                [[str(c), esc(name)] for name, c in store["devices"]],
                "Nothing yet."))

    parts.append(ios_deletions_section(days))

    return panel("App Store", subtitle, "".join(parts))


CSS = """
:root{color-scheme:light dark;--bg:#F1EDE3;--card:#FBF8F1;--ink:#211E19;--muted:#6B655A;
--rule:#DCD5C6;--accent:#2E7E90;--bad:#9C3B2E}
@media(prefers-color-scheme:dark){:root{--bg:#1C1A16;--card:#252118;--ink:#EDE7DA;
--muted:#9A9284;--rule:#3A3428;--accent:#4FA3B5;--bad:#D97B68}}
*{box-sizing:border-box}
body{margin:0;padding:32px 20px 64px;background:var(--bg);color:var(--ink);
font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
.wrap{max-width:840px;margin:0 auto}
h1{font-size:26px;margin:0 0 4px}
.stamp{color:var(--muted);margin:0 0 28px;font-size:13px}
section{background:var(--card);border:1px solid var(--rule);border-radius:12px;
padding:22px 24px;margin-bottom:22px}
h2{font-size:19px;margin:0 0 2px}
h3{font-size:13px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);
margin:26px 0 8px;font-weight:600}
.sub{color:var(--muted);font-size:13px;margin:0 0 14px}
.figure{font-size:40px;font-weight:700;margin:14px 0 2px;line-height:1;
font-variant-numeric:tabular-nums}
.figure span{font-size:15px;font-weight:400;color:var(--muted)}
.empty{color:var(--muted);font-size:13px;font-style:italic;margin:0}
.error{color:var(--bad);font-size:13px;margin:0}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th{text-align:left;color:var(--muted);font-weight:600;font-size:11px;
text-transform:uppercase;letter-spacing:.06em;padding:0 10px 6px 0;
border-bottom:1px solid var(--rule)}
td{padding:6px 10px 6px 0;border-bottom:1px solid var(--rule);
word-break:break-word;font-variant-numeric:tabular-nums}
th:first-child,td:first-child{width:1%;white-space:nowrap;text-align:right;padding-right:14px}
tr:last-child td{border-bottom:none}
.spark{display:flex;align-items:flex-end;gap:8px;height:74px;margin:16px 0 4px}
.bar{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;
flex:1;gap:4px}
.bar span{display:block;width:100%;background:var(--rule);border-radius:3px}
.bar.current span{background:var(--accent)}
.bar em{font-style:normal;font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
footer{color:var(--muted);font-size:12px;text-align:center;margin-top:8px}
"""


def build_watch_betas() -> str:
    """Who is on each watch beta. Either store can fail without hiding the other."""
    parts = ["<h3>Apple Watch (TestFlight)</h3>"]
    apple = guarded(apple_watch_beta, "TestFlight watch beta")
    if "error" in apple:
        parts.append(f'<p class="error">{esc(apple["error"])}</p>')
    else:
        parts.append(f'<p class="figure">{apple["joined"]}<span> joined, '
                     f'{apple["installed"]} installed</span></p>')

    parts.append("<h3>Wear OS (Play open testing)</h3>")
    wear = guarded(wear_beta, "Wear OS beta")
    if "error" in wear:
        parts.append(f'<p class="error">{esc(wear["error"])}</p>')
    else:
        word = "watch" if wear["beta"] == 1 else "watches"
        parts.append(f'<p class="figure">{wear["beta"]}<span> {word} with the beta, '
                     f'as of {esc(wear["day"])}</span></p>')
        parts.append(f'<p class="sub">Play files this a few days late. '
                     f'{wear["other"]} more on builds that were never on the beta track, '
                     f'such as our own test watch, not counted above.</p>')
        if wear["builds"]:
            parts.append(rows_table(
                ["Watches", "Build", "Track"],
                [[esc(b["active"]), esc(b["code"]), "beta" if b["beta"] else "not beta"]
                 for b in wear["builds"]], ""))
    return panel("Watch betas", "", "".join(parts))


def build_rivals_safe() -> str:
    try:
        return build_rivals()
    except Exception as exc:  # noqa: BLE001 - never cost the rest of the report
        return error_panel("Rivals", f"Rival watch failed ({type(exc).__name__}).")


def build_ai_answers_safe() -> str:
    try:
        return build_ai_answers()
    except Exception as exc:  # noqa: BLE001 - never cost the rest of the report
        return error_panel("AI answers", f"AI answers failed ({type(exc).__name__}).")


def main() -> None:
    argv = sys.argv[1:]
    out = Path(argv[argv.index("--out") + 1]) if "--out" in argv else DEFAULT_OUT
    out.parent.mkdir(parents=True, exist_ok=True)

    days = WEEKS * 7
    built = datetime.now().strftime("%A %-d %B %Y, %H:%M")

    body = "".join([
        build_goatcounter(days),
        build_search_console(days),
        build_search_detail_panels(days),
        build_search_health(),
        build_play(days),
        build_app_store(days),
        build_watch_betas(),
        build_ai_answers_safe(),
        build_rivals_safe(),
    ])

    page = (
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        "<title>badger.fit weekly stats</title>"
        f"<style>{CSS}</style></head><body><div class=\"wrap\">"
        "<h1>badger.fit</h1>"
        f"<p class=\"stamp\">Built {esc(built)}. Each headline is measured against "
        f"the previous {WEEKS - 1} weeks.</p>"
        f"{body}"
        "<footer>Generated by tool/weekly-report.py</footer>"
        "</div></body></html>"
    )

    out.write_text(page, encoding="utf-8")
    print(f"Wrote {out}")
    if out == DEFAULT_OUT:
        archive(page, date.today(), out.parent / "history")

    if "--no-open" not in argv:
        subprocess.run(["open", str(out)], check=False)


if __name__ == "__main__":
    main()
