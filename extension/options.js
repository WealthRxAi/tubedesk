const CLOUD = 'https://app.gettubedesk.com';
chrome.storage.sync.get('tdBase', ({ tdBase }) => { document.getElementById('base').value = tdBase || CLOUD; });
document.getElementById('cloud').onclick = () => { document.getElementById('base').value = CLOUD; };
document.getElementById('local').onclick = () => { document.getElementById('base').value = 'http://localhost:4949'; };
document.getElementById('save').onclick = () => { chrome.storage.sync.set({ tdBase: document.getElementById('base').value.trim().replace(/\/$/, '') || CLOUD }, () => { document.getElementById('msg').textContent = 'Saved. Reload YouTube.'; document.getElementById('msg').className = 'ok'; }); };
