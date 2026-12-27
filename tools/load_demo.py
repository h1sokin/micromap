#!/usr/bin/env python3
# Bounded, read-only workload against this isolated local Compose demo.
import concurrent.futures, time, random, urllib.request, urllib.error, collections, math, json, argparse
p=argparse.ArgumentParser();p.add_argument('--seconds',type=int,default=75);p.add_argument('--rps',type=int,default=60);args=p.parse_args()
if not 5<=args.seconds<=180 or not 1<=args.rps<=100: raise SystemExit("Limits: 5-180 sec, 1-100 req/sec")
url='http://127.0.0.1:8089'
rng=random.Random(2026)
def request(path):
 start=time.perf_counter()
 try:
  with urllib.request.urlopen(url+path,timeout=3) as r: status=r.status;r.read()
 except urllib.error.HTTPError as e:status=e.code
 except Exception:status='error'
 return path,status,(time.perf_counter()-start)*1000
results=[];pending=set();begin=time.monotonic();end=begin+args.seconds;next_t=begin;skips=0
print(f"Real HTTP workload: {args.rps} req/s for {args.seconds}s; 65% catalog / 30% orders / 5% gateway, max 8 in flight",flush=True)
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
 while time.monotonic()<end:
  done={f for f in pending if f.done()}
  for f in done:results.append(f.result())
  pending-=done
  if len(pending)<8:
   x=rng.random();path='/catalog/' if x<.65 else '/orders/' if x<.95 else '/'
   pending.add(pool.submit(request,path))
  else:skips+=1
  next_t+=1/args.rps
  time.sleep(max(0,next_t-time.monotonic()))
 for f in concurrent.futures.as_completed(pending):results.append(f.result())
elapsed=time.monotonic()-begin
counts=collections.Counter(str(s) for _,s,_ in results)
lat=sorted(x[2] for x in results);pct=lambda p:round(lat[max(0,min(len(lat)-1,math.ceil(p*len(lat))-1))],2) if lat else None
per_path={p:dict(collections.Counter(str(s) for path,s,_ in results if path==p)) for p in sorted(set(x[0] for x in results))}
o={'requested_rps':args.rps,'duration_seconds':round(elapsed,2),'completed':len(results),'actual_rps':round(len(results)/elapsed,2),'status_counts':dict(counts),'by_path':per_path,'latency_ms_p50':pct(.5),'latency_ms_p95':pct(.95),'skipped_at_concurrency_limit':skips}
print(json.dumps(o,indent=2),flush=True)
