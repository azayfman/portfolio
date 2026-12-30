// The original portfolio keeps all its existing keys. Each additional
// portfolio has a separate state, quotes, credentials and recovery history.
const registry = 'pf:accounts';
export function accounts() {
  try {
    return JSON.parse(localStorage.getItem(registry) || '[]').filter(a =>
      typeof a?.name === 'string' && /^[0-9a-f-]{36}$/.test(a.id));
  } catch { return []; }
}
const selected = new URLSearchParams(location.search).get('portfolio');
export const account = accounts().find(a => a.id === selected);
export const accountKey = key => account ? 'pf:' + account.id + ':' + key.slice(3) : key;
export const disk = {
  removeItem: key => localStorage.removeItem(accountKey(key)),
  getItem: key => localStorage.getItem(accountKey(key)),
  setItem: (key, value) => localStorage.setItem(accountKey(key), value)
};
export function switchTo(id) {
  const url = new URL(location.href);
  url.hash = '';
  if (id) url.searchParams.set('portfolio', id);
  else url.searchParams.delete('portfolio');
  location.assign(url);
}
export function addPortfolio(name) {
  const list = accounts(), id = crypto.randomUUID();
  if (!name || list.some(a => a.name.toLowerCase() === name.toLowerCase()) || name.toLowerCase() === 'main') return false;
  localStorage.setItem('pf:' + id + ':state', JSON.stringify({v:4,items:[],tab:'portfolio'}));
  localStorage.setItem(registry,JSON.stringify([...list,{name,id}]));
  switchTo(id);
  return true;
}
