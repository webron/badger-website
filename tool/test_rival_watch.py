"""Tests for the rival watcher (tool/_rival_watch.py).

Run: python3 -m unittest discover -s tool -p 'test_*.py'

No test touches the network. What matters here: a source that fails must keep its
old data instead of reading as a deletion; a field the parser lost must not read
as a change; and a redesigned page must collapse to one line, not hundreds.
"""

from __future__ import annotations

import json
import random
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import _rival_watch as rw  # noqa: E402

PLAY = (
    '<meta property="og:title" content="Hevy - Gym Log - Apps on Google Play">'
    '<div class="x" data-g-id="description" inert><b>Get strong</b><br>Log sets &amp; reps</div>'
    '"ratingValue":4.879,"ratingCount":"287192"'
)


def ios(version="1.0", notes="Fixed bugs", price="Free", count=100):
    return json.dumps({"results": [{
        "trackName": "App", "version": version, "formattedPrice": price,
        "releaseNotes": notes, "description": "Track workouts",
        "averageUserRating": 4.5, "userRatingCount": count,
        "currentVersionReleaseDate": "2026-11-01T00:00:00Z"}]})


def page(*lines):
    return "<html><head><title>t</title><script>var x=1;</script></head><body>" + \
        "".join("<p>%s</p>" % x for x in lines) + "</body></html>"


def store_page(*releases):
    """An App Store page: releases are (version, "Nov 20 2026", notes), newest first."""
    items = [{"$kind": "TitledParagraph", "primarySubtitle": v, "text": notes,
              "secondarySubtitle": "Fri %s 00:10:13 GMT+0000 (Coordinated Universal Time)" % when}
             for v, when, notes in releases]
    data = {"data": [{"data": {"shelfMapping": {"x": {"pageData": {"shelves": [{"items": items}]}}}}}]}
    return '<html><script type="application/json" id="serialized-server-data">%s</script></html>' \
        % json.dumps(data)


def fake_get(version="1.0", notes="Fixed bugs", price="Free", lines=("Alpha", "Beta"),
             count=100, fail=(), releases=(("1.0", "Nov 01 2026", "Fixed bugs"),)):
    def get(url):
        if any(f in url for f in fail):
            raise OSError("down")
        if "itunes.apple.com" in url:
            return ios(version, notes, price, count)
        if "apps.apple.com" in url:
            return store_page(*releases)
        if "play.google.com" in url:
            return PLAY
        return page(*lines)
    return get


class Parsing(unittest.TestCase):
    def test_play_fields(self):
        d = rw.parse_play(PLAY)
        self.assertEqual(d["title"], "Hevy - Gym Log")
        self.assertEqual(d["description"], "Get strong\nLog sets & reps")
        self.assertEqual(d["ratingCount"], 287192)
        self.assertEqual(d["rating"], 4.88)

    def test_play_missing_listing_is_empty(self):
        self.assertEqual(rw.parse_play("<html>Not Found</html>"), {})

    def test_ios_empty_results(self):
        self.assertEqual(rw.parse_ios({"results": []}), {})

    def test_page_text_skips_scripts_and_repeats(self):
        self.assertEqual(rw.page_lines(page("Alpha", "Alpha", "Beta")), ["Alpha", "Beta"])


class Diffing(unittest.TestCase):
    def snap(self, **kw):
        return rw.fetch_snapshot(None, get=fake_get(**kw))

    def test_no_change_is_empty(self):
        self.assertEqual(rw.diff_snapshots(self.snap(), self.snap()), [])

    def test_version_price_and_notes(self):
        changes = rw.diff_snapshots(self.snap(), self.snap(version="1.1", price="$4.99",
                                                           notes="Fixed bugs\nNew widget"))
        summaries = {c["summary"] for c in changes if c["rival"] == "Hevy"}
        self.assertIn("version: 1.0 → 1.1", summaries)
        self.assertIn("price: Free → $4.99", summaries)
        notes = [c for c in changes
                 if c["rival"] == "Hevy" and c["summary"] == "release notes changed"][0]
        self.assertEqual(notes["added"], ["New widget"])

    def test_long_notes_say_how_many_lines_are_left_out(self):
        notes = "Fixed bugs\n\n" + "\n".join("item %d" % i for i in range(8))
        changes = rw.diff_snapshots(self.snap(), self.snap(notes=notes))
        c = [x for x in changes
             if x["rival"] == "Hevy" and x["summary"] == "release notes changed"][0]
        self.assertEqual(c["added"], ["item %d" % i for i in range(5)] + ["(3 more lines not shown)"])

    def test_list_at_the_limit_has_no_count(self):
        self.assertEqual(rw._shown(["a", "", "b", "c", "d", "e"]), ["a", "b", "c", "d", "e"])
        self.assertEqual(rw._shown(list("abcdef"))[-1], "(1 more line not shown)")

    def test_rating_count_alone_is_not_a_change(self):
        self.assertEqual(rw.diff_snapshots(self.snap(count=1), self.snap(count=900)), [])

    def test_small_page_edit_lists_lines(self):
        old = self.snap(lines=("a1 text", "b2 text", "c3 text", "d4 text", "e5 text", "f6 text"))
        new = self.snap(lines=("a1 text", "b2 text", "c3 text", "d4 text", "e5 text",
                               "Now $9 a month"))
        c = [x for x in rw.diff_snapshots(old, new) if x["summary"] == "page text changed"][0]
        self.assertEqual(c["added"], ["Now $9 a month"])
        self.assertEqual(c["removed"], ["f6 text"])

    def test_redesign_collapses_to_one_line_per_page(self):
        old = self.snap(lines=tuple("old line %d" % i for i in range(30)))
        new = self.snap(lines=tuple("new line %d" % i for i in range(30)))
        c = [x for x in rw.diff_snapshots(old, new) if "rewritten" in x["summary"]]
        self.assertTrue(c)
        self.assertEqual(c[0]["added"], [])

    def test_lost_field_is_not_a_change(self):
        old, new = self.snap(), self.snap()
        del new["rivals"]["Hevy"]["play"]["description"]
        self.assertEqual(rw.diff_snapshots(old, new), [])

    def test_ratings_delta(self):
        rows = rw.ratings_table(self.snap(count=100), self.snap(count=130))
        self.assertEqual(rows[0]["ios"]["delta"], 30)
        self.assertIn("(+30)", rw._stars(rows[0]["ios"]))


class VersionHistory(unittest.TestCase):
    R10 = ("1.0", "Nov 01 2026", "Fixed bugs")
    R11 = ("1.1", "Nov 05 2026", "Fixed bugs\nNew widget")
    R12 = ("1.2", "Nov 10 2026", "Fixed bugs\nNew widget")
    R13 = ("1.3", "Nov 18 2026", "Big news")

    def snap(self, version, releases, prev=None, **kw):
        return rw.fetch_snapshot(prev, get=fake_get(version=version, releases=releases, **kw))

    def skipped(self, old, new):
        return [c for c in rw.diff_snapshots(old, new)
                if c["rival"] == "Hevy" and c["summary"].startswith("also released")]

    def test_parse_newest_first(self):
        r = rw.parse_ios_releases(store_page(self.R10, self.R11))
        self.assertEqual([x["version"] for x in r], ["1.1", "1.0"])
        self.assertEqual(r[0]["released"], "2026-11-05T00:10:13Z")
        self.assertEqual(r[0]["notes"], "Fixed bugs\nNew widget")

    def test_newest_release_listed_twice_counts_once(self):
        r = rw.parse_ios_releases(store_page(("Version 1.1",) + self.R11[1:], self.R11, self.R10))
        self.assertEqual([x["version"] for x in r], ["1.1", "1.0"])

    def test_parse_nothing_found(self):
        self.assertEqual(rw.parse_ios_releases("<html>Not Found</html>"), [])
        self.assertEqual(rw.parse_ios_releases(store_page(("1.0", "soon", "x"))), [])

    def test_versions_between_fetches_are_reported_once(self):
        old = self.snap("1.0", (self.R10,))
        new = self.snap("1.3", (self.R13, self.R12, self.R11, self.R10))
        got = self.skipped(old, new)
        self.assertEqual([c["summary"] for c in got],
                         ["also released 1.2 on 2026-11-10", "also released 1.1 on 2026-11-05"])
        self.assertEqual([c["added"] for c in got], [[], ["New widget"]])
        later = self.snap("1.3", (self.R13, self.R12, self.R11, self.R10))
        self.assertEqual(self.skipped(new, later), [])

    def test_snapshot_from_before_the_history_was_kept(self):
        old = self.snap("1.0", (self.R10,))
        del old["rivals"]["Hevy"]["iosReleases"]
        new = self.snap("1.2", (self.R12, self.R11, self.R10))
        self.assertEqual([c["summary"] for c in self.skipped(old, new)],
                         ["also released 1.1 on 2026-11-05"])

    def test_a_week_without_history_is_caught_up(self):
        old = self.snap("1.0", (self.R10,))
        down = self.snap("1.2", (), prev=old, fail=("apps.apple.com",))
        self.assertTrue(any("version history" in e for e in down["errors"]))
        self.assertEqual(self.skipped(old, down), [])
        new = self.snap("1.3", (self.R13, self.R12, self.R11, self.R10), prev=down)
        self.assertEqual([c["summary"] for c in self.skipped(down, new)],
                         ["also released 1.1 on 2026-11-05"])

    def weeks(self, *steps):
        """Snapshots after each (version, releases, fail) step; fail names a source that is down."""
        snaps, prev = [], None
        for version, releases, fail in steps:
            prev = self.snap(version, releases, prev=prev, fail=fail)
            snaps.append(prev)
        return snaps

    def reported(self, snaps):
        """Every version the diffs name, as a "version:" target or "also released"."""
        got = []
        for a, b in zip(snaps, snaps[1:]):
            for c in rw.diff_snapshots(a, b):
                if c["rival"] != "Hevy":
                    continue
                if c["summary"].startswith("version: "):
                    got.append(c["summary"].split(" → ")[1])
                elif c["summary"].startswith("also released "):
                    got.append(c["summary"].split()[2])
        return got

    def test_history_ahead_of_lookup_waits(self):
        snaps = self.weeks(("1.0", (self.R10,), ()),
                           ("1.0", (self.R11, self.R10), ()),
                           ("1.1", (self.R11, self.R10), ()))
        self.assertEqual(self.reported(snaps), ["1.1"])

    def test_lookup_down_for_a_week_does_not_repeat(self):
        snaps = self.weeks(("1.0", (self.R10,), ()),
                           ("1.0", (self.R12, self.R11, self.R10), ("itunes.apple.com",)),
                           ("1.2", (self.R12, self.R11, self.R10), ()))
        self.assertEqual(sorted(self.reported(snaps)), ["1.1", "1.2"])

    def test_history_down_for_weeks_while_lookup_moves(self):
        r14 = ("1.4", "Nov 20 2026", "x")
        full = (r14, self.R13, self.R12, self.R11, self.R10)
        snaps = self.weeks(("1.0", (self.R10,), ()),
                           ("1.2", (), ("apps.apple.com",)),
                           ("1.4", (), ("apps.apple.com",)),
                           ("1.4", full, ()))
        self.assertEqual(sorted(self.reported(snaps)), ["1.1", "1.2", "1.3", "1.4"])

    def test_history_ahead_then_several_releases_in_one_week(self):
        r14 = ("1.4", "Nov 20 2026", "x")
        snaps = self.weeks(("1.0", (self.R10,), ()),
                           ("1.0", (self.R12, self.R11, self.R10), ()),
                           ("1.2", (self.R12, self.R11, self.R10), ()),
                           ("1.4", (r14, self.R13, self.R12, self.R11, self.R10), ()))
        self.assertEqual(sorted(self.reported(snaps)), ["1.1", "1.2", "1.3", "1.4"])

    def test_odd_saved_history_does_not_raise(self):
        old = self.snap("1.0", (self.R10,))
        new = self.snap("1.2", (self.R12, self.R11, self.R10))
        for odd in ([{"version": "1"}], [None, "x", {"released": 5}], "junk", 7):
            old["rivals"]["Hevy"]["iosReleases"] = odd
            old["rivals"]["Hevy"]["iosSeen"] = odd
            self.assertIsInstance(rw.diff_snapshots(old, new), list)
        new["rivals"]["Hevy"]["iosReleases"] = [{"version": "1.1"}, {"released": "2026-11-05T00:00:00Z"}]
        self.assertIsInstance(rw.diff_snapshots(self.snap("1.0", (self.R10,)), new), list)

    def test_random_weeks_report_every_release_once(self):
        rnd = random.Random(1123)
        for trial in range(30):
            days = [date(2026, 10, 1) + timedelta(days=3 * i) for i in range(40)]
            rel = lambda i: ("1.%d" % i, days[i].strftime("%b %d %Y"), "n%d" % i)

            def get(li, hi, down):
                def g(url):
                    if any(d in url for d in down):
                        raise OSError("down")
                    if "itunes.apple.com" in url:
                        return json.dumps({"results": [{
                            "trackName": "App", "version": "1.%d" % li,
                            "currentVersionReleaseDate": days[li].strftime("%Y-%m-%dT00:10:13Z")}]})
                    if "apps.apple.com" in url:
                        return store_page(*[rel(i) for i in range(hi, -1, -1)])
                    return PLAY if "play.google" in url else page("Alpha")
                return g

            latest = li = hi = 0
            prev = rw.fetch_snapshot(None, get=get(0, 0, ()))
            snaps, n = [prev], rnd.randint(4, 9)
            for week in range(n + 2):
                healthy = week >= n
                latest = min(latest + (0 if healthy else rnd.choice([0, 0, 1, 1, 2, 3])), 39)
                down = [] if healthy else [u for u in ("itunes.apple.com", "apps.apple.com")
                                           if rnd.random() < 0.35]
                lag = lambda: 0 if healthy else rnd.choice([0, 0, 1, 2])
                li, hi = max(li, latest - lag()), max(hi, latest - lag())
                if healthy:
                    li = hi = latest
                prev = rw.fetch_snapshot(prev, get=get(li, hi, down))
                snaps.append(prev)
            got = self.reported(snaps)
            self.assertEqual(sorted(got), sorted("1.%d" % i for i in range(1, latest + 1)),
                             "trial %d" % trial)

    def test_page_with_no_history_is_an_error(self):
        snap = self.snap("1.0", ())
        self.assertTrue(any("no version history" in e for e in snap["errors"]))
        self.assertNotIn("iosReleases", snap["rivals"]["Hevy"])


class AndroidOnly(unittest.TestCase):
    def test_rival_without_an_ios_id_is_never_looked_up(self):
        asked = []

        def get(url):
            asked.append(url)
            return fake_get()(url)

        snap = rw.fetch_snapshot(None, get=get)
        self.assertNotIn("ios", snap["rivals"]["FitNotes"])
        self.assertEqual(snap["errors"], [])
        self.assertFalse(any("1059245195" in u for u in asked))
        rows = {r["rival"]: r for r in rw.ratings_table(None, snap)}
        self.assertEqual(rw._stars(rows["FitNotes"]["ios"]), "\u2013")


class Failures(unittest.TestCase):
    def test_failed_source_keeps_old_data_and_is_reported(self):
        old = rw.fetch_snapshot(None, get=fake_get())
        new = rw.fetch_snapshot(old, get=fake_get(fail=("itunes.apple.com",)))
        self.assertTrue(any("App Store" in e for e in new["errors"]))
        self.assertEqual(new["rivals"]["Hevy"]["ios"], old["rivals"]["Hevy"]["ios"])
        self.assertEqual(rw.diff_snapshots(old, new), [])

    def test_page_with_only_a_loading_message_is_an_error(self):
        for text in ("Loading...", "Loading\u2026", "Please wait"):
            snap = rw.fetch_snapshot(get=fake_get(lines=(text,)))
            self.assertTrue(any("loading message" in e for e in snap["errors"]), text)
            self.assertTrue(all(not r["pages"] for r in snap["rivals"].values()), text)

    def test_loading_among_real_text_is_fine(self):
        for lines in (("Loading...", "Alpha"), ("Loading dock workouts",)):
            snap = rw.fetch_snapshot(get=fake_get(lines=lines))
            self.assertFalse(any("loading message" in e for e in snap["errors"]), lines)

    def test_unknown_app_id_is_an_error_not_silence(self):
        def get(url):
            return json.dumps({"results": []}) if "itunes" in url else fake_get()(url)
        snap = rw.fetch_snapshot(None, get=get)
        self.assertTrue(any("no record" in e for e in snap["errors"]))


class Refresh(unittest.TestCase):
    def test_baseline_then_weekly_change_then_cached(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            first = rw.refresh(d, get=fake_get(), today=date(2026, 11, 5))
            self.assertTrue(first["baseline"])
            self.assertEqual(first["changes"], [])

            def boom(url):
                raise AssertionError("fetched")

            # Same week: no fetch, same answer.
            again = rw.refresh(d, get=boom, today=date(2026, 11, 8))
            self.assertEqual(again["date"], "2026-11-05")
            # A week later: fetch and diff.
            wk = rw.refresh(d, get=fake_get(version="2.0"), today=date(2026, 11, 12))
            self.assertFalse(wk["baseline"])
            self.assertEqual(wk["previous"], "2026-11-05")
            self.assertTrue(any(c["summary"].startswith("version") for c in wk["changes"]))
            self.assertTrue((d / "snapshots" / "2026-11-12.json").exists())
            history = (d / "history.md").read_text()
            self.assertIn("## 2026-11-05\n\nBaseline recorded.", history)
            self.assertIn("## 2026-11-12 (since 2026-11-05)", history)
            self.assertIn("version: 1.0 \u2192 2.0", history)
            # A same-day forced re-run does not write the section twice.
            rw.refresh(d, force=True, get=fake_get(version="2.0"), today=date(2026, 11, 12))
            self.assertEqual((d / "history.md").read_text().count("## 2026-11-12"), 1)

    def test_unwritable_history_keeps_snapshot_and_does_not_raise(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "history.md").mkdir()  # a directory where the file should be
            r = rw.refresh(d, get=fake_get(), today=date(2026, 11, 5))
            self.assertTrue((d / "snapshots" / "2026-11-05.json").exists())
            self.assertTrue(any("history" in e for e in r["errors"]))
            (d / "history.md").rmdir()
            (d / "history.md").write_bytes(b"\xff\xfe bad")
            r = rw.refresh(d, force=True, get=fake_get(), today=date(2026, 11, 12))
            self.assertTrue(any("history" in e for e in r["errors"]))

    def test_render_escapes(self):
        result = {"date": "2026-11-12", "previous": "2026-11-05", "baseline": False,
                  "changes": [{"rival": "X", "source": "s", "summary": "page text changed",
                               "added": ["<script>alert(1)</script>"], "removed": []}],
                  "ratings": [], "errors": ["boom <b>"]}
        out = rw.render(result)
        self.assertNotIn("<script>", out)
        self.assertNotIn("<b>", out)
        self.assertIn("&lt;script&gt;", out)

    def test_quiet_week_says_so(self):
        out = rw.render({"date": "d", "previous": "p", "baseline": False,
                         "changes": [], "ratings": [], "errors": []})
        self.assertIn("Nothing changed since p", out)


if __name__ == "__main__":
    unittest.main()
