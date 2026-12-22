"""One isolated sample. Never open/close the WAL index in the app's SQLite process."""
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import struct
import sys
import time
from contextlib import closing


def wal_counter(db):
    # SQLite WAL-index v3007000 has two identical, native-endian 48-byte headers.
    # Skip torn/unknown snapshots, and bound retries during heavy writes.
    fd = os.open(str(db) + "-shm", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            return None
        for _ in range(3):
            h = os.pread(fd, 96, 0)
            if len(h) != 96 or h[:48] != h[48:] or not h[12]:
                continue
            version, _, changes = struct.unpack_from("=III", h)
            if version != 3007000:
                return None
            a = b = 0
            for x, y in struct.iter_unpack("=II", h[:40]):
                a = (a + x + b) & 0xffffffff
                b = (b + y + a) & 0xffffffff
            if (a, b) == struct.unpack_from("=II", h, 40):
                return dict(id=f"{info.st_dev}:{info.st_ino}", changes=changes)
        return None
    finally:
        os.close(fd)


def probe(db):
    # No table writes, no checkpoint. Always release the reservation immediately.
    with closing(sqlite3.connect(db.as_uri() + "?mode=rw", uri=True,
                                 timeout=0.05, isolation_level=None)) as conn:
        if conn.execute("PRAGMA journal_mode").fetchone()[0] != "wal":
            return None
        start = time.monotonic_ns()
        try:
            conn.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as err:
            if "locked" in str(err) or "busy" in str(err):
                return dict(busy=True, ms=None)
            raise
        elapsed = time.monotonic_ns() - start
        conn.rollback()
        return dict(busy=False, ms=round(elapsed / 1e6, 3))


def queues(db):
    prefix = db.name + "."
    for file in sorted(db.parent.iterdir()):
        name = file.name[len(prefix):]
        if not file.name.startswith(prefix) or not re.fullmatch(
                r"(web-(ad|download)|gateway-[a-f0-9]{16})\.db", name):
            continue
        if file.is_symlink() or not file.is_file():
            continue
        try:
            with closing(sqlite3.connect(file.as_uri() + "?mode=ro", uri=True, timeout=0.02)) as q:
                n, oldest, dead = q.execute("""
                    SELECT n,(SELECT nullif(queued_at,0) FROM pending ORDER BY rowid LIMIT 1),
                           (SELECT count(*) FROM dead) FROM stats WHERE id=1
                """).fetchone()
                yield dict(name=name, pending=n, firstAt=oldest, isolated=dead)
        except (sqlite3.Error, TypeError):
            yield dict(name=name, pending=None, firstAt=None, isolated=None)


def web_totals(db):
    try:
        fd = os.open(str(db) + ".web-metrics.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                return None
            data = json.loads(f.read(1024))
            keys = ("at", "queries", "slow", "locks", "threshold")
            if all(type(data[k]) in (int, float) and 0 <= data[k] < 2**53 for k in keys):
                return {k: data[k] for k in keys}
    except (OSError, ValueError, TypeError, KeyError):
        pass
    return None


def sample(db):
    try:
        counter = wal_counter(db)
    except OSError:
        counter = None
    at = time.time_ns() // 1000000
    try:
        lock = probe(db)
    except sqlite3.Error:
        lock = None
    try:
        wal = Path(str(db) + "-wal").stat().st_size
    except OSError:
        wal = 0
    return dict(at=at, counter=counter, lock=lock, size=db.stat().st_size, wal=wal,
                queues=list(queues(db)), web=web_totals(db))


if __name__ == "__main__":
    print(json.dumps(sample(Path(sys.argv[1]).absolute())))
