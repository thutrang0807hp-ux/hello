"""Exercise the actual bundle (Windows CI) or source entry with --source."""
import json
from datetime import datetime, timezone
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request


def main():
    root = Path(__file__).resolve().parents[1]
    command = ([sys.executable, str(root / 'frozen_entry.py')]
               if sys.argv[1:] == ['--source'] else [str(Path(sys.argv[1]).resolve())])
    updater = Path(sys.argv[3]).resolve() if len(sys.argv) == 4 and sys.argv[2] == '--update' else None
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    token = secrets.token_urlsafe(32)
    base = f'http://127.0.0.1:{port}'

    def request(path, body=None, authenticated=False, extension=False):
        headers = {'Content-Type': 'application/json', 'Origin': base}
        if extension:
            headers['Origin']='chrome-extension://'+'a'*32
        if authenticated:
            headers['X-Desktop-Token'] = token
        req = urllib.request.Request(base + path,
            data=json.dumps(body).encode() if body is not None else None, headers=headers)
        with urllib.request.urlopen(req, timeout=3) as response:
            return response.read()

    with tempfile.TemporaryDirectory() as tmp:
        env = dict(os.environ, FREELANCE_DATA_DIR=tmp, FREELANCE_PASSWORD='',
                   FREELANCE_BIND='127.0.0.1', PORT=str(port),
                   FREELANCE_DESKTOP_CONTROL_TOKEN=token)
        for key in ('FREELANCE_AI_KEY', 'FREELANCE_SLACK_TOKEN', 'FREELANCE_TELEGRAM_TOKEN'):
            env.pop(key, None)
        for iteration in range(2):
            if iteration == 1 and updater:
                subprocess.run([str(updater), '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'],
                               check=True, timeout=120, env=env)
            process = subprocess.Popen(command + ['--server'], cwd=tmp, env=env,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                for _ in range(200):
                    if process.poll() is not None:
                        raise RuntimeError('Backend exited before readiness')
                    try:
                        status = json.loads(request('/api/desktop/status', authenticated=True))
                        if status.get('ok') and status.get('pid') == process.pid:
                            break
                    except OSError:
                        pass
                    time.sleep(.1)
                else:
                    raise RuntimeError('Backend readiness timed out')
                assert b'<html' in request('/').lower()
                assert b'changeView' in request('/app.js')
                assert request('/style.css')
                if not updater or iteration == 1:
                    assert b'JobTrends' in request('/job-trends.js')
                    assert b'ReplyComposer' in request('/reply.js')
                    assert b'data-view="invoice"' in request('/')
                    assert b'InvoicePdf.save' in request('/invoice.js')
                    assert b'jsPDF' in request('/invoice-assets/jspdf.js')
                    assert b'autoTable' in request('/invoice-assets/autotable.js')
                    assert b'InvoicePdf' in request('/invoice-assets/export.js')
                    for weight in ('Regular', 'Bold'):
                        assert request(f'/invoice-assets/NotoSans-{weight}.ttf').startswith(b'\x00\x01\x00\x00')
                else:
                    assert b'analytics-report-controls' not in request('/analytics.js')
                try:
                    request('/api/desktop/stop', {}, authenticated=False)
                except urllib.error.HTTPError as error:
                    assert error.code == 403
                else:
                    raise AssertionError('Unauthenticated stop accepted')
                if iteration == 0:
                    record = json.loads(request('/api/records', {'kind': 'client', 'name': 'Bundle smoke'}))
                    assert record['id']
                    old_date = datetime.fromtimestamp(time.time()-60*86400,timezone.utc).isoformat()
                    old = json.loads(request('/api/records', {'kind':'job','name':'Cleanup fixture','receivedAt':old_date,'status':'Đã lưu'}))
                    protected = json.loads(request('/api/records', {'kind':'job','name':'Keep sent job','receivedAt':old_date,'status':'Đã lưu'}))
                    request('/api/jobs/proposal-sent', {'id':protected['id'],'sent':True})
                    usage = json.loads(request('/api/storage'))
                    assert usage['jobs']['count'] == 2 and usage['databaseBytes'] > 0
                    plan = json.loads(request('/api/storage/preview', {}))
                    assert plan['count'] == 1
                    result = json.loads(request('/api/storage/cleanup', {'confirm':True,'token':plan['token']}))
                    assert result['removed'] == 1 and result['usage']['backupBytes'] > 0
                    assert result['usage']['jobs']['count'] == 1
                    remaining = json.loads(request('/api/records'))
                    assert not any(r['id']==old['id'] for r in remaining)
                    assert any(r['id']==protected['id'] for r in remaining)
                    proposal=json.loads(request('/api/records',{'kind':'proposal','name':'Bridge smoke','workspace':{'version':1,'nodes':[{'id':'job','type':'job','title':'Job','content':'Build dashboard','x':0,'y':0},{'id':'draft','type':'draft','title':'Draft','content':'Original letter','x':100,'y':0}],'edges':[{'from':'job','to':'draft'}]}}))
                    task=json.loads(request('/api/chatgpt/tasks',{'proposalId':proposal['id'],'nodeId':'draft'}))
                    settings=json.loads(request('/api/settings'))
                    bridge='/api/chatgpt-bridge/'+settings['webhookPath'].split('/')[-1]
                    queue=json.loads(request(bridge,extension=True));assert queue['tasks'][0]['id']==task['id']
                    request(bridge,{'id':task['id'],'answer':'Selected letter from fixture'},extension=True)
                    assert json.loads(request('/api/chatgpt/tasks/'+task['id']))['status']=='ready'


                else:
                    assert b'Bundle smoke' in request('/api/records')
                    assert json.loads(request('/api/storage'))['jobs']['count'] == 1
                    assert len(json.loads(request('/api/jobs/history'))) == 1
                    trends = {item['id']: item for item in json.loads(request('/api/job-trends'))}
                    if updater:
                        assert trends[old['id']]['receivedAt'] == old_date
                    else:
                        assert trends[old['id']]['name'] == 'Cleanup fixture' and trends[old['id']]['archivedAt']
                    assert trends[protected['id']]['proposalSent']
                    assert json.loads(request('/api/chatgpt/tasks/'+task['id']))['answer']=='Selected letter from fixture'
                request('/api/desktop/stop', {}, authenticated=True)
                assert process.wait(timeout=15) == 0
            finally:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=10)
        assert (Path(tmp) / 'workspace.sqlite3').is_file()
    print('PASS backend launch, assets, storage counts, manual cleanup, safety backup, protected sent job, history, ChatGPT bridge context/result persistence, private-token stop and restart persistence.')


if __name__ == '__main__':
    main()
