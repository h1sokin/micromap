from unittest import TestCase
from tools.collect import parse_ps

class CollectorTests(TestCase):
    def test_ndjson(self):
        text='{"Service":"api","State":"running","Health":"healthy","Env":["SECRET=hidden"]}\n{"Service":"db","State":"exited"}'
        self.assertEqual(parse_ps(text),[{'service':'api','state':'running','health':'healthy'},{'service':'db','state':'exited','health':''}])
    def test_array_and_empty(self):
        self.assertEqual(parse_ps(''),[])
        self.assertEqual(parse_ps('[{"Service":"cache","State":"running"}]'),[{'service':'cache','state':'running','health':''}])
