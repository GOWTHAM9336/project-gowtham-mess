(() => {
  const API = new URL('/api/chat', document.currentScript.src).href;
  const h = React.createElement, { useState } = React;
  const read = () => { try { return JSON.parse(localStorage.getItem('gm_picks')) || []; } catch { return []; } };
  function Chat() {
    const [open, setOpen] = useState(false), [text, setText] = useState(''), [busy, setBusy] = useState(false);
    const [log, setLog] = useState([{ reply: 'Ask me about dishes, prices, veg or non-veg, or your budget.', items: [] }]);
    async function send() {
      const message = text.trim(); if (!message || busy) return;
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
    const box = { position: 'fixed', right: 16, bottom: 80, zIndex: 9999, font: '14px system-ui', color: '#222' };
    if (!open) return h('button', { style: { ...box, padding: 14, borderRadius: 30 }, onClick: () => setOpen(true) }, '💬 Ask us');
    return h('div', { style: { ...box, width: 'min(320px, 90vw)', background: '#fff', border: '1px solid #ccc', borderRadius: 12, padding: 10 } },
      h('button', { onClick: () => setOpen(false) }, 'Close'),
      h('div', { style: { maxHeight: '55vh', overflowY: 'auto', whiteSpace: 'pre-line' } },
        log.map((m, k) => h('div', { key: k, style: { margin: '8px 0' } }, m.you ? h('b', null, 'You: ' + m.you) : [h('div', { key: 't' }, m.reply), ...m.items.map(card)]))),
      h('input', { value: text, maxLength: 300, placeholder: 'Veg food under ₹50?', onChange: e => setText(e.target.value), onKeyDown: e => e.key === 'Enter' && send(), style: { width: '72%' } }),
      h('button', { onClick: send, disabled: busy }, busy ? '…' : 'Send'));
  }
  const el = document.body.appendChild(document.createElement('div'));
  ReactDOM.createRoot(el).render(h(Chat));
})();
