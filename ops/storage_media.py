import re
import time
from r2_store import inventory

TEMP=re.compile(r'(?:cap_[\w-]+\.png|captions\.ffconcat|s\d{4,}_(?:head|body|tail)\.mov|t\d{4,}\.mov|mix\.mov|out\.mp4)')


def stale(folder,cutoff):
    if not re.fullmatch(r'\.cut-render-[a-z0-9_]{8}',folder.name):
        return []
    if folder.resolve()!=folder or not folder.is_dir() or folder.stat().st_mtime>=cutoff:
        return []
    files=list(folder.iterdir())
    if all(TEMP.fullmatch(p.name) and not p.is_symlink() and p.is_file()
           and p.stat().st_nlink==1 and p.stat().st_mtime<cutoff for p in files):
        return files
    return []


def usage(accounts,started,apply):
    totals={}
    cutoff=min(time.time()-72*3600,started-60)
    for user,project,files in inventory(accounts):
        totals[user]=totals.get(user,0)+sum((project/f).stat().st_size for f in files)
        for folder in (project/'exports').glob('.cut-render-*'):
            old=stale(folder,cutoff)
            if old and apply:
                for p in old:
                    p.unlink()
                folder.rmdir()
    return totals
