"""Validate the update EXE against the source layout shipped by the previous NSIS installer."""
from contextlib import closing
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request


def main(directory, updater):
    root = Path(directory).resolve()
    updater = Path(updater).resolve()
    flags = ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART']
    with tempfile.TemporaryDirectory() as tmp:
        home = Path(tmp)
        rejected = home / 'unrelated'
        result = subprocess.run([str(updater), *flags, f'/DIR={rejected}'], timeout=60)
        assert result.returncode != 0 and not rejected.exists()

        data = home / 'selected-data'
        data.mkdir()
        pointer = root / '.storage-location.json'
        pointer.write_text(json.dumps({'directory': str(data)}), encoding='utf-8')
        with closing(sqlite3.connect(data / 'workspace.sqlite3')) as db, db:
            db.execute('CREATE TABLE records (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL)')
            db.executemany('INSERT INTO records VALUES (?,?,?)', (
                (1, 'client', json.dumps({'name': 'Customer before update'})),
                (2, 'jobstat', json.dumps({'name': 'Archived before update', 'labels': {'Vai trò': ['Video Editor']}})),
                (3, 'job', json.dumps({'name': 'Old job retained', 'receivedAt': '2020-01-01T00:00:00Z', 'status': 'Đã lưu'})),
            ))
            db.execute('CREATE TABLE job_data_preferences (key TEXT PRIMARY KEY, enabled INTEGER NOT NULL)')
            db.execute("INSERT INTO job_data_preferences VALUES ('automatic',0)")
        token_file = data / 'webhook-token'
        token_file.write_text(secrets.token_hex(32), encoding='ascii')
        immutable = [pointer, token_file, root / 'FreelanceDesk.exe', root / '_runtime/python.exe']
        before = [file.read_bytes() for file in immutable]
        assert not (root / 'public/job-trends.js').exists()
        subprocess.run([str(updater), *flags], timeout=120, check=True)
        assert [file.read_bytes() for file in immutable] == before

        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        env = {name: value for name, value in os.environ.items() if not name.startswith('FREELANCE_')}
        env.update(FREELANCE_BIND='127.0.0.1', PORT=str(port))
        with subprocess.Popen([str(root / '_runtime/python.exe'), str(root / 'server.py')], cwd=root, env=env) as app:
            try:
                def get(path):
                    with urllib.request.urlopen(f'http://127.0.0.1:{port}{path}', timeout=3) as response:
                        return response.read()

                for _ in range(100):
                    if app.poll() is not None:
                        raise RuntimeError('The legacy runtime could not start the updated backend')
                    try:
                        assert json.loads(get('/api/auth'))['authenticated']
                        break
                    except OSError:
                        time.sleep(.1)
                else:
                    raise RuntimeError('The updated backend did not become ready')
                assert b'JobTrends' in get('/job-trends.js')
                assert b'ReplyComposer' in get('/reply.js')
                assert b'data-view="invoice"' in get('/')
                assert b'InvoicePdf.save' in get('/invoice.js')
                assert b'jsPDF' in get('/invoice-assets/jspdf.js')
                assert b'autoTable' in get('/invoice-assets/autotable.js')
                assert b'InvoicePdf' in get('/invoice-assets/export.js')
                for weight in ('Regular', 'Bold'):
                    assert get(f'/invoice-assets/NotoSans-{weight}.ttf').startswith(b'\x00\x01\x00\x00')
                assert b'analytics-report-controls' in get('/analytics.js')
                assert {1, 3} <= {record['id'] for record in json.loads(get('/api/records'))}
                archived = next(item for item in json.loads(get('/api/job-trends')) if item['id'] == 2)
                assert archived['labels'] == {'Vai trò': ['Video Editor']}
                assert Path(json.loads(get('/api/settings'))['storagePath']) == data
            finally:
                app.terminate()
    print('PASS: detected the legacy Windows install from its desktop shortcut and updated it, started its existing runtime, and kept the launcher, selected data, token, records and archived trends.')


if __name__ == '__main__':
    main(*sys.argv[1:])
