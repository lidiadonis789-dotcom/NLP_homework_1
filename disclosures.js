'use strict';

// Share an in-flight query between the dashboard preview and the full list.
const disclosureRequests = new Map();
function fetchDisclosures(query) {
  if (!disclosureRequests.has(query)) {
    const request = getJSON('/api/announcements?' + new URLSearchParams({q:query}))
      .finally(() => disclosureRequests.delete(query));
    disclosureRequests.set(query, request);
  }
  return disclosureRequests.get(query);
}

function initDisclosures() {
  const category = byId('category');
  const list = byId('items');
  const status = byId('disclosureStatus');
  const refresh = byId('refreshDisclosures');
  let data, query, sequence = 0;

  function selectItem(item, button) {
    list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    byId('articleMeta').textContent = [item.company, item.code, item.published, item.category].join('  ·  ');
    byId('articleTitle').textContent = item.title;
    byId('excerpt').textContent = item.excerpt;
    byId('excerpt').hidden = !item.excerpt;
    byId('original').href = item.url;
    byId('viewMarket').href = marketURL(item.code);
    byId('rawIndex').textContent = '#' + (item.raw_index + 1);
    byId('raw').textContent = JSON.stringify(data.raw[item.raw_index], null, 2);
    byId('raw').scrollTop = 0;
  }

  function renderItems(selectedId) {
    const visible = data.items.filter(row => !category.value || row.category === category.value);
    byId('matchCount').textContent = visible.length + ' 条';
    list.replaceChildren();
    for (const row of visible) {
      const button = document.createElement('button');
      const tag = document.createElement('span');
      const title = document.createElement('span');
      const date = document.createElement('time');
      const issuer = document.createElement('small');
      tag.className = 'topic';
      tag.textContent = row.category;
      title.textContent = row.title;
      date.dateTime = date.textContent = row.published;
      issuer.textContent = row.company + '  ·  ' + row.code;
      title.append(issuer);
      button.dataset.id = row.id;
      button.setAttribute('aria-pressed', 'false');
      button.append(tag, title, date);
      button.onclick = () => {
        selectItem(row, button);
        history.replaceState(null, '', disclosureURL(query, row.id));
      };
      list.append(button);
    }
    const index = Math.max(0, visible.findIndex(row => row.id === selectedId));
    selectItem(visible[index], list.children[index]);
    list.scrollTop = 0;
    if (index && !byId('disclosureView').hidden) {
      const offset = list.children[index].getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (offset + list.children[index].offsetHeight > list.clientHeight) list.scrollTop = offset;
    }
  }

  function message(text) {
    status.textContent = text;
    status.hidden = !text;
  }

  async function search(nextQuery, targetId) {
    const id = ++sequence;
    const same = nextQuery === data?.query && !targetId;
    query = nextQuery;
    refresh.disabled = true;
    byId('workspace').hidden = true;
    byId('subject').textContent = query;
    byId('subjectCode').textContent = '';
    byId('disclosureStamp').classList.remove('stale');
    byId('disclosureStamp').textContent = '巨潮资讯网 · 最近 20 条匹配记录';
    for (const key of ['totalRaw', 'duplicates', 'filtered', 'retained']) byId(key).textContent = '—';
    message('正在读取公告并清洗数据…');
    try {
      const result = await fetchDisclosures(query);
      if (sequence !== id) return;
      data = result;
      const mode = {live:'已更新',cache:'缓存',stale:'上游暂不可用 · 历史缓存'}[data.mode];
      const stamp = data.fetched_at.slice(0,19).replace('T',' ');
      byId('disclosureStamp').textContent = data.source + ' · ' + mode + ' ' + stamp;
      byId('disclosureStamp').classList.toggle('stale', data.mode === 'stale');
      if (isCode(query) && data.items[0]?.company) {
        byId('subject').textContent = data.items[0].company;
        byId('subjectCode').textContent = query;
      }
      byId('totalRaw').textContent = data.raw.length;
      byId('duplicates').textContent = data.duplicates;
      byId('filtered').textContent = data.filtered;
      byId('retained').textContent = data.items.length;
      if (!data.items.length) {
        message('没有符合条件的公告，请换一个股票代码或关键词。');
        return;
      }
      const previousCategory = same ? category.value : '';
      const topics = [...new Set(data.items.map(row => row.category))];
      category.replaceChildren(new Option('全部类别', ''), ...topics.map(topic => new Option(topic, topic)));
      if (topics.includes(previousCategory)) category.value = previousCategory;
      const previousId = same ? list.querySelector('[aria-pressed="true"]')?.dataset.id : null;
      byId('workspace').hidden = false;
      renderItems(targetId || previousId);
      message(targetId && !data.items.some(row => row.id === targetId)
        ? '这条公告已不在最近的检索结果中，下方展示最新匹配记录。' : '');
    } catch (error) {
      if (sequence === id) message(error.message + '。可点击刷新重试。');
    } finally {
      if (sequence === id) refresh.disabled = false;
    }
  }

  category.onchange = () => {
    renderItems();
    history.replaceState(null, '', disclosureURL(query));
  };
  refresh.onclick = () => search(query);
  byId('how').onclick = () => byId('disclosureGuide').showModal();
  byId('quote').onsubmit = async event => {
    event.preventDefault();
    const result = byId('result');
    const code = byId('code').value;
    result.textContent = '正在查询…';
    try {
      const sample = await getJSON('/api/quote?code=' + code);
      if (code !== byId('code').value) return;
      result.textContent = sample.source + ' · ' + sample.name + ' ' + format(sample.price)
        + ' 元，昨收 ' + format(sample.previous) + ' 元，涨跌幅 '
        + signed((sample.price/sample.previous-1)*100) + '%';
    } catch (error) { result.textContent = error.message; }
  };
  byId('code').onchange = () => { byId('result').textContent = ''; };
  return {search};
}
