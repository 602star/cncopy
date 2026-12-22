#!/usr/bin/env python3
"""Bounded WAL write-load probe. Copy only table/index DDL into a disposable DB."""
import argparse
import concurrent.futures
import math
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
from contextlib import closing

EVENT = """INSERT INTO download_events(site_id, channel, bytes_sent, ip_hash, created_at, event_id)
           VALUES(1,'github',1024,?,unixepoch(),?)"""
AUDIT = """INSERT INTO audit_logs(actor,action,entity_type,ip_hash,created_at)
           VALUES('bench','test','test',?,unixepoch())"""


def connect(file):
    db = sqlite3.connect(file, isolation_level=None, timeout=5)
    db.execute("PRAGMA synchronous=NORMAL")
    return db


def percentile(values, p):
    return sorted(values)[math.ceil(len(values)*p/100)-1]*1000


def run(file, writers, rate, duration):
    gate = threading.Barrier(writers)
    def writer(number):
        waits, elapsed, lag = [], [], []
        errors = 0
        with closing(connect(file)) as db:
            gate.wait()
            start = time.monotonic()
            for i in range(number, rate * duration, writers):
                due = start + i/rate
                delay = due - time.monotonic()
                if delay > 0:
                    time.sleep(delay)
                begin = time.monotonic()
                if begin - start >= duration:
                    break
                try:
                    db.execute("BEGIN IMMEDIATE")
                    locked = time.monotonic()
                    if i % 10 == 0:
                        db.executemany(EVENT, [('a'*64, f'{rate}-{i}-{j}') for j in range(20)])
                    else:
                        db.execute(AUDIT, ('b'*64,))
                    db.commit()
                except sqlite3.OperationalError as exc:
                    db.rollback()
                    if "locked" not in str(exc):
                        raise
                    errors += 1
                    continue
                end = time.monotonic()
                waits.append(locked - begin)
                elapsed.append(end - begin)
                lag.append(end - due)
        return waits, elapsed, lag, errors
    with concurrent.futures.ThreadPoolExecutor(writers) as pool:
        results = list(pool.map(writer, range(writers)))
    wait, elapsed, lag = [sum((r[i] for r in results), []) for i in range(3)]
    return (len(elapsed)/duration, percentile(wait, 99), percentile(elapsed, 95),
            percentile(elapsed, 99), percentile(lag, 99), sum(r[3] for r in results))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--seconds", type=int, default=8)
    parser.add_argument("--writers", type=int, default=3)
    parser.add_argument("--rates", nargs="+", type=int, default=[100, 500, 1000, 2000, 4000])
    args = parser.parse_args()
    if not (1 <= args.seconds <= 60 and 1 <= args.writers <= 32 and
            all(args.writers <= r <= 10000 for r in args.rates)):
        parser.error("expected 1–60 seconds, 1–32 workers and up to 10000 transactions/s")
    source = args.source.resolve(strict=True)
    with closing(sqlite3.connect(source.as_uri()+"?mode=ro", uri=True)) as db:
        ddl = db.execute("""SELECT sql FROM sqlite_master WHERE tbl_name IN ('audit_logs','download_events')
                          AND type IN ('table','index') AND sql IS NOT NULL ORDER BY type DESC""").fetchall()
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='cncopy_storage'").fetchone() and db.execute("SELECT id FROM cncopy_storage").fetchone():
            aux = source.with_name("analytics.db" if source.name == "cncopy.db" else source.name + ".analytics.db")
            with closing(sqlite3.connect(aux.as_uri()+"?mode=ro", uri=True)) as stats:
                ddl += stats.execute("""SELECT sql FROM sqlite_master WHERE tbl_name='download_events'
                                AND type IN ('table','index') AND sql IS NOT NULL ORDER BY type DESC""").fetchall()
    # Same filesystem as installation, never inside the live database mount.
    with tempfile.TemporaryDirectory(dir=source.parent.parent, prefix=".wal-probe-") as tmp:
        file = Path(tmp)/"probe.db"
        with closing(connect(file)) as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA foreign_keys=OFF")
            for sql, in ddl:
                conn.execute(sql)
            conn.execute("BEGIN")
            conn.executemany(EVENT, [('a'*64, str(i)) for i in range(100000)])
            conn.commit()
            print(f"SQLite {sqlite3.sqlite_version} WAL NORMAL, {args.writers} writers, {args.seconds}s/level")
            print("target_tps actual_tps wait_p99_ms txn_p95_ms txn_p99_ms scheduled_p99_ms busy_errors")
            for rate in args.rates:
                print(rate, *[round(n, 3) for n in run(file, args.writers, rate, args.seconds)], flush=True)
            print("test size (MiB)", round(file.stat().st_size/2**20, 1))


if __name__ == "__main__":
    main()
