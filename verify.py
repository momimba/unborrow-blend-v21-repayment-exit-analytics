"""Verify the extracted English research release, including its manifest."""
from pathlib import Path
import runpy
import sys

if __name__ == '__main__':
    root = Path(__file__).resolve().parent
    if not (root/'SHA256SUMS').is_file():
        raise SystemExit('Missing SHA256SUMS. Use src/verify.py for an unbundled render.')
    if len(sys.argv) != 1:
        raise SystemExit('Run python3 -B verify.py without arguments.')
    sys.path.insert(0,str(root/'src'))
    runpy.run_path(str(root/'src/verify.py'), run_name='__main__')
