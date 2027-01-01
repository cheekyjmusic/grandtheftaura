// One browser holds the well-known directory ID. Other browsers keep an
// independent channel to it. No game state passes through the directory.
const address = 'grand-theft-aura-directory-v3';
export function roomDirectory(getListing, display, status) {
  let peer, upstream, leader = false, timer, retry, generation = 0;
  const channels = new Map();
  const send = (c, data) => { if (c?.open) c.send(data); };
  function rooms() {
    const now = Date.now();
    const list = new Map();
    for (const {room, seen} of channels.values()) {
      if (room && now-seen < 13000) list.set(room.name,room);
    }
    const own = getListing();
    if (own) list.set(own.name,own);
    return [...list.values()];
  }
  function publish() {
    const list = rooms();
    display(list);
    for (const c of channels.keys()) send(c,list);
  }
  function poll() {
    if (leader) publish();
    else if (upstream?.open) send(upstream,{room:getListing()});
  }
  function reset() {
    generation++;
    clearTimeout(retry);
    channels.clear();
    const previous = peer;
    leader = false;
    peer = upstream = null;
    previous?.destroy();
  }
  function connect(candidate = true) {
    reset();
    if (!window.Peer) return status('Discovery unavailable');
    const token = generation;
    const current = () => generation === token;
    const restart = () => {
      if (!current()) return;
      reset();
      display([]);
      status('Reconnecting');
      retry = setTimeout(connect,1000 + Math.random()*1400);
    };
    peer = candidate ? new Peer(address,{debug:0}) : new Peer();
    retry = setTimeout(restart,9500);
    peer.on('error', error => {
      if (!current()) return;
      if (candidate && error.type === 'unavailable-id') connect(false);
      else if (!leader || error.type === 'network') restart();
    });
    peer.on('disconnected',restart);
    peer.on('open', () => {
      if (!current()) return;
      if (candidate) {
        clearTimeout(retry);
        leader = true;
        status('Searching');
        poll();
        return;
      }
      upstream = peer.connect(address,{reliable:true});
      upstream.on('open',()=>{
        if (!current()) return;
        clearTimeout(retry);
        status('Searching');
        poll();
      });
      upstream.on('data', list => { if (current() && Array.isArray(list)) display(list.slice(0,200)); });
      upstream.on('error',restart);
      upstream.on('close',restart);
    });
    peer.on('connection', c => {
      if (!current() || !leader) return c.close();
      c.on('data', data => {
        if (!current()) return;
        const r = data?.room;
        const room = typeof r?.name === 'string' && r.name.length <= 16
          ? {name:r.name,mode:r.mode,area:r.area,count:r.count,live:!!r.live} : null;
        const old = channels.get(c)?.room;
        channels.set(c,{room,seen:Date.now()});
        if (JSON.stringify(old ?? null) !== JSON.stringify(room)) publish();
        else send(c,rooms());
      });
      const drop = () => { if (current() && channels.delete(c)) publish(); };
      c.on('close',drop);
      c.on('error',drop);
    });
  }
  return {
    start() {
      if (timer) return;
      status('Connecting');
      connect();
      timer = setInterval(poll,5000);
    },
    poll,
    stop() {
      clearInterval(timer);
      timer = null;
      reset();
      display([]);
    }
  };
}
