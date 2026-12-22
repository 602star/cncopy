#!/usr/bin/env python3
"""Move a running stock Linux Compose installation to bind mounts. Dry-run by default."""
import argparse
import fcntl
from contextlib import closing
from datetime import datetime
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tempfile


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def output(*cmd):
    return subprocess.check_output(cmd, text=True).strip()


def run(*cmd):
    subprocess.run(cmd, check=True)


def backup(source, dest):
    with closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True)) as src:
        with closing(sqlite3.connect(dest)) as db:
            src.backup(db, pages=1024)
            require(db.execute('pragma integrity_check').fetchall() == [('ok',)], f'Invalid SQLite: {source.name}')


def mounted(container, dest, kind):
    mount = next(m for m in container['Mounts'] if m['Destination'] == dest)
    source = Path(mount['Source'])
    require(mount['Type'] == kind and source.is_dir() and not source.is_symlink(),
            f'Expected local {kind} for {dest}')
    return source


def check_runtime(folder):
    state = json.loads((folder / 'update-state.json').read_text())
    require(not (folder / 'update.lock').exists() and
            (state.get('task') or {}).get('status') in (None, 'completed', 'failed'), 'Update in progress')
    current = (folder / 'current').resolve(strict=True)
    require(current.parent == folder / 'releases', 'Expected relative release link')
    require(json.loads((current / 'meta.json').read_text())['version'] == state['currentVersion'],
            'Runtime version mismatch')
    for name in ['admin/apps/admin/server.js', 'web/apps/web/server.js', 'gateway/gateway']:
        require((current / name).is_file(), 'Incomplete runtime')
    return current.name


def candidate(template, old):
    # Preserve the documented v0.0.1 launcher overlay and LAN Admin host.
    text = template.read_text()
    for service in ['admin', 'web', 'gateway']:
        start = text.index('  ' + service + ':\n')
        existing = old.split('  ' + service + ':\n', 1)[1].split('    ports:', 1)[0]
        extra = [line for line in existing.splitlines() if line.startswith('      - ./runtime-v2/')]
        if extra:
            idx = text.index('    volumes:\n', start) + len('    volumes:\n')
            text = text[:idx] + '\n'.join(extra) + '\n' + text[idx:]
        host = next((line for line in existing.splitlines() if line.startswith('      ADMIN_HOST:')), None)
        if host:
            idx = text.index('    environment:\n', start) + len('    environment:\n')
            text = text[:idx] + host + '\n' + text[idx:]
    return text


def migrate(root, template, apply):
    os.chdir(root)
    old, new = root / 'compose.prod.yml', root / 'compose.yml'
    data = root / 'data'
    env = root / '.env'
    for name in ('content','secrets'):
        require(not (root/name).is_symlink(), 'Unexpected symlink: ' + name)
    require(old.is_file() and not old.is_symlink() and (data / 'cncopy.db').is_file(), 'Expected legacy installation')
    for path in [new, *(root / d for d in ['database', 'backups', 'runtime', 'cache', 'uploads', 'logs'])]:
        require(not path.exists() and not path.is_symlink(), f'Refusing to overwrite {path}')
    require(not data.is_symlink() and env.is_file() and not env.is_symlink(), 'Unexpected symlink')
    base = ['docker', 'compose', '-f', old.name, '--profile', 'download']
    ids = output(*base, 'ps', '-q').splitlines()
    require(ids, 'Start the old installation before migrating')
    running = {c['Config']['Labels']['com.docker.compose.service']: c
               for c in json.loads(output('docker', 'inspect', *ids))}
    gateway = 'gateway' in running
    require(set(running) in ({'web','admin'}, {'web','admin','gateway'}), 'Unexpected service set')
    runtime = mounted(running['admin'], '/app/runtime', 'volume')
    cache = mounted(running['gateway'], '/var/cache/release-gateway', 'volume') if gateway else None
    for svc, container in running.items():
        require(mounted(container, '/data', 'bind') == data and
                mounted(container, '/app/runtime', 'volume') == runtime, f'Unexpected mounts on {svc}')
        require(container['State']['Health']['Status'] == 'healthy', f'{svc} is not healthy')
        require(output('docker','image','inspect','-f','{{.Id}}',container['Config']['Image']) == container['Image'],
                f'Local {svc} image changed, do not combine storage and image upgrades')
    current = check_runtime(runtime)
    old_env = env.read_text()
    profiles = 'COMPOSE_PROFILES=download\n' if gateway else ''
    next_env = re.sub(r'^(UPDATE_REQUIRE_GATEWAY|COMPOSE_PROFILES)=.*\n?', '', old_env, flags=re.M)
    next_env = next_env.rstrip('\n') + f'\nUPDATE_REQUIRE_GATEWAY={int(gateway)}\n' + profiles
    config = candidate(template, old.read_text())
    with tempfile.NamedTemporaryFile(mode='w', dir=root) as temp:
        temp.write(config)
        temp.flush()
        before = json.loads(output(*base, 'config', '--format', 'json'))
        after = json.loads(output('docker','compose','-f',temp.name,'--profile','download','config','--format','json'))
        for svc, a in before['services'].items():
            b = after['services'][svc]
            if svc == 'admin':
                deps = b.get('depends_on', {})
                deps.pop('storage-init', None)
                if not deps:
                    b.pop('depends_on', None)
            for key in set(a) | set(b):
                if key not in ('volumes','tmpfs','environment'):
                    require(a.get(key) == b.get(key), f'Keep custom {svc}.{key} in the new template first')
            for key, value in a['environment'].items():
                if key not in ('SESSION_SECRET','ADMIN_USERNAME','ADMIN_PASSWORD','REDEEM_CODE_PEPPER',
                               'AUDIT_ARCHIVE_DIR','FULL_BACKUP_DIR','CONTENT_SITES_DIR'):
                    require(b['environment'].get(key) == value, f'Unexpected {svc} environment change: {key}')
            for mount in a['volumes']:
                if mount['target'] not in ('/data','/app/runtime','/var/cache/release-gateway'):
                    mount = dict(mount)
                    for name in ('content', 'secrets'):
                        prefix = str(root/name)
                        if mount.get('source') == prefix or mount.get('source', '').startswith(prefix + '/'):
                            mount['source'] = str(root/'data'/name) + mount['source'][len(prefix):]
                    require(mount in b['volumes'], f'Keep custom {svc} mounts in the new template first')
            if svc in running:
                require(b['image'] == running[svc]['Config']['Image'], f'Image changed for {svc}')
    sources = [data, runtime] + ([cache] if cache else [])
    needed = sum(int(output('du','-sb',p).split()[0]) for p in sources)
    require(shutil.disk_usage(root).free > needed * 1.2 + 64*1024**2, 'Insufficient space for staged copy')
    print(f"Checked {root}, {sorted(running)}, {current}, copy {needed/1024**2:.1f} MiB", flush=True)
    if not apply:
        print('Dry run passed. Use --apply to stop writers and migrate.')
        return

    stage = Path(tempfile.mkdtemp(dir=root, prefix='.layout-'))
    legacy = stage / 'backups' / ('legacy-' + datetime.now().strftime('%Y%m%d-%H%M%S'))
    services = list(running)
    moved = []
    switched = False
    try:
        run(*base, 'stop', *services)
        require(not output(*base, 'ps', '-q'), 'Writers are still running')
        require(check_runtime(runtime) == current, 'Release changed during migration')
        database = stage / 'database'
        database.mkdir()
        for item in data.iterdir():
            require(not item.is_symlink(), f'Unexpected symlink {item.name}')
            if item.name in ('uploads','backups','full-backups','audit-archive'):
                continue
            # Temporary Web counters are regenerated on startup.
            if re.fullmatch(r'cncopy\.db\.web-metrics\.json(?:\.[a-f0-9-]{36})?', item.name):
                continue
            if item.name.endswith(('-wal','-shm','-journal')):
                continue
            if item.name in ('cncopy.db', 'analytics.db') or re.fullmatch(r'cncopy\.db\.(web-ad|web-download|gateway-[a-f0-9]{16})\.db',item.name):
                backup(item, database / item.name)
            elif item.name.endswith('.mmdb') or item.name.startswith('.cncopy-'):
                shutil.copy2(item, database)
            else:
                raise RuntimeError(f'Unclassified file in data/: {item.name}. Move it to a private location first.')
        for source, dest in [(data/'uploads','uploads'), (data/'backups','backups'),
                             (data/'full-backups','backups/full'), (data/'audit-archive','logs'),
                             (runtime,'runtime'), (cache,'cache')]:
            target = stage / dest
            if source and source.exists():
                shutil.copytree(source, target, symlinks=True)
            else:
                target.mkdir(exist_ok=True)
            target.chmod(0o700)
        require(check_runtime(stage/'runtime') == current, 'Incorrect runtime copy')
        legacy.mkdir()
        shutil.copy2(old, legacy / old.name)
        shutil.copy2(env, legacy / env.name)
        (stage/'data').mkdir()
        for name in ['database','runtime','uploads','logs']:
            (stage/name).rename(stage/'data'/name)
        for name in ['cache','backups']:
            (stage/name).rename(root/name)
            moved.append(name)
        legacy = root / 'backups' / legacy.name
        data.rename(legacy / 'data')
        (stage/'data').rename(data)
        moved.append('data')
        for name in ('content','secrets'):
            if (root/name).is_dir():
                (root/name).rename(data/name)
                moved.append('data/'+name)
        (stage / 'new-env').write_text(next_env)
        (stage / 'new-env').replace(env)
        new.write_text(config)
        (stage / 'alias').symlink_to('compose.yml')
        (stage / 'alias').replace(old)
        switched = True
        run(*base, 'up','-d','--pull','never','--wait','--wait-timeout','180', *services)
        require(check_runtime(root/'data/runtime') == current, 'Version changed unexpectedly')
    except BaseException:
        if switched:
            run(*base, 'stop', *services)
        if 'backups' in moved:
            (legacy / env.name).replace(env)
            (legacy / old.name).replace(old)
            new.unlink(missing_ok=True)
        for name in reversed(moved):
            if name.startswith('data/'):
                (root/name).rename(root/Path(name).name)
            else:
                (root/name).rename(stage/name)
        if (stage/'backups'/legacy.name/'data').exists():
            (stage/'backups'/legacy.name/'data').rename(data)
        print(f'Restoring original deployment. Partial copy retained at {stage}', flush=True)
        run(*base, 'up','-d','--pull','never','--wait','--wait-timeout','180', *services)
        raise
    stage.rmdir()
    for name in ('snapshot.py', 'check-mounts.sh', 'sqlite-capacity.py'):
        script = Path(__file__).resolve().parent / name
        if script.is_file() and not (root/'data/tools').is_symlink():
            (root/'data/tools').mkdir(exist_ok=True)
            target = root/'data/tools'/name
            if not target.exists() and not target.is_symlink():
                shutil.copyfile(script, target)
                target.chmod(0o700)
    print(f'Migration complete. Old data/config: {legacy}. Original Docker volumes retained.')


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path('/opt/cncopy'))
    here = Path(__file__).resolve().parent
    default = here.parent/'docker-compose/compose.prod.yml'
    parser.add_argument('--template', type=Path, default=default if default.exists() else here/'compose.prod.yml')
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    # Serialize concurrent migration attempts without changing the installation on a dry run.
    fd = os.open(root, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        migrate(root, args.template.resolve(strict=True), args.apply)
    finally:
        os.close(fd)
