"""Linux-only integration drill. Run through gateway-drill.sh, never against an installed service."""
import concurrent.futures as futures
import hashlib
import hmac
import http.client
import http.server
import json
import math
import os
from pathlib import Path
import secrets
import shutil
import sqlite3
import ssl
import subprocess
import sys
import threading
import time
from collections import Counter
from contextlib import contextmanager, closing

ROOT = Path(__file__).resolve().parents[2]
WORK = Path.cwd()
DB = WORK / "control.db"
ANALYTICS = WORK / "control.db.analytics.db"
CACHE = WORK / "cache"
UPLOAD = WORK / "uploads"
SITES = WORK / "sites"
HOST = "dl.drill.test"
SECRET = secrets.token_hex(32)
MIB = 1 << 20
SIZE = 8 * MIB
CALLS = Counter()
MODE = {}
STARTED = threading.Event()
GATE = threading.Event()
DIGESTS = {}


def env(**kwargs):
    return dict(PATH=os.environ["PATH"], HOME=os.environ["HOME"], DATABASE_URL=str(DB),
                TICKET_SIGNING_SECRET=SECRET, UPLOAD_ROOT=str(UPLOAD), CONTENT_SITES_DIR=str(SITES),
                BACKUP_DIR=str(WORK / "backups"), **kwargs)


def seed():
    subprocess.run(["node", ROOT / "scripts/run-migrate.mjs"], env=env(), check=True)
    (UPLOAD / "1").mkdir(parents=True)
    shutil.copytree(ROOT / "content/sites/demo-project", SITES / "demo-project")
    base = os.urandom(SIZE - 1)
    with closing(sqlite3.connect(DB)) as db:
        db.execute("pragma foreign_keys=on")
        db.executescript("""
            pragma journal_mode=wal;
            begin;
            with recursive n(i) as (values(1) union all select i+1 from n where i<500)
            insert into projects(id,key,name,created_at,updated_at)
                select i,'app-'||i,'Demo '||i,1,1 from n;
            insert into sites(id,project_id,domain,status,theme_json,seo_json,analytics_json,created_at,updated_at)
                select id,id,'app'||id||'.test','ACTIVE','{}','{}','{}',1,1 from projects;
            insert into site_hosts(site_id,hostname,host_type,is_canonical,created_at)
                select id,domain,'PRIMARY',1,1 from sites;
            insert into site_hosts(site_id,hostname,host_type,created_at) values(1,'dl.drill.test','DOWNLOAD',1);
            with recursive v(i) as (values(1) union all select i+1 from v where i<100)
            insert into releases(id,project_id,tag,name,published_at,created_at,updated_at)
                select (v.i-1)*500+p.id,p.id,'v'||v.i,'drillversion'||v.i,v.i,1,1
                from v cross join projects p;
            insert into release_assets(release_id,project_id,name,size,browser_download_url,created_at,updated_at)
                select r.id,r.project_id,'fixture-'||j.value||'.zip',1024,'https://example.test/file',1,1
                from releases r,json_each('[1,2,3,4]') j;
        """)
        content = (SITES / "demo-project/site-content.json").read_text()
        db.execute("insert into site_contents(site_id,content_json,updated_at) values(1,?,1)", (content,))
        for i in range(1, 34):
            data = bytes([i]) + base
            digest = DIGESTS[i] = hashlib.sha256(data).hexdigest()
            url = f"https://192.0.2.1:9443/{i}"
            if i == 1:
                url = "local://1/upload.zip"
                (UPLOAD / "1/upload.zip").write_bytes(data)
            else:
                Path(str(i)).write_bytes(data)
            asset = db.execute("""insert into release_assets(release_id,project_id,name,size,digest,
                browser_download_url,created_at,updated_at) values(1,1,?,?,?, ?,1,1)""",
                               (f"demo-{i}.zip", SIZE, "sha256:" + digest, url)).lastrowid
            token = hmac.new(SECRET.encode(), str(i).encode(), "sha256").hexdigest()
            db.execute("""insert into download_tickets(id,token_hash,site_id,asset_id,expires_at,
                max_requests,status,created_at) values(?,?,1,?,unixepoch()+3600,1000,'ACTIVE',unixepoch())""",
                       (i, token, asset))
        db.commit()


class Origin(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        i = int(self.path[1:])
        CALLS[i] += 1
        mode = MODE.get(i)
        if isinstance(mode, int):
            self.send_error(mode)
            return
        first = int(self.headers.get("Range", "bytes=0-")[6:].split("-")[0])
        if mode == "slow":
            time.sleep(.3)
        self.send_response(206 if first else 200)
        if first:
            self.send_header("Content-Range", f"bytes {first}-{SIZE-1}/{SIZE}")
        self.send_header("Content-Length", str(SIZE-first))
        self.end_headers()
        try:
            with Path(str(i)).open("rb") as file:
                file.seek(first)
                self.wfile.write(file.read(128*1024))
                if mode == "hold":
                    STARTED.set()
                    GATE.wait(10)
                if mode == "stall":
                    time.sleep(2)
                if mode == "cut":
                    return
                if mode == "bad":
                    self.wfile.write(bytes(SIZE - file.tell()))
                else:
                    shutil.copyfileobj(file, self.wfile, 128*1024)
        except OSError:
            pass


def manage(path, method="GET", port=18081):
    with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=3)) as c:
        c.request(method, path, headers={"X-Internal-Token": SECRET})
        r = c.getresponse()
        r.read()
        return r.status


@contextmanager
def gateway(port=18080, limit=0, strict=False):
    opts = env(GATEWAY_DATABASE_URL=str(DB), CACHE_ROOT=str(CACHE if port==18080 else CACHE / "backup"),
               NODE_ID=f"test-{port}", GATEWAY_RETRY_PROXY_CIDRS="127.0.0.1/32", NODE_SELF_REPORT="false",
               GATEWAY_PORT=str(port), GATEWAY_MGMT_PORT=str(port+1), GATEWAY_INTERNAL_TOKEN=SECRET,
               GATEWAY_MAX_CONCURRENT_DOWNLOADS=str(limit), TRUSTED_GITHUB_HOSTS="192.0.2.1",
               SSL_CERT_FILE=str(WORK / "cert.pem"), GATEWAY_ORIGIN_IDLE_TIMEOUT="1s",
               GATEWAY_STRICT_INTEGRITY=str(strict).lower())
    with open("gateway.log", "ab") as log:
        p = subprocess.Popen([sys.argv[1]], env=opts, stdout=log, stderr=log)
        try:
            for _ in range(100):
                if p.poll() is not None:
                    raise RuntimeError("gateway startup failed")
                try:
                    if manage("/readyz",port=port+1) == 200:
                        break
                except OSError:
                    pass
                time.sleep(.1)
            else:
                raise RuntimeError("gateway not ready")
            yield p
        finally:
            if p.poll() is None:
                p.terminate()
                p.wait(timeout=20)


def download(i, offset=0, version=False, port=18080):
    headers = {"Host": HOST}
    if offset:
        headers["Range"] = f"bytes={offset}-"
        if version:
            headers["If-Range"] = '"' + DIGESTS[i] + '"'
    started = time.monotonic()
    sha = hashlib.sha256()
    if offset:
        with Path(str(i)).open("rb") as file:
            sha.update(file.read(offset))
    with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=30)) as c:
        c.request("GET", "/d/" + str(i), headers=headers)
        r = c.getresponse()
        if r.status >= 400:
            return r.status, r.read()[:120].decode(), 0, 0
        assert r.status == (206 if offset else 200)
        if offset:
            assert r.getheader("Content-Range") == f"bytes {offset}-{SIZE-1}/{SIZE}"
        size = 0
        while data := r.read(128*1024):
            sha.update(data)
            size += len(data)
        assert size == SIZE-offset and sha.hexdigest() == DIGESTS[i], (i, size, r.status)
        return r.status, r.getheader("X-Cache"), size, time.monotonic()-started


def wave(label, ids, offset=0, version=False, port=18080):
    n = len(ids)
    barrier = threading.Barrier(n+1, timeout=20)
    def get(i):
        barrier.wait()
        return download(i, offset, version, port)
    before = sum(CALLS.values())
    with futures.ThreadPoolExecutor(n) as pool:
        jobs = [pool.submit(get, i) for i in ids]
        started = time.monotonic()
        barrier.wait()
        rows = [job.result() for job in jobs]
    elapsed = time.monotonic()-started
    times = sorted(round(row[3]*1000) for row in rows)
    print(label, n, dict(Counter(x[1] for x in rows)), "origin", sum(CALLS.values())-before,
          "MiB/s", round(sum(row[2] for row in rows)/MIB/elapsed, 1),
          "p50/p95/max ms", times[(n-1)//2], times[math.ceil(.95*n)-1], times[-1])
    assert all(row[0] in (200,206) for row in rows)


def load():
    MODE[2] = "slow"
    with gateway():
        wave("same-cold", [2]*32)
        assert CALLS[2] == 1
        for n in (8, 32, 64):
            wave("hot", [2]*n)
        wave("uploads", [1]*32)
        wave("unique-cold", range(3,19))
        wave("hot-range", [2]*32, SIZE//2)
        wave("cold-range", [19]*16, SIZE//2)
        wave("verified-resume", [20]*16, SIZE//2, True)
        assert CALLS[20] == 1
        MODE[2] = 503
        wave("origin-down-hot", [2]*16)
        assert CALLS[2] == 1
    with closing(sqlite3.connect(DB)) as db:
        db.execute("ATTACH DATABASE ? AS analytics", (str(ANALYTICS),))
        print("attempts", db.execute("select state,outcome,count(*),min(bytes_sent) from download_attempts group by state,outcome").fetchall(),
              "events", db.execute("select count(*) from download_events").fetchone()[0])
        assert db.execute("select count(*) from download_attempts where outcome='CLIENT_ABORT'").fetchone()[0] == 0
        assert db.execute("select count(*) from download_request_charges where pending>0 and ticket_id not in (21,33)").fetchone()[0] == 0


def sustained(seconds):
    # Distinct tickets exercise the public proxy path, including request IDs and settlements.
    ids = range(1001, 1257)
    with closing(sqlite3.connect(DB)) as db:
        for i in ids:
            DIGESTS[i] = DIGESTS[2]
            token = hmac.new(SECRET.encode(), str(i).encode(), "sha256").hexdigest()
            db.execute("""insert into download_tickets(id,token_hash,site_id,asset_id,expires_at,max_requests,status,created_at)
                          select ?,?,site_id,asset_id,expires_at,1000000,'ACTIVE',unixepoch()
                          from download_tickets where id=2""", (i, token))
        db.commit()
    with gateway(), router():
        for count in (128, 256):
            wave("proxy-hot", ids[:count], port=18090)
        deadline = time.monotonic()+seconds

        def worker(i):
            timings = []
            while time.monotonic() < deadline:
                row = download(i, port=18090)
                assert row[:2] == (200, "HIT"), row
                timings.append(round(1000*row[3]))
            return timings

        start = time.monotonic()
        with futures.ThreadPoolExecutor(32) as pool:
            times = sorted(ms for result in pool.map(worker, ids[:32]) for ms in result)
        elapsed = time.monotonic()-start
        print("proxy sustained 32", round(elapsed,2), "s", len(times), "downloads",
              round(len(times)*SIZE/1024**3, 2), "GiB", round(len(times)*8/elapsed,1), "MiB/s",
              "p50/p95/p99 ms", *(times[math.ceil(len(times)*q)-1] for q in (.5,.95,.99)))
    expected = len(times)+128+256
    counts = [scalar(q) for q in (
        "select sum(1000000-max_requests) from download_tickets where id>=1001",
        "select count(*) from download_attempts where ticket_id>=1001 and state='ended'",
        "select count(*) from download_events where ticket_id>=1001",
        "select count(*) from download_sessions where ticket_id>=1001 and outcome='success'")]
    print("proxy confirmed, ended, events, sessions", counts, "expected", expected)
    assert counts == [expected]*4 and CALLS[2] == 1


def scalar(query, args=()):
    with closing(sqlite3.connect(DB)) as db:
        if "download_sessions" in query or "download_events" in query:
            db.execute("ATTACH DATABASE ? AS analytics", (str(ANALYTICS),))
        return db.execute(query, args).fetchone()[0]


def quota(i):
    return scalar("select max_requests from download_tickets where id=?", (i,))


@contextmanager
def router():
    template = (ROOT / "deploy/nginx/download-routed.conf.template").read_text()
    server = template.replace("<DOWNLOAD_DOMAIN>", HOST).replace("listen 80;", "listen 127.0.0.1:18090;")
    server = server.replace("listen [::]:80;", "").replace("include /etc/nginx/security-headers.conf;", "")
    server = server.replace("$forwarded_proto", "$scheme")
    conf = """daemon off;
pid nginx.pid;
error_log stderr;
events { worker_connections 1024; }
http {
    access_log off;
    client_body_temp_path body;
    proxy_temp_path proxy;
    fastcgi_temp_path fastcgi;
    uwsgi_temp_path uwsgi;
    scgi_temp_path scgi;
    upstream gateway_backend {
        server 127.0.0.1:18080;
        server 127.0.0.1:18082 backup;
    }
""" + server + "\n}\n"
    Path("nginx.conf").write_text(conf)
    with open("gateway.log", "ab") as log:
        proc = subprocess.Popen([os.environ.get("NGINX_BIN", "nginx"), "-e", "stderr",
                                 "-p", str(WORK)+"/", "-c", "nginx.conf"], stderr=log)
        try:
            for _ in range(50):
                try:
                    with closing(http.client.HTTPConnection("127.0.0.1", 18090, timeout=1)) as c:
                        c.request("GET", "/metrics")
                        assert c.getresponse().status == 404
                        break
                except OSError:
                    time.sleep(.05)
            else:
                raise RuntimeError("check nginx executable and logs")
            yield
        finally:
            proc.terminate()
            proc.wait(timeout=5)


def failover():
    # Last remaining request. Kill the primary after reservation but before the first header.
    with closing(sqlite3.connect(DB)) as db:
        db.execute("update download_tickets set max_requests=1 where id=32")
        db.commit()
    STARTED.clear()
    GATE.clear()
    MODE[32] = "hold"
    with gateway(strict=True) as primary, gateway(port=18082), router(), futures.ThreadPoolExecutor(1) as pool:
        job = pool.submit(download, 32, port=18090)
        assert STARTED.wait(5) and quota(32) == 0
        MODE.pop(32)
        primary.kill()
        primary.wait()
        GATE.set()
        assert job.result()[0] == 200 and CALLS[32] == 2
        assert download(32, port=18090)[0] == 403
        assert quota(32) == 0
        assert scalar("select count(*) from download_request_charges where ticket_id=32 and pending=0") == 1
    assert scalar("select count(*) from download_attempts where ticket_id=32 and state='preparing'") == 0
    print("nginx retried on standby; last request settled once")
    # A connection which already sent headers must resume from real received bytes.
    STARTED.clear()
    GATE.clear()
    MODE[33] = "hold"
    with gateway() as primary, gateway(port=18082), router():
        with closing(http.client.HTTPConnection("127.0.0.1", 18090, timeout=8)) as c:
            c.request("GET", "/d/33", headers={"Host": HOST})
            response = c.getresponse()
            assert response.status == 200 and response.getheader("ETag") == '"'+DIGESTS[33]+'"'
            first = response.read(65536)
            assert len(first) == 65536
            MODE.pop(33)
            primary.kill()
            primary.wait()
            GATE.set()
            while chunk := response.read(65536):
                first += chunk
            assert len(first) < SIZE
            with open("33","rb") as source:
                assert first == source.read(len(first))
        assert download(33, len(first), True, 18090)[0] == 206
    print("nginx midstream failure; standby resumed at", len(first), "and SHA-256 matched")


def kill_and_recover():
    MODE[21] = "hold"
    with gateway() as p, futures.ThreadPoolExecutor(1) as pool:
        job = pool.submit(download, 21)
        assert STARTED.wait(5)
        time.sleep(.15)
        p.kill()
        p.wait()
        GATE.set()
        assert isinstance(job.exception(), (AssertionError, OSError, http.client.HTTPException))
    assert quota(21) == 999
    assert scalar("select count(*) from download_request_charges where pending>0") == 2
    MODE.pop(21)
    with gateway():
        assert download(21)[1] == "MISS"
        assert download(21)[1] == "HIT"
    print("SIGKILL interrupted stream; restart rebuilt object; awaiting original 45s lease")


def recover():
    deadline = time.monotonic()+55
    while scalar("select count(*) from download_request_charges where pending>0 and expires_at>unixepoch()"):
        assert time.monotonic() < deadline
        time.sleep(.5)
    subprocess.run(["node", "--import", "tsx", "--input-type=module", "-e", """
        import { createConnection,createDb } from '@cncopy/db';
        import { recoverQuota } from './src/quota-recovery.ts';
        const pool=createConnection(process.env.DATABASE_URL),db=createDb(pool);
        try {
          if(recoverQuota(db)!==2 || recoverQuota(db)!==0) throw new Error('quota recovery');
        } finally {pool.close()}
    """], env=env(), cwd=ROOT / "workers/maintenance", check=True)
    assert quota(21) == 998 and quota(33) == 999
    assert scalar("select count(*) from download_attempts where ticket_id=21 and refunded=1") == 1
    assert scalar("select count(*) from download_attempts where state in ('preparing','transferring')") == 0
    print("both interrupted charges refunded once")


def faults():
    with gateway(strict=True):
        for i, mode, status in [(22, 503, 502), (23, 429, 503), (24, 404, 410),
                                (25, "stall", 502), (26, "cut", 502), (27, "bad", 502)]:
            MODE[i] = mode
            response = download(i)
            assert response[0] == status, response
            assert quota(i) == 1000
            print("fault", mode, status, "origin", CALLS[i], "quota restored")
            MODE.pop(i)
            assert download(i)[1] == "MISS"
            assert quota(i) == 999
    STARTED.clear()
    GATE.clear()
    MODE[28] = "hold"
    with gateway(limit=1), futures.ThreadPoolExecutor(1) as pool:
        job = pool.submit(download, 28)
        assert STARTED.wait(5)
        assert download(29)[0] == 503 and quota(29) == 1000
        assert manage("/readyz") == 200
        assert manage("/internal/drain", "POST") == 200
        assert manage("/readyz") == 503
        assert download(29)[0] == 503 and quota(29) == 1000
        GATE.set()
        assert job.result()[0] == 200
    print("limit and drain rejected new requests; active download complete")
    with (CACHE / "fill").open("wb") as file:
        size = shutil.disk_usage(CACHE)
        os.posix_fallocate(file.fileno(), 0, int(size.total*.82)-size.used)
    try:
        with gateway():
            wave("pressure", [30]*8)
            assert download(30)[1] == "BYPASS"
        with gateway(strict=True):
            assert download(31)[0] == 503 and quota(31) == 1000
    finally:
        (CACHE / "fill").unlink()
    print("pressure bypass, strict refusal and refund passed")


def snapshot(*args, reject=False):
    started = time.monotonic()
    result = subprocess.run(["python3", ROOT / "deploy/scripts/snapshot.py", *args],
                            env=env(RESTORE_OFFLINE="1"), capture_output=True, text=True)
    print("snapshot", args[0], round(time.monotonic()-started, 2), "s", result.returncode)
    assert (result.returncode != 0) == reject, result.stderr


def backup():
    with closing(sqlite3.connect(DB)) as db:
        db.execute("insert into admin_sessions(sid_hash,created_at,last_seen_at,expires_at) values('drill',1,1,unixepoch()+1000)")
        db.commit()
    with gateway(), futures.ThreadPoolExecutor(1) as pool:
        job = pool.submit(wave, "online-backup", [1]*16)
        snapshot("backup")
        job.result()
    source, = (WORK / "backups").glob("20*-*")
    snapshot("verify", source)
    upload = UPLOAD / "1/upload.zip"
    content = SITES / "demo-project/site-content.json"
    original = content.read_bytes()
    manifest = source / "manifest.json"
    raw = manifest.read_bytes()
    data = json.loads(raw)
    data["sha256"]["uploads.tar"] = "0"*64
    manifest.write_text(json.dumps(data))
    snapshot("restore", source, reject=True)
    assert content.read_bytes() == original and not list(WORK.glob("*.pre-restore.*"))
    manifest.write_bytes(raw)
    upload.unlink()
    content.write_text("drill damage")
    with closing(sqlite3.connect(DB)) as db:
        db.execute("delete from site_contents")
        db.commit()
    snapshot("restore", source)
    subprocess.run(["node", ROOT / "scripts/run-migrate.mjs"], env=env(), check=True)
    assert content.read_bytes() == original and scalar("select content_json from site_contents") == original.decode()
    assert scalar("select count(*) from admin_sessions") == 0
    assert scalar("pragma integrity_check") == "ok"
    assert scalar("select count(*) from pragma_foreign_key_check") == 0
    assert scalar("select count(*) from releases_fts where releases_fts match 'drillversion99'") == 500
    assert scalar("select count(*) from release_assets") == 200033
    with gateway(strict=True):
        assert download(1)[0] == 200
    with gateway():
        remaining = quota(1)
        with upload.open("r+b") as file:
            file.truncate(SIZE-1)
        assert download(1)[0] == 502 and quota(1) == remaining
    print("recovered database, FTS, site files, upload and verified download")


def main():
    if not __debug__ or os.environ.get("DRILL_WORK") != str(WORK) or DB.exists():
        raise SystemExit("Use gateway-drill.sh with a new temporary directory")
    seconds = int(os.environ.get("SOAK_SECONDS", "0"))
    if not 0 <= seconds <= 3600:
        raise ValueError("SOAK_SECONDS must be between 0 and 3600")
    seed()
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain("cert.pem", "key.pem")
    http.server.ThreadingHTTPServer.request_queue_size = 128
    with http.server.ThreadingHTTPServer(("192.0.2.1", 9443), Origin) as origin:
        origin.socket = tls.wrap_socket(origin.socket, server_side=True)
        threading.Thread(target=origin.serve_forever, daemon=True).start()
        try:
            failover()
            kill_and_recover()
            faults()
            load()
            if seconds:
                sustained(seconds)
            recover()
            backup()
            print("event retries", Path("gateway.log").read_text().count("event_batch_retry"))
            print("DRILL PASS")
        finally:
            origin.shutdown()


if __name__ == "__main__":
    main()
