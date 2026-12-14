import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from contextlib import closing

import runtime_control as ctl


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = root = Path(tmp.name)
        self.db = root / "cncopy.db"
        self.backups = root / "backups"
        self.backups.mkdir()
        self.target = root / "releases/v1.0.0"
        self.history = self.target / "admin/packages/db/migrations"
        (self.history / "meta").mkdir(parents=True)
        (root / "current").symlink_to(self.target)
        ctl.save(self.target / "meta.json", {"version": "1.0.0"})
        self.state = dict(generation=2, currentVersion="1.0.0", pendingVersion="1.0.0",
                          task=dict(id="test", targetVersion="1.0.0", status="restarting", action="rollback"))
        cfg = patch.multiple(ctl, ROOT=root, DB=self.db, BACKUPS=self.backups, STATE=root / "state",
                             SERVICES=dict(admin="admin", web="web", gateway="gateway"))
        cfg.start()
        self.addCleanup(cfg.stop)
        ctl.save(ctl.STATE, self.state)
        sql = "CREATE TABLE items(value TEXT);"
        ctl.save(self.history / "meta/_journal.json", {"entries": [{"tag": "first", "when": 1}]})
        (self.history / "first.sql").write_text(sql)
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(sql + "CREATE TABLE __drizzle_migrations(created_at INTEGER, hash TEXT);")
            db.execute("INSERT INTO __drizzle_migrations VALUES (1,?)", (hashlib.sha256(sql.encode()).hexdigest(),))
            db.execute("INSERT INTO items VALUES ('old')")
            db.commit()
            self.snapshot = self.backups / "pre-update-v2.0.0-test.db"
            with closing(sqlite3.connect(self.snapshot)) as snap:
                db.backup(snap)
            db.execute("UPDATE items SET value='new'")
            db.commit()
        ctl.remember_snapshot(dict(backupPath=str(self.snapshot), fromVersion="1.0.0"), self.target)

    def test_drift_and_snapshot_integrity(self):
        self.assertTrue(ctl.preview(self.target)["compatible"])
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("ALTER TABLE items ADD COLUMN extra TEXT")
            self.assertIn("定义", ctl.preview(self.target)["reason"])
            db.execute("UPDATE __drizzle_migrations SET hash='bad'")
            db.commit()
        self.assertIn("摘要", ctl.preview(self.target)["reason"])
        self.snapshot.write_bytes(b"truncated")
        self.assertIsNone(ctl.preview(self.target)["snapshot"])
        with self.assertRaises(ValueError):
            ctl.snapshot_file("../pre-update-v2.0.0-test.db")

    def test_restore_keeps_safety_copy_and_does_not_replay(self):
        def value(file):
            with closing(ctl.readonly(file)) as db:
                return db.execute("SELECT value FROM items").fetchone()[0]
        self.state["task"]["restoreSnapshot"] = ctl.preview(self.target)["snapshot"]
        self.assertIsNotNone(self.state["task"]["restoreSnapshot"])
        ctl.save(ctl.STATE, self.state)
        ctl.prepare()
        self.assertEqual(value(self.db), "old")
        self.assertEqual(value(Path(ctl.read(ctl.STATE)["task"]["safetyBackup"])), "new")
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("UPDATE items SET value='after'")
            db.commit()
        ctl.prepare()
        self.assertEqual(value(self.db), "after")

    @patch.object(ctl.time, "sleep", return_value=None)
    def test_pinned_version_and_readiness(self, _sleep):
        with patch.object(ctl, "probe", side_effect=["ok", "ok", "unhealthy"] * 2), \
             patch.object(ctl.time, "monotonic", side_effect=[0, 40, 121]):
            ctl.confirm(2)
        self.assertEqual(ctl.read(ctl.STATE)["task"]["status"], "failed")
        ctl.save(ctl.STATE, self.state)
        (self.root / ".cncopy-boot-web").write_text("1 v1.0.0 old")
        self.assertNotEqual(ctl.probe("web", "ignored", "2 v1.0.0 new"), "ok")
        with patch.object(ctl, "probe", return_value="ok") as probe:
            ctl.confirm(1)
            probe.assert_not_called()
            ctl.confirm(2)
            self.assertEqual(probe.call_count, 6)
        self.assertEqual(ctl.read(ctl.STATE)["task"]["status"], "completed")
        self.state["task"]["targetVersion"] = "9.9.9"
        ctl.save(ctl.STATE, self.state)
        with patch.object(ctl, "probe", return_value="ok"):
            ctl.confirm(2)
        self.assertEqual(ctl.read(ctl.STATE)["task"]["status"], "failed")


if __name__ == "__main__":
    unittest.main()
