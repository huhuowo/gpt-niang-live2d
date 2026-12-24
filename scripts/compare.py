"""Start visible, click-through, isolated windows one at a time. No user desktop capture."""
import os, sys, csv, json, subprocess, statistics as st
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
reverse = '--reverse' in sys.argv
panel = '--panel-cost' in sys.argv
motion = panel or '--motion-v2' in sys.argv
out = ROOT/'artifacts'/('motion-v2' if motion else '')/('panel' if panel else 'reverse' if reverse else 'measure')
out.mkdir(exist_ok=True, parents=True)
env = os.environ.copy()
env.pop("ELECTRON_RUN_AS_NODE", None)
def mean(rows, field, fn=st.mean):
    vals = [float(row[field]) for row in rows if row[field]]
    return round(fn(vals), 2) if vals else None
def run(mode):
    flags = [name for enabled, name in [(reverse, '--reverse'), (motion, '--motion-v2'), (panel, '--panel-cost')] if enabled]
    app = subprocess.Popen([ROOT/'node_modules'/'electron'/'dist'/'electron.exe', '.', '--measure', '--'+mode, *flags], env=env, cwd=ROOT)
    sampler = subprocess.Popen([sys.executable, '-B', ROOT/'scripts'/'sampler.py', '--pid', str(app.pid),
                                '--out', out/(mode+'.csv')] + (['--detail'] if panel else []))
    try:
        if app.wait(timeout=88): raise RuntimeError('measurement did not finish')
        if sampler.wait(timeout=12): raise RuntimeError('sampler failed')
    finally:
        if app.poll() is None: app.terminate()
        if sampler.poll() is None: sampler.terminate()
def results(mode):
    rows=list(csv.DictReader((out/(mode+'.csv')).open(encoding='utf8')))
    report=json.loads((out/(mode+'.json')).read_text())
    assert report['passed']
    values={'info':report['info'],'peak_ws':mean(rows,'private_ws_mib',max)}
    for item in report['phases'] if panel else report['phases'][:-1]:
        group=[r for r in rows if item['start']+1200 <= 1000*float(r['unix_s']) <= item['end']-100]
        assert len(group)>4
        values[item['name']]=dict(n=len(group),hz=item['hz'],private_ws=mean(group,'private_ws_mib',st.median),
            commit=mean(group,'commit_mib',st.median),cpu=mean(group,'cpu_pct'),gpu=mean(group,'gpu_busy_pct'),
            shared=mean(group,'gpu_shared_mib',st.median))
    return values
summary={}
for mode in (['full'] if panel else ['full','lite'] if reverse else ['lite','full']):
    if '--report' not in sys.argv: run(mode)
    summary[mode]=results(mode)
    print(mode,summary[mode],flush=True)
    (out/'summary.json').write_text(json.dumps(summary,indent=2),encoding='utf8')
