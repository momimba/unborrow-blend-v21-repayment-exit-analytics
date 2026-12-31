"""Rebuild the public-facing artifacts from aggregate files only."""
from pathlib import Path
import argparse, shutil
import appendix, charts, dashboard, narrative, reader
from dataset import ROOT,Study

def render(path=ROOT):
    study=Study(path)
    for module in (charts,dashboard,narrative,appendix,reader):
        module.render(study)
    return study

def copy_notes(out):
    for name in ('README.md','SOURCES.md','METHODOLOGY.md','DATA.md','DASHBOARD.md',
                 'package.json','package-lock.json','requirements.txt','LICENSE','NOTICE','verify.py','.nojekyll'):
        if (ROOT/name).exists():shutil.copyfile(ROOT/name,out/name)
    for d in ('src','tests','sql','strict','assets','appendix'):
        shutil.copytree(ROOT/d,out/d,ignore=shutil.ignore_patterns('__pycache__','*.pyc','target','.DS_Store'))

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out',type=Path,help='Build a new separate copy without touching the supplied files')
    args=parser.parse_args()
    out=ROOT
    if args.out:
        out=args.out.resolve()
        if out==ROOT or ROOT in out.parents:parser.error('Choose an output path outside this directory')
        out.mkdir(mode=0o700,parents=True,exist_ok=False)
        copy_notes(out)
        for directory in ('checks','data'):shutil.copytree(ROOT/directory,out/directory)
    print('Rendered',render(out).period)
