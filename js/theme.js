// Runs before the first paint, so a chosen light or dark look never flashes the other one first.
try { const {theme} = JSON.parse(localStorage['pf:state']); if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme; } catch {}
