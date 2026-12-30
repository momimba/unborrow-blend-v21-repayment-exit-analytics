"""Assemble a local reproducible ZIP after checks. No cloud storage."""
from pathlib import Path
import tempfile,hashlib,zipfile,os,subprocess,sys,argparse
from verify import files,verify,digest,ROOT

def pack(out,preliminary=False):
    if out.exists() or ROOT in out.parents:raise ValueError('Specify a new ZIP outside the package')
    manifest=ROOT/'SHA256SUMS'
    # File paths must pass the privacy/structure review before creating the archive.
    from verify import review
    review(ROOT)
    data=''.join(digest(p)+'  '+p.relative_to(ROOT).as_posix()+'\n' for p in files(ROOT) if p!=manifest)
    manifest.write_text(data,encoding='utf-8')
    verify(ROOT,preliminary)
    with zipfile.ZipFile(out,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
        for f in files(ROOT):
            entry=zipfile.ZipInfo(ROOT.name+'/'+f.relative_to(ROOT).as_posix(),(2026,12,30,0,0,0))
            entry.external_attr=0o100600<<16
            z.writestr(entry,f.read_bytes(),compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
    with tempfile.TemporaryDirectory(prefix='fixed-verify-') as d:
        with zipfile.ZipFile(out,'r') as z:
            assert z.testzip() is None
            z.extractall(d)
        root=Path(d)/ROOT.name
        subprocess.run([sys.executable,'-B',str(root/'src/verify.py')]+(['--preliminary'] if preliminary else []),check=True,cwd=root)
    print(out.name,out.stat().st_size,digest(out))
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out',type=Path)
    parser.add_argument('--preliminary',action='store_true')
    a=parser.parse_args()
    os.umask(0o077)
    pack(a.out.resolve(),a.preliminary)
