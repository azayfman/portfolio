"""Compare the installed app manifest and every cached file with GitHub Pages."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os
import re
import subprocess
import time

ROOT = Path(__file__).resolve().parent.parent
BASE = 'https://azayfman.github.io/portfolio/'


def manifest(script):
    version = re.search(r"const VERSION = '([0-9a-f]{12})'", script)[1]
    block = script.split('const FILES = [', 1)[1].split('];', 1)[0]
    files = re.findall(r"'([^']+)'", block)
    if not {'index.html', 'js/app.js', 'css/app.css'}.issubset(files) or len(files) != len(set(files)):
        raise ValueError('Invalid app manifest')
    return version, ['sw.js', *files]


def main():
    version, files = manifest((ROOT / 'sw.js').read_text())
    pending = files
    def matches(name):
        response = subprocess.run(['curl','--fail','--silent','--max-time','15',
                                   BASE + name + '?v=' + version], capture_output=True)
        return not response.returncode and response.stdout == (ROOT / name).read_bytes()
    for delay in [0, 10, 20, 40, 60]:
        time.sleep(delay)
        if os.getenv('GITHUB_SHA'):
            remote = subprocess.check_output(['git','ls-remote','origin','refs/heads/main'],text=True).split()[0]
            if remote != os.environ['GITHUB_SHA']:
                print('Superseded by a newer deployment')
                return
        with ThreadPoolExecutor(5) as pool:
            pending = [f for f, ok in zip(pending, pool.map(matches,pending)) if not ok]
        if not pending:
            print(f'Verified {len(files)} deployed files at {version}')
            return
        print('Waiting for', ', '.join(pending))
    raise SystemExit('GitHub Pages differs from the release')


if __name__ == '__main__':
    main()
