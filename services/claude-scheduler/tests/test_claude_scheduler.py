import contextlib
import datetime as dt
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "mods", "claude-scheduler"))
import claude_scheduler as cs  # noqa: E402

# 2026-11-23 is a Monday.
MON = dt.date(2026, 11, 23)


def at(day_offset, hhmm):
    h, m = map(int, hhmm.split(":"))
    return dt.datetime.combine(MON + dt.timedelta(days=day_offset), dt.time(h, m))


def config(**days):
    cfg = cs.default_config()
    cfg["kicker"]["enabled"] = True
    for name, (start, end) in days.items():
        cfg["kicker"]["days"][name] = {"enabled": True, "start": start, "end": end}
    return cs.validate(cfg)


class Schedule(unittest.TestCase):
    def test_inside_and_outside_a_run(self):
        cfg = config(mon=("06:00", "18:00"))
        self.assertIsNone(cs.current_run(cfg, at(0, "05:59")))
        self.assertEqual(cs.current_run(cfg, at(0, "06:00")), at(0, "06:00"))
        self.assertEqual(cs.current_run(cfg, at(0, "17:59")), at(0, "06:00"))
        self.assertIsNone(cs.current_run(cfg, at(0, "18:00")))
        self.assertIsNone(cs.current_run(cfg, at(1, "07:00")))

    def test_run_past_midnight(self):
        cfg = config(fri=("22:00", "06:00"))
        self.assertEqual(cs.current_run(cfg, at(5, "03:00")), at(4, "22:00"))
        self.assertIsNone(cs.current_run(cfg, at(5, "06:00")))

    def test_overlapping_runs_merge(self):
        cfg = config(fri=("22:00", "06:00"), sat=("05:00", "09:00"))
        # Covered by both: the latest start counts as the current run.
        self.assertEqual(cs.current_run(cfg, at(5, "05:30")), at(5, "05:00"))
        self.assertEqual(cs.current_run(cfg, at(5, "08:00")), at(5, "05:00"))

    def test_no_end_lasts_until_next_start(self):
        cfg = config(mon=("06:00", None), wed=("08:00", "10:00"))
        self.assertEqual(cs.current_run(cfg, at(1, "23:00")), at(0, "06:00"))
        self.assertEqual(cs.current_run(cfg, at(2, "07:59")), at(0, "06:00"))
        self.assertEqual(cs.current_run(cfg, at(2, "09:00")), at(2, "08:00"))
        self.assertIsNone(cs.current_run(cfg, at(2, "10:00")))

    def test_only_day_with_no_end_runs_all_week(self):
        cfg = config(mon=("06:00", None))
        self.assertEqual(cs.current_run(cfg, at(6, "23:00")), at(0, "06:00"))
        self.assertEqual(cs.current_run(cfg, at(7, "06:00")), at(7, "06:00"))

    def test_next_start(self):
        cfg = config(mon=("06:00", "08:00"), thu=("09:30", None))
        self.assertEqual(cs.next_start(cfg, at(0, "07:00")), at(3, "09:30"))

    def test_disabled_days_dont_run(self):
        cfg = config(mon=("06:00", "18:00"))
        cfg["kicker"]["days"]["mon"]["enabled"] = False
        self.assertIsNone(cs.current_run(cfg, at(0, "07:00")))


class Validate(unittest.TestCase):
    def test_defaults_fill_in(self):
        cfg = cs.validate({})
        self.assertFalse(cfg["kicker"]["enabled"])
        self.assertEqual(cfg["resume"]["message"], cs.DEFAULT_MESSAGE)
        self.assertEqual(set(cfg["kicker"]["days"]), set(cs.DAYS))

    def test_bad_values_are_named(self):
        for bad, word in [
            ({"kicker": {"days": {"mon": {"start": "6am"}}}}, "mon"),
            ({"kicker": {"days": {"tue": {"start": "06:00", "end": "06:00"}}}}, "tue"),
            ({"resume": {"until": "tomorrow"}}, "until"),
            ({"resume": {"sessions": "all"}}, "sessions"),
        ]:
            with self.assertRaises(ValueError) as e:
                cs.validate(bad)
            self.assertIn(word, str(e.exception))

    def test_sessions_are_cleaned(self):
        cfg = cs.validate({"resume": {"sessions": [" a ", "b", "a", ""]}})
        self.assertEqual(cfg["resume"]["sessions"], ["a", "b"])

    def test_bad_file_keeps_last_good(self):
        with tempfile.TemporaryDirectory() as d:
            old = cs.CONFIG
            cs.CONFIG = os.path.join(d, "config.json")
            try:
                good = config(mon=("06:00", None))
                with open(cs.CONFIG, "w") as f:
                    f.write("{not json")
                cfg, err = cs.load_config(good)
                self.assertIs(cfg, good)
                self.assertIn("config.json", err)
                with open(cs.CONFIG, "wb") as f:
                    f.write(b"\xff\xfe{}")  # not UTF-8
                cfg, err = cs.load_config(good)
                self.assertIs(cfg, good)
                self.assertIn("config.json", err)
            finally:
                cs.CONFIG = old


class Parsing(unittest.TestCase):
    def line(self, info):
        return json.dumps({"type": "rate_limit_event", "rate_limit_info": info})

    def test_allowed_uses_five_hour_window(self):
        reset, _, reply = cs.rate_limit([
            "stderr noise",
            self.line({"status": "allowed", "resetsAt": 2, "rateLimitType": "seven_day",
                       "unifiedWindows": {"five_hour": {"resetsAt": 1}}}),
            json.dumps({"type": "result", "result": "ok"}),
        ])
        self.assertEqual((reset, reply), (1, "ok"))

    def test_rejected_uses_binding_limit(self):
        reset, _, _ = cs.rate_limit([self.line({"status": "rejected", "resetsAt": 9, "rateLimitType": "seven_day",
                                                "unifiedWindows": {"five_hour": {"resetsAt": 1}}})])
        self.assertEqual(reset, 9)

    def test_older_format_and_none(self):
        self.assertEqual(cs.rate_limit([self.line({"status": "allowed", "resetsAt": 5,
                                                   "rateLimitType": "five_hour"})])[0], 5)
        self.assertIsNone(cs.rate_limit([self.line({"status": "allowed", "resetsAt": 5,
                                                    "rateLimitType": "seven_day"})])[0])
        self.assertIsNone(cs.rate_limit(['{"type": "result", "result": "ok"}'])[0])

    def test_limit_hit(self):
        self.assertEqual(cs.limit_hit({"type": "assistant", "quotaLimits": {"status": "rejected", "resetsAt": 7}}), 7)
        self.assertIsNone(cs.limit_hit({"type": "assistant"}))
        self.assertIsNone(cs.limit_hit({"type": "user", "quotaLimits": {"status": "rejected", "resetsAt": 7}}))

    def test_unsent_text(self):
        self.assertEqual(cs.unsent_text("❯ old prompt\n● reply\n────\n❯ \n────"), "")
        self.assertEqual(cs.unsent_text("❯ old prompt\n────\n❯ half typed\n────"), "half typed")
        self.assertEqual(cs.unsent_text("no prompt here"), "")


class Running(unittest.TestCase):
    """The ticks and the event log, in a temporary state folder, with no Claude and no hc."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old = {n: getattr(cs, n) for n in ("STATE_DIR", "EVENTS", "live_sessions", "last_entry", "pid_alive",
                                                "terminal_for", "terminal_status", "hc", "kick", "shutil", "subprocess")}
        cs.STATE_DIR = self.tmp.name
        cs.EVENTS = os.path.join(self.tmp.name, "events.jsonl")
        self.said = contextlib.redirect_stdout(io.StringIO())
        self.said.__enter__()
        # One session, stopped by a limit that reset long ago.
        entry = {"type": "assistant", "uuid": "u1", "quotaLimits": {"status": "rejected", "resetsAt": 1}}
        cs.live_sessions = lambda: [{"sessionId": "s1", "pid": 1, "name": "private"}]
        cs.last_entry = lambda sid: entry
        cs.pid_alive = lambda pid: True
        cs.terminal_for = lambda pid: "t1"
        cs.terminal_status = lambda address: "idle"
        self.sent = []
        self.send_code = 0
        self.st = {"kicker": {}, "resume": {"pending": {}, "done": [], "skipped": {}}}

        def hc(*args):
            if args[0] == "send":
                self.sent.append(args)
                return self.send_code, "no"
            return 0, "❯ "
        cs.hc = hc

    def tearDown(self):
        self.said.__exit__(None, None, None)
        for n, v in self.old.items():
            setattr(cs, n, v)
        self.tmp.cleanup()

    def resume(self, *sessions):
        cfg = cs.validate({"resume": {"enabled": True, "sessions": list(sessions)}})
        cs.resume_tick(cfg, self.st, dt.datetime.now())

    def test_a_stopped_session_is_resumed_once(self):
        self.resume()
        self.resume()
        self.assertEqual(len(self.sent), 1)

    def test_a_session_taken_off_the_list_is_not_resumed(self):
        self.st["resume"]["pending"]["s1:u1"] = {"sessionId": "s1", "pid": 1, "name": "private", "resetsAt": 1}
        self.resume("other")
        self.assertEqual((self.sent, self.st["resume"]["pending"]), ([], {}))

    def test_a_send_that_keeps_failing_is_reported_once(self):
        self.send_code = 1
        for _ in range(3):
            self.resume()
        self.assertEqual(len(self.sent), 3)
        self.assertEqual([e["kind"] for e in cs.recent_events(9)].count("resume-failed"), 1)

    def test_missed_notifications_outlast_other_events(self):
        cs.shutil = type("S", (), {"which": staticmethod(lambda c: None)})
        cs.event("skipped", "has unsent text", notify=True)
        for _ in range(20):
            cs.event("kick", "window open")
        self.assertEqual([e["kind"] for e in cs.recent_events(12, missed=True)], ["skipped"])
        self.assertEqual(len(cs.recent_events(12)), 12)

    def test_a_notifier_that_hangs_is_passed_over(self):
        def run(*a, **k):
            raise subprocess.TimeoutExpired("notify-send", 10)
        cs.shutil = type("S", (), {"which": staticmethod(lambda c: c)})
        cs.subprocess = type("P", (), {"run": staticmethod(run), "TimeoutExpired": subprocess.TimeoutExpired})
        cs.event("config-error", "bad", notify=True)

    def test_a_start_in_the_hour_spring_skips_kicks_once(self):
        old = os.environ.get("TZ")
        os.environ["TZ"] = "America/New_York"
        time.tzset()
        try:
            kicks = []
            cs.kick = lambda st: (kicks.append(1), (True, None, "ok"))[1]
            cfg = config(sun=("02:30", "09:00"))
            day = dt.datetime(2027, 3, 14)
            for minutes in range(180, 200):  # 03:00 on: 02:30 doesn't exist that day
                cs.kicker_tick(cfg, self.st, day + dt.timedelta(minutes=minutes))
            self.assertEqual(len(kicks), 1)
        finally:
            os.environ.pop("TZ") if old is None else os.environ.update(TZ=old)
            time.tzset()


if __name__ == "__main__":
    unittest.main()
