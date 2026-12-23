"""Admin bootstrap. Lives outside the switchable release so older targets are checked too."""
import fcntl
import hashlib
import json
import os
import re
from pathlib import Path
import sqlite3
import sys
import time
import urllib.request
from contextlib import closing
from datetime import datetime, timezone
from uuid import uuid4

# The launcher uses its own trusted backup code even during a release switch.
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE if (HERE / "snapshot.py").is_file() else HERE.parent / "scripts"))
from snapshot import analytics_path, attach_analytics, online_backup, DETACH

ROOT = Path(os.environ.get("APP_RUNTIME_DIR", "/app/runtime"))
STATE = ROOT / "update-state.json"
DB = Path(os.environ.get("DATABASE_URL", "file:/data/cncopy.db").removeprefix("file:"))
BACKUPS = DB.parent / "backups"
def _service_urls(env_key, *defaults):
    override = os.environ.get(env_key, "").strip()
    return (override,) if override else defaults


SERVICES = {
    "admin": _service_urls("UPDATE_ADMIN_HEALTH_URL", "http://127.0.0.1:3457/api/health"),
    "web": _service_urls(
        "UPDATE_WEB_HEALTH_URL",
        "http://web:3456/api/health",
        "http://cncopy-web:3456/api/health",
    ),
}
if os.environ.get("UPDATE_REQUIRE_GATEWAY", "1") != "0":
    SERVICES["gateway"] = _service_urls(
        "UPDATE_GATEWAY_HEALTH_URL",
        "http://gateway:3458/readyz",
        "http://cncopy-gateway:3458/readyz",
    )


def now():
    return datetime.now(timezone.utc).isoformat()


def read(file):
    return json.loads(file.read_text())


def save(file, value):
    temp = file.with_name(file.name + "." + uuid4().hex)
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")
    temp.replace(file)


def digest(file):
    sha = hashlib.sha256()
    with file.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(block)
    return sha.hexdigest()


def release(name):
    folder = ROOT / "releases" / name
    if not name or folder.name != name or folder.resolve().parent != (ROOT / "releases").resolve() or folder.is_symlink():
        raise ValueError("无效的版本目录")
    return folder


def schema(db):
    objects = db.execute("""SELECT type, name, sql FROM sqlite_master
        WHERE name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'
        ORDER BY type, name""").fetchall()
    if any(r[1] == "analytics" for r in db.execute("PRAGMA database_list")):
        objects += db.execute("""SELECT type,name,sql FROM analytics.sqlite_master
            WHERE name NOT LIKE 'sqlite_%' AND name!='cncopy_storage'""").fetchall()
        objects.append(("trigger", "detach_conversion", DETACH))
        objects.sort(key=lambda row: row[:2])
    return objects


def expected_schema(folder):
    migrations = folder / "admin/packages/db/migrations"
    entries = read(migrations / "meta/_journal.json")["entries"]
    if not entries:
        raise ValueError("目标版本缺少迁移记录")
    history = []
    with closing(sqlite3.connect(":memory:")) as db:
        for entry in entries:
            sql = (migrations / (entry["tag"] + ".sql")).read_bytes()
            history.append((entry["when"], hashlib.sha256(sql).hexdigest()))
            db.executescript(sql.decode())
        objects = schema(db)
        # Portable backups and attached tables have no cross-file foreign keys.
        if any(name == "cncopy_storage" for _, name, _ in objects):
            stats = {"system_logs", "service_metrics", "gateway_metrics", "ad_events", "search_visits",
                     "conversion_visits", "download_events", "download_sessions"}
            objects = [(kind, name, re.sub(r",\s*FOREIGN KEY [^,\n]+", "", sql, flags=re.I)
                        if name in stats else sql) for kind, name, sql in objects]
        return history, objects


def readonly(file):
    # Finalized SQLite backups are self-contained. Never read a sidecar WAL outside the digest.
    query = "?mode=ro&immutable=1" if file.parent == BACKUPS else "?mode=ro"
    return sqlite3.connect(file.resolve().as_uri() + query, uri=True)


def check(file, expected):
    try:
        with closing(readonly(file)) as db:
            if file == DB and attach_analytics(db, file):
                if (db.execute("PRAGMA analytics.quick_check").fetchone() != ("ok",)
                        or db.execute("PRAGMA analytics.foreign_key_check").fetchone()):
                    return "统计库完整性检查失败"
            db.execute("BEGIN")
            if db.execute("PRAGMA quick_check").fetchone() != ("ok",) or db.execute("PRAGMA foreign_key_check").fetchone():
                return "数据库完整性或外键检查失败"
            history = db.execute("SELECT created_at, hash FROM __drizzle_migrations ORDER BY created_at").fetchall()
            if history != expected[0]:
                return f"迁移记录或 SQL 摘要不匹配（数据库 {len(history)} 条，目标 {len(expected[0])} 条）"
            if schema(db) != expected[1]:
                return "实际表、索引或视图定义与目标版本不一致"
    except (sqlite3.Error, ValueError):
        return "数据库无法打开或缺少迁移记录"
    return ""


def snapshot_file(name):
    file = BACKUPS / name
    if (name != file.name or not name.startswith("pre-update-v") or not name.endswith(".db")
            or file.is_symlink() or not file.is_file() or BACKUPS.is_symlink()):
        raise ValueError("升级前快照不存在或路径无效")
    return file


def preview(folder):
    expected = expected_schema(folder)
    reason = check(DB, expected)
    result = dict(compatible=not reason, reason=reason, snapshot=None, snapshotError="该版本没有关联的升级前快照")
    ref = folder / "rollback.json"
    if ref.exists():
        try:
            info = read(ref)
            file = snapshot_file(info["name"])
            if digest(file) != info["sha256"]:
                raise ValueError("快照摘要不一致")
            error = check(file, expected)
            if error:
                raise ValueError(error)
            result.update(snapshot=info, snapshotError="")
        except (ValueError, OSError, KeyError) as exc:
            result["snapshotError"] = str(exc)
    return result


def remember_snapshot(task, previous):
    # Associate only the outgoing physical release with its own pre-migration backup.
    if task.get("backupPath") and read(previous / "meta.json")["version"] == task["fromVersion"]:
        file = snapshot_file(Path(task["backupPath"]).name)
        if str(file) != task["backupPath"]:
            raise ValueError("升级快照目录不匹配")
        save(previous / "rollback.json", dict(name=file.name, sha256=digest(file),
             createdAt=datetime.fromtimestamp(file.stat().st_mtime, timezone.utc).isoformat()))


def restore(state, target):
    task = state["task"]
    info = preview(target)["snapshot"]
    if not info or info != task["restoreSnapshot"]:
        raise ValueError("所选快照已变更或与目标版本不兼容")
    source = snapshot_file(info["name"])
    # SQLite backup writes in one transaction, preserving the DB inode and WAL protocol.
    safety = BACKUPS / ("pre-restore-" + task["id"] + ".db")
    if not task.get("safetyBackup"):
        temp = safety.with_suffix(".tmp")
        online_backup(DB, temp)
        with closing(sqlite3.connect(temp)) as dest:
            if dest.execute("PRAGMA quick_check").fetchone() != ("ok",):
                raise ValueError("恢复前保护快照校验失败")
        temp.replace(safety)
        task["safetyBackup"] = str(safety)
        save(STATE, state)
    if not safety.is_file():
        raise ValueError("缺少恢复前保护快照")
    with closing(readonly(source)) as src, closing(sqlite3.connect(DB)) as dest:
        src.backup(dest)
    # Writers are stopped. The restored portable database will split on next boot.
    aux = analytics_path(DB)
    for suffix in ("", "-wal", "-shm", "-journal"):
        file = Path(str(aux) + suffix)
        if file.exists():
            file.rename(BACKUPS / (safety.name + ".analytics" + suffix))
    task["restoredAt"] = now()
    save(STATE, state)


def fail(state, message):
    state["task"].update(status="failed", error=message, message=message, finishedAt=now())
    state.pop("pendingVersion", None)
    save(STATE, state)


def revert(state, message):
    previous = (ROOT / "previous").resolve(strict=True)
    if check(DB, expected_schema(previous)):
        fail(state, message + "。上个版本与当前库不兼容，已阻止自动切换，请人工恢复")
        return
    temp = ROOT / ("revert-" + uuid4().hex)
    temp.symlink_to(previous.relative_to(ROOT))
    temp.replace(ROOT / "current")
    state.update(autoRolledBackFrom=state["currentVersion"], currentVersion=read(previous / "meta.json")["version"],
                 generation=state["generation"] + 1, crashCount=0)
    state.pop("previousVersion", None)
    fail(state, message + "，已切回上个版本")


def prepare():
    state = read(STATE)
    task = state.get("task") or {}
    if task.get("status") != "restarting":
        return
    target = (ROOT / "current").resolve(strict=True)
    if task["action"] == "apply":
        try:
            remember_snapshot(task, (ROOT / "previous").resolve(strict=True))
        except (ValueError, OSError, KeyError) as exc:
            print("无法关联升级快照", exc, flush=True)
        return
    if task.get("restoredAt"):
        return
    try:
        if task.get("restoreSnapshot"):
            # All old service processes hold shared locks until exit. New ones wait at the boot gate.
            with (DB.parent / ".cncopy-runtime.lock").open("a") as lock:
                deadline = time.monotonic() + 60
                while True:
                    try:
                        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        break
                    except BlockingIOError:
                        if time.monotonic() >= deadline:
                            raise ValueError("等待旧服务停止超时")
                        time.sleep(0.25)
                restore(state, target)
        else:
            reason = check(DB, expected_schema(target))
            if reason:
                raise ValueError(reason)
    except (ValueError, OSError, KeyError, sqlite3.Error) as exc:
        revert(state, "回滚检查失败：" + str(exc))
        sys.exit(1)


def probe(service, url, identity):
    receipt = DB.parent / (".cncopy-boot-" + service)
    urls = (url,) if isinstance(url, str) else tuple(url)
    try:
        if receipt.read_text().strip() != identity:
            return "版本或启动代次不匹配"
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        last_result = "服务未就绪"
        for target in urls:
            try:
                with opener.open(target, timeout=3) as response:
                    data = json.load(response)
                    if response.url != target or response.status != 200 or data.get("status") != "ok":
                        last_result = "健康检查未通过"
                        continue
                    if service != "gateway" and data.get("db") != "up":
                        last_result = "数据库不可用"
                        continue
                if receipt.read_text().strip() != identity:
                    return "服务已切换"
                return "ok"
            except (OSError, ValueError, AttributeError):
                last_result = "服务未就绪"
        return last_result
    except (OSError, ValueError, AttributeError):
        return "服务未就绪"


def confirm(generation):
    state = read(STATE)
    if state["generation"] != generation or (state.get("task") or {}).get("status") != "restarting":
        return
    task_id = state["task"]["id"]
    folder = (ROOT / "current").resolve(strict=True)
    meta = folder / "meta.json"
    version = read(meta)["version"]
    identity = f"{generation} {folder.name} {digest(meta)}"
    consecutive = 0
    deadline = time.monotonic() + 120
    time.sleep(35)
    while True:
        checks = {name: probe(name, url, identity) for name, url in SERVICES.items()}
        state = read(STATE)
        task = state.get("task") or {}
        if (state["generation"] != generation or task.get("id") != task_id or task.get("status") != "restarting"
                or (ROOT / "current").resolve() != folder):
            return
        task["checks"] = checks
        if not version == state["currentVersion"] == task["targetVersion"]:
            fail(state, "启动版本与目标版本不一致")
            return
        consecutive = consecutive + 1 if all(value == "ok" for value in checks.values()) else 0
        if consecutive >= 2:
            task.update(status="completed", progress=100, message=f"{' / '.join(checks)} 健康检查通过，均运行 v{version}", finishedAt=now())
            state.pop("pendingVersion", None)
            state.update(crashCount=0, lastBootAt=now())
            save(STATE, state)
            return
        errors = [f"{name} {value}" for name, value in checks.items() if value != "ok"]
        if time.monotonic() >= deadline:
            fail(state, "联合验收超时，未确认成功。" + "、".join(errors))
            return
        task.update(progress=98, message="正在核对服务版本与健康状态 " + "、".join(errors))
        save(STATE, state)
        time.sleep(3)


def crash(generation):
    state = read(STATE)
    if state["generation"] != generation or not state.get("pendingVersion"):
        return
    state["crashCount"] = state.get("crashCount", 0) + 1
    if state["crashCount"] >= 3:
        revert(state, "新版本启动连续失败")
    else:
        save(STATE, state)


if __name__ == "__main__":
    command = sys.argv[1]
    if command == "preview":
        print(json.dumps(preview(release(sys.argv[2])), ensure_ascii=False))
    elif command == "prepare":
        prepare()
    elif command == "confirm":
        confirm(int(sys.argv[2]))
    elif command == "crash":
        crash(int(sys.argv[2]))
    else:
        sys.exit(2)
