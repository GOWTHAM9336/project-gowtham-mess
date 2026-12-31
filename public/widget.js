(() => {
  const API = new URL('/api/chat', document.currentScript.src).href;
  const h = React.createElement, { useState } = React;
  const read = () => { try { return JSON.parse(localStorage.getItem('gm_picks')) || []; } catch { return []; } };
  const css = document.head.appendChild(document.createElement('style'));
  css.textContent = `
  .gm-open,.gm-head{background:#ff5722;color:#fff}
  .gm-open{position:fixed;right:90px;bottom:80px;z-index:9999;border:0;border-radius:30px;padding:15px 22px;font-weight:700;cursor:pointer}
  .gm-box{position:fixed;right:12px;bottom:12px;z-index:10000;width:min(340px,calc(100vw - 24px));height:min(560px,calc(100dvh - 24px));display:flex;flex-direction:column;background:#fff;color:#222;border-radius:18px;overflow:hidden;box-shadow:0 10px 30px #0004;font:14px system-ui}
  .gm-head{display:flex;justify-content:space-between;align-items:center;padding:14px 18px}
  .gm-box button{cursor:pointer;border:0;border-radius:20px;padding:8px 14px}
  .gm-log{flex:1;overflow-y:auto;background:#fff9f5;padding:12px;white-space:pre-line}
  .gm-msg{background:#fff;border:1px solid #eee;border-radius:14px;padding:10px 14px;margin:6px 40px 6px 0}
  .gm-you{background:#ffe3d6;margin:6px 0 6px 40px}
  .gm-chips,.gm-send{display:flex;gap:8px;padding:10px;border-top:1px solid #eee;flex-wrap:wrap}
  .gm-chips button{background:#fff3ee;border:1px solid #ffab91;color:#c2410c}
  .gm-send input{flex:1;min-width:0;border:1px solid #ddd;border-radius:22px;padding:11px 14px}
  .gm-box .gm-go{background:#ff5722;color:#fff}`;
  function Chat() {
    const [open, setOpen] = useState(false), [text, setText] = useState(''), [busy, setBusy] = useState(false);
    const [log, setLog] = useState([{ reply: 'Vanakkam! 👋 Welcome to Gowtham Mess. How can I help you?', items: [] }]);
    // Hide the call and WhatsApp buttons so they do not cover the chat.
    React.useEffect(() => { const f = document.querySelector('.floating-icons'); if (f) f.style.display = open ? 'none' : ''; }, [open]);
    async function send(chip) {
      const message = (typeof chip === 'string' ? chip : text).trim(); if (!message || busy) return;
      setText(''); setBusy(true); setLog(l => [...l, { you: message }]);
      let out;
      try {
        const previous = (log.filter(m => m.items).pop()?.items || []).map(i => i.name);
        out = await (await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, previous, history: read() }) })).json();
      } catch { out = { reply: 'Could not reach the assistant.', items: [] }; }
      setLog(l => [...l, out]); setBusy(false);
    }
    function add(i) {
      window.increaseQtyByName(i.name, i.price);
      try { localStorage.setItem('gm_picks', JSON.stringify([...new Set([i.name, ...read()])].slice(0, 10))); } catch {}
    }
    const card = i => h('div', { key: i.name, style: { border: '1px solid #ddd', borderRadius: 8, padding: 8, marginTop: 6 } },
      i.image && h('img', { src: i.image, alt: i.label, style: { width: '100%', height: 100, objectFit: 'cover', borderRadius: 6 } }),
      h('b', null, (i.veg ? '🟢 ' : '🔴 ') + i.label), i.description && h('div', null, i.description),
      i.available ? i.offers.map(o => h('div', { key: o.section }, '₹' + o.price + ' (' + o.section + ') ', h('button', { onClick: () => add({ name: i.name, price: o.price }) }, 'Add to cart'))) : h('div', null, 'Not available'));
    if (!open) return h('button', { className: 'gm-open', onClick: () => setOpen(true) }, '💬 Chat with us');
    return h('div', { className: 'gm-box' },
      h('div', { className: 'gm-head' }, h('div', null, h('b', null, '🍴 Gowtham Mess Help'), h('div', null, 'Ask about menu, orders and contact')),
        h('button', { onClick: () => setOpen(false), 'aria-label': 'Close chat' }, '✕')),
      h('div', { className: 'gm-log' }, log.map((m, k) => h('div', { key: k }, m.you ? h('div', { className: 'gm-msg gm-you' }, m.you) : [h('div', { key: 't', className: 'gm-msg' }, m.reply), ...m.items.map(card)]))),
      h('div', { className: 'gm-chips' }, ['Menu', 'How to order?', 'Contact'].map(c => h('button', { key: c, onClick: () => send(c) }, c))),
      h('div', { className: 'gm-send' },
        h('input', { value: text, maxLength: 300, placeholder: 'Type your message', onChange: e => setText(e.target.value), onKeyDown: e => e.key === 'Enter' && send() }),
        h('button', { className: 'gm-go', onClick: () => send(), disabled: busy }, busy ? '…' : 'Send')));
  }
  const el = document.body.appendChild(document.createElement('div'));
  ReactDOM.createRoot(el).render(h(Chat));
})();