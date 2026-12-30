"""Inspect a known-good ancestor and print a review plan. Never change the checkout."""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True).strip()


def version(rev, path, field):
    source = git('show', f'{rev}:{path}')
    found = re.search(rf"const {field}\s*=\s*['\"]?([0-9a-f]+)", source)
    if not found:
        raise ValueError(f'Cannot verify {field} in {rev}:{path}')
    return found[1]


def plan(target):
    if not re.fullmatch('[0-9a-f]{7,40}', target):
        raise ValueError('Supply a known-good commit hash from this repository')
    commit = git('rev-parse', '--verify', target + '^{commit}')
    if commit == git('rev-parse', 'HEAD') or git('rev-list', '--merges', commit+'..HEAD'):
        raise ValueError('Choose an earlier revision with a linear path to HEAD')
    if git('merge-base', commit, 'HEAD') != commit:
        raise ValueError('Commit is not an ancestor')
    if version(commit,'js/store.js','VERSION') != version('HEAD','js/store.js','VERSION'):
        raise ValueError('Storage version changed. Review migration compatibility first.')
    revision = version(commit,'sw.js','VERSION')
    print('Target',commit,'app',revision)
    print(git('diff','--stat','HEAD',commit))
    print('Review saved fields, privacy and data branch compatibility before proceeding.')
    print('In a clean checkout of the current main branch, after review:')
    print('git switch -c review-rollback-'+commit[:10])
    print('git revert --no-commit '+commit+'..HEAD')
    print('git diff --cached --check')
    print('git diff --cached --exit-code '+commit+' --')
    print('npm test && python -m unittest discover -s test && node test/mobile.mjs && npm run test:offline')
    print('ENGINE=webkit node test/mobile.mjs')


if __name__ == '__main__':
    try:
        plan(sys.argv[1] if len(sys.argv)==2 else '')
    except (ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error))
