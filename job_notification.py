"""Escaped Telegram job notifications with local customer scoring. No AI or translation calls."""
import json
import math
from pathlib import Path
import subprocess
import sys
import re
from datetime import datetime, timedelta, timezone
from html import escape
from urllib.parse import urlsplit


def number(value):
    if value is None or isinstance(value,bool) or not isinstance(value,(int,float,str)) or value=='':
        return None
    try:
        result=float(value.strip() or '0') if isinstance(value,str) else float(value)
        return result if math.isfinite(result) and result>=0 else None
    except ValueError:
        return None


def client_hire_rate(client):
    c = client or {}
    hires, posted = (number(c.get(k)) for k in ('totalHires', 'totalJobsPosted'))
    rate = number(c.get('hireRate'))
    if rate is not None and rate > 100:
        rate = None
    if rate is None and hires is not None and posted is not None and posted > 0 and hires <= posted:
        rate = 100 * hires / posted
    return rate, hires, posted


def customer_stars(job):
    c = job.get('clientInfo') or {}
    rating = number(c.get('rating'))
    rate, hires, _ = client_hire_rate(c)
    components=[]
    if rating is not None and 0<rating<=5:components.append((rating,.45))
    if hires is not None:components.append((5 if hires>=50 else 4 if hires>=20 else 3 if hires>=5 else 2 if hires>=1 else 1,.25))
    if rate is not None:components.append((5 if rate>=80 else 4 if rate>=60 else 3 if rate>=40 else 2 if rate>=20 else 1,.2))
    if isinstance(c.get('paymentVerified'),bool):components.append((5 if c['paymentVerified'] else 1,.1))
    if len(components)<2 or (hires is None and rate is None):return None
    return max(1,min(5,math.floor(sum(v*w for v,w in components)/sum(w for _,w in components)+.5)))


def clip(value,limit):
    # Telegram counts UTF-16 units; preserve complete code points and a visible truncation mark.
    value=value if isinstance(value,str) else str(value) if isinstance(value,(int,float)) else ''
    raw=value.encode('utf-16-le')
    return value if len(raw)<=limit*2 else raw[:max(0,limit-1)*2].decode('utf-16-le',errors='ignore')+'…'


def units(value):
    return len(value.encode('utf-16-le'))//2


def proposal_label(value):
    raw = clip(value, 100).strip().lower()
    if match := re.fullmatch(r'(?:less than|<)\s*(\d+)', raw):
        return f'Dưới {match[1]}'
    if match := re.fullmatch(r'(\d+)\s*(?:to|[-–—])\s*(\d+)', raw):
        if int(match[1]) <= int(match[2]):
            return f'{match[1]}–{match[2]}'
    if match := re.fullmatch(r'(?:more than|>)\s*(\d+)', raw):
        return f'Trên {match[1]}'
    if re.fullmatch(r'\d+\s*\+?', raw):
        return raw.replace(' ', '')
    return 'Chưa có dữ liệu'


def posting_age(value, now):
    if not isinstance(value, str):
        return ''
    try:
        stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if stamp.tzinfo is None or stamp > now:
            return ''
        elapsed = now - stamp
    except (ValueError, OverflowError):
        return ''
    if elapsed.days:
        return f'{elapsed.days} ngày trước'
    hours, remainder = divmod(elapsed.seconds, 3600)
    if hours:
        return f'{hours} giờ trước'
    minutes = remainder // 60
    return f'{minutes} phút trước' if minutes else 'chưa tới 1 phút trước'


def posting_clock(value):
    stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
    local = stamp.astimezone(timezone(timedelta(hours=7)))
    return f' · {local:%H:%M %d/%m/%Y} (giờ Việt Nam)'


def translation_worker():
    app = Path(sys.executable if getattr(sys, 'frozen', False) else __file__).resolve().parent
    root = app / 'offline-translation'
    python = root / 'venv' / 'Scripts' / 'python.exe'
    worker = root / 'translate_job.py'
    if (root / 'enabled').is_file() and python.is_file() and worker.is_file():
        return python, worker
    return None


def offline_translation(title, description):
    worker = translation_worker()
    if worker is None:
        return None
    python, script = worker
    try:
        completed = subprocess.run(
            [str(python), '-I', str(script)],
            input=json.dumps([title, description], ensure_ascii=False).encode('utf-8'),
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60, check=True,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
        )
        result = json.loads(completed.stdout)
        if (isinstance(result, list) and len(result) == 2
                and all(isinstance(item, str) for item in result)
                and result[0].strip() and (not description or result[1].strip())):
            return result
    except (OSError, subprocess.SubprocessError, ValueError):
        return None
    return None


def english_notice(job, *, now=None):
    """Return the English alert and the exact title and description visible in it."""
    stars=customer_stars(job)
    score='★'*stars+'☆'*(5-stars) if stars is not None else 'Chưa đủ dữ liệu chấm sao'
    title=job.get('name') or 'Job Upwork'
    client=job.get('clientInfo') or {}
    value=lambda raw:clip(raw,100).strip() or 'Chưa có dữ liệu'
    original_notes = job.get('notes') or ''
    shown_title = clip(title, 1000)
    heading=score+' · '+shown_title
    facts='Ngân sách: '+value(job.get('budget'))+' · Khách: '+value(client.get('country'))
    rating=number(client.get('rating'))
    if rating is not None and 0<rating<=5:facts+=f'\nSao Upwork: {rating:g}/5'
    rate, hires, posted = client_hire_rate(client)
    spent = number(client.get('totalSpent'))
    spend_parts = []
    if spent is not None:
        avg = f' (~${spent / hires:,.0f}/lần)' if hires and hires > 0 else ''
        spend_parts.append(f'Tổng chi: ${spent:,.0f}{avg}')
    if hires is not None:
        spend_parts.append(f'Đã thuê: {hires:g}')
    if spend_parts:
        facts += '\n' + ' · '.join(spend_parts)
    if rate is not None:
        ratio = f' ({hires:g}/{posted:g} job)' if hires is not None and posted is not None and posted > 0 else ''
        warn = ' ⚠️ Thấp' if rate < 35 else ''
        facts += f'\nTỷ lệ thuê: {round(rate)}%{ratio}{warn}'
    else:
        facts += '\nTỷ lệ thuê: Chưa có dữ liệu (nguồn feed chưa gửi)'
    facts += '\nHồ sơ đã nộp: ' + proposal_label(job.get('proposalsTier'))
    now = now or datetime.now(timezone.utc)
    published = posting_age(job.get('publishedAt'), now)
    if published:
        facts += '\nĐăng ' + published + posting_clock(job['publishedAt'])
    else:
        last_posted = posting_age(job.get('postedAt'), now)
        facts += ('\nĐăng / làm mới ' + last_posted + posting_clock(job['postedAt'])) if last_posted else '\nGiờ đăng: Chưa có dữ liệu'
    notes = original_notes or 'Nguồn chưa gửi mô tả. Hãy mở job trên Upwork để xem tại nguồn.'
    url = job.get('url')
    valid = valid_url(url)
    footer = 'Mở job trên Upwork ↗' if valid else 'Chưa có đường dẫn Upwork hợp lệ.'
    link = '<a href="' + escape(url, quote=True) + '">' + footer + '</a>' if valid else footer
    header = '<b>' + escape(heading) + '</b>\n' + escape(facts)
    visible_header = heading + '\n' + facts
    room = 4096 - units('\n'.join((visible_header, footer))) - 2
    more = 'Đọc phần còn lại trên Upwork.'
    shortened = units(notes) > room
    if shortened:
        room -= units(more) + 1
    shown = preview_text(notes, room)
    message = header + '\n' + quote(shown)
    if shortened:
        message += '\n' + more
    snapshot = {**job, 'name': shown_title, 'notes': shown if original_notes else ''}
    return message + '\n' + link, snapshot


def translated_messages(job):
    translation = offline_translation(job.get('name') or 'Job Upwork', job.get('notes') or '')
    if translation is None:
        return None
    title, remaining = translation
    title = clip(title, 1000)
    heading = '<b>Bản dịch tiếng Việt</b>\n<b>' + escape(title) + '</b>'
    messages = []
    while remaining:
        room = 4096 - (units('Bản dịch tiếng Việt\n' + title) + 2 if not messages else 24)
        end = len(remaining.encode('utf-16-le')[:room * 2].decode('utf-16-le', errors='ignore'))
        if end < len(remaining):
            boundary = max(remaining.rfind('\n', 0, end), remaining.rfind(' ', 0, end))
            if boundary >= end // 2:
                end = boundary + 1 if boundary + 1 <= end else end
        part, remaining = remaining[:end], remaining[end:]
        text = (heading if not messages else '<b>Bản dịch (tiếp)</b>') + '\n\n' + quote(part)
        messages.append(text)
    return messages or [heading]


def quote(text):
    return '<blockquote expandable>' + escape(text) + '</blockquote>'


def preview_text(text, limit):
    if limit <= 0:
        return ''
    shortened = clip(text, limit)
    if units(text) <= limit:
        return shortened
    # Prefer finishing a paragraph or list item when it leaves a useful preview.
    line = shortened.rfind('\n')
    if line >= len(shortened) // 2:
        return shortened[:line].rstrip() + '…'
    return shortened


def render(job, *, now=None):
    return english_notice(job, now=now)[0]


def valid_url(url):
    try:
        parsed=urlsplit(url) if isinstance(url,str) else None
        return bool(parsed and parsed.scheme=='https' and parsed.hostname in ('upwork.com','www.upwork.com') and not parsed.username and not parsed.password)
    except ValueError:
        return False
