// Na loja de teste: em vez de mandar os erros pela rede, entrega para o monitor da página de cima.
(() => {
  const entregar = (corpo) => window.parent.__ingerir?.(typeof corpo === 'string' ? corpo : '', navigator.userAgent);
  navigator.sendBeacon = (url, dados) => { dados.text().then(entregar); return true; };
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/demo/api/pedido')) return new Response(JSON.stringify({ error: 'falha simulada no servidor' }), { status: 500 });
    if (u.includes('/api/demo-loja/events')) { entregar(opts.body); return new Response(null, { status: 202 }); }
    return realFetch(url, opts);
  };
})();
