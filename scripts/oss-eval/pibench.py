import json, subprocess, sys, time, statistics, resource
USAGE = """usage: python3 -I pibench.py fastpath/parse.py CASES.jsonl
Pi 実機: parse.py --serve を子プロセスで起動し、各ケースの user を 3 周送って IPC 込みの時間・RSS・起動時間を測る。"""
if sys.argv[1:2] in (["-h"], ["--help"]):
    print(USAGE)
    sys.exit(0)
utts = [json.loads(l)["user"] for l in open(sys.argv[2], encoding="utf-8")]
t0 = time.perf_counter()
p = subprocess.Popen([sys.executable, "-I", sys.argv[1], "--serve"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
p.stdin.write("いま何時\n"); p.stdin.flush(); p.stdout.readline()
startup = (time.perf_counter() - t0) * 1000
ms = []
for _ in range(3):
    for u in utts:
        s = time.perf_counter(); p.stdin.write(u.replace("\n", " ") + "\n"); p.stdin.flush(); p.stdout.readline(); ms.append((time.perf_counter() - s) * 1000)
rss = int(open(f"/proc/{p.pid}/status").read().split("VmRSS:")[1].split()[0]) // 1024
hwm = int(open(f"/proc/{p.pid}/status").read().split("VmHWM:")[1].split()[0]) // 1024
p.stdin.close(); p.wait()
q = statistics.quantiles(ms, n=100, method="inclusive")
print(json.dumps({"python": sys.version.split()[0], "calls": len(ms), "startup_ms": round(startup), "p50_ms": round(q[49], 2), "p95_ms": round(q[94], 2), "max_ms": round(max(ms), 2), "rss_mib": rss, "peak_rss_mib": hwm}))
