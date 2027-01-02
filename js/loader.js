// Boot-time file tracker and prefetcher. Classic script: must run before any other loading.
(function () {
  const nativeFetch = window.fetch;
  const active = new Map();   // id -> { name, got, total }
  const early = new Map();    // absolute URL -> promise of a Response, handed out once
  let last = null, nextId = 0, queued = false, done = false;

  const nameOf = url => decodeURIComponent(new URL(url, location.href).pathname.split('/').pop() || url);

  function paint() {
    queued = false;
    const label = document.getElementById('loading-file');
    const pct = document.getElementById('loading-file-percent');
    const fill = document.getElementById('loading-file-fill');
    if (!label || !pct || !fill) return;
    const file = active.values().next().value || last;   // oldest download still running
    if (!file) return;
    const running = active.size > 0;
    const known = !running || file.total > 0;
    const value = !running ? 100 : known ? Math.min(99, Math.floor(100 * file.got / file.total)) : 0;
    label.textContent = file.name + (active.size > 1 ? '  (+' + (active.size - 1) + ' more)' : '');
    pct.textContent = known ? value + '%' : (file.got / 1048576).toFixed(1) + ' MB';
    fill.style.transform = 'translateX(' + (value - 100) + '%)';
  }
  function update() {
    if (!queued && !done) { queued = true; requestAnimationFrame(paint); }
  }

  // Count bytes on a clone, so the game still receives the untouched Response.
  async function track(url, request) {
    const id = nextId++;
    const file = { name: nameOf(url), got: 0, total: 0 };
    active.set(id, file);
    update();
    const finish = () => { active.delete(id); last = file; update(); };
    let response;
    try { response = await request; } catch (err) { finish(); throw err; }
    // Content-Length is the compressed size when the server compresses, so it can't be used then.
    if (!response.headers.get('content-encoding')) file.total = Number(response.headers.get('content-length')) || 0;
    if (!response.ok || !response.body) { finish(); return response; }
    const reader = response.clone().body.getReader();
    (function read() {
      reader.read().then(({ done: end, value }) => {
        if (end) return finish();
        file.got += value.byteLength;
        update();
        read();
      }, finish);
    })();
    return response;
  }

  window.fetch = function (input, init) {
    let url, method;
    try {
      url = new URL(input instanceof Request ? input.url : input, location.href);
      method = (init && init.method) || (input instanceof Request ? input.method : 'GET');
    } catch (_) { return nativeFetch.apply(this, arguments); }
    if (done || method !== 'GET' || url.origin !== location.origin) return nativeFetch.apply(this, arguments);
    const ready = early.get(url.href);
    if (ready) {
      early.delete(url.href);
      const args = arguments;
      return ready.then(r => r.ok ? r : nativeFetch.apply(window, args), () => nativeFetch.apply(window, args));
    }
    return track(url.href, nativeFetch.apply(this, arguments));
  };

  // Start the large boot models now instead of one after another mid-boot.
  ['assets/models/redrock/frontier.glb',
   'assets/models/vehicles/ambulance.glb',
   'assets/models/vehicles/pvc_bike.glb',
   'assets/models/vehicles/fighter.glb'].forEach(path => {
    const url = new URL(path, location.href).href;
    const request = track(url, nativeFetch(url, { credentials: 'same-origin' }));
    request.catch(() => {});
    early.set(url, request);
  });

  // Scripts, styles and images don't go through fetch; report them as they arrive.
  let observer = null;
  try {
    observer = new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        if (e.initiatorType === 'fetch' || !e.name.startsWith(location.origin)) continue;
        last = { name: nameOf(e.name) };
      }
      update();
    });
    observer.observe({ type: 'resource', buffered: true });
  } catch (_) {}

  window.addEventListener('game-ready', () => {
    done = true;
    observer?.disconnect();
    early.clear();
  }, { once: true });
})();
