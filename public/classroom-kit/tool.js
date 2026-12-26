(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const sample = ['Sofia', 'Eli', 'Zoë', 'Amir', 'Maya Chen'];
  const colors = {blue:'#244ac9', green:'#006b52', mono:'#151515'};
  let names = [], selected = 0, busy = false;
  const printStyle = document.createElement('style');
  document.head.append(printStyle);
  const settings = () => ({
    paper: el('stock').value,
    room: el('room').value.trim(),
    ink: colors[document.querySelector('#kit input[name=tone]:checked').value]
  });
  const size = paper => paper === 'letter' ? [612, 792] : [595.28, 841.89];

  // Layout uses printer points. The browser shapes each name with its local font fallback.
  function draw(sheet, name, {paper, room, ink}, scale) {
    const [w, h] = size(paper);
    sheet.width = Math.round(w * scale);
    sheet.height = Math.round(h * scale);
    const ctx = sheet.getContext('2d', {alpha:false});
    ctx.scale(sheet.width / w, sheet.height / h);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,w,h);
    const black = '#242424';
    const left = 29, inner = w - left * 2, mid = w / 2;
    const height = h - 58, tent = Math.floor(height * .418);
    const label = Math.floor(height * .12), badge = Math.floor(height * .168);
    const gap = 8;
    function line(x1,y1,x2,y2,color='#777',thick=.65,dashed=false) {
      ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2);
      ctx.lineWidth = thick; ctx.strokeStyle = color;
      ctx.setLineDash(dashed ? [4,4] : []); ctx.stroke(); ctx.setLineDash([]);
    }
    function text(value, cx, cy, maxWidth, maxSize, color=black, weight=700) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const family = 'DM, "Segoe UI", sans-serif';
      ctx.font = weight + ' ' + maxSize + 'px ' + family;
      const width = ctx.measureText(value).width;
      const fontSize = Math.min(maxSize, maxSize * maxWidth / Math.max(width,1));
      ctx.font = weight + ' ' + fontSize + 'px ' + family;
      ctx.fillStyle = color; ctx.fillText(value, cx, cy, maxWidth);
      return fontSize;
    }
    function frame(y, span) {
      ctx.strokeStyle = '#757575';ctx.lineWidth = .75;
      ctx.strokeRect(left, y, inner, span);
    }
    function star(x,y,r) {
      for(let i=0; i<4; i++){
        const dx = r*Math.cos(i*Math.PI/4), dy = r*Math.sin(i*Math.PI/4);
        line(x-dx,y-dy,x+dx,y+dy,ink,r*.32);
      }
    }
    function tentSide() {
      star(-inner/2+21, tent/4, 7);
      star(inner/2-21, tent/4, 7);
      const fontSize = text(name,0,tent/4-(room ? 5 : 0),inner-76,67,ink,800);
      if (room) text(room,0,tent/2-22,inner-46,16);
      return fontSize;
    }
    frame(left,tent);
    ctx.save();
    ctx.translate(mid, left+tent/2);
    const nameSize = tentSide();
    ctx.rotate(Math.PI);tentSide();
    ctx.restore();
    line(left,left+tent/2,w-left,left+tent/2,'#777',.8,true);
    let y = left+tent+gap;
    for(let row=0;row<2;row++){
      frame(y,label);
      if(!row){
        line(left+10,y+9,left+10,y+label-9,ink,4);
        line(w-left-10,y+9,w-left-10,y+label-9,ink,4);
      }
      text(name,mid,y+label/2-(row && room ? 8 : 0),inner-48,row?34:42,black);
      if(row && room) text(room,mid,y+label-16,inner-50,13,ink);
      y+=label+gap;
    }
    frame(y,badge);
    const badgeW = Math.floor(inner * .53), seam = left+badgeW;
    line(seam,y,seam,y+badge);
    text('HELLO, MY NAME IS',left+badgeW/2,y+20,badgeW-32,12,ink);
    text(name,left+badgeW/2,y+badge*.55,badgeW-22,34,ink,800);
    if(room) text(room,left+badgeW/2,y+badge-16,badgeW-22,12);
    text('THIS BELONGS TO',seam+(inner-badgeW)/2,y+20,inner-badgeW-32,11);
    text(name,seam+(inner-badgeW)/2,y+badge*.55,inner-badgeW-26,27);
    line(seam+14,y+badge-21,w-left-14,y+badge-21,ink);
    y+=badge+gap;
    const span = h-left-y;
    frame(y,span);
    text('TRACE',left+32,y+span*.26,46,10,ink);
    text('WRITE',left+32,y+span*.75,46,10,ink);
    for (const base of [y+span*.405, y+span*.89]){
      line(left+61,base,w-left-14,base,'#808080');
      line(left+61,base-16,w-left-14,base-16,'#bbb',.55,true);
    }
    text(name, mid+23, y+span*.25,inner-85,37,'#b3b3b3',500);
    return nameSize < 22;
  }

  function render() {
    const conf=settings(), empty=!names.length;
    const name = empty ? sample[0] : names[selected];
    const small = draw(el('kitPaper'),name,conf,2);
    el('kitPaper').setAttribute('aria-label', 'Preview for ' + name);
    el('kitDimensions').textContent = (empty ? 'Sample kit' : 'Page ' + (selected+1) + ' of ' + names.length) +
      (conf.paper === 'a4' ? '  ·  A4' : '  ·  US Letter');
    printStyle.textContent = '@page{size:'+conf.paper+' portrait;margin:0}';
    el('kitStatus').textContent = small ? 'This name prints quite small. Check the preview or use a shorter display name.' : '';
    el('student').value = String(selected);
    el('student').disabled = empty;
    el('backStudent').disabled = selected === 0;
    el('nextStudent').disabled = selected >= names.length-1;
    el('downloadAll').disabled = names.length<2;
    el('downloadOne').disabled = el('printKit').disabled = empty;
    el('erase').disabled = !el('roster').value;
    el('example').hidden = !empty;
  }

  function read() {
    const prev = names;
    names = el('roster').value.split(/\r?\n/).map(n=>n.trim()).filter(Boolean);
    const changed = names.findIndex((n,i) => prev[i] !== n);
    selected = changed >= 0 ? changed : Math.max(0, Math.min(selected,names.length-1));
    el('nameCount').textContent = names.length === 1 ? '1 student' : names.length + ' students';
    el('student').replaceChildren(...(names.length ? names.map((n,i)=>new Option((i+1)+'. '+n,i)) : [new Option('Example student',0)]));
    render();
  }
  async function save(all) {
    if (busy || !names.length) return;
    busy = true;
    const list = all ? names.slice() : [names[selected]];
    const conf=settings();
    const [w,h] = size(conf.paper);
    el('kit').inert = true;
    const sheet = document.createElement('canvas');
    const small = [];
    try {
      await document.fonts.ready;
      const doc = new window.jspdf.jsPDF({unit:'pt',format:conf.paper,compress:true});
      for(let i=0;i<list.length;i++){
        el('kitStatus').textContent='Preparing page '+(i+1)+' of '+list.length+'…';
        if(draw(sheet,list[i],conf,3)) small.push(i+1);
        if(i>0) doc.addPage();
        doc.addImage(sheet.toDataURL('image/jpeg',.96),'JPEG',0,0,w,h,'kit'+i);
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      doc.save(all ? 'classroom-kits.pdf' : 'student-kit.pdf');
      el('kitStatus').textContent = small.length ? 'Check small text on page '+small.join(', ')+'.' : 'Prepared '+list.length+(list.length===1?' page.':' pages.');
    } catch {
      el('kitStatus').textContent='The PDF could not be created. Try a shorter list or print one page at a time.';
    } finally {
      sheet.width=sheet.height=1;
      busy=false; el('kit').inert=false;
    }
  }
  el('example').onclick=()=>{el('roster').value=sample.join('\n');read();};
  el('erase').onclick=()=>{el('roster').value='';read();el('roster').focus();};
  el('roster').oninput=read;
  el('room').oninput=render;
  el('stock').onchange=render;
  document.querySelectorAll('#kit input[name=tone]').forEach(node=>node.onchange=render);
  el('backStudent').onclick=()=>{selected--;render();};
  el('nextStudent').onclick=()=>{selected++;render();};
  el('student').onchange=()=>{selected=+el('student').value;render();};
  el('downloadOne').onclick=()=>save(false);
  el('downloadAll').onclick=()=>save(true);
  el('printKit').onclick=()=>window.print();
  read();
  document.fonts.ready.then(render);
})();
