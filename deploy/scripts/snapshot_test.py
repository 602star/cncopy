import hashlib
import os
import sys
from pathlib import Path
import sqlite3
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import snapshot


class SnapshotTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="cncopy snapshot ")
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        self.db = root / "test.db"
        self.upload = root / "uploads/7/demo.zip"
        self.image = root / "uploads/images/cover.png"
        self.content = root / "sites/demo/中文.md"
        self.snapshots = root / "snapshots"
        self.env = dict(os.environ, DATABASE_URL="file:" + str(self.db),
                        BACKUP_DIR=str(self.snapshots), RESTORE_OFFLINE="1",
                        UPLOAD_ROOT=str(root / "uploads"), CONTENT_SITES_DIR=str(root / "sites"))
        for path in (self.upload, self.image, self.content):
            path.parent.mkdir(parents=True)
            path.write_text("demo")
        (self.upload.parent / ".tmp-incomplete").write_text("temp")
        self.conn = sqlite3.connect(self.db)
        self.addCleanup(self.conn.close)
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("CREATE TABLE release_assets(project_id,browser_download_url,size,digest)")
        self.conn.execute("INSERT INTO release_assets VALUES(7,'local://7/demo.zip',4,?)",
                          (hashlib.sha256(b"demo").hexdigest(),))
        self.conn.commit()

    def script(self, name, *args, success=True):
        proc = subprocess.run(["bash", Path(__file__).with_name(name + ".sh"), *args],
                              env=self.env, capture_output=True, text=True)
        self.assertEqual(proc.returncode == 0, success, proc.stdout + proc.stderr)

    def save(self):
        self.script("backup")
        self.conn.close()
        return next(p for p in self.snapshots.iterdir() if p.is_dir())

    def test_fts_must_match_content_even_when_sqlite_integrity_passes(self):
        self.conn.executescript("""
            CREATE TABLE release_checks(url TEXT);
            CREATE TABLE releases(id INTEGER PRIMARY KEY, name TEXT);
            INSERT INTO releases VALUES(1,'alpha');
            CREATE VIRTUAL TABLE releases_fts USING fts5(name, content='releases', content_rowid='id');
        """)
        self.assertEqual(self.conn.execute("PRAGMA integrity_check").fetchone(), ("ok",))
        with self.assertRaises(sqlite3.DatabaseError):
            snapshot.verify_fts(self.conn)
        self.conn.execute("INSERT INTO releases_fts(releases_fts) VALUES('rebuild')")
        snapshot.verify_fts(self.conn)

    def test_roundtrip_with_wal_and_images(self):
        snap = self.save()
        for path in (self.db, self.upload, self.image, self.content):
            path.write_text("changed")
        self.script("restore", snap)
        for path in (self.upload, self.image, self.content):
            self.assertEqual(path.read_text(), "demo")
        self.assertFalse((self.upload.parent / ".tmp-incomplete").exists())
        with sqlite3.connect(self.db) as conn:
            self.assertEqual(conn.execute("SELECT project_id FROM release_assets").fetchone(), (7,))
        original = next(p for p in self.db.parent.glob("test.db.pre-restore.*")
                        if not p.name.endswith(("-wal", "-shm", "-journal")))
        self.assertEqual(original.read_text(), "changed")

    def test_restore_isolates_old_event_queues(self):
        snap = self.save()
        queues = [".web-ad.db", ".web-download.db-wal", ".gateway-0123456789abcdef.db"]
        other = Path(str(self.db) + ".web-other.db")
        other.write_text("keep")
        for suffix in queues:
            Path(str(self.db) + suffix).write_text("pending")
        self.script("restore", snap)
        for suffix in queues:
            self.assertFalse(Path(str(self.db) + suffix).exists())
            saved, = self.db.parent.glob("test.db.pre-restore.*" + suffix)
            self.assertEqual(saved.read_text(), "pending")
        self.assertEqual(other.read_text(), "keep")

    def test_compose_install_paths_and_private_restore(self):
        base = self.db.parent
        (base / "compose.yml").touch()
        (base / "database").mkdir()
        db = base / "database/cncopy.db"
        self.conn.close()
        self.db.rename(db)
        writer = sqlite3.connect(db)
        writer.execute("SELECT count(*) FROM release_assets")
        (base / "content").mkdir()
        (base / "sites").rename(base / "content/sites")
        self.env["CNCOPY_INSTALL_DIR"] = str(base)
        self.script("backup")
        writer.close()
        snap = next(p for p in (base / "backups/full").iterdir() if p.is_dir())
        queue = db.with_name("cncopy.db.web-ad.db")
        queue.write_text("old")
        self.upload.write_text("changed")
        self.script("restore", snap)
        self.assertEqual(self.upload.read_text(), "demo")
        self.assertFalse(list(db.parent.glob("*.pre-restore.*")))
        safety, = (base / "backups").glob("safety.pre-restore.*")
        saved, = safety.glob("*.web-ad.db")
        self.assertEqual(saved.read_text(), "old")

    def test_legacy_admin_images_join_uploads(self):
        root = self.db.parent
        old = root / "apps/admin/data/uploads/content-images" / ("a" * 36 + ".png")
        old.parent.mkdir(parents=True)
        old.write_text("image")
        archive = root / snapshot.UPLOADS
        with patch.object(snapshot, "ROOT", root), patch.dict(os.environ, UPLOAD_ROOT="data/uploads"):
            snapshot.archive(root / "data/uploads", archive, Path("uploads"))
        snapshot.unpack(archive, root / "restored", "uploads")
        self.assertEqual((root / "restored/content-images" / old.name).read_text(), "image")

    def test_missing_or_changed_upload_blocks_publish(self):
        self.upload.write_text("xxxx")
        self.script("backup", success=False)
        self.upload.unlink()
        self.script("backup", success=False)
        self.assertFalse([p for p in self.snapshots.iterdir() if p.is_dir()])

    def test_foreign_key_damage_blocks_backup_and_restore(self):
        self.conn.executescript("""
            CREATE TABLE parent(id INTEGER PRIMARY KEY);
            CREATE TABLE child(pid INTEGER REFERENCES parent(id));
            INSERT INTO child VALUES(123);
        """)
        broken = self.db.parent / "orphan.db"
        snapshot.online_backup(self.db, broken)
        self.script("backup", success=False)
        self.script("restore", broken, success=False)
        self.assertFalse(list(self.db.parent.glob("*.pre-restore.*")))

    def test_manual_backup_rejects_missing_site_mount(self):
        self.env["CONTENT_SITES_DIR"] = str(self.db.parent / "missing")
        self.script("backup", success=False)

    def test_full_restore_drops_old_sessions_and_expires_inflight_charges(self):
        self.control_fixture()
        self.conn.executescript("""
            INSERT INTO download_request_charges VALUES(1,unixepoch()+45);
            INSERT INTO download_attempts VALUES('transferring','');
        """)
        snap = self.save()
        self.script("restore", snap)
        with sqlite3.connect(self.db) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM admin_sessions").fetchone(), (0,))
            self.assertEqual(db.execute("SELECT expires_at FROM download_request_charges").fetchone(), (0,))
            self.assertEqual(db.execute("SELECT state,outcome FROM download_attempts").fetchone(),
                             ("failed", "GATEWAY_INTERRUPTED"))

    def test_bad_archive_leaves_live_files_alone(self):
        snap = self.save()
        self.content.write_text("changed")
        (snap / snapshot.UPLOADS).write_bytes(b"broken")
        self.script("restore", snap, success=False)
        self.assertEqual(self.content.read_text(), "changed")
        self.assertFalse(list(self.db.parent.glob("*.pre-restore.*")))

    def test_legacy_database_and_unsafe_archive(self):
        snap = self.save()
        self.content.write_text("keep")
        self.script("restore", snap / snapshot.DB)
        self.assertEqual(self.content.read_text(), "keep")
        legacy = self.db.parent / "legacy"
        legacy.mkdir()
        (legacy / snapshot.DB).write_bytes((snap / snapshot.DB).read_bytes())
        with tarfile.open(legacy / snapshot.CONTENT, "w:gz") as tar:
            tar.addfile(tarfile.TarInfo("content/sites/../../outside"))
        self.script("restore", legacy, success=False)
        self.assertEqual(self.content.read_text(), "keep")

    def test_scheduled_drill_isolated_and_idempotent(self):
        env = dict(self.env, RESTORE_OFFLINE="0")
        cmd = [sys.executable, "-B", snapshot.__file__, "scheduled", "24"]
        result = subprocess.run(cmd, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("restore drill passed", result.stdout)
        self.content.write_text("updated")
        self.assertIn("not due", subprocess.check_output(cmd, env=env, text=True))
        self.assertEqual(self.content.read_text(), "updated")
        self.assertTrue(snapshot.recently_verified(self.snapshots, 24))
        proof = next(self.snapshots.glob("*/verified.json"))
        (proof.parent / snapshot.CONTENT).write_bytes(b"invalid")
        self.assertFalse(snapshot.recently_verified(self.snapshots, 24))
        with self.assertRaises(ValueError):
            snapshot.drill(proof.parent)
        self.assertFalse(list(self.snapshots.glob(".drill-*")))

    def test_drill_failure_does_not_publish(self):
        with patch.dict(os.environ, self.env), patch.object(snapshot, "drill", side_effect=ValueError("failed")):
            with self.assertRaisesRegex(ValueError, "failed"):
                snapshot.backup(snapshot.targets(), 24)
        self.assertFalse([p for p in self.snapshots.iterdir() if p.is_dir()])

    def test_corrupt_database_blocks_restore(self):
        snap = self.save()
        broken = snap / "corrupt.db"
        broken.write_text("invalid SQLite")
        self.script("restore", broken, success=False)
        self.assertFalse(list(self.db.parent.glob("*.pre-restore.*")))

    def test_restart_only_previously_running_writers_on_failure(self):
        with patch.dict(os.environ, RESTORE_OFFLINE="0", COMPOSE_FILE=""), \
                patch.object(subprocess, "check_output", return_value="web\ngateway\nproxy\n"), \
                patch.object(subprocess, "run") as run:
            with self.assertRaises(RuntimeError):
                with snapshot.stopped_writers():
                    raise RuntimeError("failed swap")
            self.assertEqual([c.args[0][-3:] for c in run.call_args_list], [
                ["stop", "gateway", "web"], ["start", "gateway", "web"]])

    def test_retention_preserves_unrelated_directories(self):
        self.snapshots.mkdir()
        for name in ("20260101-000000", "20260102-000000", "20260110-000000", "other"):
            path = self.snapshots / name
            path.mkdir()
            for file in (snapshot.MANIFEST, snapshot.DB):
                (path / file).touch()
        snapshot.prune(self.snapshots, 1, 2)
        self.assertEqual(sorted(p.name for p in self.snapshots.iterdir()),
                         ["20260102-000000", "20260110-000000", "other"])

    def control_fixture(self):
        self.conn.executescript("""
            CREATE TABLE __drizzle_migrations(hash,created_at);
            INSERT INTO __drizzle_migrations VALUES('v1',1);
            CREATE TABLE admin_sessions(id);
            INSERT INTO admin_sessions VALUES('expired');
            CREATE TABLE audit_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,actor,action,entity_type,"after",ip_hash,created_at);
            CREATE TABLE download_attempts(state,outcome);
            CREATE TABLE download_request_charges(pending, expires_at);
        """)
        source = self.db.parent / "backups" / "saved.db"
        source.parent.mkdir()
        snapshot.online_backup(self.db, source)
        self.conn.execute("UPDATE admin_sessions SET id='current'")
        self.conn.commit()
        return {snapshot.DB: self.db, snapshot.UPLOADS: self.db.parent / "uploads"}, source

    def test_split_snapshot_and_online_restore(self):
        paths, source = self.control_fixture()
        stats = snapshot.analytics_path(self.db)
        self.conn.executescript("""
            CREATE TABLE cncopy_storage(id TEXT PRIMARY KEY NOT NULL);
            INSERT INTO cncopy_storage VALUES('pair');
            CREATE TABLE download_tickets(conversion_visit_id);
        """)
        with sqlite3.connect(stats) as aux:
            aux.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE cncopy_storage(id TEXT PRIMARY KEY NOT NULL);
                INSERT INTO cncopy_storage VALUES('pair');
                CREATE TABLE conversion_visits(id INTEGER PRIMARY KEY AUTOINCREMENT);
                INSERT INTO conversion_visits VALUES(25);
                CREATE UNIQUE INDEX visit_index ON conversion_visits(id);
            """)
            snapshot.online_backup(self.db, source)
            aux.execute("DELETE FROM conversion_visits")
            aux.commit()
            safety = snapshot.restore_control(paths, source)
            self.assertEqual(aux.execute("SELECT id FROM conversion_visits").fetchone(), (25,))
            self.assertEqual(aux.execute("SELECT id FROM cncopy_storage").fetchone(), ('pair',))
            self.assertEqual(self.conn.execute("SELECT id FROM cncopy_storage").fetchone(), ('pair',))
            with sqlite3.connect(source.parent / safety) as before:
                self.assertFalse(before.execute("SELECT id FROM conversion_visits").fetchone())
                self.assertFalse(before.execute("SELECT id FROM cncopy_storage").fetchone())
            aux.execute("UPDATE cncopy_storage SET id='other'")
            aux.commit()
            with self.assertRaisesRegex(ValueError, "mismatch"):
                snapshot.online_backup(self.db, source)

    def test_control_restore_keeps_safety_copy_and_advances_generation(self):
        paths, source = self.control_fixture()
        safety = snapshot.restore_control(paths, source)
        with sqlite3.connect(source.parent / safety) as before:
            self.assertEqual(before.execute("SELECT id FROM admin_sessions").fetchone(), ("current",))
        self.assertEqual(self.conn.execute("SELECT id FROM admin_sessions").fetchone(), None)
        self.assertEqual(self.conn.execute("PRAGMA user_version").fetchone(), (1,))
        self.assertEqual(self.conn.execute("SELECT action FROM audit_logs").fetchone(), ("backup.restore",))

    def test_control_restore_rejects_active_download_version_and_missing_file(self):
        paths, source = self.control_fixture()
        self.conn.execute("INSERT INTO download_request_charges VALUES(1,100)")
        self.conn.commit()
        with self.assertRaisesRegex(ValueError, "downloads_active"):
            snapshot.restore_control(paths, source)
        self.conn.execute("DELETE FROM download_request_charges")
        self.conn.execute("UPDATE __drizzle_migrations SET hash='v2'")
        self.conn.commit()
        with self.assertRaisesRegex(ValueError, "incompatible_schema"):
            snapshot.restore_control(paths, source)
        self.conn.execute("UPDATE __drizzle_migrations SET hash='v1'")
        self.conn.commit()
        self.upload.unlink()
        with self.assertRaisesRegex(ValueError, "upload"):
            snapshot.restore_control(paths, source)
        self.assertEqual(self.conn.execute("SELECT id FROM admin_sessions").fetchone(), ("current",))

    def test_control_restore_rolls_back_even_after_replacing_tables(self):
        paths, source = self.control_fixture()
        # Inject a late constraint failure during the final audit write.
        self.conn.execute("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'test'); END")
        self.conn.commit()
        snapshot.online_backup(self.db, source)
        self.conn.execute("UPDATE admin_sessions SET id='newer'")
        self.conn.commit()
        with self.assertRaisesRegex(sqlite3.IntegrityError, "test"):
            snapshot.restore_control(paths, source)
        self.assertEqual(self.conn.execute("SELECT id FROM admin_sessions").fetchone(), ("newer",))
        self.assertEqual(self.conn.execute("PRAGMA user_version").fetchone(), (0,))

    def test_failed_swap_rolls_back(self):
        temp = self.content.parent / "new"
        temp.write_text("new")
        with self.assertRaises(FileNotFoundError):
            snapshot.install({self.content: temp, self.image: temp})
        self.assertEqual(self.content.read_text(), "demo")
        self.assertEqual(self.image.read_text(), "demo")


if __name__ == "__main__":
    unittest.main()
