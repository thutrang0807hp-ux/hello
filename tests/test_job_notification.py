import json
from datetime import datetime, timezone
import os
from pathlib import Path
import random
import subprocess
import unittest
from unittest.mock import patch

import services
from job_notification import customer_stars,render


class TelegramJobNotificationTests(unittest.TestCase):
    def job(self):
        return services.normalize_job({'id':'~notice','title':'Build <Dashboard> & CRM','url':'https://www.upwork.com/jobs/~notice','description':'Long details do not belong in the compact notification.','budget':'$500','skills':['Python'],'client':{'rating':4.9,'country':'United States','totalHires':25,'hireRate':80,'paymentVerified':True}})

    def test_native_expandable_description_title_stars_link_without_ai(self):
        job=self.job()
        with patch.dict(os.environ,{'FREELANCE_TELEGRAM_TOKEN':'test-only','FREELANCE_TELEGRAM_CHAT_ID':'fixture'}),patch('services.post_json',return_value={'ok':True}) as send,patch('services.ai_request',side_effect=AssertionError('AI must not run')):
            services.send_notification('telegram',job)
        payload=send.call_args.args[1]
        self.assertEqual(payload['parse_mode'],'HTML')
        self.assertIn('★★★★★',payload['text'])
        self.assertIn('Build &lt;Dashboard&gt; &amp; CRM',payload['text'])
        self.assertIn('Mở job trên Upwork',payload['text'])
        self.assertIn(job['url'],payload['text'])
        self.assertIn('<blockquote expandable>',payload['text'])
        self.assertIn(job['notes'],payload['text'])
        self.assertNotIn('reply_markup',payload)
        self.assertNotIn('callback_data',payload['text'])
        self.assertTrue(payload['link_preview_options']['is_disabled'])
        self.assertEqual(send.call_count,1)

    def test_proposals_and_actual_publish_date_appear_in_telegram(self):
        job = dict(self.job(), proposalsTier='10 to 15',
                   publishedAt='2026-12-04T18:30:00Z', postedAt='2026-12-05T02:00:00Z')
        message = render(job, now=datetime(2026, 12, 5, 2, 5, tzinfo=timezone.utc))
        self.assertIn('Hồ sơ đã nộp: 10–15', message)
        self.assertIn('Đăng 7 giờ trước', message)
        self.assertNotIn('Đăng chưa tới 1 phút trước', message)

    def test_legacy_and_missing_job_metadata(self):
        job = dict(self.job(), postedAt='2026-12-05T02:00:00Z')
        for tier, label in [('Less than 5','Dưới 5'), ('50+','50+'), ('0','0'), ('','Chưa có dữ liệu')]:
            self.assertIn('Hồ sơ đã nộp: ' + label, render(dict(job, proposalsTier=tier)))
        now = datetime(2026, 12, 5, 4, 12, tzinfo=timezone.utc)
        self.assertIn('Đăng / làm mới 2 giờ trước', render(job, now=now))
        self.assertIn('Đăng 12 phút trước', render(dict(job, publishedAt='2026-12-05T04:00:00Z'), now=now))
        self.assertIn('Đăng 2 ngày trước', render(dict(job, publishedAt='2026-12-03T04:00:00Z'), now=now))
        self.assertIn('Giờ đăng: Chưa có dữ liệu', render(dict(job, postedAt='2026-12-05')))

    def test_missing_client_data_does_not_invent_stars(self):
        message=render({'name':'New job','url':'https://www.upwork.com/jobs/~x'})
        self.assertIn('Chưa đủ dữ liệu chấm sao',message)
        self.assertNotIn('★',message)

    def test_source_link_cannot_inject_markup_or_use_other_schemes(self):
        for url in ['javascript:alert(1)','https://evil.example/x','https://upwork.com@evil.example/x']:
            message=render(dict(self.job(),url=url))
            self.assertNotIn('<a ',message)
        message=render(dict(self.job(),url='https://www.upwork.com/jobs/~x?q="<&'))
        self.assertIn('&quot;&lt;&amp;',message)

    def test_long_unicode_title_stays_short_and_retains_full_source(self):
        job=dict(self.job(),name='😀'*1000,url='https://www.upwork.com/jobs/~x?query='+'a'*1500)
        message=render(job)
        self.assertLessEqual(len(message.encode('utf-16-le'))//2,4096)
        self.assertIn(job['url'],message)
        self.assertIn('…',message)

    def test_customer_stars_match_existing_javascript_rules(self):
        random.seed(17)
        cases=[{}, {'rating':5,'paymentVerified':True},{'totalHires':0,'paymentVerified':False}]
        for _ in range(60):
            cases.append({'rating':random.choice([None,0,3.5,4.9,5,6,'4.5']), 'totalHires':random.choice([None,0,1,5,20,50]),'totalJobsPosted':random.choice([None,0,10,100]), 'hireRate':random.choice([None,0,20,60,80,101]),'paymentVerified':random.choice([None,False,True])})
        jobs=[{'clientInfo':c} for c in cases]
        root=Path(__file__).resolve().parents[1]
        code="const f=require('./public/job-filters.js');let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>process.stdout.write(JSON.stringify(JSON.parse(s).map(j=>f.customerStars(j).stars))));"
        result=subprocess.run(['node','-e',code],input=json.dumps(jobs),text=True,capture_output=True,cwd=root,check=True)
        self.assertEqual([customer_stars(j) for j in jobs],json.loads(result.stdout))
