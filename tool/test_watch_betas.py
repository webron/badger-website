"""Tests for the watch beta counts in the weekly report.

Run: python3 -m unittest discover -s tool -p 'test_*.py'
"""

from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
import urllib.error
from datetime import date
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import _google_auth  # noqa: E402
import _stats_sources as src  # noqa: E402

_spec = importlib.util.spec_from_file_location("weekly_report", HERE / "weekly-report.py")
report = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(report)


def row(day: str, code: int, active: int) -> dict:
    return {"Date": day, "App Version Code": str(code), "Active Device Installs": str(active)}


def missing() -> urllib.error.HTTPError:
    return urllib.error.HTTPError("https://x", 404, "no", {}, None)


class WearBeta(unittest.TestCase):
    def run_with(self, files: dict, beta=None, today=date(2026, 12, 21), recorded=None):
        """`files` maps yyyymm to that month's rows; a month left out is a 404."""
        def fetch(_bucket, name, _token):
            month = name.split("_")[-3]
            if month not in files:
                raise missing()
            return files[month]
        beta = beta or {"releases": [{"code": 100056, "name": "", "state": "PUBLISHED"}]}
        self.path = Path(tempfile.mkdtemp()) / "codes.json"
        if recorded is not None:
            self.path.write_text(recorded, encoding="utf-8")
        with mock.patch.object(src.os.path, "exists", return_value=True), \
             mock.patch.object(_google_auth, "access_token", return_value="t"), \
             mock.patch.object(src, "utc_window", return_value=(today, today)), \
             mock.patch.object(src, "_gcs_object", side_effect=fetch), \
             mock.patch.object(src, "_play_csv", side_effect=lambda raw: raw), \
             mock.patch.object(src, "play_releases", return_value=beta) as self.releases:
            return src.wear_beta(str(self.path))

    def test_counts_only_the_newest_day_and_keeps_other_builds_apart(self):
        got = self.run_with({"202612": [
            row("2026-12-16", 100056, 9),
            row("2026-12-17", 57, 120),       # phone
            row("2026-12-17", 100054, 1),     # before the beta opened
            row("2026-12-17", 100056, 3),
            row("2026-12-17", 100058, 1),     # internal, never on the beta track
        ]})
        self.assertEqual((got["day"], got["beta"], got["other"]), ("2026-12-17", 3, 2))

    def test_an_older_beta_build_still_counts_after_a_newer_one_ships(self):
        got = self.run_with({"202612": [
            row("2026-12-17", 100060, 2), row("2026-12-17", 100064, 5)]},
            beta={"releases": [{"code": 100064}]}, recorded="[100056, 100060]")
        self.assertEqual(got["beta"], 7)
        self.assertEqual(json.loads(self.path.read_text()), [100056, 100060, 100064])

    def test_an_internal_build_stays_out_after_a_newer_internal_one_ships(self):
        got = self.run_with({"202612": [
            row("2026-12-17", 100058, 1), row("2026-12-17", 100062, 1)]})
        self.assertEqual((got["beta"], got["other"]), (0, 2))
        self.releases.assert_called_once_with("wear:beta")

    def test_a_broken_record_is_an_error_not_a_low_count(self):
        got = self.run_with({"202612": [row("2026-12-17", 100056, 1)]}, recorded="{oops")
        self.assertIn("codes.json", got["error"])

    def test_a_build_with_no_row_on_the_newest_day_is_zero_not_its_last_value(self):
        got = self.run_with({"202612": [
            row("2026-12-14", 100056, 4), row("2026-12-17", 57, 120)]})
        self.assertEqual((got["day"], got["beta"], got["builds"]), ("2026-12-17", 0, []))

    def test_falls_back_to_last_month_until_the_new_file_exists(self):
        got = self.run_with({"202612": [row("2026-12-31", 100056, 6)]}, today=date(2027, 1, 2))
        self.assertEqual((got["day"], got["beta"]), ("2026-12-31", 6))

    def test_no_file_at_all_is_an_error_not_a_zero(self):
        self.assertIn("error", self.run_with({}))

    def test_without_the_beta_track_there_is_no_count(self):
        got = self.run_with({"202612": [row("2026-12-17", 100058, 1)]},
                            beta={"error": "HTTP 403"})
        self.assertIn("HTTP 403", got["error"])


class AppleWatchBeta(unittest.TestCase):
    def run_with(self, answers: list):
        with mock.patch.object(src, "_asc_config", return_value={}), \
             mock.patch.object(src, "_asc_token", return_value="t"), \
             mock.patch.object(src, "_get_json", side_effect=answers):
            return src.apple_watch_beta()

    GROUP = {"data": [{"id": "g", "attributes": {"name": "Watch beta"}}]}

    @staticmethod
    def testers(*states, next_url=None):
        return {"data": [{"attributes": {"state": s}} for s in states],
                "links": {"next": next_url} if next_url else {}}

    def test_counts_joined_and_installed_across_pages(self):
        got = self.run_with([self.GROUP,
                             self.testers("INSTALLED", "ACCEPTED", "INVITED", next_url="p2"),
                             self.testers("INSTALLED", "REVOKED")])
        self.assertEqual(got, {"joined": 3, "installed": 2})

    def test_an_empty_group_is_a_real_zero(self):
        self.assertEqual(self.run_with([self.GROUP, self.testers()]),
                         {"joined": 0, "installed": 0})

    def test_a_missing_group_is_an_error_not_a_zero(self):
        self.assertIn("error", self.run_with([{"data": []}]))


class Panel(unittest.TestCase):
    WEAR = {"day": "2026-12-17", "beta": 1, "other": 1,
            "builds": [{"code": 100058, "active": 1, "beta": False},
                       {"code": 100056, "active": 1, "beta": True}]}

    def test_shows_both_counts(self):
        with mock.patch.object(report, "apple_watch_beta",
                               return_value={"joined": 4, "installed": 3}), \
             mock.patch.object(report, "wear_beta", return_value=self.WEAR):
            page = report.build_watch_betas()
        self.assertIn("4<span> joined, 3 installed", page)
        self.assertIn("1<span> watch with the beta, as of 2026-12-17", page)
        self.assertIn("<td>100058</td><td>not beta</td>", page)

    def test_one_store_failing_keeps_the_other(self):
        def boom():
            raise RuntimeError("unexpected")
        with mock.patch.object(report, "apple_watch_beta", side_effect=boom), \
             mock.patch.object(report, "wear_beta", return_value=self.WEAR):
            page = report.build_watch_betas()
        self.assertIn("TestFlight watch beta failed (RuntimeError).", page)
        self.assertIn("watch with the beta", page)


if __name__ == "__main__":
    unittest.main()
