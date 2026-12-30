// Runs before the first paint. Match the account selected by accounts.js.
try {
  const id = new URLSearchParams(location.search).get('portfolio');
  const selected = /^[0-9a-f-]{36}$/.test(id) &&
    JSON.parse(localStorage.getItem('pf:accounts') || '[]').some(a=>a?.id===id && typeof a.name==='string');
  const key = selected ? 'pf:'+id+':state' : 'pf:state';
  const {theme} = JSON.parse(localStorage.getItem(key) || '{}');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {} // Storage unavailable or damaged. Use system colors.
