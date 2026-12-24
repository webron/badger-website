"""Fetch badger.fit's numbers from every source that has them.

Each source returns plain dicts and lists, so the callers (a text summary and an
HTML report) share one definition of what a figure means. Four places have
numbers about Badger - the website, Google search, Play and the App Store - and
each is a fetcher here rather than anything the renderers know about.

Every source is allowed to be absent. A missing credential, a revoked token or a
new property with no data yet returns an `error` or an empty list rather than
raising, because a weekly report that dies on one bad source tells you less than
one that prints the rest and says which part is missing.
"""

from __future__ import annotations

import json
import os
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone

# --- GoatCounter -----------------------------------------------------------

GC_SITE = "https://badgerfit.goatcounter.com"
GC_TOKEN_PATH = os.path.expanduser("~/.config/goatcounter/token")

# The store-link click events, named by data-store-event in
# src/components/StoreBadges.astro and src/lib/store-events.js. Renaming one there
# means renaming it here. The get-app pair is "Get the app" tapped on a phone, which
# opens the store directly. Until that shipped (December 2026) it went to the badges,
# so compare the sum of all four with earlier weeks.
# store-testflight is retired but kept, so taps recorded before the App Store
# listing existed do not silently vanish from the history.
STORE_EVENTS = {
    "store-appstore": "App Store",
    "store-play": "Google Play",
    "get-app-appstore": "Get the app, iPhone",
    "get-app-play": "Get the app, Android",
    "store-testflight": "TestFlight (retired)",
}

# --- Play Console ----------------------------------------------------------

PLAY_KEY_PATH = os.path.expanduser("~/.config/badger-stats/play-reporter.json")
PLAY_PACKAGE = "fit.badger.app"
# Google Play writes the bulk reports into a bucket it owns, not one of ours.
# The id is the developer account, visible in Play Console under Download
# reports; read access is granted there, not through project IAM.
PLAY_BUCKET = "pubsite_prod_7099366008570025106"
PLAY_SCOPE = "https://www.googleapis.com/auth/devstorage.read_only"
PLAY_REPORTING_SCOPE = "https://www.googleapis.com/auth/playdeveloperreporting"

# --- Search Console --------------------------------------------------------

SC_KEY_PATH = os.path.expanduser("~/.config/badger-stats/search-console.json")
SC_PROPERTY = "https://badger.fit/"
SC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly"

# --- App Store --------------------------------------------------------------

ASC_APP_ID = "6782743069"
ASC_BUNDLE_ID = "fit.badger.app"
ASC_API = "https://api.appstoreconnect.apple.com"
# The key fastlane already publishes with, and the dotenv holding its two ids.
# Reusing them means no second App Store credential to create, rotate or leak.
ASC_KEY_PATH = "/Users/ron/Development/badger-fit/ios/fastlane/asc_api_key.p8"
ASC_ENV_PATH = "/Users/ron/Development/badger-fit/ios/fastlane/.env"
# The one thing that lives nowhere else. The vendor number is not in any API:
# App Store Connect shows it under Payments and Financial Reports, and the
# sales report endpoint refuses to answer without it.
ASC_CONFIG_PATH = os.path.expanduser("~/.config/badger-stats/app-store.json")
# Apple publishes a day's sales report the following day. Asking for a date it
# has not written yet returns the same 404 as a genuinely quiet day, so the
# most recent days are dropped rather than drawn as a collapse.
ASC_REPORT_LAG_DAYS = 2
# Badger's first day on the App Store. Every date before it is a guaranteed 404,
# and asking anyway costs thirty round trips a run for no number.
ASC_FIRST_RELEASE = date(2026, 9, 9)
# A 404 from the sales endpoint is its ordinary answer for a day with nothing
# in it, not a blip, so it must not be retried the way GoatCounter's is.
SALES_RETRY_STATUSES = frozenset({429, 500, 502, 503, 504})
# The public storefront record. No key, no rate limit worth worrying about, and
# it carries the two figures the authenticated API does not expose at all: the
# lifetime star average and how many people left one.
ITUNES_LOOKUP = "https://itunes.apple.com/lookup"



def utc_window(days: int) -> tuple[date, date]:
    """The reporting window, anchored to UTC.

    Both APIs work in UTC-ish days while the local machine may be a day behind,
    so building a window from the local date silently drops today and reports a
    confident zero. Anchor to UTC and let the callers pad the end if they need.
    """
    today = datetime.now(timezone.utc).date()
    return today - timedelta(days=days - 1), today


# Statuses worth trying again. A weekly report runs once, unattended, so a
# one-second blip at the wrong moment blanks a whole section until the next
# Monday. 429 is GoatCounter's rate limiter (4 requests a second, and the
# GoatCounter fetcher makes four in a row). 5xx is the far side having a bad
# moment. 404 is here because it was observed once on 2026-09-07 from an
# endpoint that answered normally minutes later, which a real missing resource
# does not do. Everything else - 400, 401, 403 - is a configuration answer, and
# retrying it only delays a message the reader needs to see.
RETRY_STATUSES = frozenset({404, 429, 500, 502, 503, 504})
RETRY_ATTEMPTS = 3
RETRY_BACKOFF = 1.5  # seconds, doubled per attempt


def _retry_after(exc: urllib.error.HTTPError, fallback: float) -> float:
    """How long to wait, preferring what the server asked for."""
    for header in ("Retry-After", "X-Rate-Limit-Reset"):
        raw = exc.headers.get(header) if exc.headers else None
        if raw and raw.strip().isdigit():
            # Cap it: a server asking for a coffee break is not worth blocking
            # the rest of the report for.
            return min(float(raw.strip()), 30.0)
    return fallback


def _fetch(url: str, headers: dict, data: bytes | None, timeout: int,
           read, retry_statuses: frozenset):
    """Make the request, retrying the failures that are not answers.

    Raises the last error once the attempts run out, so every caller's existing
    error handling still reports the real reason. `retry_statuses` is a
    parameter because 404 means different things to different endpoints: a blip
    from GoatCounter, but the ordinary answer for a day the App Store had no
    sales, where retrying it would sleep through every quiet day in the window.
    """
    delay = RETRY_BACKOFF
    for attempt in range(1, RETRY_ATTEMPTS + 1):
        req = urllib.request.Request(url, data=data, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return read(resp)
        except urllib.error.HTTPError as exc:
            if attempt == RETRY_ATTEMPTS or exc.code not in retry_statuses:
                raise
            wait = _retry_after(exc, delay)
        except (urllib.error.URLError, TimeoutError, socket.timeout):
            # A refused connection or a timed-out one. URLError is the parent of
            # HTTPError, so this arm only sees the transport failures the arm
            # above did not already claim. A bare TimeoutError is NOT a URLError
            # and has to be named, or an unattended run dies on a slow socket.
            # On Python 3.9 (Xcode's, which the timer uses) a read timeout is
            # socket.timeout, which only became an alias of TimeoutError in 3.10.
            if attempt == RETRY_ATTEMPTS:
                raise
            wait = delay
        time.sleep(wait)
        delay *= 2
    raise AssertionError("unreachable: the loop returns or raises")


def _get_json(url: str, headers: dict, data: bytes | None = None, timeout: int = 30):
    """GET/POST JSON, retrying the failures that are not answers."""
    return _fetch(url, headers, data, timeout, json.load, RETRY_STATUSES)


def _get_bytes(url: str, headers: dict, timeout: int = 60,
               retry_statuses: frozenset = RETRY_STATUSES) -> bytes:
    """GET a binary body, with the same retry policy."""
    return _fetch(url, headers, None, timeout, lambda resp: resp.read(), retry_statuses)


def goatcounter(days: int) -> dict:
    """Page views, top pages, referrers, countries and store taps."""
    try:
        with open(GC_TOKEN_PATH, encoding="utf-8") as fh:
            token = fh.read().strip()
    except FileNotFoundError:
        return {"error": f"No GoatCounter token at {GC_TOKEN_PATH}."}
    if not token or token == "PASTE_TOKEN_HERE":
        return {"error": f"{GC_TOKEN_PATH} still holds the placeholder."}

    start, today = utc_window(days)
    # The end is padded by a day: with the dashboard timezone set behind UTC
    # (it was America/Los_Angeles until 2026-11-15) the returned range runs a day
    # behind the requested one. Since the switch to UTC the padding adds
    # tomorrow instead, which daily_views() drops.
    params = {"start": start.isoformat(), "end": (today + timedelta(days=1)).isoformat()}
    headers = {"Authorization": f"Bearer {token}"}

    def call(endpoint: str, **extra):
        query = urllib.parse.urlencode({**params, **extra})
        return _get_json(f"{GC_SITE}/api/v0/{endpoint}?{query}", headers)

    try:
        total = call("stats/total")
        hits = call("stats/hits", limit=100)
        refs = call("stats/toprefs", limit=10)
        locations = call("stats/locations", limit=10)
    except urllib.error.HTTPError as exc:
        return {"error": f"GoatCounter API returned HTTP {exc.code} {exc.reason}."}
    except urllib.error.URLError as exc:
        return {"error": f"GoatCounter unreachable: {exc.reason}"}

    all_hits = hits.get("hits", [])
    # GoatCounter counts events in `total` alongside real page views, so a store
    # badge tap inflates the pageview figure. `total_events` is the authoritative
    # event count; the per-day split has to be subtracted row by row, because the
    # daily series carries the same mixture.
    event_hits = [h for h in all_hits if h.get("event")]
    events_by_day: dict[str, int] = {}
    for hit in event_hits:
        for day in hit.get("stats", []):
            events_by_day[day["day"]] = events_by_day.get(day["day"], 0) + day.get("daily", 0)

    return {
        "start": start.isoformat(),
        "end": today.isoformat(),
        "views": max(total.get("total", 0) - total.get("total_events", 0), 0),
        "events_total": total.get("total_events", 0),
        "daily": daily_views(total.get("stats", []), events_by_day, today.isoformat()),
        "pages": sorted(
            ((h.get("path", "?"), h.get("count", 0)) for h in all_hits if not h.get("event")),
            key=lambda r: -r[1],
        ),
        "events": {h.get("path"): h.get("count", 0) for h in event_hits},
        "referrers": _named(refs.get("stats", [])),
        "countries": _named(locations.get("stats", [])),
    }


def daily_views(stats: list[dict], events_by_day: dict[str, int],
                today: str) -> list[tuple[str, int]]:
    """(day, page views) oldest first, events subtracted, nothing after today.

    A future day reads as a zero, which the weekly chart would draw as a dip
    and the tracking check would count toward a run of empty days.
    """
    return [(s["day"], max(s["daily"] - events_by_day.get(s["day"], 0), 0))
            for s in stats if s["day"] <= today]


def _named(stats: list[dict]) -> list[tuple[str, int]]:
    # GoatCounter returns an empty name for traffic with no referrer. That is
    # not "unknown", it is someone who typed the address, followed a private
    # link, or came from an app that strips the header, so name it as such.
    rows = [(s.get("name") or s.get("id") or "(direct)", s.get("count", 0)) for s in stats]
    return [r for r in rows if r[1] > 0]


def search_console(days: int) -> dict:
    """The search terms people actually used, and where badger.fit ranked.

    This is the one thing analytics cannot tell you: GoatCounter can only say
    "came from Google", never which query. Search Console lags about two days,
    so the window ends earlier than the GoatCounter one on purpose.
    """
    if not os.path.exists(SC_KEY_PATH):
        return {"error": f"No Search Console key at {SC_KEY_PATH}."}

    try:
        from _google_auth import access_token
        token = access_token(SC_KEY_PATH, SC_SCOPE)
    except Exception as exc:  # noqa: BLE001 - any auth failure is the same story here
        return {"error": f"Search Console auth failed: {exc}"}

    start, today = utc_window(days)
    # Google's own data is 2-3 days behind; asking up to today just returns
    # partial days that read as a decline.
    end = today - timedelta(days=2)
    if end < start:
        end = start

    site = urllib.parse.quote(SC_PROPERTY, safe="")
    url = f"https://searchconsole.googleapis.com/webmasters/v3/sites/{site}/searchAnalytics/query"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    def query(dimension: str | None, limit: int = 25) -> list[dict]:
        body = json.dumps({
            "startDate": start.isoformat(),
            "endDate": end.isoformat(),
            "dimensions": [dimension] if dimension else [],
            "rowLimit": limit,
        }).encode()
        return _get_json(url, headers, body).get("rows", [])

    try:
        # Asked without a dimension, because Google leaves rare queries out of
        # the query rows, so their sum can be far below the real total.
        total = (query(None, 1) or [{}])[0]
        queries = query("query")
        pages = query("page", limit=15)
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")[:200]
        return {"error": f"Search Console returned HTTP {exc.code}: {detail}"}
    except urllib.error.URLError as exc:
        return {"error": f"Search Console unreachable: {exc.reason}"}

    def rows(raw: list[dict]) -> list[dict]:
        return [{
            "key": r["keys"][0],
            "clicks": r.get("clicks", 0),
            "impressions": r.get("impressions", 0),
            "position": r.get("position", 0),
        } for r in raw]

    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "clicks": total.get("clicks", 0),
        "impressions": total.get("impressions", 0),
        "queries": rows(queries),
        "pages": rows(pages),
    }


def search_console_detail(days: int, decline_days: int = 35) -> dict:
    """Search Console cut two more ways, for the Near wins and Overlap panels.

    Two calls in all: query by page (positions, and which URLs compete for a
    query) and page by date (weekly clicks per page, for the decline check).
    Same window as search_console(), so the figures line up with that panel.
    """
    if not os.path.exists(SC_KEY_PATH):
        return {"error": f"No Search Console key at {SC_KEY_PATH}."}
    try:
        from _google_auth import access_token
        token = access_token(SC_KEY_PATH, SC_SCOPE)
    except Exception as exc:  # noqa: BLE001
        return {"error": f"Search Console auth failed: {exc}"}

    start, today = utc_window(days)
    end = max(today - timedelta(days=2), start)
    site = urllib.parse.quote(SC_PROPERTY, safe="")
    url = f"https://searchconsole.googleapis.com/webmasters/v3/sites/{site}/searchAnalytics/query"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    # The decline check needs whole weeks ending at `end`, so page by date gets
    # its own window of `decline_days` days (the main window loses 2 days to
    # Search Console's reporting lag and would leave the oldest week short).
    decline_start = end - timedelta(days=decline_days - 1)

    def query(dims: list[str], since: date = start) -> list[dict]:
        body = json.dumps({
            "startDate": since.isoformat(), "endDate": end.isoformat(),
            "dimensions": dims, "rowLimit": 5000,
        }).encode()
        return _get_json(url, headers, body).get("rows", [])

    try:
        query_page = query(["query", "page"])
        page_date = query(["page", "date"], decline_start)
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")[:200]
        return {"error": f"Search Console returned HTTP {exc.code}: {detail}"}
    except urllib.error.URLError as exc:
        return {"error": f"Search Console unreachable: {exc.reason}"}

    def flat(raw: list[dict], names: list[str]) -> list[dict]:
        return [dict(zip(names, r["keys"]), clicks=r.get("clicks", 0),
                      impressions=r.get("impressions", 0), position=r.get("position", 0))
                for r in raw]

    return {"start": start.isoformat(), "end": end.isoformat(),
            "query_page": flat(query_page, ["query", "page"]),
            "page_date": flat(page_date, ["page", "date"])}


def _gcs_object(bucket: str, name: str, token: str) -> bytes:
    """Download one object through the JSON API.

    google-cloud-storage would be four more packages for one GET, and this runs
    on a timer where a dependency that rots is worse than a few lines here.
    """
    url = (f"https://storage.googleapis.com/storage/v1/b/{bucket}/o/"
           f"{urllib.parse.quote(name, safe='')}?alt=media")
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read()


def _play_csv(raw: bytes) -> list[dict]:
    """Parse one Play bulk report.

    These files are UTF-16 with a BOM, not UTF-8. Decoding them as UTF-8 either
    throws or yields text full of NUL bytes that silently matches nothing, so
    the encoding is named explicitly rather than guessed.
    """
    import csv
    import io as _io

    text = raw.decode("utf-16")
    return list(csv.DictReader(_io.StringIO(text)))


def _months_between(start: date, end: date) -> list[str]:
    """Every yyyymm from start's month through end's, inclusive.

    Taking only the two endpoints skipped the months between them once a window
    ran past two months, and a monthly file the window touches is a file it needs.
    """
    out = []
    year, month = start.year, start.month
    while (year, month) <= (end.year, end.month):
        out.append(f"{year:04d}{month:02d}")
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return out


def _traffic_source_names(month: str, listed: list[str] | tuple[str, ...] = ()) -> list[str]:
    """Candidate object names for a month's traffic-source report, newest first.

    Google stopped writing `total_store_performance_*` after 2026-08 and now
    writes `store_performance_*` (which also carries listing visitors). August
    exists under both names; the newer one is finer-grained, so it wins and the
    old one is only a fallback for months that predate it.

    `listed` is the bucket's own listing of stats/store_performance/. Any other
    object that ends in this month's traffic-source suffix is tried after the two
    known names, so the next time Google changes the prefix the report still finds
    the file instead of going quiet. The known names stay first and keep their
    order, which is also what the "missing" note reports.
    """
    base = f"stats/store_performance/%s_{PLAY_PACKAGE}_{month}_traffic_source.csv"
    names = [base % "store_performance", base % "total_store_performance"]
    suffix = f"_{PLAY_PACKAGE}_{month}_traffic_source.csv"
    names.extend(n for n in sorted(listed) if n.endswith(suffix) and n not in names)
    return names


def _acquisitions(row: dict) -> int:
    """Acquisitions under either file's column name."""
    return int(row.get("Store listing acquisitions")
               or row.get("Total store acquisitions") or 0)


def _event_count(row: dict, event_col: str, old_col: str) -> int:
    """Use the event column whenever it is present, even when its value is a real
    zero (0, "0" or a blank cell); only a row without the column falls back."""
    col = event_col if event_col in row else old_col
    return int(row.get(col) or 0)


def _installs(row: dict) -> int:
    """Installs for a day. Play fills "Install events"; "Daily Device Installs"
    is the older column, kept as a fallback for files that lack the new one."""
    return _event_count(row, "Install events", "Daily Device Installs")


def _uninstalls(row: dict) -> int:
    """Uninstalls for a day. Play stopped filling "Daily Device Uninstalls" (it
    is 0 on every row) and now reports the real count in "Uninstall events". The
    old column is a fallback only for files that predate the new one."""
    return _event_count(row, "Uninstall events", "Daily Device Uninstalls")


def play(days: int) -> dict:
    """Installs, uninstalls, listing visitors and where store visits came from.

    Play's bulk reports are monthly CSVs and lag a few days behind, so this reads
    every month the window touches and then filters by day, rather than trusting
    any one file to cover the window on its own.
    """
    if not os.path.exists(PLAY_KEY_PATH):
        return {"error": f"No Play reporting key at {PLAY_KEY_PATH}."}

    try:
        from _google_auth import access_token
        token = access_token(PLAY_KEY_PATH, PLAY_SCOPE)
    except Exception as exc:  # noqa: BLE001
        return {"error": f"Play auth failed: {exc}"}

    start, today = utc_window(days)
    months = _months_between(start, today)

    try:
        listed = _gcs_list(PLAY_BUCKET, "stats/store_performance/", token)
    except Exception:  # noqa: BLE001 - the two known names still work without it
        listed = []

    installs: list[dict] = []
    sources: list[dict] = []
    missing = []
    for month in months:
        # Each entry is the object names to try, in order; the first that exists wins.
        for names, sink in (
            ([f"stats/installs/installs_{PLAY_PACKAGE}_{month}_overview.csv"], installs),
            (_traffic_source_names(month, listed), sources),
        ):
            for name in names:
                try:
                    sink.extend(_play_csv(_gcs_object(PLAY_BUCKET, name, token)))
                    break
                except urllib.error.HTTPError as exc:
                    if exc.code == 403:
                        return {"error": (
                            "Play reporting key cannot read the bulk reports. Grant "
                            "'View app information and download bulk reports' to "
                            "play-reporter@badger-1040f.iam.gserviceaccount.com in "
                            "Play Console, Users and permissions.")}
                    # Only a 404 on the LAST candidate means the month has no file
                    # yet, which is normal early in a month and not an error.
                    if name == names[-1]:
                        missing.append(names[0].rsplit("/", 1)[-1])
                except urllib.error.URLError as exc:
                    return {"error": f"Play reports unreachable: {exc.reason}"}

    def in_window(row: dict) -> bool:
        day = row.get("Date", "")
        return bool(day) and start.isoformat() <= day <= today.isoformat()

    rows = [r for r in installs if in_window(r)]

    by_source: dict[str, int] = {}
    listing_acquisitions = 0
    listing_visitors = 0
    for row in sources:
        if not in_window(row):
            continue
        key = row.get("Traffic source") or "(unknown)"
        got = _acquisitions(row)
        by_source[key] = by_source.get(key, 0) + got
        listing_acquisitions += got
        # Absent in the old `total_` files, which counted acquisitions only.
        listing_visitors += int(row.get("Store listing visitors") or 0)

    # "Active Device Installs" is a running figure, not a daily one, so the
    # newest row is the current number rather than anything summed.
    active = int(rows[-1].get("Active Device Installs") or 0) if rows else 0

    return {
        "start": start.isoformat(),
        "end": rows[-1]["Date"] if rows else today.isoformat(),
        "installs": sum(_installs(r) for r in rows),
        "uninstalls": sum(_uninstalls(r) for r in rows),
        "active": active,
        "daily": [(r["Date"], _installs(r)) for r in rows],
        "sources": sorted(by_source.items(), key=lambda kv: -kv[1]),
        "listing_visitors": listing_visitors,
        "listing_acquisitions": listing_acquisitions,
        # None, not 0%, when nobody visited: a rate over nothing is unknown.
        "listing_conversion": (listing_acquisitions / listing_visitors
                               if listing_visitors else None),
        "missing": missing,
    }


def play_quality() -> dict:
    """Crash and ANR rates, the warning light rather than a growth figure.

    This comes from the Play Developer Reporting API, which the publishing
    service account can already read, so it needs no extra grant.
    """
    key = "/Users/ron/Development/badger-fit/tools/play_publish/play-service-account.json"
    if not os.path.exists(key):
        return {"error": "Play publishing key not found; cannot read quality metrics."}
    try:
        from _google_auth import access_token
        token = access_token(key, PLAY_REPORTING_SCOPE)
    except Exception as exc:  # noqa: BLE001
        return {"error": f"Play reporting auth failed: {exc}"}

    base = f"https://playdeveloperreporting.googleapis.com/v1beta1/apps/{PLAY_PACKAGE}"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    # The API rejects a timeline without explicit bounds AND rejects an end date
    # past its own freshness, which moves. So ask each metric set how fresh it
    # is and use that, rather than hardcoding a guess that breaks the week Play
    # runs late.
    start, _ = utc_window(31)

    def date_obj(d):
        return {"year": d.year, "month": d.month, "day": d.day}

    def freshest(metric_set: str):
        info = _get_json(f"{base}/{metric_set}", headers)
        for entry in info.get("freshnessInfo", {}).get("freshnesses", []):
            if entry.get("aggregationPeriod") == "DAILY":
                return entry.get("latestEndTime", {})
        return None

    out: dict = {}
    problems = []
    for label, metric_set, metric in (
        ("crash rate", "crashRateMetricSet", "crashRate7dUserWeighted"),
        ("ANR rate", "anrRateMetricSet", "anrRate7dUserWeighted"),
    ):
        try:
            end_time = freshest(metric_set)
        except urllib.error.HTTPError as exc:
            problems.append(f"{label}: HTTP {exc.code} reading freshness")
            continue
        if not end_time:
            continue

        body = json.dumps({
            "metrics": [metric],
            "dimensions": [],
            "timelineSpec": {
                "aggregationPeriod": "DAILY",
                "startTime": date_obj(start),
                "endTime": {k: end_time[k] for k in ("year", "month", "day") if k in end_time},
            },
            "pageSize": 60,
        }).encode()
        try:
            rows = _get_json(f"{base}/{metric_set}:query", headers, body).get("rows", [])
        except urllib.error.HTTPError as exc:
            problems.append(f"{label}: HTTP {exc.code} {exc.read().decode(errors='replace')[:120]}")
            continue
        values = [r["metrics"][0]["decimalValue"]["value"] for r in rows
                  if r.get("metrics") and r["metrics"][0].get("decimalValue")]
        if values:
            out[label] = float(values[-1])

    if out:
        return out
    # Distinguish "the call failed" from "the app is too quiet to have a rate".
    # Conflating the two is how a broken query gets read as a healthy app.
    if problems:
        return {"error": "; ".join(problems)}
    return {"empty": "No crash or ANR rate yet. Play needs a minimum number of "
                     "sessions before it reports one."}


PLAY_PUBLISHER_KEY = "/Users/ron/Development/badger-fit/tools/play_publish/play-service-account.json"
PLAY_PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher"


def play_releases(track: str = "production", sleep=time.sleep) -> dict:
    """What Play is really serving on a track, newest version code first.

    The edits API reports a release as "completed" the moment it is submitted,
    while Google may still be reviewing it. This endpoint has the review state,
    so it is the one to ask whether a release is live (1.1.19 read as
    "completed" on 2026-11-18 and was still in review five days later).

    States: DRAFT, NOT_SENT_FOR_REVIEW (developer action), IN_REVIEW,
    APPROVED_NOT_PUBLISHED (developer must publish), NOT_APPROVED, PUBLISHED.
    PUBLISHED also covers staged and halted releases, so a halt cannot be seen.
    The endpoint has a tight quota: a 403 is retried twice, 30 s apart.
    """
    if not os.path.exists(PLAY_PUBLISHER_KEY):
        return {"error": "Play publishing key not found; cannot read releases."}
    try:
        from _google_auth import access_token
        token = access_token(PLAY_PUBLISHER_KEY, PLAY_PUBLISHER_SCOPE)
        for attempt in range(3):
            try:
                payload = _get_json(
                    "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/"
                    f"{PLAY_PACKAGE}/tracks/{track}/releases", {"Authorization": f"Bearer {token}"})
                break
            except urllib.error.HTTPError as exc:
                if exc.code != 403 or attempt == 2:
                    return {"error": f"Play releases returned HTTP {exc.code}."}
                sleep(30)
    except urllib.error.HTTPError as exc:  # the token request
        return {"error": f"Play releases returned HTTP {exc.code}."}
    except Exception as exc:  # noqa: BLE001
        return {"error": f"Play releases failed ({type(exc).__name__})."}

    releases = []
    for item in payload.get("releases", []):
        codes = [int(a["versionCode"]) for a in item.get("activeArtifacts", [])
                 if a.get("versionCode")]
        if codes:
            releases.append({
                "name": item.get("releaseName") or "",
                "code": max(codes),
                "state": (item.get("releaseLifecycleState") or "")
                         .replace("RELEASE_LIFECYCLE_STATE_", ""),
            })
    if not releases:
        # A production track with no release at all is a changed API, not news.
        return {"error": "Play returned no releases for the track."}
    return {"releases": sorted(releases, key=lambda r: r["code"], reverse=True)}


def _error_count_rows(rows: list[dict]) -> list[dict]:
    """DAILY errorCountMetricSet rows as crash and ANR totals per build, newest first.

    Reports are summed over the days. People are the busiest single day, never
    a sum: the same person crashing on two days is one person. NON_FATAL is
    dropped; any other reportType raises ValueError rather than vanishing.
    """
    kinds = {"CRASH": "CRASH", "ANR": "ANR", "APPLICATION_NOT_RESPONDING": "ANR"}
    totals: dict = {}
    for row in rows:
        dims = {d.get("dimension"): d.get("stringValue") or d.get("int64Value") or ""
                for d in row.get("dimensions", [])}
        metrics = {m.get("metric"): float((m.get("decimalValue") or {}).get("value") or 0)
                   for m in row.get("metrics", [])}
        raw = dims.get("reportType", "")
        if raw == "NON_FATAL":
            continue
        if raw not in kinds:
            raise ValueError(f"unknown reportType {raw!r}")
        total = totals.setdefault((int(dims.get("versionCode") or 0), kinds[raw]), [0, 0])
        total[0] += int(metrics.get("errorReportCount", 0))
        total[1] = max(total[1], int(metrics.get("distinctUsers", 0)))
    return [{"code": code, "kind": kind, "reports": reports, "users": users}
            for (code, kind), (reports, users) in sorted(totals.items(), key=lambda t: (-t[0][0], t[0][1]))]


def play_error_counts(days: int = 28) -> dict:
    """Crashes and ANRs per build over the last `days` complete days. The rates in
    play_quality are empty for an app this size; this is the one Reporting API
    surface that returns rows. An empty list means Play reported none, which is
    weaker than "no crashes". Only DAILY (America/Los_Angeles) is supported, so
    reports are summed per build and people are the busiest single day."""
    if not os.path.exists(PLAY_PUBLISHER_KEY):
        return {"error": "Play publishing key not found; cannot read crash counts."}
    try:
        from _google_auth import access_token
        token = access_token(PLAY_PUBLISHER_KEY, PLAY_REPORTING_SCOPE)
        base = ("https://playdeveloperreporting.googleapis.com/v1beta1/apps/"
                f"{PLAY_PACKAGE}/errorCountMetricSet")
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
        info = _get_json(base, headers)
        end = next((f["latestEndTime"] for f in info.get("freshnessInfo", {}).get("freshnesses", [])
                    if f.get("aggregationPeriod") == "DAILY" and f.get("latestEndTime")), None)
        if not end:
            return {"error": "Play crash counts have no freshness date."}
        last = date(end["year"], end["month"], end["day"])
        first = last - timedelta(days=days)  # endTime is exclusive: `last` is the freshness
        query = {
            "metrics": ["errorReportCount", "distinctUsers"],
            "dimensions": ["reportType", "versionCode"],  # reportType is required
            "timelineSpec": {
                "aggregationPeriod": "DAILY",
                "startTime": {"year": first.year, "month": first.month, "day": first.day},
                "endTime": {"year": last.year, "month": last.month, "day": last.day},
            },
            "pageSize": 1000,
        }
        rows: list[dict] = []
        while True:
            payload = _get_json(f"{base}:query", headers, json.dumps(query).encode())
            rows.extend(payload.get("rows", []))
            if not payload.get("nextPageToken"):
                break
            query["pageToken"] = payload["nextPageToken"]
        try:
            counts = _error_count_rows(rows)
        except ValueError as exc:
            return {"error": f"Play crash counts: {exc}."}
        return {"start": first.isoformat(), "end": (last - timedelta(days=1)).isoformat(),
                "counts": counts}
    except urllib.error.HTTPError as exc:
        return {"error": f"Play crash counts returned HTTP {exc.code}."}
    except Exception as exc:  # noqa: BLE001
        return {"error": f"Play crash counts failed ({type(exc).__name__})."}


def _review_id(link: str) -> str:
    """The reviewId out of a bulk report's Review Link, or '' for none.

    A rating with no text has no link at all, so it has no id either.
    """
    query = urllib.parse.urlparse(link or "").query
    return (urllib.parse.parse_qs(query).get("reviewId") or [""])[0]


def _play_review_rows(rows: list[dict]) -> list[dict]:
    """Bulk-report rows as plain ratings, newest first."""
    out = []
    for row in rows:
        try:
            stars = int(row.get("Star Rating") or 0)
        except ValueError:
            continue
        if not stars:
            continue
        out.append({
            "id": _review_id(row.get("Review Link", "")),
            "date": (row.get("Review Submit Date and Time") or "")[:10],
            "submitted": row.get("Review Submit Date and Time") or "",
            "updated": (row.get("Review Last Update Date and Time") or "")[:10],
            "rating": stars,
            "text": (row.get("Review Text") or "").strip(),
            "version": row.get("App Version Name") or "",
            "language": row.get("Reviewer Language") or "",
            "device": row.get("Device") or "",
            "fresh": False,
        })
    return sorted(out, key=lambda r: r["updated"] or r["date"], reverse=True)


def _play_api_reviews() -> list[dict]:
    """Written reviews from the last seven days, through the Reviews API.

    The bulk files carry every rating, star-only ones included, but they lag a
    few days and pick up an edited review late. The API is the opposite: fresh,
    text only, and only a week deep. So the API only adds what the files have
    not caught up with yet; it never replaces the files' counts.
    """
    if not os.path.exists(PLAY_PUBLISHER_KEY):
        return []
    from _google_auth import access_token
    token = access_token(PLAY_PUBLISHER_KEY, PLAY_PUBLISHER_SCOPE)
    url = (f"https://androidpublisher.googleapis.com/androidpublisher/v3/"
           f"applications/{PLAY_PACKAGE}/reviews?maxResults=100")
    payload = _get_json(url, {"Authorization": f"Bearer {token}"})
    out = []
    for review in payload.get("reviews", []):
        comment = next((c["userComment"] for c in review.get("comments", [])
                        if "userComment" in c), None)
        if not comment:
            continue
        seconds = int((comment.get("lastModified") or {}).get("seconds") or 0)
        day = datetime.fromtimestamp(seconds, timezone.utc).date().isoformat() if seconds else ""
        out.append({
            "id": review.get("reviewId", ""),
            "date": day,
            "submitted": "",  # the API has no submit time; Play has not filed it yet
            "updated": day,
            "rating": int(comment.get("starRating") or 0),
            "text": (comment.get("text") or "").strip(),
            "version": comment.get("appVersionName") or "",
            "language": comment.get("reviewerLanguage") or "",
            "device": comment.get("device") or "",
            "fresh": True,
        })
    return out


def _fold_edits(filed: list[dict], fresh: list[dict]) -> tuple[list[dict], list[dict]]:
    """Merge API reviews that look like edits of a filed review into that row.

    An edited Play review comes back from the API under a NEW reviewId, so the
    id alone made one person's edit look like a second reviewer (seen
    2026-10-10: a 1 October review rewritten on the 10th). Neither source names
    the person, so this is a GUESS, and the report labels it as one: a fresh
    review is taken as an edit only when exactly one older written row has the
    same device and language and an app version no newer than the fresh one,
    and no other fresh review points at that row. Two strangers on the same
    phone model would still collide, which on an app this size is rare and
    only lasts until Play's monthly file catches up.
    Returns (filed rows with edits applied, reviews still unfiled).
    """
    def version(v: str) -> tuple:
        return tuple(int(p) for p in v.split(".") if p.isdigit())

    def candidates(review: dict) -> list[int]:
        return [i for i, row in enumerate(filed)
                if row["text"] and row["device"]
                and row["device"] == review["device"]
                and row["language"] == review["language"]
                and (row["updated"] or row["date"]) <= review["updated"]
                and version(row["version"]) <= version(review["version"])]

    claims: dict[int, list[dict]] = {}
    unfiled = []
    for review in fresh:
        found = candidates(review)
        if len(found) == 1:
            claims.setdefault(found[0], []).append(review)
        else:
            unfiled.append(review)

    merged = list(filed)
    for index, reviews in claims.items():
        if len(reviews) > 1:  # two fresh reviews, one row: no way to tell
            unfiled.extend(reviews)
            continue
        merged[index] = {**reviews[0], "date": filed[index]["date"],
                         "submitted": filed[index].get("submitted", ""), "edited": True}
    return merged, unfiled


def _gcs_list(bucket: str, prefix: str, token: str) -> list[str]:
    url = (f"https://storage.googleapis.com/storage/v1/b/{bucket}/o?"
           + urllib.parse.urlencode({"prefix": prefix}))
    names: list[str] = []
    while url:
        payload = _get_json(url, {"Authorization": f"Bearer {token}"})
        names.extend(item["name"] for item in payload.get("items", []))
        page = payload.get("nextPageToken")
        url = (f"https://storage.googleapis.com/storage/v1/b/{bucket}/o?"
               + urllib.parse.urlencode({"prefix": prefix, "pageToken": page})) if page else ""
    return names


def _play_report_day(stamp: str) -> str:
    """The day Play files a rating under, from its submit time.

    Play's daily files are cut in Pacific time, not UTC: a rating sent at
    05:22 UTC on 28 October sits on the 27th in the country file. Falls back to
    the UTC date where the machine has no time zone data.
    """
    try:
        moment = datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return stamp[:10]
    try:
        from zoneinfo import ZoneInfo
        return moment.astimezone(ZoneInfo("America/Los_Angeles")).date().isoformat()
    except Exception:  # noqa: BLE001 - no zoneinfo or no tz data
        return moment.date().isoformat()


def _rating_countries(rows: list[dict]) -> tuple[list[tuple[str, float]], dict]:
    """Fold the Play country files into (countries with ratings, countries by day).

    The first is each country's latest nonzero Total Average Rating, best first.
    The second maps a date to the countries whose Daily Average Rating is
    nonzero that day, which is the only way a file says "someone there rated
    on this day". Most days are 0.0 for every country.
    """
    latest: dict[str, tuple[str, float]] = {}
    by_day: dict[str, list[str]] = {}
    for row in rows:
        country, day = row.get("Country") or "", row.get("Date") or ""
        if not country or not day:
            continue
        try:
            total = float(row.get("Total Average Rating") or 0)
            daily = float(row.get("Daily Average Rating") or 0)
        except ValueError:
            continue
        if total and (country not in latest or day >= latest[country][0]):
            latest[country] = (day, total)
        if daily and country not in by_day.setdefault(day, []):
            by_day[day].append(country)
    totals = sorted(((c, v[1]) for c, v in latest.items()), key=lambda cv: (-cv[1], cv[0]))
    return totals, {d: sorted(c) for d, c in by_day.items()}


def _play_countries_for(row: dict, by_day: dict) -> list[str]:
    """Countries that could be where this rating came from; empty when unknown."""
    if not row.get("submitted"):
        return []
    return by_day.get(_play_report_day(row["submitted"]), [])


def play_ratings(days: int) -> dict:
    """Every Play rating, star-only ones included, plus the store's average.

    The monthly `reviews/` files list one row per rating whether or not the
    person wrote anything, which is the only place a star-only rating shows up
    with a date. Reading every month gives the lifetime count; the window then
    picks out what is new.
    """
    if not os.path.exists(PLAY_KEY_PATH):
        return {"error": f"No Play reporting key at {PLAY_KEY_PATH}."}
    try:
        from _google_auth import access_token
        token = access_token(PLAY_KEY_PATH, PLAY_SCOPE)
    except Exception as exc:  # noqa: BLE001
        return {"error": f"Play auth failed: {exc}"}

    try:
        files = [n for n in _gcs_list(PLAY_BUCKET, "reviews/", token)
                 if n.startswith(f"reviews/reviews_{PLAY_PACKAGE}_")]
        rows: list[dict] = []
        for name in files:
            rows.extend(_play_csv(_gcs_object(PLAY_BUCKET, name, token)))
        overviews = sorted(n for n in _gcs_list(PLAY_BUCKET, "stats/ratings/", token)
                           if n.endswith("_overview.csv"))
        overview = _play_csv(_gcs_object(PLAY_BUCKET, overviews[-1], token)) if overviews else []
    except urllib.error.HTTPError as exc:
        return {"error": f"Play ratings files returned HTTP {exc.code}."}
    except urllib.error.URLError as exc:
        return {"error": f"Play ratings files unreachable: {exc.reason}"}
    except Exception as exc:  # noqa: BLE001 - a timeout or a bad file, not a dead report
        return {"error": f"Play ratings files could not be read ({type(exc).__name__})."}

    ratings = _play_review_rows(rows)

    # The review files have no country, so it comes from the country files. If
    # they fail the ratings still list, with a note instead of the column.
    by_country: list[tuple[str, float]] = []
    by_day: dict = {}
    country_note = ""
    try:
        country_rows: list[dict] = []
        for name in sorted(n for n in _gcs_list(PLAY_BUCKET, "stats/ratings/", token)
                           if n.endswith("_country.csv")
                           and n.startswith(f"stats/ratings/ratings_{PLAY_PACKAGE}_")):
            country_rows.extend(_play_csv(_gcs_object(PLAY_BUCKET, name, token)))
        by_country, by_day = _rating_countries(country_rows)
    except Exception as exc:  # noqa: BLE001
        country_note = f"Play's country files could not be read ({type(exc).__name__}), so countries are missing."

    api_note = ""
    try:
        known = {r["id"] for r in ratings if r["id"]}
        fresh = [r for r in _play_api_reviews() if r["id"] and r["id"] not in known]
        ratings, fresh = _fold_edits(ratings, fresh)
    except Exception as exc:  # noqa: BLE001
        fresh = []
        api_note = f"Play Reviews API unavailable ({type(exc).__name__}), so the newest written reviews may be missing."

    # Play's own running average, which is what the store page shows. Computing
    # it from the rows would count an edited review twice.
    average = None
    for row in reversed(overview):
        try:
            value = float(row.get("Total Average Rating") or 0)
        except ValueError:
            continue
        if value:
            average = value
            break

    start, _ = utc_window(days)
    week_start, _ = utc_window(7)
    in_window = [r for r in ratings if (r["updated"] or r["date"]) >= start.isoformat()]
    listed = sorted(fresh + in_window, key=lambda r: r["updated"] or r["date"], reverse=True)
    for r in listed:
        r["countries"] = _play_countries_for(r, by_day)
    return {
        "by_country": by_country,
        "country_note": country_note,
        "start": start.isoformat(),
        # The files' count only. A fresh API review may be an edit of a row the
        # files already hold, so adding it here could count one person twice.
        "lifetime": len(ratings),
        "unfiled": len(fresh),
        "average": average,
        # New OR edited, since an edit is the person saying something new.
        "this_week": sum(1 for r in listed if (r["updated"] or r["date"]) >= week_start.isoformat()),
        "ratings": listed,
        "note": api_note,
    }


# --- App Store ---------------------------------------------------------------


def _asc_config(reports: bool = False) -> dict:
    """Where the App Store credentials are, and which vendor account to read.

    The key ids come from fastlane's dotenv so there is one place to change
    them; the optional JSON overrides any of it and is the only home the vendor
    number has.

    Sales reports get their own optional key. The key fastlane publishes with
    can read apps, versions and reviews but is refused for reports, and a key
    with a reporting role cannot necessarily read the rest, so forcing both
    through one credential would trade one blank section for another. With no
    `reports_*` entries this falls back to the publishing key, which is the
    right answer if a single key ever covers both.
    """
    conf = {"key_path": ASC_KEY_PATH, "key_id": "", "issuer_id": "", "vendor_number": ""}

    try:
        with open(ASC_ENV_PATH, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line.startswith("#") or "=" not in line:
                    continue
                name, _, value = line.partition("=")
                if name.strip() == "ASC_KEY_ID":
                    conf["key_id"] = value.strip()
                elif name.strip() == "ASC_ISSUER_ID":
                    conf["issuer_id"] = value.strip()
    except OSError:
        pass

    if os.path.exists(ASC_CONFIG_PATH):
        try:
            with open(ASC_CONFIG_PATH, encoding="utf-8") as fh:
                stored = json.load(fh)
        except (OSError, ValueError) as exc:
            return {"error": f"{ASC_CONFIG_PATH} could not be read: {exc}"}
        conf.update({k: v for k, v in stored.items() if v and not k.startswith("reports_")})
        if reports:
            conf.update({k[len("reports_"):]: v for k, v in stored.items()
                         if v and k.startswith("reports_")})

    if not conf["key_id"] or not conf["issuer_id"]:
        return {"error": f"No ASC_KEY_ID / ASC_ISSUER_ID in {ASC_ENV_PATH}."}
    if not os.path.exists(conf["key_path"]):
        return {"error": f"No App Store Connect key at {conf['key_path']}."}
    return conf


def _asc_token(conf: dict) -> str:
    from _apple_auth import token
    return token(conf["key_path"], conf["key_id"], conf["issuer_id"])


def _sales_report(day: date, vendor: str, token: str) -> list[dict] | None:
    """One day of sales, or None when Apple has nothing for that date.

    The reports come back as a gzipped tab-separated file, and a date with no
    sales - or one Apple has not compiled yet - is a 404 rather than an empty
    file. The caller decides which of those it is from how recent the day is.
    """
    import gzip
    import io as _io

    query = urllib.parse.urlencode({
        "filter[frequency]": "DAILY",
        "filter[reportDate]": day.isoformat(),
        "filter[reportSubType]": "SUMMARY",
        "filter[reportType]": "SALES",
        "filter[vendorNumber]": vendor,
    })
    try:
        raw = gzip.decompress(_get_bytes(
            f"{ASC_API}/v1/salesReports?{query}",
            {"Authorization": f"Bearer {token}", "Accept": "application/a-gzip"},
            retry_statuses=SALES_RETRY_STATUSES,
        ))
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise

    import csv
    text = raw.decode("utf-8-sig")
    return list(csv.DictReader(_io.StringIO(text), delimiter="\t"))


def _units(row: dict) -> int:
    try:
        return int(row.get("Units") or 0)
    except ValueError:
        return 0


def _is_update(row: dict) -> bool:
    """Apple's product type identifiers for an update all start with 7.

    Everything else a free app can produce - 1F, 1T, 1E and their universal
    variants - is someone getting the app, whether for the first time or again
    on a new phone. The summary report does not split those two, so the figure
    is named "downloads" rather than "new users".
    """
    return str(row.get("Product Type Identifier") or "").startswith("7")


def app_store(days: int) -> dict:
    """Downloads and updates from the App Store's daily sales reports."""
    conf = _asc_config(reports=True)
    if "error" in conf:
        return conf
    if not conf["vendor_number"]:
        return {"error": (
            "No vendor number. It is the one figure with no API: App Store "
            "Connect shows it under Payments and Financial Reports. Put it in "
            f'{ASC_CONFIG_PATH} as {{"vendor_number": "..."}}.')}

    try:
        token = _asc_token(conf)
    except Exception as exc:  # noqa: BLE001 - any auth failure reads the same here
        return {"error": f"App Store auth failed: {exc}"}

    # Ask for the lag days on top of the window. The most recent ones get
    # dropped below because Apple has not compiled them, and without the
    # padding the series comes back short: the weekly buckets then silently
    # lose a whole comparison week while the page header still claims to be
    # measuring against it.
    start, today = utc_window(days + ASC_REPORT_LAG_DAYS)
    start = max(start, ASC_FIRST_RELEASE)
    # Everything is kept per day and folded up only after the window is
    # trimmed, so the totals, the countries and the devices all describe the
    # same days the sparkline draws.
    per_day: list[dict] = []
    unpublished: list[str] = []

    day = start
    while day <= today:
        try:
            rows = _sales_report(day, conf["vendor_number"], token)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode(errors="replace")[:200]
            if exc.code == 403:
                # Observed 2026-09-09 with the key fastlane publishes with,
                # which reads apps, versions and reviews perfectly well. Apple
                # gates report downloads separately, and says only "the API key
                # in use does not allow this request", which reads like a
                # broken vendor number if you do not know that.
                return {"error": (
                    "This App Store Connect key is not allowed to download "
                    "reports. Create one with a reporting role (Users and "
                    "Access, Integrations) and point "
                    f'{ASC_CONFIG_PATH} at it with "reports_key_path", '
                    '"reports_key_id" and "reports_issuer_id".')}
            return {"error": f"App Store sales report returned HTTP {exc.code}: {detail}"}
        except (urllib.error.URLError, TimeoutError) as exc:
            # TimeoutError is not a URLError, and an uncaught one here would
            # take the whole report down, panels that already succeeded and all.
            reason = getattr(exc, "reason", exc)
            return {"error": f"App Store unreachable: {reason}"}

        entry = {"day": day.isoformat(), "downloads": 0, "updates": 0,
                 "countries": {}, "devices": {}}
        if rows is None:
            # Either a quiet day or one Apple has not written yet. Record it and
            # let the trim below decide, so a real zero still shows as a zero.
            unpublished.append(entry["day"])
        else:
            for row in rows:
                n = _units(row)
                if n <= 0:
                    continue
                if _is_update(row):
                    entry["updates"] += n
                    continue
                entry["downloads"] += n
                country = row.get("Country Code") or "??"
                entry["countries"][country] = entry["countries"].get(country, 0) + n
                device = row.get("Device") or "Unknown"
                entry["devices"][device] = entry["devices"].get(device, 0) + n
        per_day.append(entry)
        day += timedelta(days=1)

    # Drop the trailing days Apple has plausibly not compiled yet. Older gaps
    # stay in as zeros, because a quiet week must not be able to hide itself by
    # shortening the window.
    horizon = (today - timedelta(days=ASC_REPORT_LAG_DAYS)).isoformat()
    pending = 0
    while per_day and per_day[-1]["day"] in unpublished and per_day[-1]["day"] > horizon:
        per_day.pop()
        pending += 1

    # Now cut back to the window that was actually asked for.
    per_day = per_day[-days:]

    by_country: dict[str, int] = {}
    by_device: dict[str, int] = {}
    for entry in per_day:
        for name, n in entry["countries"].items():
            by_country[name] = by_country.get(name, 0) + n
        for name, n in entry["devices"].items():
            by_device[name] = by_device.get(name, 0) + n

    return {
        "start": per_day[0]["day"] if per_day else start.isoformat(),
        "end": per_day[-1]["day"] if per_day else today.isoformat(),
        "downloads": sum(e["downloads"] for e in per_day),
        "updates": sum(e["updates"] for e in per_day),
        "daily": [(e["day"], e["downloads"]) for e in per_day],
        "countries": sorted(by_country.items(), key=lambda kv: -kv[1]),
        "devices": sorted(by_device.items(), key=lambda kv: -kv[1]),
        "pending_days": pending,
    }


def app_store_reviews(days: int, limit: int = 200) -> dict:
    """Reviews left in the window, newest first.

    Apple has no date filter here, so this walks the newest reviews and stops
    at the first one older than the window. On an app this size that is one
    page; the limit is there so a sudden pile of reviews cannot turn a weekly
    report into an unbounded crawl.
    """
    conf = _asc_config()
    if "error" in conf:
        return conf
    try:
        token = _asc_token(conf)
    except Exception as exc:  # noqa: BLE001
        return {"error": f"App Store auth failed: {exc}"}

    start, _ = utc_window(days)
    headers = {"Authorization": f"Bearer {token}"}
    url = (f"{ASC_API}/v1/apps/{ASC_APP_ID}/customerReviews"
           "?sort=-createdDate&limit=50")

    reviews: list[dict] = []
    total = 0
    try:
        while url and len(reviews) < limit:
            payload = _get_json(url, headers)
            total = payload.get("meta", {}).get("paging", {}).get("total", total)
            stop = False
            for item in payload.get("data", []):
                attrs = item.get("attributes", {})
                created = (attrs.get("createdDate") or "")[:10]
                if created and created < start.isoformat():
                    stop = True
                    break
                reviews.append({
                    "date": created,
                    "rating": attrs.get("rating"),
                    "title": attrs.get("title") or "",
                    "body": attrs.get("body") or "",
                    "reviewer": attrs.get("reviewerNickname") or "",
                    "territory": attrs.get("territory") or "",
                })
            url = None if stop else payload.get("links", {}).get("next")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")[:200]
        return {"error": f"App Store reviews returned HTTP {exc.code}: {detail}"}
    except urllib.error.URLError as exc:
        return {"error": f"App Store reviews unreachable: {exc.reason}"}

    rated = [r["rating"] for r in reviews if isinstance(r.get("rating"), int)]
    return {
        "start": start.isoformat(),
        "new": len(reviews),
        "lifetime": total,
        "average": round(sum(rated) / len(rated), 2) if rated else None,
        "reviews": reviews,
    }


def app_store_listing(country: str = "us") -> dict:
    """The live storefront record: version, release date, stars.

    Star ratings are not in the App Store Connect API at all. The public lookup
    endpoint has them, needs no credential, and is the same data the store page
    shows, so it is the honest source rather than a workaround.
    """
    query = urllib.parse.urlencode({"id": ASC_APP_ID, "country": country})
    try:
        payload = _get_json(f"{ITUNES_LOOKUP}?{query}", {})
    except urllib.error.HTTPError as exc:
        return {"error": f"App Store lookup returned HTTP {exc.code}."}
    except urllib.error.URLError as exc:
        return {"error": f"App Store lookup unreachable: {exc.reason}"}

    results = payload.get("results") or []
    if not results:
        return {"error": "The App Store lookup returned no record for this app."}
    app = results[0]
    return {
        "version": app.get("version"),
        "released": (app.get("currentVersionReleaseDate") or "")[:10],
        "rating": app.get("averageUserRating") or 0,
        "ratings": app.get("userRatingCount") or 0,
        "url": app.get("trackViewUrl", ""),
        "minimum_os": app.get("minimumOsVersion", ""),
    }


# Every App Store storefront, as the two-letter codes the lookup endpoint takes.
# A code Apple does not sell in just returns no record, so a stale extra entry
# costs one request; a MISSING one silently drops that country's ratings, which
# is why the list errs long.
APP_STOREFRONTS = (
    "ae ag ai al am ao ar at au az ba bb be bf bg bh bj bm bn bo br bs bt bw by "
    "bz ca cd cg ch ci cl cm cn co cr cv cy cz de dk dm do dz ec ee eg es fi fj "
    "fm fr ga gb gd ge gh gm gr gt gw gy hk hn hr hu id ie il in iq is it jm jo "
    "jp ke kg kh kn kr kw ky kz la lb lc lk lr lt lu lv ly ma md me mg mk ml mm "
    "mn mo mr ms mt mu mv mw mx my mz na ne ng ni nl no np nr nz om pa pe pg ph "
    "pk pl pt pw py qa ro rs ru rw sa sb sc se sg si sk sl sn sr st sv sz tc td "
    "th tj tm tn to tr tt tw tz ua ug us uy uz vc ve vg vn vu xk ye za zm zw"
).split()


def app_store_ratings() -> dict:
    """Star ratings summed across every storefront.

    App Store ratings are per country, the authenticated API has none of them,
    and a rating with no text appears nowhere else. The public lookup is per
    storefront too, so asking only the US one reported "no ratings" while a
    French user had left four stars. This asks all of them.
    """
    from concurrent.futures import ThreadPoolExecutor

    def one(country: str):
        query = urllib.parse.urlencode({"id": ASC_APP_ID, "country": country})
        try:
            results = _get_json(f"{ITUNES_LOOKUP}?{query}", {}, timeout=15).get("results") or []
        except Exception:  # noqa: BLE001 - one storefront must not sink the sweep
            # socket.timeout on 3.9 is neither URLError nor TimeoutError.
            return country, None
        if not results:
            return country, (0, 0.0)
        app = results[0]
        return country, (int(app.get("userRatingCount") or 0),
                         float(app.get("averageUserRating") or 0))

    with ThreadPoolExecutor(max_workers=12) as pool:
        answers = list(pool.map(one, APP_STOREFRONTS))

    failed = [c for c, v in answers if v is None]
    rated = sorted(((c.upper(), n, avg) for c, v in answers if v for n, avg in [v] if n),
                   key=lambda t: -t[1])
    total = sum(n for _, n, _ in rated)
    if len(failed) == len(answers):
        return {"error": "The App Store lookup was unreachable for every storefront."}
    return {
        "total": total,
        "average": round(sum(n * avg for _, n, avg in rated) / total, 2) if total else None,
        "countries": rated,
        "failed": failed,
    }


# --- Watch betas -------------------------------------------------------------

# The TestFlight group behind the public link on /watch-beta/apple.
WATCH_BETA_GROUP = "Watch beta"
# Wear builds take the phone build number plus 100000. 100056 was the first one
# on the public beta track; every watch build before it was internal only.
WEAR_FIRST_CODE = 100000
WEAR_FIRST_BETA_CODE = 100056
WEAR_BETA_TRACK = "wear:beta"
# Play only says what a track serves today, and a watch can sit on an older build
# for weeks, so every code seen on the beta track is remembered here.
WEAR_BETA_CODES_PATH = os.path.expanduser(
    "~/Development/badger-artifacts/site-stats/wear-beta-codes.json")


def _wear_beta_codes(current: set[int], path: str) -> set[int]:
    """Every code that has been on the beta track: the recorded ones plus today's."""
    try:
        with open(path, encoding="utf-8") as fh:
            recorded = {int(c) for c in json.load(fh)}
    except FileNotFoundError:
        recorded = set()
    codes = recorded | current | {WEAR_FIRST_BETA_CODE}
    if codes != recorded:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(sorted(codes), fh)
    return codes


def apple_watch_beta() -> dict:
    """How many people joined the TestFlight watch beta, and how many installed it.

    Live, no lag. A tester is ACCEPTED after joining and INSTALLED once a build
    is on a device; Apple does not say whether the watch half was installed too.
    """
    conf = _asc_config()
    if "error" in conf:
        return conf
    try:
        headers = {"Authorization": f"Bearer {_asc_token(conf)}"}
    except Exception as exc:  # noqa: BLE001
        return {"error": f"App Store auth failed: {exc}"}

    query = urllib.parse.urlencode(
        {"filter[app]": ASC_APP_ID, "filter[name]": WATCH_BETA_GROUP})
    try:
        groups = [g for g in _get_json(f"{ASC_API}/v1/betaGroups?{query}", headers)["data"]
                  if g["attributes"].get("name") == WATCH_BETA_GROUP]
        if not groups:
            # A renamed group must not read as an empty beta.
            return {"error": f'TestFlight has no group named "{WATCH_BETA_GROUP}".'}
        joined = installed = 0
        url = (f"{ASC_API}/v1/betaGroups/{groups[0]['id']}/betaTesters"
               "?limit=200&fields%5BbetaTesters%5D=state")
        while url:
            payload = _get_json(url, headers)
            for tester in payload["data"]:
                state = tester["attributes"].get("state")
                joined += state in ("ACCEPTED", "INSTALLED")
                installed += state == "INSTALLED"
            url = payload.get("links", {}).get("next")
    except urllib.error.HTTPError as exc:
        return {"error": f"TestFlight returned HTTP {exc.code}."}
    except urllib.error.URLError as exc:
        return {"error": f"TestFlight unreachable: {exc.reason}"}
    return {"joined": joined, "installed": installed}


def wear_beta(codes_path: str = WEAR_BETA_CODES_PATH) -> dict:
    """Watches with a Wear OS build installed, on the newest day Play has filed.

    The report lists a build only on days it has something to say, so the day
    comes from the whole file and a build with no row that day counts as zero.
    Only builds that have been on the beta track count. The rest are kept apart:
    internal builds run on our own watches.
    """
    if not os.path.exists(PLAY_KEY_PATH):
        return {"error": f"No Play reporting key at {PLAY_KEY_PATH}."}
    try:
        from _google_auth import access_token
        token = access_token(PLAY_KEY_PATH, PLAY_SCOPE)
    except Exception as exc:  # noqa: BLE001
        return {"error": f"Play auth failed: {exc}"}

    _, today = utc_window(1)
    # Early in a month its file may not exist yet, so fall back to the one before.
    months = _months_between(today.replace(day=1) - timedelta(days=1), today)
    rows: list[dict] = []
    for month in reversed(months):
        name = f"stats/installs/installs_{PLAY_PACKAGE}_{month}_app_version.csv"
        try:
            rows = _play_csv(_gcs_object(PLAY_BUCKET, name, token))
        except urllib.error.HTTPError as exc:
            if exc.code != 404:
                return {"error": f"Play's per-build report returned HTTP {exc.code}."}
        except urllib.error.URLError as exc:
            return {"error": f"Play reports unreachable: {exc.reason}"}
        if rows:
            break
    if not rows:
        return {"error": "Play has no per-build report for this month or last."}

    beta = play_releases(WEAR_BETA_TRACK)
    if "error" in beta:
        return {"error": f"Could not tell which watch builds are the beta. {beta['error']}"}
    try:
        beta_codes = _wear_beta_codes({r["code"] for r in beta["releases"]}, codes_path)
    except (OSError, ValueError, TypeError) as exc:
        return {"error": f"{codes_path} could not be used: {exc}"}

    day = max(r["Date"] for r in rows)
    builds = []
    for row in rows:
        code = int(row.get("App Version Code") or 0)
        active = int(row.get("Active Device Installs") or 0)
        if row["Date"] == day and code >= WEAR_FIRST_CODE and active:
            builds.append({"code": code, "active": active,
                           "beta": code in beta_codes})
    return {
        "day": day,
        "beta": sum(b["active"] for b in builds if b["beta"]),
        "other": sum(b["active"] for b in builds if not b["beta"]),
        "builds": sorted(builds, key=lambda b: -b["code"]),
    }
