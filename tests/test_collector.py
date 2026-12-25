from unittest import TestCase
from tools.collect import parse_ps, parse_stats, parse_disk, collect
from unittest.mock import patch
from subprocess import CompletedProcess

class CollectorTests(TestCase):
    def test_ndjson(self):
        text='{"Service":"api","State":"running","Health":"healthy","Env":["SECRET=hidden"]}\n{"Service":"db","State":"exited"}'
        self.assertEqual(parse_ps(text),[{'service':'api','state':'running','health':'healthy'},{'service':'db','state':'exited','health':''}])
    def test_array_and_empty(self):
        self.assertEqual(parse_ps(''),[])
        self.assertEqual(parse_ps('[{"Service":"cache","State":"running"}]'),[{'service':'cache','state':'running','health':''}])

    def test_metrics_parsing(self):
        raw='{"ID":"123456789abc","CPUPerc":"135.50%","MemPerc":"21.5%","MemUsage":"32MiB / 1GiB"}'
        record=parse_stats(raw)['123456789abc']
        self.assertEqual(record['cpu_percent'],135.5)
        self.assertEqual(record['memory_bytes'],33554432)
        self.assertEqual(record['memory_limit_bytes'],1073741824)
        self.assertEqual(record['memory_percent'],21.5)
        self.assertEqual(parse_disk('Filesystem 1024-blocks Used Available Capacity Mounted on\noverlay 100 42 58 42% /'),42)
        self.assertIsNone(parse_disk('Filesystem 1024-blocks Used Available Capacity Mounted on\n'))
        self.assertIsNone(parse_stats('{"ID":"123456789abc","CPUPerc":"NaN%"}')['123456789abc']['cpu_percent'])

    def test_collect_reads_only_selected_running_containers(self):
        ps='[{"ID":"123456789abc","Service":"api","State":"running"},{"ID":"abcdef123456","Service":"db","State":"exited"}]'
        stats='{"ID":"123456789abc","CPUPerc":"3%","MemPerc":"5%","MemUsage":"5MiB / 100MiB"}'
        df='Filesystem 1024-blocks Used Available Capacity Mounted on\noverlay 100 20 80 20% /'
        with patch('tools.collect.subprocess.run',side_effect=[CompletedProcess([],0,ps,''),CompletedProcess([],0,stats,''),CompletedProcess([],0,df,'')]) as run:
            rows=collect('demo/compose.yaml','demo',disk=True)
        self.assertEqual(rows[0]['cpu_percent'],3)
        self.assertEqual(rows[0]['disk_percent'],20)
        self.assertNotIn('_id',rows[0])
        self.assertNotIn('cpu_percent',rows[1])
        self.assertEqual(run.call_args_list[2].args[0],['docker','exec','123456789abc','df','-P','/'])
        self.assertNotIn('abcdef123456',run.call_args_list[1].args[0])
