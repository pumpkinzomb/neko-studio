import json
import shutil
import subprocess
import time


def level(percent):
    return 'critical' if percent>=85 else 'warning' if percent>=70 else 'normal'


def measure():
    disk=shutil.disk_usage('/')
    pct=100*disk.used/(disk.used+disk.free)
    status=level(pct)
    print('Root: %.1f%% %s'%(pct,status),flush=True)
    if status!='normal':
        subprocess.run(['logger','-p','daemon.'+('crit' if status=='critical' else 'warning'),
                        '-t','neko-storage','Studio disk %s %.1f%%'%(status,pct)],check=True)
    return dict(checked_at=int(time.time()),disk_percent=round(pct,2),level=status)


def report(path,app,result,apply):
    previous=json.loads(path.read_text()) if path.exists() else {}
    history=list(dict.fromkeys([app,*previous.get('healthy_images',[])]))[:5]
    print('Accounts:',len(result['media_bytes']),'stable media bytes:',sum(result['media_bytes'].values()))
    if apply:
        tmp=path.with_suffix('.next')
        with tmp.open('x') as stream:
            json.dump(dict(result,healthy_images=history),stream)
        tmp.replace(path)
    return history
