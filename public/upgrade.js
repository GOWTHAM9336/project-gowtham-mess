(() => {
  const menu = document.getElementById('menu');
  if (!menu) return;
  menu.querySelectorAll('img').forEach(i => i.loading = 'lazy');

  // Veg only filter
  const veg = document.createElement('button');
  veg.type = 'button'; veg.className = 'veg-toggle'; veg.textContent = 'Show veg only';
  veg.setAttribute('aria-pressed', 'false');
  veg.onclick = () => {
    const on = veg.getAttribute('aria-pressed') !== 'true';
    veg.setAttribute('aria-pressed', on);
    veg.textContent = on ? 'Showing veg only' : 'Show veg only';
    menu.querySelectorAll('.card').forEach(c => c.classList.toggle('nonveg-hidden',
      on && /chicken|mutton|egg|omelette|fish/i.test(c.querySelector('h4')?.textContent || '')));
  };
  menu.querySelector('.title').after(veg);

  // Floating cart total
  const bar = document.createElement('button');
  bar.type = 'button'; bar.id = 'cartBar'; bar.hidden = true;
  bar.onclick = () => toggleCart();
  document.body.append(bar);
  const refresh = () => {
    bar.hidden = !cart.length;
    bar.textContent = `View cart: ${cart.length} item${cart.length === 1 ? '' : 's'}, ₹${total}`;
  };
  const update = window.updateCart;
  window.updateCart = function () { update.apply(this, arguments); refresh(); };
})();
