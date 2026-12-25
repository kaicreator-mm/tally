# Windows process-launch adapter for UNMODIFIED R8 / Wxx browser scripts.
# Only rewrites a `node_modules/.bin/esbuild` argv[0] (a POSIX sh script that Win32 CreateProcess
# cannot execute directly, WinError 193) to `[node, node_modules/esbuild/bin/esbuild, ...]`.
# Product code, script assertions and Chromium launches are 100% unmodified.
import os
import runpy
import subprocess
import sys
from pathlib import Path

script = Path(sys.argv[1]).resolve()
extra = sys.argv[2:]
web = Path(__file__).resolve().parents[4] / 'apps' / 'tally-web'
esbuild_js = web / 'node_modules' / 'esbuild' / 'bin' / 'esbuild'
node_exe = os.environ.get('NODE_EXE') or 'node'

orig_run = subprocess.run


def patched_run(args, *a, **kw):
    if isinstance(args, (list, tuple)) and args:
        s = str(args[0]).replace('\\', '/')
        if s.endswith('node_modules/.bin/esbuild') or s.endswith('.bin/esbuild'):
            local_esbuild = Path(str(args[0])).resolve().parent.parent / 'esbuild' / 'bin' / 'esbuild'
            exe = str(local_esbuild) if local_esbuild.exists() else str(esbuild_js)
            args = [node_exe, exe, *[str(x) for x in args[1:]]]
    return orig_run(args, *a, **kw)


subprocess.run = patched_run
os.environ['CHROMIUM_PATH'] = os.environ.get('CHROMIUM_PATH') or r'C:/Program Files/Google/Chrome/Application/chrome.exe'
sys.argv = [str(script), *extra]
runpy.run_path(str(script), run_name='__main__')
