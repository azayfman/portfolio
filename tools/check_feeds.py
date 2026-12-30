"""Read-only checks of public data served to Pages users. No API keys or holdings."""
from datetime import date, datetime, timezone, timedelta
import json
import subprocess

BASE = 'https://raw.githubusercontent.com/azayfman/portfolio/'


def read(path):
    result = subprocess.check_output(['curl', '--fail', '--silent', '--show-error',
                                      '--max-time', '20', '--retry', '2', BASE+path])
    return json.loads(result)


def check(news, screen, spy, now):
    errors = []
    made = datetime.fromisoformat(news['made'].replace('Z', '+00:00'))
    if not news['items'] or not timedelta(minutes=-5) <= now-made <= timedelta(hours=6):
        errors.append('News empty or publication time outside expected range')
    close = date(1970, 1, 1) + timedelta(days=screen['days'][-1])
    if not screen['stocks'] or not 0 <= (now.date()-close).days <= 7:
        errors.append('Screener empty or closing date outside expected range')
    if not spy['p'] or len(spy['d']) != len(spy['p']) or sum(spy['d']) != screen['days'][-1] or (
            not screen['spy'] or abs(spy['p'][-1]-screen['spy'][-1]) > .01):
        errors.append('SPY date or price disagrees with the scan')
    return errors


if __name__ == '__main__':
    news = read('news-data/latest.json')
    screen = read('market-data/s/_screen.json')
    spy = read('market-data/s/SPY.json')
    print(len(news['items']), 'headlines at', news['made'], 'unavailable feeds', news.get('failures', []))
    print(len(screen['stocks']), 'stocks through', date(1970,1,1)+timedelta(days=screen['days'][-1]))
    problems = check(news, screen, spy, datetime.now(timezone.utc))
    if problems:
        raise SystemExit('\n'.join(problems))
