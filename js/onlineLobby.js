import { roomDirectory } from './roomDirectory.js';
import { createWardrobe } from './onlineStyle.js';
import { districts, modes, settings } from './onlineMatch.js';

const $ = id => document.getElementById(id);
const paths = [
  'M3 11 12 3l9 8v10H3z M9 21v-8h6v8',
  'M3 3l5 1 13 16m0-17-5 1L3 20m0-6 6 6m6 0 6-6',
  'M12 2 3 6v6q0 6 9 10 9-4 9-10V6z M7 12h10m-5-5v10'
];

export function initLobby(mp, join, reset) {
  const panel=$('start-mp-panel');
  document.body.append(panel);
  const wardrobe=createWardrobe();
  const play=$('btn-mp-lobby-play');
  const area=$('net-area');
  let visible=false;
  let lastList='';
  const districtName = config => config.mode==='story'?'Full city':districts[config.area]?.name;
  function showList(list) {
    if (!visible) return;
    const rows=list.filter(r=>r && typeof r.name==='string' && r.name.length<=16 &&
      Object.hasOwn(modes,r.mode) && Object.hasOwn(districts,r.area) && Number.isInteger(r.count))
      .sort((a,b)=>a.name.localeCompare(b.name));
    const key=JSON.stringify(rows);
    if (key===lastList) return;
    lastList=key;
    $('net-count').textContent=String(rows.length).padStart(2,'0');
    $('net-list').replaceChildren(...rows.map(room=>{
      const row=document.createElement('button');
      row.className='net-row';
      for (const value of [room.name+(room.live?' • LIVE':''),modes[room.mode].name,districtName(room),room.count+'  →']) {
        const span=document.createElement('span');
        span.textContent=value;
        row.append(span);
      }
      row.onclick=()=>join(room.name);
      return row;
    }));
  }
  const directory=roomDirectory(()=>mp.mode==='host' && mp.peer?.open ?
    {name:mp.hostUsername,mode:settings.mode,area:settings.area,count:mp.playerCount,live:settings.live} : null,
    showList, text=>{$('net-state').textContent=text;});
  for (const [id,d] of Object.entries(districts)) area.add(new Option(d.name,id));
  area.onchange=()=>{settings.area=area.value;};
  const cards=$('net-modes');
  function select(id) {
    settings.mode=id;
    for (const button of cards.children) button.setAttribute('aria-pressed',button.value===id);
    $('net-area-field').hidden=id==='story';
  }
  Object.entries(modes).forEach(([id,m],i)=>{
    const card=document.createElement('button');
    card.value=id;
    card.innerHTML='<svg viewBox="0 0 24 24"><path d="'+paths[i]+'"/></svg><b>'+m.name+'</b><small>'+m.description+'</small>';
    card.onclick=()=>select(id);
    cards.append(card);
  });
  function tab(create) {
    $('net-browser').hidden=create;
    $('net-creator').hidden=!create;
    $('net-create').setAttribute('aria-pressed',create);
    $('net-browse').setAttribute('aria-pressed',!create);
    $('mp-lobby-status').textContent='';
    select(settings.mode);
    area.value=settings.area;
    if (!create) directory.poll();
  }
  $('net-create').onclick=()=>tab(true);
  $('net-browse').onclick=()=>tab(false);
  function refresh() {
    const host=mp.mode==='host';
    play.disabled=!host || !mp.peer?.open || settings.live;
    play.textContent=host?'Start match':'Waiting for host';
    $('net-session').textContent=modes[settings.mode].name+' / '+districtName(settings);
    $('mp-username-input').disabled=mp.mode!=='single';
    if (visible || host) directory.poll();
  }
  function hide(keepListing=false) {
    visible=false;
    panel.style.display='none';
    wardrobe.hide();
    if (!keepListing) directory.stop();
    lastList='';
    $('net-count').textContent='00';
    $('net-list').replaceChildren();
  }
  $('btn-start-mp-close').addEventListener('click',()=>{
    hide();
    if (mp.mode!=='single') reset();
  });
  window.addEventListener('keydown',e=>{
    if (!visible) return;
    if (e.code==='Escape') {
      e.preventDefault();
      $('btn-start-mp-close').click();
    }
    if (e.key==='Enter' && e.target.tagName==='INPUT') {
      e.preventDefault();
      if (e.target.id==='mp-host-username-input') $('btn-mp-connect').click();
      else if (!$('net-creator').hidden) $('btn-mp-host').click();
      else $('net-create').click();
    }
    if (e.code!=='Tab') e.stopImmediatePropagation();
  },true);
  return {
    wardrobe,refresh,hide,
    open() {
      visible=true;
      panel.style.display='flex';
      tab(false);
      directory.start();
      wardrobe.show();
      refresh();
    }
  };
}
