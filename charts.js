// All panes share category indices so the cursor and the zoom window stay aligned.
const marketChart = (() => {
  const host = document.getElementById('plot');
  const chart = echarts.init(host, null, {renderer: 'canvas'});
  const up = '#ff6076', down = '#1dc5a1', muted = '#8d9db5';
  const colors = ['#f5c565', '#75abff', '#c398ff'];
  const paneLabels = ['成交量（手）', 'MACD  (12, 26, 9)'];
  const fixed = value => value == null ? '—' : value.toFixed(2);
  const volumeText = value => Math.abs(value) >= 10000
    ? +(value / 10000).toFixed(1) + '万' : +value.toFixed(2);
  let current, indicator, withSpikes, count;
  let extent = [0, 100];

  function line(name, values, color, axis = 0) {
    return {
      name, type:'line', xAxisIndex:axis, yAxisIndex:axis, data:values,
      showSymbol:false, lineStyle:{width:1.45, color}, itemStyle:{color},
      emphasis:{disabled:true}, z:4
    };
  }

  function draw() {
    if (!current) return;
    const rows = current.bars;
    const minute = current.period === 'minute';
    const narrow = host.clientWidth < 620;
    const times = rows.map(r => r.time);
    const values = key => rows.map(r => r[key]);
    const keys = indicator === 'ma' ? ['ma5','ma10','ma20'] : ['upper','ma20','lower'];
    const names = indicator === 'ma' ? ['MA5','MA10','MA20'] : ['上轨','中轨','下轨'];
    const heading = document.getElementById('readout');
    const last = rows[rows.length-1];
    heading.replaceChildren();
    const labels = minute ? ['成交价','均价'] : names;
    const fields = minute ? ['close','avg'] : keys;
    const hues = minute ? [colors[1],colors[0]] : colors;
    const date = document.createElement('span');
    date.textContent = last.time;
    heading.append(date);
    labels.forEach((name,i) => {
      const label = document.createElement('span');
      label.textContent = name + ' ' + fixed(last[fields[i]]);
      label.style.color = hues[i];
      heading.append(label);
    });
    const grids = [[3,45],[56,13],[77,16]].map(([top,height]) => ({
      left:narrow ? 9 : 20, right:narrow ? 60 : 76, top:top+'%', height:height+'%'
    }));
    const axes = grids.map((_,i) => ({
      type:'category', gridIndex:i, data:times, boundaryGap:true,
      axisTick:{show:false},axisLine:{lineStyle:{color:'#2c3748'}},
      axisLabel:{
        show:i===2, color:muted, margin:12, hideOverlap:true, fontSize:11,
        formatter:label => minute ? label.slice(11) : label.slice(5)
      },
      axisPointer:{show:true,label:{show:i===2,backgroundColor:'#354761'}}
    }));
    const vertical = grids.map((_,i) => ({
      gridIndex:i, position:'right', scale:i===0, splitNumber:i===0 ? 5 : 2,
      axisLabel:{color:muted, fontSize:11, margin:9, hideOverlap:true,
        formatter:value => i===1 ? volumeText(value) : fixed(value)},
      splitLine:{lineStyle:{color:'#232e40',type:'dashed'}},
      axisPointer:{label:{backgroundColor:'#354761'}}
    }));
    const series = minute ? [
      line('成交价', values('close'), colors[1]), line('均价', values('avg'), colors[0])
    ] : [{
      type:'candlestick', name:'K 线', barMaxWidth:16,
      data:rows.map(r => [r.open,r.close,r.low,r.high]),
      itemStyle:{color:up,color0:down,borderColor:up,borderColor0:down},
      emphasis:{disabled:true}
    }, ...keys.map((key,i) => line(names[i],values(key),colors[i]))];
    if (minute) {
      series[0].areaStyle = {color:new echarts.graphic.LinearGradient(0,0,0,1,[
        {offset:0,color:'#397fe85c'}, {offset:1,color:'#397fe800'}
      ])};
    }
    const volumes = rows.map((r,i) => {
      const base = minute ? (rows[i-1]?.close ?? current.previous) : r.open;
      return {value:r.volume, itemStyle:{color:r.close>=base ? up : down, opacity:0.78}};
    });
    series.push({
      type:'bar', name:'成交量', xAxisIndex:1, yAxisIndex:1, data:volumes, barMaxWidth:16,
      markPoint:withSpikes ? {symbol:'circle',symbolSize:6,silent:true,itemStyle:{color:colors[0]},
        label:{show:false}, data:rows.filter(r=>r.spike).map(r=>({coord:[r.time,r.volume]}))} : undefined
    }, {
      type:'bar',name:'MACD',xAxisIndex:2,yAxisIndex:2,barMaxWidth:12,
      data:rows.map(r=>({value:r.macd,itemStyle:{color:r.macd>=0?up:down}}))
    }, line('DIF',values('dif'),colors[0],2), line('DEA',values('dea'),colors[1],2));

    function tooltip(points) {
      const r = rows[points[0]?.dataIndex];
      if (!r) return '';
      const fields = minute ? [['价格',r.close],['均价',r.avg]]
        : [['开',r.open],['高',r.high],['低',r.low],['收',r.close],
           ...keys.map((key,i)=>[names[i],r[key]])];
      const prices = fields.map(([label,v])=>label+' '+fixed(v));
      return [r.time,prices.slice(0,2).join('　'),prices.slice(2,4).join('　'),
        prices.slice(4).join('　'),'成交量 '+volumeText(r.volume)+' 手'+(r.spike?' · 放量':''),
        'DIF '+fixed(r.dif)+'　DEA '+fixed(r.dea),'MACD '+fixed(r.macd)].filter(Boolean).join('<br>');
    }
    chart.setOption({
      animation:false, grid:grids, xAxis:axes, yAxis:vertical, series,
      axisPointer:{link:[{xAxisIndex:'all'}],lineStyle:{type:'dashed',color:'#7186a7'}},
      tooltip:{trigger:'axis',triggerOn:'mousemove|click',confine:true,renderMode:'html',
        axisPointer:{type:'cross',snap:true},formatter:tooltip,transitionDuration:0,
        backgroundColor:'rgba(17,25,40,.97)',borderColor:'#405775',textStyle:{color:'#eef3ff',fontSize:12}},
      dataZoom:[{type:'inside',xAxisIndex:[0,1,2],start:extent[0],end:extent[1],
                 minValueSpan:Math.min(9,rows.length-1),filterMode:'filter'}],
      graphic:paneLabels.map((text,i)=>({type:'text',left:narrow?10:20,top:i?'72%':'51%',
        style:{text:i?text+'       DIF  '+fixed(last.dif)+'     DEA  '+fixed(last.dea):text+'    '+volumeText(last.volume),
               font:'12px Microsoft YaHei, sans-serif',fill:'#b8c6db'}}))
    },true);
  }
  function reset() {
    const n = current.bars.length;
    extent = [n>count ? 100*(n-count)/(n-1) : 0,100];
    draw();
  }
  chart.on('datazoom', event => {
    const range = event.batch?.[0] || event;
    extent=[range.start,range.end];
    document.querySelectorAll('#ranges button').forEach(b=>b.setAttribute('aria-pressed','false'));
  });
  chart.on('dblclick',()=>document.querySelector('#ranges button[data-count="'+count+'"]')?.click());
  let narrow = host.clientWidth < 620;
  new ResizeObserver(()=>{
    if (!host.clientWidth) return;
    chart.resize();
    if(narrow !== (host.clientWidth < 620)){
      narrow = !narrow;
      draw();
    }
  }).observe(host);
  return {
    set(data, size, main, spikes) {
      current=data; count=size; indicator=main; withSpikes=spikes; reset();
    },
    configure(main,spikes) {indicator=main;withSpikes=spikes;draw();},
    range(size) {count=size;reset();}
  };
})();
