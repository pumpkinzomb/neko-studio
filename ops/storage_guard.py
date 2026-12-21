import argparse
import datetime as dt
import fcntl
import os
from pathlib import Path
from storage_images import docker,clean
from storage_media import usage
from storage_report import measure,report


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--apply',action='store_true')
    apply=parser.parse_args().apply
    result=measure()
    state=Path(os.environ['STUDIO_STATE'])
    with (state/'lock').open('a') as lock:
        try:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            print('Release active; retry on next timer')
            return
        app,health,start=docker('inspect','-f','{{.Image}} {{.State.Health.Status}} {{.State.StartedAt}}',
                                'neko-studio-vm-studio-1').split()
        if health!='healthy' or os.environ['STUDIO_VOLUME']!='neko-studio-data':
            raise RuntimeError('Unexpected VM state')
        started=dt.datetime.fromisoformat(start.replace('Z','+00:00')).timestamp()
        data=Path(docker('volume','inspect','-f','{{.Mountpoint}}','neko-studio-data'))
        result['media_bytes']=usage(data/'.vimax/accounts',started,apply)
        history=report(state/'storage-usage.json',app,result,apply)
        clean(app,history,apply)


if __name__=='__main__':
    main()
