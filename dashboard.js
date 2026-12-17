'use strict';
const byId = id => document.getElementById(id);
const defaults = ['600519','300750','000001','002594','601318'];
const rowsByCode = new Map();
let watchlist = defaults.slice();
try {
  const saved = JSON.parse(localStorage.getItem('watchlist'));
  if (Array.isArray(saved)) watchlist = saved.filter(c=>/^\d{6}$/.test(c)).slice(0,12);
} catch { /* Storage can be unavailable in private browsing. */ }
let current, editing=false, overlay='ma', requestNumber=0, latestNews=0;
let rangeSize=65;
const format = value => value == null ? '—' : value.toFixed(2);
const signed = value => (value>0?'+':'') + format(value);
const tone = value => value > 0 ? 'up' : value < 0 ? 'down' : '';
const volume = value => value >= 10000 ? format(value/10000)+' 万手' : format(value)+' 手';
const lastOf = data => data.bars[data.bars.length-1];

async function getJSON(path) {
  const response = await fetch(path, {cache:'no-store'});
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || '请求失败');
  return body;
}
function notify(message) {
  byId('notice').hidden = !message;
  byId('notice').textContent = message;
}
function select(group, value) {
  byId(group).querySelectorAll('button').forEach(button=>{
    button.setAttribute('aria-pressed', button.dataset.value===value);
  });
}
function setStar() {
  byId('star').textContent = watchlist.includes(current.code) ? '★ 已自选' : '＋ 加入自选';
}
function showSummary(data) {
  const last = lastOf(data);
  const minute = data.period==='minute';
  const delta = data.previous ? last.close-data.previous : null;
  byId('company').textContent = data.name;
  byId('exchange').textContent = data.exchange+' '+data.code;
  byId('headline').className = 'number '+tone(delta);
  byId('price').textContent = format(last.close);
  byId('delta').textContent = delta==null?'':signed(delta)+'  ('+signed(delta/data.previous*100)+'%)';
  const prices = data.bars.map(r=>r.close);
  const stats = [
    [data.period==='5m'?'上根收盘':'昨收',format(data.previous)],
    [data.period==='5m'?'开盘':'今开',format(minute?prices[0]:last.open)],
    ['最高',format(minute?Math.max(...prices):last.high)],
    ['最低',format(minute?Math.min(...prices):last.low)],
    ['成交量',volume(minute?data.bars.reduce((sum,r)=>sum+r.volume,0):last.volume)]
  ];
  byId('stats').replaceChildren();
  for(const [label,value] of stats) {
    const cell=document.createElement('div'), term=document.createElement('dt'), val=document.createElement('dd');
    term.textContent=label; val.textContent=value;
    cell.append(term,val);byId('stats').append(cell);
  }
  const mode = {live:'已更新',cache:'缓存',stale:'上游暂不可用 · 历史缓存'}[data.mode];
  byId('stamp').textContent = data.source+' · '+(minute?'分时':'不复权')+' · '+mode+' '+data.fetched_at.slice(11,19);
  byId('stamp').title='获取时间（北京） '+data.fetched_at;
  setStar();
}
function ranges(keep) {
  const options = {
    day:[['近 1 月',22],['近 3 月',65],['近 6 月',125],['近 1 年',250]],
    '5m':[['近 48 根',48],['近 96 根',96],['近 240 根',240]],
    minute:[['近 30 分',30],['近 60 分',60]]
  }[current.period];
  options.push(['全部',current.bars.length]);
  const group = byId('ranges');
  group.replaceChildren();
  if (!keep) rangeSize = {day:65,'5m':96,minute:current.bars.length}[current.period];
  rangeSize = Math.min(rangeSize,current.bars.length);
  for(const [label,size] of options) {
    if(size>=current.bars.length && label!=='全部') continue;
    const button=document.createElement('button');
    button.textContent=label;button.dataset.count=size;button.dataset.value=String(size);
    button.onclick=()=>{
      rangeSize=size;
      select('ranges',String(size));
      marketChart.range(size);
    };
    group.append(button);
  }
  select('ranges',String(rangeSize));
}
async function load(code, period='day') {
  const request=++requestNumber;
  notify('正在获取 '+code+' 的行情…');
  byId('refresh').disabled=true;
  try {
    const result=await getJSON('/api/market?'+new URLSearchParams({code,period}));
    if(request!==requestNumber) return;
    const same = current?.code===code;
    displayMarket(result,same && current.period===period);
    if(!same) loadNews(code);
    if(period==='day') rowsByCode.set(code,result);
    renderList();
    if (result.mode==='stale') notify('行情源连接失败，显示上次保存的数据。请留意图表日期。');
    else notify('');
    if (byId('symbol').value.trim()===code) byId('symbol').value='';
    syncMarketLinks();
    history.replaceState(null, '', marketURL(code, period));
  } catch(error) {
    if(request===requestNumber) notify(code+' · '+error.message+(current?'。下方保留上次成功查询的行情。':''));
  } finally {
    if(request===requestNumber) byId('refresh').disabled=false;
  }
}
function displayMarket(result,keep) {
  current=result;
  select('period',current.period);
  byId('overlay').hidden=current.period==='minute';
  showSummary(result);
  ranges(keep);
  marketChart.set(current,rangeSize,overlay,byId('spike').checked);
  byId('star').disabled=byId('export').disabled=false;
}
function spark(canvas, rows) {
  const ctx=canvas.getContext('2d');
  const prices=rows.slice(-20).map(row=>row.close);
  const low=Math.min(...prices), high=Math.max(...prices);
  const color=prices[prices.length-1]>=prices[0]?'#ff6479':'#22c8a2';
  const gradient=ctx.createLinearGradient(0,0,0,70);
  gradient.addColorStop(0,color+'55');gradient.addColorStop(1,color+'00');
  ctx.beginPath();
  prices.forEach((value,i)=>ctx.lineTo(4+i*172/Math.max(1,prices.length-1),62-(value-low)*54/(high-low||1)));
  ctx.lineWidth=3;ctx.strokeStyle=color;ctx.stroke();
  ctx.lineTo(176,70);ctx.lineTo(4,70);ctx.fillStyle=gradient;ctx.fill();
}
function renderList() {
  const box=byId('stocks');
  box.replaceChildren();
  if (!watchlist.length) {
    const info=document.createElement('p');
    info.textContent='查询股票后，点击「加入自选」即可收藏。';box.append(info);
  }
  for(const code of watchlist) {
    const item=rowsByCode.get(code);
    const button=document.createElement('button');
    button.className='stock'+(current?.code===code?' active':'');
    const text=document.createElement('span'), caption=document.createElement('small');
    text.textContent=item?.name || code;
    caption.textContent=item ? item.exchange+' '+code : item===null?'点击重试':'读取中…';
    text.append(caption);
    const canvas=document.createElement('canvas');canvas.width=180;canvas.height=70;
    const detail=document.createElement('span');
    if(item) {
      const last=lastOf(item);
      detail.textContent=format(last.close);
      const change=document.createElement('small');
      if(item.previous) {
        const rate=(last.close/item.previous-1)*100;
        change.textContent=signed(rate)+'%';change.className=tone(rate);
      }
      detail.append(change);
      spark(canvas,item.bars);
      button.title='日 K · '+last.time+' · '+item.source+(item.mode==='stale'?'（历史缓存）':'');
    }
    if(editing) detail.textContent='移除';
    button.append(text,canvas,detail);
    button.onclick=()=>editing ? toggleStock(code) : load(code,'day');
    box.append(button);
  }
}
function toggleStock(code) {
  if(watchlist.includes(code)) watchlist=watchlist.filter(x=>x!==code);
  else {
    if(watchlist.length>=12) return notify('自选列表最多保存 12 只，请先移除一只。');
    watchlist.unshift(code);
    if(current.period!=='day') getWatch(code);
  }
  try {localStorage.setItem('watchlist',JSON.stringify(watchlist));}
  catch {notify('浏览器禁止本地存储，自选仅在本次页面生效。');}
  if(current) setStar();
  renderList();
}
async function getWatch(code) {
  try {rowsByCode.set(code,await getJSON('/api/market?period=day&code='+code));}
  catch {if(!rowsByCode.has(code)) rowsByCode.set(code,null);}
  renderList();
}
async function loadNews(code) {
  const token=++latestNews;
  const container=byId('news');
  byId('more').href='/announcements?q='+code;
  container.innerHTML='<p>正在读取巨潮资讯…</p>';
  try {
    const response=await fetchDisclosures(code);
    if(token!==latestNews) return;
    container.replaceChildren();
    for(const row of response.items.slice(0,3)) {
      const a=document.createElement('a'), meta=document.createElement('small');
      meta.textContent=row.published+'　'+row.category+(response.mode==='stale'?' · 缓存':'');
      a.href = disclosureURL(code, row.id);
      a.title = '查看公告详情与原文';
      a.append(meta,row.title);
      container.append(a);
    }
    if(!response.items.length) container.innerHTML='<p>暂未查询到公告。</p>';
  } catch {
    if(token===latestNews) container.innerHTML='<p>公告暂时不可用，可在公告检索页重试。</p>';
  }
}
byId('search').onsubmit=event=>{
  event.preventDefault();
  const code=byId('symbol').value.trim();
  if (inDisclosures) {
    if (code) navigate(disclosureURL(code));
    else byId('symbol').focus();
    return;
  }
  if(!isCode(code)) return notify('请输入六位数字股票代码。');
  load(code,current?.period||'day');
};
byId('period').querySelectorAll('button').forEach(b=>{
  b.onclick=()=>load(current?.code||activeCode,b.dataset.value);
});
byId('overlay').querySelectorAll('button').forEach(b=>{
  b.onclick=()=>{
    overlay=b.dataset.value;
    select('overlay',overlay);
    marketChart.configure(overlay,byId('spike').checked);
  };
});
byId('spike').onchange=()=>marketChart.configure(overlay,byId('spike').checked);
byId('star').onclick=()=>toggleStock(current.code);
byId('edit').onclick=()=>{
  editing=!editing;
  byId('edit').textContent=editing?'完成':'管理';
  renderList();
};
byId('help').onclick=()=>byId(inDisclosures?'disclosureGuide':'guide').showModal();
byId('refresh').onclick=()=>{
  const code=current?.code||activeCode;
  load(code,current?.period||'day');
  loadNews(code);
  watchlist.filter(c=>c!==code||current?.period!=='day').forEach(getWatch);
};
byId('export').onclick=()=>{
  const columns=Object.keys(current.bars[0]);
  const csv=[columns.join(','),...current.bars.map(row=>columns.map(key=>row[key]??'').join(','))];
  const url=URL.createObjectURL(new Blob(['\uFEFF'+csv.join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;
  link.download=current.code+'-'+current.period+'-'+lastOf(current).time.slice(0,10)+'.csv';
  link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};

const isCode = text => /^\d{6}$/.test(text);
const disclosureURL = (query, id) => '/announcements?' + new URLSearchParams(id ? {q:query, id} : {q:query});
const marketURL = (code, period=current?.period || 'day') =>
  '/?' + new URLSearchParams({code,period});
let inDisclosures = false;
let activeCode = '600519';
let watching = false;
const disclosures = initDisclosures();

function syncMarketLinks() {
  activeCode = current.code;
  document.title = current.name + ' ' + activeCode + ' · 潮汐行情';
  byId('marketTab').href = marketURL(activeCode);
  byId('more').href = byId('disclosureTab').href = disclosureURL(activeCode);
}

function showRoute() {
  const params = new URLSearchParams(location.search);
  inDisclosures = location.pathname === '/announcements';
  byId('marketView').hidden = inDisclosures;
  byId('disclosureView').hidden = !inDisclosures;
  byId(inDisclosures?'marketTab':'disclosureTab').removeAttribute('aria-current');
  byId(inDisclosures?'disclosureTab':'marketTab').setAttribute('aria-current','page');
  const input = byId('symbol');
  input.maxLength = inDisclosures ? 60 : 6;
  input.inputMode = inDisclosures ? 'text' : 'numeric';
  input.placeholder = inDisclosures ? '股票代码或公告关键词' : '输入 6 位股票代码';
  input.setAttribute('aria-label', input.placeholder);
  byId('help').title = inDisclosures ? '公告检索与数据处理' : '行情与指标说明';
  byId('help').setAttribute('aria-label', byId('help').title);
  if (inDisclosures) {
    // Invalidate a slow quote before it can change the current address or input.
    ++requestNumber;
    byId('refresh').disabled = false;
    notify('');
    const query = params.get('q')?.trim() || activeCode;
    input.value = query;
    document.title = query + ' · 公告检索 · 潮汐行情';
    byId('marketTab').href = marketURL(isCode(query) ? query : activeCode);
    byId('disclosureTab').href = disclosureURL(query);
    disclosures.search(query, params.get('id'));
    return;
  }
  input.value = '';
  const code = isCode(params.get('code')) ? params.get('code') : activeCode;
  const period = ['minute','5m'].includes(params.get('period')) ? params.get('period') : 'day';
  byId('more').href = byId('disclosureTab').href = disclosureURL(code);
  if (current?.code === code && current.period === period) {
    syncMarketLinks();
    if (current.mode === 'stale') notify('行情源连接失败，显示上次保存的数据。请留意图表日期。');
  } else {
    if (!current) activeCode = code;
    document.title = '潮汐行情 · A 股看板';
    load(code, period);
  }
  if (!watching) {
    watching = true;
    renderList();
    watchlist.filter(c=>c!==code || period!=='day').forEach(getWatch);
  }
}

function navigate(path) {
  const next = new URL(path, location.href);
  if (next.href !== location.href) history.pushState(null, '', next);
  showRoute();
  window.scrollTo(0,0);
}
document.addEventListener('click', event => {
  const link = event.target.closest('a[href]');
  if (!link || link.target || link.origin !== location.origin || link.hasAttribute('download')) return;
  if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(link.href);
});
window.addEventListener('popstate', showRoute);
showRoute();
