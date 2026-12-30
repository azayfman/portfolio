import {splitRatio} from './lots.js';
const DAY = 86400000;

export function validActions(item, today) {
  if (item?.actions === undefined) return true;
  let factor = 1;
  return item.type === 'stock' && Array.isArray(item.actions) && item.actions.length <= 300 &&
    item.actions.every((a,i) => a?.kind === 'split' && Number.isSafeInteger(a.d) && a.d % DAY === 0 &&
      a.d >= -8.64e15 && a.d <= today && (!i || item.actions[i-1].d < a.d) &&
      Number.isFinite(a.ratio) && a.ratio >= 1e-6 && a.ratio <= 1e6 && a.ratio !== 1 && (factor *= a.ratio) >= 1e-24 && factor <= 1e24);
}

const same = (a,b) => Math.abs(splitRatio(a)-splitRatio(b)) <= Math.max(a,b)*1e-6;
// A manual record supplements the public feed. Never multiply two versions
// of a split together. Retain the local record when the feed disappears.
export function actionFacts(item, facts) {
  if (!item?.actions?.length) return facts;
  const splits = new Map(facts?.splits ?? []);
  let adjustedFrom, conflicting = false;
  for (const a of item.actions) {
    const reported = splits.get(a.d);
    if (reported && same(reported,a.ratio)) continue;
    // A provider can use an announcement or payment date a few days away
    // from the effective date. Suspend older charts until this is resolved.
    for (const [d,ratio] of facts?.splits ?? []) {
      if (d!==a.d && Math.abs(a.d-d)<=3*DAY && same(ratio,a.ratio)) {
        splits.delete(d);
        conflicting = true;
      }
    }
    if (reported) conflicting = true;
    splits.set(a.d, a.ratio);
    adjustedFrom = a.d;
  }
  return {...facts,splits:[...splits].sort((a,b)=>a[0]-b[0]), adjustedFrom,conflicting,
    dividends:adjustedFrom == null ? facts?.dividends : facts?.dividends?.filter(([d])=>d>=adjustedFrom)};
}
