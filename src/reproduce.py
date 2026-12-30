"""Read-only replay of one public Stellar Mainnet pool. No Dune, billing or signing."""
from pathlib import Path
import argparse, os, subprocess, sys, tempfile
from dataset import ROOT,readjson
from render import copy_notes

def outside(path):
    p=path.expanduser().resolve()
    if p==ROOT or ROOT in p.parents:raise ValueError('Use a directory outside the study')
    return p

def run(args,work):
    env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'}
    check=env.get('BLEND_XDR_CHECK') or ROOT/'src/xdr_check/target/debug/xdr-shape-check'
    if Path(check).is_file():env['BLEND_XDR_CHECK']=str(Path(check).resolve())
    else:raise SystemExit('Build src/xdr_check first or set BLEND_XDR_CHECK to the local executable')
    def node(script,*xs):
        print('Running',script,flush=True)
        subprocess.run(['node',str(ROOT/'src'/f'{script}.cjs'),*map(str,xs)],
                       check=True,cwd=ROOT,env=env)
    source=readjson(ROOT/'checks/coverage.json')
    complete=source['cut']['complete']
    if not complete and args.network:raise SystemExit('Use the finalized release for a new network run')
    if args.network:
        cut=source['cut']
        stop=cut['last_ledger']
        node('cutoff',work,'boundary',stop)
        now=readjson(work/'cut.json')
        for k in ('last_header','next_header','last_ledger','next_ledger'):
            if now[k]!=cut[k]:raise ValueError('UTC boundary changed')
        # Replay the first subsequent writes directly from the archive. We use
        # the reference only for public ledger numbers, never for share amounts.
        node('terminal',work,stop,ROOT/'checks/coverage.json')
        if not (work/'index.json').exists():node('index',work/'index.json')
        node('cutoff',work,'merge','index.json')
        merged=work/'merged.json'
        if readjson(merged)['audit']['ledgers']!=source['ledgers_checked']:
            raise ValueError('Unexpected number of indexed pool ledgers, check source coverage')
        if args.recent and not (work/'rpc0.json').exists():
            node('rpc_check',merged,work/'rpc0.json',max(stop-4500,64792948),stop+1)
        if not (work/'feed.json').exists():node('feed','index',work/'feed.json',work/'xdr')
        node('lendwise',work/'lendwise')
        node('lendwise',work/'lendwise','--tail')
        node('lendwise_control',work/'lendwise')
        node('lendwise_control',work/'lendwise','--tail')
        node('archive',merged,work/'xdr','census')
        node('complete',work,'merged.json','full.json')
        node('prices',work,'full.json','remote')
        node('wallet',work,'full.json','remote')
    else:
        for x in (args.index,'feed.json','prices.json','lendwise','xdr','meta',*(['cut.json'] if complete else [])):
            if not (work/x).exists():raise ValueError(f'No input {x} in supplied cache')
    dest=outside(args.out)
    if dest==work or work in dest.parents:raise ValueError('Never export into the private scratch directory')
    dest.mkdir(parents=True,mode=0o700,exist_ok=False)
    node('report',work,'full.json' if args.network else args.index,dest,sys.executable,*(['cut.json'] if complete else []))
    audit=readjson(dest/'checks/coverage.json')
    if audit['ledger_proof_sha256']!=source['ledger_proof_sha256']:
        raise ValueError('Headers/events differ from released proof, investigate before using')
    # No retrospective re-use of a live RPC snapshot as though it had just been queried.
    # Compare deterministic aggregates directly, excluding rolling or mutable data.
    volatile={'rpc_coverage','lendwise_daily','lendwise_availability',
              'lendwise_hourly_check','rate_spikes','market_daily_check'}
    for f in (ROOT/'data').glob('*.csv'):
        if f.stem in volatile:continue
        if f.read_bytes()!=(dest/'data'/f.name).read_bytes():
            raise ValueError(f'{f.name} differs from reference, inspect before using')
    copy_notes(dest)
    # Render with the exact code copied into the replay. A long reconstruction
    # may have started before subsequent editorial changes to the report template.
    subprocess.run([sys.executable,'-B',str(dest/'src/render.py')],check=True,cwd=dest,env=env)
    subprocess.run([sys.executable,'-B',str(dest/'src/verify.py'),'--replayed',
                    *([] if complete else ['--preliminary'])],check=True,cwd=dest,env=env)
    print('Local replay OK. Raw files are excluded from the output.',dest)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    mode=parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--network',action='store_true',help='Use anonymous public read APIs and large archive downloads')
    mode.add_argument('--cached',action='store_true',help='Re-run with a complete local scratch cache, without HTTP')
    parser.add_argument('--out',required=True,type=Path,help='New directory for aggregate results only')
    parser.add_argument('--scratch',type=Path,help='Keep a separate private, disposable 0700 raw cache and allow resume')
    parser.add_argument('--recent',action='store_true',help='Request a separate event check while the interval remains in RPC history')
    parser.add_argument('--index',default='full.json',choices=['full.json','current.json','final.json'],help='Cached ledger index file name')
    args=parser.parse_args()
    if not __debug__:parser.error('Do not disable assertions')
    if args.cached and not args.scratch:parser.error('Specify --scratch for cached mode')
    if args.recent and not args.network:parser.error('Recent checks require --network')
    if outside(args.out).exists():parser.error('Output directory already exists')
    os.umask(0o077)
    if args.scratch:
        work=outside(args.scratch)
        work.mkdir(mode=0o700,parents=True,exist_ok=True)
        if work.stat().st_mode&0o077:parser.error('Private directory required (0700)')
        if args.network:
            marker=work/'.blend-research-work'
            if not marker.exists() and any(work.iterdir()):parser.error('Use a new empty directory for --network')
            marker.touch()
        run(args,work)
    else:
        with tempfile.TemporaryDirectory(prefix='fixed-pool-') as name:
            run(args,Path(name))
if __name__=='__main__':main()
