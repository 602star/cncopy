"""Online SQLite and file snapshots. Requires Python 3.9+ with sqlite3."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import tarfile
from contextlib import closing, contextmanager, ExitStack
from datetime import datetime
from tempfile import TemporaryDirectory
from uuid import uuid4

ROOT = Path(__file__).resolve().parent.parent.parent
DB = "cncopy.db"
CONTENT = "content-sites.tar.gz"
UPLOADS = "uploads.tar"
MANIFEST = "manifest.json"
STAMP = "%Y%m%d-%H%M%S"


def configure_installation():
    """Use the production host paths together, never mix them with a development .env."""
    raw = os.getenv("CNCOPY_INSTALL_DIR")
    if not raw:
        return
    base = Path(raw).resolve(strict=True)
    storage = base / "data" if (base / "data/database").is_dir() else base
    if not (base / "compose.yml").is_file() or not (storage / "database/cncopy.db").is_file():
        raise ValueError("Expected a migrated Docker installation")
    os.environ.update(DATABASE_URL=str(storage / "database/cncopy.db"),
                      CONTENT_SITES_DIR=str(storage / "content/sites"),
                      UPLOAD_ROOT=str(storage / "uploads"),
                      BACKUP_DIR=str(base / "backups/full"),
                      COMPOSE_FILE=str(base / "compose.yml"))


def location(name, default):
    value = os.getenv(name, "").strip()
    if name == "DATABASE_URL":
        value = value.removeprefix("file:")
        if value == ":memory:" or value.startswith("//"):
            raise ValueError("Expected local SQLite file")
    value = value or default
    path = ROOT / value
    if path.is_symlink() or path.resolve() in (Path("/"), ROOT):
        raise ValueError(f"Unsafe {name}: {path}")
    return path.resolve()


def targets():
    paths = {
        DB: location("DATABASE_URL", "data/cncopy.db"),
        CONTENT: location("CONTENT_SITES_DIR", "content/sites"),
        UPLOADS: location("UPLOAD_ROOT", "data/uploads"),
    }
    for key, path in paths.items():
        for other, dest in paths.items():
            if key != other and (path == dest or path in dest.parents):
                raise ValueError("Snapshot targets must be separate")
    return paths


def hash_stream(stream):
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(block)
    return digest.hexdigest()


def checksum(path):
    with path.open("rb") as stream:
        return hash_stream(stream)


def analytics_path(source):
    return source.with_name("analytics.db" if source.name == DB else source.name + ".analytics.db")


DETACH = """CREATE TRIGGER detach_conversion AFTER DELETE ON conversion_visits BEGIN
  UPDATE download_tickets SET conversion_visit_id=NULL WHERE conversion_visit_id=OLD.id;
END"""


def attach_analytics(conn, source, mode="ro"):
    if not conn.execute("SELECT 1 FROM main.sqlite_master WHERE name='cncopy_storage'").fetchone():
        return False
    if not conn.execute("SELECT 1 FROM main.cncopy_storage").fetchone():
        return False
    file = analytics_path(source)
    if file.is_symlink() or not file.is_file():
        raise ValueError("Missing analytics database")
    conn.execute("ATTACH DATABASE ? AS analytics", (file.as_uri() + "?mode=" + mode,))
    if not conn.execute("SELECT 1 FROM main.cncopy_storage JOIN analytics.cncopy_storage USING(id)").fetchone():
        raise ValueError("Analytics database mismatch")
    return True


def online_backup(source, dest):
    # Pin both WAL read snapshots before copying. Emit one portable SQLite file.
    with closing(sqlite3.connect(source.as_uri() + "?mode=rw", uri=True)) as src:
        split = attach_analytics(src, source, "rw")
        src.execute("PRAGMA query_only=ON")
        src.execute("BEGIN")
        with closing(sqlite3.connect(dest)) as dst:
            if split:
                src.execute("SELECT 1 FROM main.cncopy_storage JOIN analytics.cncopy_storage USING(id)").fetchone()
            src.backup(dst, pages=1024)
            if not split:
                return
            with TemporaryDirectory(dir=dest.parent) as tmp:
                copy = Path(tmp) / "analytics.db"
                with closing(sqlite3.connect(copy)) as aux:
                    src.backup(aux, name="analytics", pages=1024)
                dst.execute("ATTACH DATABASE ? AS analytics", (str(copy),))
                with dst:
                    dst.execute("DELETE FROM main.cncopy_storage")
                    for kind, name, sql in dst.execute("""SELECT type,name,sql FROM analytics.sqlite_master
                            WHERE name NOT GLOB 'sqlite_*' AND name!='cncopy_storage'
                            AND sql IS NOT NULL ORDER BY type DESC""").fetchall():
                        if kind not in ("table", "index") or not re.fullmatch("[a-zA-Z0-9_]+", name):
                            raise ValueError("Unexpected analytics object")
                        dst.execute(sql)
                        if kind == "table":
                            dst.execute(f'INSERT INTO main."{name}" SELECT * FROM analytics."{name}"')
                            dst.execute("DELETE FROM main.sqlite_sequence WHERE name=?", (name,))
                            dst.execute("INSERT INTO main.sqlite_sequence SELECT * FROM analytics.sqlite_sequence WHERE name=?", (name,))
                    dst.execute(DETACH)
                dst.execute("DETACH DATABASE analytics")


def verify_fts(conn):
    # Old backups may predate the mandatory index. Migration 0035 repairs them on upgrade.
    if conn.execute("SELECT 1 FROM sqlite_master WHERE name='release_checks'").fetchone():
        conn.execute("INSERT INTO releases_fts(releases_fts,rank) VALUES ('integrity-check',1)")


def verify_database(db, uploads):
    # FTS5 requires a writable connection even for this check. Only open staged copies here.
    with closing(sqlite3.connect(db.as_uri() + "?mode=rw", uri=True)) as probe:
        if (probe.execute("SELECT 1 FROM sqlite_master WHERE name='cncopy_storage'").fetchone()
                and probe.execute("SELECT 1 FROM cncopy_storage").fetchone()):
            raise ValueError("Incomplete backup: use a portable snapshot containing both databases")
        verify_fts(probe)
        probe.rollback()
    with closing(sqlite3.connect(db.as_uri() + "?immutable=1", uri=True)) as conn:
        if conn.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise ValueError("SQLite integrity_check failed")
        if conn.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("SQLite foreign_key_check failed")
        refs = conn.execute("""SELECT project_id, browser_download_url, size, digest
            FROM release_assets WHERE browser_download_url LIKE 'local://%'""")
        for project, url, size, digest in refs:
            match = re.fullmatch(r"local://([0-9]+)/([^/\\]+)", url)
            if not match or int(match[1]) != project or match[2] in (".", ".."):
                raise ValueError(f"Invalid local reference: {url}")
            relative = Path(str(project)) / match[2]
            if isinstance(uploads, tarfile.TarFile):
                member = uploads.getmember(f"uploads/{relative}")
                if not member.isfile() or member.size != size:
                    raise ValueError(f"Invalid archived upload: {url}")
                stream = uploads.extractfile(member)
            else:
                path = uploads / relative
                if path.resolve() != path or not path.is_file() or path.stat().st_size != size:
                    raise ValueError(f"Missing or invalid upload: {url}")
                stream = path.open("rb")
            with stream:
                if digest and hash_stream(stream) != re.sub("^sha256[:=]", "", digest.lower()):
                    raise ValueError(f"Upload checksum mismatch: {url}")


def archive(root, dest, prefix):
    if root.exists() and not root.is_dir():
        raise ValueError(f"Not a directory: {root}")
    with tarfile.open(dest, "w:gz" if dest.name == CONTENT else "w", dereference=True) as tar:
        def visit(path):
            if path.is_symlink() or not (path.is_file() or path.is_dir()):
                raise ValueError(f"Unsupported file: {path}")
            tar.add(path, arcname=str(prefix / path.relative_to(root)), recursive=False)
            if path.is_dir():
                for item in path.iterdir():
                    if item.name.startswith(".tmp-"):
                        continue
                    visit(item)
        if root.exists():
            visit(root)
        if dest.name == UPLOADS:
            # Before image and asset paths were unified, admin resolved relative
            # upload roots from apps/admin. Only include its managed images.
            raw = os.getenv("UPLOAD_ROOT", "").strip() or "data/uploads"
            legacy = ROOT / "apps/admin" / raw / "content-images"
            if (not Path(raw).is_absolute() and legacy.is_dir() and not legacy.is_symlink()
                    and legacy.resolve() != root / "content-images"):
                for image in legacy.iterdir():
                    relative = Path("content-images") / image.name
                    if (re.fullmatch(r"[0-9a-f-]{36}\.(png|jpg|gif|webp)", image.name)
                            and image.is_file() and not image.is_symlink()
                            and not (root / relative).exists()):
                        tar.add(image, arcname=str(prefix / relative), recursive=False)


def unpack(source, dest, prefix):
    dest.mkdir()
    with tarfile.open(source, "r:*") as tar:
        for member in tar:
            name = PurePosixPath(member.name)
            if ".." in name.parts or not name.is_relative_to(prefix) or "\\" in member.name:
                raise ValueError(f"Invalid archive path: {name}")
            path = dest / name.relative_to(prefix)
            if member.isdir():
                path.mkdir(parents=True, exist_ok=True)
            elif member.isfile():
                path.parent.mkdir(parents=True, exist_ok=True)
                with tar.extractfile(member) as src, path.open("xb") as dst:
                    shutil.copyfileobj(src, dst, 1024 * 1024)
            else:
                raise ValueError(f"Unsupported archive entry: {name}")


def prune(root, daily, weekly):
    weeks = set()
    snapshots = sorted((p for p in root.iterdir() if not p.is_symlink()
                        and re.fullmatch(r"\d{8}-\d{6}", p.name)
                        and (p / MANIFEST).is_file() and (p / DB).is_file()), reverse=True)
    for index, path in enumerate(snapshots):
        week = datetime.strptime(path.name, STAMP).isocalendar()[:2]
        keep_week = week not in weeks and len(weeks) < weekly
        weeks.add(week)
        if index >= daily and not keep_week:
            shutil.rmtree(path)


def backup(paths, interval_hours=None):
    root = location("BACKUP_DIR", "backups")
    daily, weekly = int(os.getenv("KEEP_DAILY", 14)), int(os.getenv("KEEP_WEEKLY", 4))
    if min(daily, weekly) < 0 or daily + weekly == 0:
        raise ValueError("Retention must keep at least one snapshot")
    if any(root == p or p in root.parents or root in p.parents for p in paths.values()):
        raise ValueError("Backup location overlaps source")
    root.mkdir(parents=True, exist_ok=True)
    # Serialise CLI and worker runs across processes. A crash releases the lock.
    import fcntl
    with (root / ".backup.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if interval_hours is not None:
            if interval_hours < 1:
                raise ValueError("Invalid backup interval")
            if recently_verified(root, interval_hours):
                print("[backup] not due")
                return
            required = paths[DB].stat().st_size
            aux = analytics_path(paths[DB])
            if aux.is_file():
                required += aux.stat().st_size
            for directory in (paths[CONTENT], paths[UPLOADS]):
                for item in directory.rglob("*"):
                    if item.is_file() and not item.name.startswith(".tmp-"):
                        required += item.stat().st_size
            if shutil.disk_usage(root).free < required * 2 + 64 * 1024 * 1024:
                raise ValueError("Insufficient space for snapshot and restore drill")
        create_snapshot(paths, root, interval_hours is not None)
        prune(root, daily, weekly)


def recently_verified(root, hours):
    for path in sorted(root.iterdir(), reverse=True):
        if path.is_symlink() or not re.fullmatch(r"\d{8}-\d{6}", path.name):
            continue
        try:
            proof = json.loads((path / "verified.json").read_text())
            age = time.time() - proof["time"]
            return 0 <= age < hours * 3600 and all(
                (path / name).stat().st_size == proof["sizes"][name]
                for name in (DB, CONTENT, UPLOADS, MANIFEST))
        except (OSError, KeyError, ValueError, TypeError):
            return False
    return False


def create_snapshot(paths, root, scheduled):
    if not paths[CONTENT].is_dir():
        raise ValueError("Site content directory missing")
    with TemporaryDirectory(dir=root, prefix=".pending-") as temp:
        stage = Path(temp)
        online_backup(paths[DB], stage / DB)
        archive(paths[CONTENT], stage / CONTENT, Path("content/sites"))
        archive(paths[UPLOADS], stage / UPLOADS, Path("uploads"))
        with tarfile.open(stage / UPLOADS) as uploads:
            verify_database(stage / DB, uploads)
        hashes = {name: checksum(stage / name) for name in paths}
        (stage / MANIFEST).write_text(json.dumps({"version": 1, "sha256": hashes}, indent=2))
        if scheduled:
            drill(stage)
            sizes = {name: (stage / name).stat().st_size for name in (*paths, MANIFEST)}
            (stage / "verified.json").write_text(json.dumps({"time": time.time(), "sizes": sizes}))
        final = root / datetime.now().strftime(STAMP)
        stage.rename(final)
    print(f"[backup] done: {final}")


def drill(source):
    # Never reuse the configured restore paths or call Docker for a drill.
    if not source.is_dir() or not (source / MANIFEST).is_file():
        raise ValueError("Full snapshot required for drill")
    with TemporaryDirectory(dir=source.parent, prefix=".drill-") as temp:
        work = Path(temp)
        targets = {DB: work / DB, CONTENT: work / "sites", UPLOADS: work / "uploads"}
        restore(targets, source, rehearsal=True)
        if not targets[CONTENT].is_dir() or not targets[UPLOADS].is_dir():
            raise ValueError("Incomplete restore drill")
        verify_database(targets[DB], targets[UPLOADS])
    print("[backup] restore drill passed")


@contextmanager
def stopped_writers():
    if os.getenv("RESTORE_OFFLINE") == "1":
        yield
        return
    file = location("COMPOSE_FILE", "deploy/docker-compose/compose.yml")
    compose = ["docker", "compose", "-f", str(file), "--profile", "*"]
    running = subprocess.check_output(compose + ["ps", "--services", "--status", "running"],
                                      text=True).splitlines()
    writers = sorted(set(running) & {"admin", "web", "gateway", "maintenance", "migrate", "seed"})
    if not writers:
        raise ValueError("No running writers found. Set COMPOSE_FILE or stop writers and set RESTORE_OFFLINE=1")
    try:
        subprocess.run(compose + ["stop", *writers], check=True)
        yield
    finally:
        subprocess.run(compose + ["start", *writers], check=True)


def install(staged, database=None, private_root=None):
    # All staged items are siblings of their destinations, including across mounts.
    suffix = ".pre-restore." + datetime.now().strftime(STAMP) + "-" + uuid4().hex[:8]
    if private_root:
        private_root = private_root / ("safety" + suffix)
        private_root.mkdir(mode=0o700, parents=True)
    saved, installed = [], []
    try:
        for target, new in staged.items():
            if target.exists():
                old = target.with_name(target.name + suffix)
                # Keep SQLite's safety copy and its WAL under the same basename.
                if new is None and database and target.name.startswith(analytics_path(database).name):
                    aux = analytics_path(database)
                    old = Path(str(aux) + suffix + str(target)[len(str(aux)):])
                elif new is None and database:
                    old = Path(str(database) + suffix + str(target)[len(str(database)):])
                if private_root:
                    # Keep replaced databases/queues outside the shared database mount.
                    old = private_root / old.name
                target.rename(old)
                saved.append((old, target))
                print(f"[restore] safety copy: {old}")
            if new:
                new.rename(target)
                installed.append((target, new))
    except BaseException:
        for target, new in reversed(installed):
            target.rename(new)
        for old, target in reversed(saved):
            old.rename(target)
        raise


def reset_runtime(conn):
    # Older backups may predate session tracking or the pending charge column.
    tables = {row[0] for row in conn.execute("SELECT name FROM main.sqlite_master WHERE type='table'")}
    if "admin_sessions" in tables:
        conn.execute("DELETE FROM main.admin_sessions")
    if any(row[1] == "pending" for row in conn.execute("PRAGMA main.table_info(download_request_charges)")):
        conn.execute("UPDATE main.download_request_charges SET expires_at=0 WHERE pending>0")
    if "download_attempts" in tables:
        conn.execute("""UPDATE main.download_attempts SET state='failed', outcome='GATEWAY_INTERRUPTED'
                        WHERE state IN ('preparing','transferring')""")


def restore(paths, source, rehearsal=False):
    folder = source.is_dir()
    full = folder and (source / MANIFEST).exists()
    if full:
        manifest = json.loads((source / MANIFEST).read_text())
        if manifest.get("version") != 1:
            raise ValueError("Unknown snapshot version")
        for name in paths:
            if checksum(source / name) != manifest["sha256"][name]:
                raise ValueError(f"Checksum mismatch: {name}")
    elif folder and (source / UPLOADS).exists():
        raise ValueError("Missing snapshot manifest")
    else:
        print("[restore] Legacy snapshot: keep current uploads and verify local references")
    with ExitStack() as stack:
        staged = {}
        for name, target in paths.items():
            if name != DB and not full and (name == UPLOADS or not folder or not (source / name).exists()):
                continue
            if source == target or target in source.parents:
                raise ValueError("Snapshot overlaps target")
            target.parent.mkdir(parents=True, exist_ok=True)
            stage = Path(stack.enter_context(TemporaryDirectory(dir=target.parent))) / target.name
            if name == DB:
                shutil.copyfile(source / DB if folder else source, stage)
                for ext in ("-wal", "-shm", "-journal"):
                    staged[Path(str(target) + ext)] = None
            else:
                unpack(source / name, stage, "uploads" if name == UPLOADS else "content/sites")
            if target.exists() and target.is_dir() != stage.is_dir():
                raise ValueError(f"Invalid target type: {target}")
            # Restrict database access and preserve the service account on root-run restores.
            owner = target.stat() if target.exists() else target.parent.stat()
            if name == DB:
                stage.chmod(target.stat().st_mode & 0o660 if target.exists() else 0o600)
            if os.geteuid() == 0:
                os.chown(stage, owner.st_uid, owner.st_gid)
                if stage.is_dir():
                    for item in stage.rglob("*"):
                        os.chown(item, owner.st_uid, owner.st_gid)
            staged[target] = stage
        verify_database(staged[paths[DB]], staged.get(paths[UPLOADS], paths[UPLOADS]))
        # Only mutate the verified staging copy. Closing the last connection checkpoints WAL.
        with closing(sqlite3.connect(staged[paths[DB]])) as db, db:
            db.execute("PRAGMA foreign_keys=ON")
            reset_runtime(db)
        if rehearsal:
            install(staged, paths[DB])
        else:
            with stopped_writers():
                # Pending events belong to the old database, even when IDs are reused.
                db = paths[DB]
                aux = analytics_path(db)
                for extra in ("", "-wal", "-shm", "-journal"):
                    staged[Path(str(aux) + extra)] = None
                for item in db.parent.iterdir():
                    if (item.name.startswith(db.name + ".") and item.is_file()
                            and re.fullmatch(r"\.(?:web-(?:ad|download)|gateway-[a-f0-9]{16})\.db(?:-(?:wal|shm|journal))?",
                                             item.name[len(db.name):])):
                        staged[item] = None
                private = None
                if os.getenv("CNCOPY_INSTALL_DIR"):
                    private = location("BACKUP_DIR", "backups").parent
                install(staged, paths[DB], private)
    print("[restore] done")


def control_schema(conn, schema):
    # FTS is optional and derived. Only existing local triggers maintain its shadow tables.
    objects = conn.execute(f"""SELECT type,name,tbl_name,sql FROM {schema}.sqlite_master
        WHERE name NOT GLOB 'sqlite_*' AND name NOT GLOB 'releases_fts*'
        ORDER BY type,name""").fetchall()
    if schema == "main" and any(r[1] == "analytics" for r in conn.execute("PRAGMA database_list")):
        objects += conn.execute("""SELECT type,name,tbl_name,sql FROM analytics.sqlite_master
                    WHERE name NOT GLOB 'sqlite_*' AND name!='cncopy_storage'""").fetchall()
        objects.append(("trigger", "detach_conversion", "conversion_visits", DETACH))
        objects.sort(key=lambda row: row[:2])
    if not any(row[1] == "__drizzle_migrations" for row in objects):
        raise ValueError("incompatible_schema")
    migrations = conn.execute(f"SELECT hash,created_at FROM {schema}.__drizzle_migrations ORDER BY rowid").fetchall()
    return objects, migrations


def restore_control(paths, source, ip_hash=None):
    import fcntl
    db = paths[DB]
    directory = db.parent / "backups"
    if (source.parent != directory or source.suffix != ".db" or source.is_symlink()
            or not source.is_file() or source.samefile(db)):
        raise ValueError("invalid_snapshot")
    with (directory / ".restore.lock").open("a") as lock, TemporaryDirectory(dir=directory) as tmp:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Work on a stable copy. A concurrent prune or import cannot change the verified input.
        staged = Path(tmp) / "incoming.db"
        wal = Path(str(source) + "-wal")
        if wal.exists() and wal.stat().st_size:
            raise ValueError("snapshot_still_open")
        shutil.copyfile(source, staged)
        with closing(sqlite3.connect(db.as_uri() + "?mode=rw", uri=True, timeout=5)) as conn:
            conn.execute("PRAGMA foreign_keys=OFF")
            split = attach_analytics(conn, db, "rw")
            stats = set()
            if split:
                stats = {row[0] for row in conn.execute("""SELECT name FROM analytics.sqlite_master
                    WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name!='cncopy_storage'""")}
            conn.execute("ATTACH DATABASE ? AS incoming", (str(staged),))
            schema, history = control_schema(conn, "main")
            if not history or (schema, history) != control_schema(conn, "incoming"):
                raise ValueError("incompatible_schema")
            if conn.execute("PRAGMA incoming.foreign_key_check").fetchone():
                raise ValueError("foreign_key_check")
            verify_database(staged, paths[UPLOADS])
            tables = [row[1] for row in schema if row[0] == "table"]
            # Restore confirmations after the asset triggers have invalidated the old set.
            tables.sort(key=lambda name: name == "pan_uploads")
            safety = directory / ("cncopy-pre-restore-" + datetime.now().strftime(STAMP) + "-" + uuid4().hex[:8] + ".db")
            # The write lock is held from the safety snapshot until commit. Readers keep the old WAL snapshot.
            with conn:
                conn.execute("BEGIN IMMEDIATE")
                if conn.execute("SELECT 1 FROM download_request_charges WHERE pending>0 LIMIT 1").fetchone():
                    raise ValueError("downloads_active")
                if (schema, history) != control_schema(conn, "main"):
                    raise ValueError("incompatible_schema")
                old = Path(tmp) / "before.db"
                online_backup(db, old)
                with closing(sqlite3.connect(old)) as backup:
                    if backup.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                        raise ValueError("safety_copy_failed")
                old.chmod(0o600)
                old.rename(safety)
                for table in tables:
                    if split and table == "cncopy_storage":
                        continue
                    target = "analytics" if table in stats else "main"
                    name = '"' + table.replace('"', '""') + '"'
                    conn.execute(f"DELETE FROM {target}.{name}")
                    conn.execute(f"INSERT INTO {target}.{name} SELECT * FROM incoming.{name}")
                conn.execute("DELETE FROM main.sqlite_sequence")
                if split:
                    conn.execute("DELETE FROM analytics.sqlite_sequence")
                for name, seq in conn.execute("SELECT name,seq FROM incoming.sqlite_sequence").fetchall():
                    target = "analytics" if name in stats else "main"
                    conn.execute(f"INSERT INTO {target}.sqlite_sequence VALUES (?,?)", (name, seq))
                if split and (conn.execute("PRAGMA analytics.foreign_key_check").fetchone() or
                              conn.execute("PRAGMA analytics.integrity_check").fetchone() != ("ok",)):
                    raise ValueError("analytics_integrity_check")
                # Never re-enable old login sessions or resume transfers from the snapshot.
                reset_runtime(conn)
                # Queue writers check this generation inside their control DB transaction.
                epoch = conn.execute("PRAGMA main.user_version").fetchone()[0] + 1
                conn.execute(f"PRAGMA main.user_version={epoch}")
                conn.execute("""INSERT INTO audit_logs(actor,action,entity_type,"after",ip_hash,created_at)
                                VALUES('admin','backup.restore','system',?,?,?)""",
                             (json.dumps({"name": source.name, "safety": safety.name, "generation": epoch}),
                              ip_hash, int(time.time())))
                if conn.execute("PRAGMA main.foreign_key_check").fetchone():
                    raise ValueError("foreign_key_check")
                verify_fts(conn)
                if conn.execute("PRAGMA main.integrity_check").fetchone() != ("ok",):
                    raise ValueError("integrity_check")
            return safety.name


if __name__ == "__main__":
    try:
        configure_installation()
        if sys.argv[1:] == ["backup"]:
            backup(targets())
        elif len(sys.argv) == 3 and sys.argv[1] == "scheduled":
            backup(targets(), int(sys.argv[2]))
        elif len(sys.argv) == 3 and sys.argv[1] == "verify":
            drill(Path(sys.argv[2]).resolve())
        elif len(sys.argv) == 3 and sys.argv[1] == "restore-control":
            print(restore_control(targets(), Path(sys.argv[2]), os.getenv("RESTORE_IP_HASH")))
        elif len(sys.argv) == 3 and sys.argv[1] == "restore" and sys.argv[2]:
            restore(targets(), Path(sys.argv[2]).resolve())
        else:
            sys.exit("Usage: backup.sh | restore.sh SNAPSHOT")
    except (OSError, sqlite3.Error, ValueError, KeyError, tarfile.TarError, subprocess.CalledProcessError) as error:
        sys.exit(f"Snapshot failed: {error}")
