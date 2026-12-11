"""Local job classifications, retention and compact analytical records."""
import math
import re

LABELS = {
    'Vai trò': {
        'Video Editor': r'video edit(?:or|ing)|dựng video',
        'Social Media Manager': r'social media (?:manag(?:er|ement)|specialist)|quản lý mạng xã hội',
        'Content Creator': r'content creat(?:or|ion)',
    },
    'Dạng nội dung': {
        'Talking head': r'talking[- ]head|face[- ]to[- ]camera|presenter[- ]led',
        'Documentary': r'documentar(?:y|ies)|mini[- ]docs?',
        'Short-form': r'youtube shorts|short[- ]form|vertical (?:video|clips?)',
        'Podcast clips': r'podcast (?:clips?|highlights?)|repurpose (?:a |our )?podcast',
        'Faceless YouTube': r'faceless (?:youtube|channel|video)',
        'Video quảng cáo': r'video ads?|advertising videos?|commercial videos?',
    },
    'Cách sản xuất': {'AI video': r'ai[- ]generated (?:video|film)|ai (?:video|filmmak\w*)|generative (?:video|ai)'},
    'Kênh': {name: name for name in ('YouTube', 'Instagram', 'TikTok', 'Facebook')},
}
KEYWORDS = {
    'B-roll': r'b[- ]roll', 'Dynamic captions': r'dynamic captions?',
    'Archival footage': r'archival footage', 'Voice-over': r'voice[- ]?over',
    'Motion graphics': r'motion graphics?', 'Color grading': r'colou?r grading',
    'Consistent characters': r'consistent characters?|character consistency',
    'Stock footage': r'stock footage', 'Subtitles': r'subtitles?',
    'Retention': r'(?:audience )?retention', 'Repurpose': r'repurpos(?:e|ing)',
}
STOP = set('a an for to the our your and or in of on with need hiring looking seeking hire work job project editor editing video videos freelance remote wanted experienced professional short term full time part'.split())


def contains(source, pattern):
    return bool(re.search(r'(?<!\w)(?:' + pattern + r')(?!\w)', source, re.I))


def classify(job):
    title = str(job.get('name') or '')
    lines = [line for line in str(job.get('notes') or '').splitlines()
             if not re.search(r'\b(?:send|share|submit|provide)\b.{0,45}\b(?:sample|portfolio)\b', line, re.I)]
    source = title + '\n' + '\n'.join(lines)
    labels = {group: [name for name, pattern in choices.items() if contains(source, pattern)]
              for group, choices in LABELS.items()}
    phrases = []
    for fragment in re.split(r'[|:;/–—]|\b(?:for|with|needed|wanted)\b', title.casefold()):
        words = re.findall(r'[^\W\d_][\w-]*', fragment, re.UNICODE)
        words = [word for word in words if word not in STOP]
        if 2 <= len(words) <= 5:
            phrases.append(' '.join(words))
    labels['Cụm chủ đề từ tiêu đề'] = list(dict.fromkeys(phrases))[:4]
    skills = job.get('skills') or []
    if not isinstance(skills, list):
        skills = []
    keywords = [name for name, pattern in KEYWORDS.items() if contains(source, pattern)]
    keywords += [skill.strip()[:70] for skill in skills if isinstance(skill, str) and skill.strip()]
    return {key: value for key, value in labels.items() if value}, list(dict.fromkeys(keywords))[:24]


def number(value):
    if isinstance(value, bool) or not isinstance(value, (str, int, float)) or value == '':
        return None
    try:
        value = float(value)
        return value if math.isfinite(value) and value >= 0 else None
    except ValueError:
        return None


def stars(job):
    client = job.get('clientInfo')
    if not isinstance(client, dict):
        client = {}
    rating, hires, posted = (number(client.get(key)) for key in ('rating', 'totalHires', 'totalJobsPosted'))
    rate = number(client.get('hireRate'))
    if rate is not None and rate > 100:
        rate = None
    if rate is None and hires is not None and posted and hires <= posted:
        rate = 100 * hires / posted
    components = []
    if rating and rating <= 5:
        components.append((rating, .45))
    if hires is not None:
        components.append((1 + sum(hires >= value for value in (1, 5, 20, 50)), .25))
    if rate is not None:
        components.append((1 + sum(rate >= value for value in (20, 40, 60, 80)), .2))
    if isinstance(client.get('paymentVerified'), bool):
        components.append((5 if client['paymentVerified'] else 1, .1))
    if len(components) < 2 or (hires is None and rate is None):
        return None
    return math.floor(.5 + sum(score * weight for score, weight in components) / sum(weight for _, weight in components))


def summary(job):
    labels, keywords = classify(job)
    client = job.get('clientInfo')
    if not isinstance(client, dict):
        client = {}
    return {
        **{key: job.get(key) for key in ('name', 'postedAt', 'receivedAt', 'openedAt', 'skippedAt', 'proposalSentAt', 'proposalSent', 'budget', 'jobType')},
        'country': client.get('country'), 'totalSpent': number(client.get('totalSpent')),
        'stars': stars(job), 'labels': labels, 'keywords': keywords,
    }
