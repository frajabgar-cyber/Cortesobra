/* SEÑALOBRA 0.12.4: sentido automático en planos; perfil del terreno MDT05; PPKK y ámbito de señalización georreferenciado (experimental). */
(function(){
'use strict';
const API='https://www.cartociudad.es/geocoder/api/geocoder/candidates';
const WMS='https://www.ign.es/wms-inspire/pnoa-ma';
const norm=s=>String(s||'').trim().toUpperCase().replace(/[\u2010-\u2015]/g,'-');
function normalizePKInput(value){
 const d=String(value).replace(/\D/g,'');
 return d.length>=4&&d.length<=7?d.slice(0,-3)+'+'+d.slice(-3):d;
}
function parsePK(s){const v=s.trim();if(!/^(?:\d{1,4}\+\d{3}|\d{4,7})$/.test(v))throw Error('Introduce un PK completo, por ejemplo 750200 (750+200).');const m=normalizePKInput(v).split('+');return Number(m[0])*1000+Number(m[1]);}
function pkPair(initial,final){
 const a=parsePK(initial),b=parsePK(final),len=Math.abs(b-a);
 if(!len)throw Error('El PK inicial y el final deben ser distintos.');
 if(len<10||len>5000)throw Error('La longitud entre PPKK debe estar entre 10 y 5000 m.');
 return {a,b,dir:b>a?1:-1,len};
}
function syncPKPair(initial,end,direction,length,hint,destination){
 initial.setCustomValidity('');end.setCustomValidity('');
 if(destination)destination.value='';
 const hasA=!!initial.value.trim(),hasB=!!end.value.trim();
 length.readOnly=false;
 if(!hasA&&!hasB){direction.value='1';hint.textContent='';return null;}
 if(!hasA||!hasB){const missing=hasA?end:initial;missing.setCustomValidity('Introduce ambos PPKK.');hint.textContent='Completa los dos PPKK.';return null;}
 try{
  parsePK(initial.value);
 }catch(e){initial.setCustomValidity(e.message);hint.textContent=e.message;return null;}
 try{
  const p=pkPair(initial.value,end.value);
  direction.value=String(p.dir);length.value=String(p.len);length.readOnly=true;
  const sense=p.dir===1?'Creciente':'Decreciente';
  hint.textContent=sense+' · '+p.len+' m';
  if(destination)destination.value='PK '+sense.toLowerCase();
  return p;
 }catch(e){end.setCustomValidity(e.message);hint.textContent=e.message;return null;}
}
function digitCaret(value,count){
 if(count===0)return 0;
 let n=0;for(let i=0;i<value.length;i++)if(/\d/.test(value[i])&&++n===count)return i+1;
 return value.length;
}
function attachPKMask(el){
 if(!el||el.dataset.pkMask)return;
 el.dataset.pkMask='1';el.inputMode='numeric';el.title='Teclea los dígitos seguidos; los tres últimos son los metros. Ejemplo: 750200 → 750+200.';
 el.setAttribute('pattern','[0-9]{1,4}\\+[0-9]{3}');
 el.addEventListener('keydown',e=>{
  if(el.selectionStart!==el.selectionEnd)return;
  const pos=el.selectionStart;
  if(e.key==='Backspace'&&el.value[pos-1]==='+')el.setSelectionRange(pos-1,pos-1);
  if(e.key==='Delete'&&el.value[pos]==='+')el.setSelectionRange(pos+1,pos+1);
 });
 el.addEventListener('input',()=>{
  const raw=el.value,at=el.selectionStart??raw.length,numberBefore=raw.slice(0,at).replace(/\D/g,'').length,formatted=normalizePKInput(raw);
  if(raw!==formatted){el.value=formatted;const pos=digitCaret(formatted,numberBefore);try{el.setSelectionRange(pos,pos);}catch(_){}}
 });
 el.addEventListener('blur',()=>{el.value=normalizePKInput(el.value);});
}
const formatPK=m=>Math.floor(m/1000)+'+'+String(m%1000).padStart(3,'0');
function xy(p){return [p.lng,p.lat].map(Number);}
function dist(a,b){const r=Math.PI/180;return 6371000*Math.hypot((a.lon-b.lon)*r*Math.cos((a.lat+b.lat)/2*r),(a.lat-b.lat)*r);}
function valid(lon,lat){return Number.isFinite(lon)&&Number.isFinite(lat)&&lon>=-19&&lon<=5&&lat>=27&&lat<=44;}
function markers(data,road,km,province){
 if(!Array.isArray(data))throw Error('Respuesta IGN inesperada.');
 const hits=data.filter(x=>x.type==='portal'&&String(x.provinceCode).padStart(2,'0')===province&&Number(x.portalNumber)===km&&norm(x.address).split(/\s+KM\s+/)[0]===road&&norm(x.address).includes(' KM ')&&!x.noNumber&&x.lat!=null&&x.lng!=null&&valid(...xy(x))).map(x=>({lon:Number(x.lng),lat:Number(x.lat),muni:x.muni||'',id:x.id}));
 if(!hits.length)throw Error(road+' PK '+km+': ningún hito coincidente en provincia '+province+'. Revisa carretera, PK y provincia.');
 if(hits.some(a=>hits.some(b=>dist(a,b)>100)))throw Error('Hitos ambiguos o separados más de 100 m en PK '+km+'. No se puede elegir automáticamente.');
 return {lon:hits.reduce((s,p)=>s+p.lon,0)/hits.length,lat:hits.reduce((s,p)=>s+p.lat,0)/hits.length,count:hits.length,muni:hits[0].muni,km,hits};
}
async function query(road,km,province,signal){
 const url=API+'?'+new URLSearchParams({q:road+' '+km,limit:'20'});
 const r=await fetch(url,{signal,cache:'no-store'});if(!r.ok)throw Error('IGN HTTP '+r.status);
 return markers(await r.json(),road,km,province);
}
function estimate(m,a,b){
 if(m===a.km*1000)return {...a,pk:m,estimated:a.count>1};
 if(!b||b.km!==a.km+1)throw Error('Falta el hito siguiente.');
 const d=dist(a,b);
 if(d<100||d>1300)throw Error('Separación entre hitos incompatible o dudosa ('+Math.round(d)+' m): requiere geometría vectorial.');
 const t=(m-a.km*1000)/1000;
 return {pk:m,lon:a.lon+(b.lon-a.lon)*t,lat:a.lat+(b.lat-a.lat)*t,estimated:true,muni:a.muni};
}
/* Reconstrucción orientativa mediante hitos enlazados a la red IGR-RT. */
const RT='https://api-features.idee.es/collections/';
function along(line){const s=[0];for(let i=1;i<line.length;i++)s.push(s[i-1]+dist(line[i-1],line[i]));return s;}
function at(line,s,d){if(d<=0)return line[0];if(d>=s.at(-1))return line.at(-1);let i=1;while(s[i]<d)i++;const t=(d-s[i-1])/(s[i]-s[i-1]||1),a=line[i-1],b=line[i];return {lon:a.lon+(b.lon-a.lon)*t,lat:a.lat+(b.lat-a.lat)*t};}
function cut(line,s,a,b){if(a>b)return cut(line,s,b,a).reverse();return [at(line,s,a),...line.filter((p,i)=>s[i]>a&&s[i]<b),at(line,s,b)];}
function snap(line,s,p){let best={err:Infinity,d:0};const k=Math.cos(p.lat*Math.PI/180);for(let i=1;i<line.length;i++){const a=line[i-1],b=line[i],dx=(b.lon-a.lon)*k,dy=b.lat-a.lat;const t=Math.max(0,Math.min(1,(((p.lon-a.lon)*k)*dx+(p.lat-a.lat)*dy)/(dx*dx+dy*dy||1)));const q={lon:a.lon+(b.lon-a.lon)*t,lat:a.lat+(b.lat-a.lat)*t},err=dist(q,p);if(err<best.err)best={err,d:s[i-1]+t*(s[i]-s[i-1])};}return best;}
const pkDir=(p)=>String(p.sentidopk||'').split('/').pop();
function point(c){return {lon:Number(c[0]),lat:Number(c[1])};}
function identify(features,entry,dir){
 const tag=dir===1?'inDirection':'inOppositeDirection';
 const ids=new Map(entry.hits.map(h=>[String(h.id),h]));
 const hits=features.filter(f=>{const p=f.properties||{},h=ids.get(String(p.id_pk));return h&&f.geometry?.type==='Point'&&Number(p.numero)===entry.km&&Number(p.tipo_porpk)===2&&pkDir(p)===tag&&p.localid_tramo&&p.localid_vial&&dist(h,point(f.geometry.coordinates))<15;});
 if(hits.length!==1)throw Error('No hay un hito inequívoco para PK '+entry.km+' en sentido '+(dir===1?'creciente':'decreciente')+'.');
 return {p:point(hits[0].geometry.coordinates),edge:hits[0].properties.localid_tramo,road: hits[0].properties.localid_vial};
}
async function features(collection,bbox,signal){
 const url=RT+collection+'/items?'+new URLSearchParams({bbox:bbox.join(','),limit:'1000',f:'json'});
 const res=await fetch(url,{signal,cache:'no-store'});if(!res.ok)throw Error('IGR-RT HTTP '+res.status);
 const v=await res.json();if(v.type!=='FeatureCollection'||!Array.isArray(v.features))throw Error('Respuesta vectorial no válida.');
 if(v.links?.some(l=>l.rel==='next')||Number(v.numberMatched)>v.features.length)throw Error('Consulta vectorial incompleta: reduce el tramo.');
 return v.features;
}
function routeBetween(raw,a,b){
 if(a.road!==b.road)throw Error('Los hitos no pertenecen al mismo vial IGN.');
 const edges=new Map();
 for(const f of raw){const p=f.properties||{},form=String(p.formofway_href||'').split('/').pop();
 if(f.geometry?.type!=='LineString'||p.surfacecategory!=='paved'||!['freeway','motorway'].includes(form)||p.functionalclass!=='mainRoad')continue;
 const line=f.geometry.coordinates.map(point);if(line.length<2||line.some(p=>!valid(p.lon,p.lat)))continue;
 const s=along(line);if(s.at(-1)<=0)continue;edges.set(String(f.id),{line,s,L:s.at(-1),form});}
 const ea=edges.get(a.edge),eb=edges.get(b.edge);if(!ea||!eb||ea.form!==eb.form)throw Error('El tronco asociado a los hitos no está disponible.');
 const sa=snap(ea.line,ea.s,a.p),sb=snap(eb.line,eb.s,b.p);if(sa.err>12||sb.err>12)throw Error('Hito separado de su eje más de 12 m.');
 const graph=new Map(),key=p=>p.lon.toFixed(7)+','+p.lat.toFixed(7);
 function link(u,v,line,L){if(u===v||L<=0.0001)return;for(const [x,y,coords] of [[u,v,line],[v,u,line.slice().reverse()]]){if(!graph.has(x))graph.set(x,[]);graph.get(x).push({to:y,line:coords,L});}}
 let start,end;
 for(const [id,e] of edges){if(e.form!==ea.form)continue;
 const cuts=[{d:0,k:key(e.line[0])},{d:e.L,k:key(e.line.at(-1))}];
 function insert(s,name){if(s.d<0.0001)return cuts[0].k;if(e.L-s.d<0.0001)return cuts[1].k;const other=cuts.find(c=>Math.abs(c.d-s.d)<0.0001);if(other)return other.k;cuts.push({d:s.d,k:name});return name;}
 if(id===a.edge)start=insert(sa,'@inicio');if(id===b.edge)end=insert(sb,'@fin');
 cuts.sort((x,y)=>x.d-y.d);for(let j=1;j<cuts.length;j++){const x=cuts[j-1],y=cuts[j];link(x.k,y.k,cut(e.line,e.s,x.d,y.d),y.d-x.d);}
 }
 if(!start||!end||start===end)throw Error('Los hitos no delimitan un eje.');
 const routes=[];let steps=0;function dfs(u,visited,path,L){if(++steps>15000)throw Error('Red demasiado compleja.');if(L>1400||routes.length>1)return;if(u===end){if(L>=600)routes.push({path,L});return;}for(const e of graph.get(u)||[]){if(visited.has(e.to))continue;visited.add(e.to);dfs(e.to,visited,[...path,e],L+e.L);visited.delete(e.to);}}
 dfs(start,new Set([start]),[],0);
 if(routes.length!==1)throw Error(routes.length?'Hay más de un recorrido compatible entre hitos.':'No se encuentra una conexión continua entre hitos.');
 const line=routes[0].path.flatMap((e,i)=>i?e.line.slice(1):e.line);if(line.length<2)throw Error('Eje insuficiente.');
 return line;
}
async function reconstruct(entries,dir,a,b,signal){
 const intervals=await Promise.all(entries.slice(0,-1).map(async (x,i)=>{
 const y=entries[i+1];if(y.km!==x.km+1)throw Error('Faltan hitos intermedios.');
 const all=[...x.hits,...y.hits],xs=all.map(p=>p.lon),ys=all.map(p=>p.lat);
 const bbox=[Math.min(...xs)-.004,Math.min(...ys)-.003,Math.max(...xs)+.004,Math.max(...ys)+.003];
 const [ms,rs]=await Promise.all([features('markerpost',bbox,signal),features('roadlink',bbox,signal)]);
 const selected=routeBetween(rs,identify(ms,x,dir),identify(ms,y,dir));
 let other=null;try{other=routeBetween(rs,identify(ms,x,-dir),identify(ms,y,-dir));}catch(_){}
 const low=Math.max(Math.min(a,b),x.km*1000),high=Math.min(Math.max(a,b),y.km*1000);
 function trim(line){const s=along(line),len=s.at(-1);return cut(line,s,len*(low/1000-x.km),len*(high/1000-x.km));}
 return {selected:trim(selected),other:other?trim(other):null,km:x.km,full:selected};
 }));
 function combine(key){const lines=intervals.map(v=>v[key]);if(lines.some(v=>!v))return null;for(let i=1;i<lines.length;i++)if(dist(lines[i-1].at(-1),lines[i][0])>2)throw Error('Discontinuidad entre ejes kilométricos.');const line=lines.flatMap((v,i)=>i?v.slice(1):v);return dir===1?line:line.reverse();}
 const selected=combine('selected');let other=null;try{other=combine('other');}catch(_){}
 return {selected,other,length:along(selected).at(-1),pieces:intervals};
}
// Calibración independiente en cada intervalo de PK, también en sentido decreciente.
function axisSlice(axis,a,b){
 const lo=Math.min(a,b),hi=Math.max(a,b),lines=[];
 for(const q of axis.pieces){
  const k=q.km*1000,l=Math.max(lo,k),h=Math.min(hi,k+1000);
  if(l>h)continue;
  const ss=along(q.full),L=ss.at(-1);
  lines.push(cut(q.full,ss,L*(l-k)/1000,L*(h-k)/1000));
 }
 if(!lines.length||lo<axis.pieces[0].km*1000||hi>(axis.pieces.at(-1).km+1)*1000)throw Error('PK fuera del eje reconstruido.');
 const line=lines.flatMap((v,i)=>i?v.slice(1):v);
 return a<=b?line:line.reverse();
}
function pointAtPK(axis,m){return axisSlice(axis,m,m)[0];}
function proposalData(model){
 if(!model||!Array.isArray(model.rows)||!Array.isArray(model.panels))return null;
 const items=[...model.rows.map((r,i)=>({s:r.s,label:'S'+String(i+1).padStart(2,'0'),name:catalog[r.key][0]+(r.value?' · '+r.value:'')+(r.qty===2?' · 2 márgenes':'' )})),
 ...model.panels.map((r,i)=>({s:r.s,label:'P'+String(i+1).padStart(2,'0'),name:model.panelCode}))].sort((a,b)=>a.s-b.s);
 const stages=[['Preseñalización',Math.min(model.start,...items.map(x=>x.s)),model.start,'#facc15'],['Transición',model.start,model.end,'#f97316'],['Resguardo',model.end,0,'#fb923c'],['Obra',0,model.len,'#ef4444'],['Recuperación',model.len,Math.max(model.len+model.recovery,...items.map(x=>x.s)),'#22c55e']].filter(v=>v[2]>v[1]);
 const start=Math.min(model.start,0,...items.map(x=>x.s)),end=Math.max(model.len+model.recovery,...items.map(x=>x.s));
 if(![start,end,...items.map(x=>x.s),...stages.flatMap(v=>v.slice(1,3))].every(Number.isFinite)||start>=end)return null;
 return {road:norm(model.road),pk:model.pk,dir:model.dir,len:model.len,items,stages,start,end};
}
function activeProposal(){
 try{return document.getElementById('output').classList.contains('hidden')?null:proposalData(M);}catch(_){return null;}
}
function projectProposal(axis,proposal,a,dir){
 const pk=s=>a+dir*s;
 const groups=new Map();
 for(const x of proposal.items){
  if(!groups.has(x.s))groups.set(x.s,[]);
  groups.get(x.s).push(x);
 }
 return {stages:proposal.stages.map(([label,l,h,color])=>({label,color,line:axisSlice(axis,pk(l),pk(h))})),
  markers:[...groups].map(([s,items],i)=>({s,pk:Math.round(pk(s)),items,number:i+1,...pointAtPK(axis,pk(s))}))};
}
function showMap(out,pts,axis,plan,comparisonLabels=null,axisComparison=false,customLegend=null,implantation=null){
 const merc=p=>({x:p.lon*20037508.34/180,y:Math.log(Math.tan(Math.PI/4+p.lat*Math.PI/360))*20037508.34/Math.PI});
 const p=pts.map(merc),all=[...pts,...(axis?.selected||[]),...(axis?.other||[]),...(implantation?.extent||implantation?.points||[])].map(merc),xs=all.map(v=>v.x),ys=all.map(v=>v.y),cx=(Math.min(...xs)+Math.max(...xs))/2,cy=(Math.min(...ys)+Math.max(...ys))/2;
 const pad=implantation?.padding??200,h=Math.max(implantation?.minHeight??300,Math.max(...ys)-Math.min(...ys)+pad,(Math.max(...xs)-Math.min(...xs)+pad)/1.5),w=h*1.5;
 const left=cx-w/2,bottom=cy-h/2,top=cy+h/2;
 const map=document.createElement('div');map.style.cssText='position:relative;aspect-ratio:3/2;background:#e8eef4;overflow:hidden;border-radius:8px;margin:10px 0';
 const img=document.createElement('img');img.alt='Ortofotografía PNOA del entorno estimado';img.style.cssText='width:100%;height:100%;display:block;object-fit:fill';
 const imageURL=WMS+'?'+new URLSearchParams({SERVICE:'WMS',VERSION:'1.1.1',REQUEST:'GetMap',LAYERS:'OI.OrthoimageCoverage',STYLES:'',SRS:'EPSG:3857',BBOX:[left,bottom,left+w,top].join(','),WIDTH:'900',HEIGHT:'600',FORMAT:'image/jpeg'});
 map.append(img);
 const overlay=document.createElement('div');overlay.style.cssText='position:absolute;inset:0;pointer-events:none';
 if(axis&&!implantation?.paths){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 900 600');svg.style.cssText='position:absolute;width:100%;height:100%;inset:0';svg.setAttribute('aria-label','Ejes de la carretera');for(const [line,color,width] of (axisComparison?[[axis.selected,'#ffb000',6],[axis.other,'#38bdf8',2]]:[[axis.other,'#38bdf8',4],[axis.selected,'#ffb000',6],...(plan?.stages||[]).map(t=>[t.line,t.color,7])])){if(!line)continue;const path=document.createElementNS(ns,'polyline');path.setAttribute('points',line.map(merc).map(v=>((v.x-left)/w*900).toFixed(2)+','+((top-v.y)/h*600).toFixed(2)).join(' '));path.setAttribute('fill','none');path.setAttribute('stroke',color);path.setAttribute('stroke-width',width);path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');if(axisComparison&&line===axis.other)path.setAttribute('stroke-dasharray','7 4');svg.append(path);}overlay.append(svg);}
 if(implantation){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 900 600');svg.style.cssText='position:absolute;width:100%;height:100%;inset:0';
  for(const path of implantation.paths||[]){
   const points=path.line.map(merc).map(v=>((v.x-left)/w*900).toFixed(2)+','+((top-v.y)/h*600).toFixed(2)).join(' ');
   for(const [color,width,dash] of [[path.outline,path.width+2,null],[path.color,path.width,path.dash]]){
    if(!color)continue;const el=document.createElementNS(ns,'polyline');el.setAttribute('points',points);el.setAttribute('stroke',color);el.setAttribute('stroke-width',width);el.setAttribute('fill','none');el.setAttribute('stroke-linecap','round');el.setAttribute('stroke-linejoin','round');if(dash)el.setAttribute('stroke-dasharray',dash);svg.append(el);
   }
  }
  for(const item of [...implantation.points.filter(p=>p.id!==implantation.selected),...implantation.points.filter(p=>p.id===implantation.selected)]){
   const v=merc(item),x=(v.x-left)/w*900,y=(top-v.y)/h*600,selected=item.id===implantation.selected,color=placementColor(item.kind);
   const dot=document.createElementNS(ns,'circle');dot.setAttribute('cx',x);dot.setAttribute('cy',y);dot.setAttribute('r',selected?'8':item.kind==='cone'||item.kind==='baliza'?'3.5':'5.5');dot.setAttribute('fill',color);dot.setAttribute('stroke',selected?'#111827':'#fff');dot.setAttribute('stroke-width',selected?'3':'1.5');svg.append(dot);
   if(selected){const title=document.createElementNS(ns,'text');title.setAttribute('x',x+11);title.setAttribute('y',y-10);title.setAttribute('font-size','15');title.setAttribute('font-weight','bold');title.setAttribute('fill','#142c42');title.setAttribute('stroke','#fff');title.setAttribute('stroke-width','4');title.setAttribute('paint-order','stroke');title.textContent=item.id;svg.append(title);}
  }overlay.append(svg);
 }
 if(plan){for(const m of plan.markers){const v=merc(m),dot=document.createElement('span');dot.textContent=String(m.number);dot.title=m.items.map(x=>x.label+' '+x.name).join(' / ');dot.style.cssText='position:absolute;transform:translate(-50%,-50%);background:#fff;color:#172c42;border:1.5px solid #172c42;border-radius:50%;min-width:18px;height:18px;display:grid;place-items:center;font-size:10px;font-weight:bold;box-shadow:0 1px 3px #0008;left:'+((v.x-left)/w*100)+'%;top:'+((top-v.y)/h*100)+'%';overlay.append(dot);}}
 p.forEach((v,i)=>{const dot=document.createElement('span');dot.textContent=comparisonLabels?comparisonLabels[i]:(i?'F':'I');dot.style.cssText='position:absolute;transform:translate(-50%,-90%);background:'+(comparisonLabels&&i?'#be123c':'#173e62')+';color:white;border:2px solid white;border-radius:50%;width:26px;height:26px;display:grid;place-items:center;font-weight:bold;box-shadow:0 1px 5px #0008;left:'+((v.x-left)/w*100)+'%;top:'+((top-v.y)/h*100)+'%';if(comparisonLabels){
  const anchor=document.createElement('span');anchor.style.cssText='position:absolute;width:8px;height:8px;border:1.5px solid white;border-radius:50%;background:'+(i?'#be123c':'#173e62')+';transform:translate(-50%,-50%);left:'+((v.x-left)/w*100)+'%;top:'+((top-v.y)/h*100)+'%';overlay.append(anchor);
  dot.style.transform=i?'translate(5px,-50%)':'translate(calc(-100% - 5px),-50%)';dot.style.width='22px';dot.style.height='22px';
 }overlay.append(dot);});
 map.append(overlay);img.onerror=()=>{img.style.visibility='hidden';const note=document.createElement('span');note.textContent='PNOA no disponible';note.style.cssText='position:absolute;top:3px;left:5px;color:#142c42;background:white;padding:3px;font-size:12px';map.append(note);};img.src=imageURL;
 out.append(map);const attr=document.createElement('small');attr.textContent=customLegend|| (axisComparison?'PNOA / IGN · naranja: eje reconstruido del visor · azul discontinuo: eje IGN original · C: estación del observador. Contrasta ambos con la ortofoto.':comparisonLabels?'PNOA / IGN · O: original (azul) · A: alternativa (rojo) · eje naranja. Posiciones sobre el eje, no en el margen.':plan?'PNOA / IGN · azul: calzada opuesta (si disponible) · I/F: inicio y fin de obra · números: estaciones longitudinales (no márgenes).':axis?'PNOA / IGN · naranja: calzada seleccionada · azul: calzada opuesta (si disponible) · I/F: inicio y final.':'PNOA / IGN · I/F: extremos aproximados, sin eje acreditado.');attr.className='hint';out.append(attr);
}
// Implantación aproximada: eje original IGR-RT, sin la regularización gráfica del visor.
function placementColor(kind){return ({sign:'#16a34a',panel:'#facc15',cone:'#f97316',baliza:'#a855f7'})[kind]||'#64748b';}
function placementPosition(line,ref,station,offset){
 if(!Number.isFinite(station)||!Number.isFinite(offset)||station<line[0].s-1e-5||station>line.at(-1).s+1e-5)throw Error('Elemento fuera del eje disponible.');
 const f=driverFrame(line,Math.max(line[0].s,Math.min(line.at(-1).s,station))),k=6371000*Math.PI/180,c=Math.cos(ref.lat*Math.PI/180);
 const lon=ref.lon+(f.x+offset*f.rx)/(k*c),lat=ref.lat+(f.y+offset*f.ry)/k;
 if(!valid(lon,lat))throw Error('Coordenadas fuera de rango.');
 return {lon,lat,heading:(Math.atan2(f.tx,f.ty)*180/Math.PI+360)%360};
}
function buildPlacement(axis,proposal,a,dir,model){
 const ref=pointAtPK(axis,a),line=driverAxis(axis,a,dir,proposal.start,proposal.end),raw=[];
 const pad=(n,l=2)=>String(n).padStart(l,'0');
 for(const q of allSigns(model)){
  const id='S'+pad(model.rows.indexOf(q.r)+1)+'-'+(q.side==='interior'?'I':'E');
  raw.push({id,kind:'sign',code:catalog[q.r.key][0],name:catalog[q.r.key][1]+(q.r.value!=null?' · '+q.r.value:''),s:q.s,x:q.x,side:q.side,fit:q.fit});
 }
 model.panels.forEach((q,i)=>raw.push({id:'P'+pad(i+1),kind:'panel',code:model.panelCode,name:'Panel direccional',s:q.s,x:q.x}));
 allCones(model).slice().sort((x,y)=>x.s-y.s||x.x-y.x).forEach((q,i)=>raw.push({id:'C'+pad(i+1,3),kind:'cone',code:'TB-6',name:'Cono',s:q.s,x:q.x}));
 if(model.longType!=='pending')model.longs.forEach((q,i)=>raw.push({id:'B'+pad(i+1,3),kind:'baliza',code:model.longType==='tb8'?'TB-8':model.longType==='tb9'?'TB-9':String(model.longType).toUpperCase(),name:'Balizamiento longitudinal',s:q.s,x:q.x}));
 const ids=new Set();
 return raw.sort((x,y)=>x.s-y.s||x.x-y.x).map(q=>{
  if(ids.has(q.id))throw Error('Identificador de elemento duplicado.');ids.add(q.id);
  const offset=q.x-model.w,pk=Math.round(a+dir*q.s),side=q.side||(q.x<0?'margen interior':q.x>2*model.w?'margen exterior':Math.abs(q.x-model.w)<.01?'línea entre carriles':q.x<model.w?'carril izquierdo':'carril derecho');
  const fit=q.fit===false?'No cabe en el espacio modelado':q.kind==='sign'?'Según sección modelada':'No comprobado en campo';
  return {...q,offset,pk,side,fit,...placementPosition(line,ref,q.s,offset)};
 });
}
// Corrección manual cartográfica, independiente de las dimensiones y del cálculo normativo.
function calibrationAt(cal,s){
 if(!cal.points.length)return cal.uniform;
 const p=cal.points;if(s<=p[0].s)return p[0].offset;if(s>=p.at(-1).s)return p.at(-1).offset;
 let j=1;while(p[j].s<s)j++;
 const a=p[j-1],b=p[j],t=(s-a.s)/(b.s-a.s);return a.offset+(b.offset-a.offset)*t;
}
function setCalibration(cal,station,value,mode){
 if(!Number.isFinite(station)||!Number.isFinite(value)||Math.abs(value)>10)throw Error('Corrección manual limitada a ±10 m.');
 const offset=Math.round(value*100)/100;
 if(mode==='uniform')return {uniform:offset,points:[]};
 const points=cal.points.filter(p=>Math.abs(p.s-station)>1e-5);
 if(points.length>=30)throw Error('Máximo 30 puntos de ajuste.');
 points.push({s:station,offset});points.sort((a,b)=>a.s-b.s);
 return {uniform:cal.uniform,points};
}
function calibratedPlacement(base,line,ref,cal){
 return base.map(p=>{const correction=calibrationAt(cal,p.s),total=p.offset+correction;return {...p,correction,totalOffset:total,...placementPosition(line,ref,p.s,total)};});
}
function calibrationPaths(line,ref,cal,lo,hi,laneWidth){
 const ss=[...new Set([...regularGrid(lo,hi,4),...line.filter(p=>p.s>lo&&p.s<hi).map(p=>p.s),...cal.points.filter(p=>p.s>lo&&p.s<hi).map(p=>p.s)])].sort((a,b)=>a-b);
 const path=(delta,corrected)=>ss.map(s=>placementPosition(line,ref,s,(corrected?calibrationAt(cal,s):0)+delta));
 return [{line:path(-laneWidth,true),color:'#ffffff',width:2,outline:'#334155'},{line:path(laneWidth,true),color:'#ffffff',width:2,outline:'#334155'},{line:path(0,true),color:'#22d3ee',width:4,outline:'#172033'},{line:path(0,false),color:'#f59e0b',width:1.8,dash:'7 5'}];
}
function placementGeoJSON(items,road,dir,cal={uniform:0,points:[]}){
 return {type:'FeatureCollection',name:'SEÑALOBRA · implantación estimada, no apta para replanteo',ajuste_cartografico:{modo:cal.points.length?'puntos':'uniforme',uniforme_m:cal.uniform,puntos:cal.points.map(p=>({estacion_m:p.s,correccion_m:p.offset})),interpolacion:'Lineal entre puntos; extremo más cercano fuera del intervalo. Positivo a la derecha según sentido de marcha.'},features:items.map(p=>({type:'Feature',geometry:{type:'Point',coordinates:[Number(p.lon.toFixed(7)),Number(p.lat.toFixed(7))]},properties:{id:p.id,tipo:p.kind,codigo:p.code,elemento:p.name,carretera:road,pk:formatPK(p.pk),sentido:dir===1?'creciente':'decreciente',estacion_m:Number(p.s.toFixed(2)),margen:p.side,offset_m:Number(p.offset.toFixed(2)),correccion_eje_m:Number((p.correction??0).toFixed(2)),offset_igr_m:Number((p.totalOffset??p.offset).toFixed(2)),estado:p.fit,referencia:'Eje IGR-RT con ajuste manual cartográfico, si procede; offset teórico respecto al centro supuesto de calzada. No apto para replanteo.'}}))};
}
function placementCSV(items,road,dir,cal={uniform:0,points:[]}){
 const safe=v=>'"'+String(v??'').replace(/^[=+@-]/,c=>"'"+c).replace(/"/g,'""')+'"';
 const cols=['ID','Tipo','Código','Elemento','Carretera','PK estimado','Sentido','Estación m','Margen','Offset modelo m (+ derecha)','Corrección eje m','Offset total IGR m','Longitud WGS84','Latitud WGS84','Estado','Advertencia'];
 const values=placementGeoJSON(items,road,dir,cal).features.map(f=>{const p=f.properties;return [p.id,p.tipo,p.codigo,p.elemento,p.carretera,p.pk,p.sentido,p.estacion_m,p.margen,p.offset_m,p.correccion_eje_m,p.offset_igr_m,f.geometry.coordinates[0],f.geometry.coordinates[1],p.estado,p.referencia];});
 return '\ufeff'+[cols,...values].map(row=>row.map(v=>typeof v==='number'?String(v):safe(v)).join(';')).join('\r\n');
}
function attachPlacement(out,axis,proposal,a,dir,model,parentSignal,initialCal={uniform:0,points:[]},onCalibration=()=>{}){
 const panel=document.createElement('details');panel.className='configGroup';
 panel.innerHTML='<summary>Implantación georreferenciada · ensayo</summary><p class="notice">Se parte del eje IGR-RT como centro supuesto de la calzada. Puedes ajustarlo manualmente sobre la ortofoto y se aplican los desplazamientos transversales de la sección configurada. No se conocen los bordes reales, peraltes, obstáculos ni anchuras medidas. Coordenadas aproximadas, no aptas para replanteo ni para certificar implantación.</p><p data-place-status class="hint" role="status" aria-live="polite"></p><div data-place-controls hidden><div class="two"><div><label>Elementos<select data-place-kind><option value="all">Todos</option><option value="sign">Señales</option><option value="panel">Paneles</option><option value="cone">Conos</option><option value="baliza">Balizas</option></select></label></div><div><label>Escala del mapa<select data-place-scale><option value="detail">Detalle local</option><option value="overview">Todo el ámbito</option></select></label></div></div><label>Elemento<select data-place-select></select></label><p data-place-info class="hint" aria-live="polite"></p><div data-place-map></div><details class="configGroup" open><summary>Ajuste transversal de la calzada</summary><p class="hint">Compara el eje cian y los bordes blancos teóricos de los carriles con la ortofoto. Elige un ajuste uniforme o fija correcciones en los PK de los elementos seleccionados. En modo local se interpola entre puntos y se prolonga el valor extremo fuera de ellos. No modifica los planos esquemáticos, cálculos, ni visor de visibilidad.</p><label>Modo de edición<select data-cal-mode><option value="uniform">Uniforme · sustituye los puntos</option><option value="local">Local · PK del elemento</option></select></label><div class="two" style="align-items:end"><div><label>Corrección del eje (m)<input data-cal-offset type="number" min="-10" max="10" step="0.01" value="0"></label></div><button type="button" data-cal-apply>Aplicar ajuste</button></div><div class="buttons"><button type="button" class="secondary" data-cal-minus>−0,25 m · izquierda</button><button type="button" class="secondary" data-cal-plus>+0,25 m · derecha</button><button type="button" class="secondary" data-cal-delete>Eliminar punto actual</button><button type="button" class="secondary" data-cal-reset>Restablecer eje IGN</button></div><p data-cal-info class="hint" role="status" aria-live="polite"></p><div data-cal-points></div></details><div class="buttons"><button type="button" class="secondary" data-place-csv>CSV · todos los elementos</button><button type="button" class="secondary" data-place-json>GeoJSON · todos los elementos</button></div><p class="hint">WGS84 (longitud, latitud). Offset respecto al eje supuesto: positivo a la derecha y negativo a la izquierda según el sentido de marcha. Las posiciones se exportan como centros teóricos, con la corrección del eje y el offset total respecto al IGN. Guarda la obra en Mis proyectos para conservar el ajuste y recuperarlo más adelante. Sin guardar, se pueden perder los cambios. No son coordenadas topográficas.</p></div>';
 const status=panel.querySelector('[data-place-status]'),controls=panel.querySelector('[data-place-controls]'),kind=panel.querySelector('[data-place-kind]'),scale=panel.querySelector('[data-place-scale]'),select=panel.querySelector('[data-place-select]'),info=panel.querySelector('[data-place-info]'),map=panel.querySelector('[data-place-map]');
 let items=null,baseItems=null,list=[],ref=null,rawLine=null,cal=initialCal;
 const calMode=panel.querySelector('[data-cal-mode]'),calOffset=panel.querySelector('[data-cal-offset]'),calInfo=panel.querySelector('[data-cal-info]'),calPoints=panel.querySelector('[data-cal-points]'),calDelete=panel.querySelector('[data-cal-delete]');
 const fmt=n=>Number(n.toFixed(2)).toLocaleString('es-ES');
 const draw=()=>{
  map.replaceChildren();if(!list.length){info.textContent='Sin elementos de esta clase.';return;}
  const item=list[Number(select.value)]||list[0],detail=scale.value==='detail';
  info.textContent=item.id+' · '+item.code+' · PK '+formatPK(item.pk)+' · '+item.side+' · offset modelo '+fmt(item.offset)+' m · corrección eje '+fmt(item.correction)+' m · '+item.fit;
  calOffset.value=String(Number(item.correction.toFixed(2)));calDelete.disabled=!cal.points.some(p=>Math.abs(p.s-item.s)<1e-5);
  const lo=detail?Math.max(proposal.start,item.s-55):proposal.start,hi=detail?Math.min(proposal.end,item.s+55):proposal.end;
  const line=axisSlice(axis,a+dir*lo,a+dir*hi),points=list.filter(p=>p.s>=lo-1e-6&&p.s<=hi+1e-6);
  const extent=baseItems.filter(p=>p.s>=lo-1e-6&&p.s<=hi+1e-6),paths=calibrationPaths(rawLine,ref,cal,lo,hi,model.w);
  showMap(map,[],{selected:line,other:null},null,null,false,'PNOA / IGN · naranja discontinuo: eje original · cian: centro ajustado · blanco: bordes de carriles teóricos · verde: señales · amarillo: paneles · naranja: conos · violeta: balizas.',{points,paths,extent,selected:item.id,padding:detail?65:160,minHeight:detail?85:300});
  drawCalibrationList();
 };
 const fill=()=>{
  list=items.filter(p=>kind.value==='all'||p.kind===kind.value);select.replaceChildren();
  list.forEach((p,i)=>{const o=document.createElement('option');o.value=String(i);o.textContent=p.id+' · '+p.code+' · '+formatPK(p.pk)+' · '+p.side;select.append(o);});
  select.disabled=!list.length;draw();
 };
 function drawCalibrationList(){
  calPoints.replaceChildren();
  calInfo.textContent=cal.points.length?cal.points.length+' puntos de ajuste · interpolación lineal.':'Ajuste uniforme: '+fmt(cal.uniform)+' m. El desplazamiento es cartográfico, no topográfico.';
  for(const p of cal.points){
   const line=document.createElement('div');line.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;margin:4px 0';
   const label=document.createElement('span');label.textContent='PK '+formatPK(Math.round(a+dir*p.s))+' · '+fmt(p.offset)+' m';
   const btn=document.createElement('button');btn.type='button';btn.className='secondary';btn.textContent='Eliminar';btn.addEventListener('click',()=>updateCalibration({...cal,points:cal.points.filter(q=>q!==p)}));line.append(label,btn);calPoints.append(line);
  }
 }
 function updateCalibration(next){
  if(parentSignal.aborted||!baseItems)return;
  try{
   const selected=list[Number(select.value)]?.id;const nextItems=calibratedPlacement(baseItems,rawLine,ref,next);
   cal=next;items=nextItems;onCalibration(cal);list=items.filter(p=>kind.value==='all'||p.kind===kind.value);
   const i=list.findIndex(p=>p.id===selected);if(i>=0)select.value=String(i);
   draw();if(!list.length)drawCalibrationList();
  }catch(e){calInfo.textContent='No se aplica: '+e.message;}
 }
 function applyCalibration(delta=0){
  const item=list[Number(select.value)]||list[0];if(!item||parentSignal.aborted)return;
  const input=Number(calOffset.value);
  if(!calOffset.value||!calOffset.checkValidity()||!Number.isFinite(input)){calInfo.textContent='Introduce una corrección de −10 a +10 m.';return;}
  const value=delta?Math.max(-10,Math.min(10,Number((input+delta).toFixed(2)))):input;
  try{updateCalibration(setCalibration(cal,item.s,value,calMode.value));}catch(e){calInfo.textContent=e.message;}
 }
 panel.querySelector('[data-cal-apply]').addEventListener('click',()=>applyCalibration());
 panel.querySelector('[data-cal-minus]').addEventListener('click',()=>applyCalibration(-.25));
 panel.querySelector('[data-cal-plus]').addEventListener('click',()=>applyCalibration(.25));
 panel.querySelector('[data-cal-reset]').addEventListener('click',()=>updateCalibration({uniform:0,points:[]}));
 calDelete.addEventListener('click',()=>{const item=list[Number(select.value)]||list[0];if(item)updateCalibration({...cal,points:cal.points.filter(p=>Math.abs(p.s-item.s)>1e-5)});});
 function exportFile(format){
  if(parentSignal.aborted||!items)return;
  const road=proposal.road,base='senalobra-implantacion-estimada-'+road+'-'+a;
  if(format==='csv')download(base+'.csv',placementCSV(items,road,dir,cal),'text/csv;charset=utf-8');
  else download(base+'.geojson',JSON.stringify(placementGeoJSON(items,road,dir,cal),null,2),'application/geo+json');
 }
 kind.addEventListener('change',fill);scale.addEventListener('change',draw);select.addEventListener('change',draw);
 panel.querySelector('[data-place-csv]').addEventListener('click',()=>exportFile('csv'));panel.querySelector('[data-place-json]').addEventListener('click',()=>exportFile('geojson'));
 panel.addEventListener('toggle',()=>{
  if(!panel.open||items||parentSignal.aborted||!panel.isConnected)return;
  try{
   baseItems=buildPlacement(axis,proposal,a,dir,model);ref=pointAtPK(axis,a);rawLine=driverAxis(axis,a,dir,proposal.start,proposal.end);items=calibratedPlacement(baseItems,rawLine,ref,cal);
   status.textContent=['sign','panel','cone','baliza'].map((k,i)=>items.filter(p=>p.kind===k).length+' '+['señales','paneles','conos','balizas'][i]).join(' · ');
   controls.hidden=false;kind.value='sign';fill();
  }catch(e){items=null;controls.hidden=true;status.textContent='Implantación no disponible: '+e.message;}
 });
 out.append(panel);
}
function renderProposal(out,plan){
 const legend=document.createElement('div');legend.style.cssText='display:flex;flex-wrap:wrap;gap:6px 12px;margin:6px 0;font-size:12px';
 for(const stage of plan.stages){const item=document.createElement('span');const sw=document.createElement('i');sw.style.cssText='display:inline-block;width:12px;height:9px;margin-right:4px;background:'+stage.color+';border:1px solid #64748b';item.append(sw,stage.label);legend.append(item);}out.append(legend);
 const details=document.createElement('details');details.className='configGroup';const summary=document.createElement('summary');summary.textContent='PPKK de señales y paneles ('+plan.markers.length+' estaciones)';details.append(summary);
 const wrap=document.createElement('div');wrap.style.overflowX='auto';const table=document.createElement('table');
 const head=document.createElement('thead'),hr=document.createElement('tr');for(const v of ['N.º','Elemento','Estación (m)','PK estimado']){const th=document.createElement('th');th.textContent=v;hr.append(th);}head.append(hr);table.append(head);
 const body=document.createElement('tbody');for(const m of plan.markers){const tr=document.createElement('tr');for(const v of [m.number,m.items.map(x=>x.label+' '+x.name).join(' / '),Number(m.s.toFixed(2)),formatPK(m.pk)]){const td=document.createElement('td');td.textContent=v;tr.append(td);}body.append(tr);}table.append(body);wrap.append(table);details.append(wrap);out.append(details);
}

/* Perfil longitudinal orientativo del terreno: puntos sobre el eje IGR-RT,
   no cotas certificadas de la plataforma, ni análisis de visibilidad. */
const ELEV='https://api-processes.idee.es/processes/getElevation/execution';
function terrainSamples(axis,proposal,a,dir){
 const start=proposal.start,end=proposal.end,span=end-start;
 const step=Math.max(20,Math.ceil(span/400/5)*5);
 const ss=[start,end,0,proposal.len,...proposal.items.map(x=>x.s),...proposal.stages.flatMap(t=>t.slice(1,3))];
 for(let k=1;start+k*step<end;k++)ss.push(start+k*step);
 const stations=[...new Set(ss.map(v=>Number(v.toFixed(5))))].filter(v=>v>=start-0.00001&&v<=end+0.00001).sort((x,y)=>x-y);
 let d=0;
 const samples=stations.map((s,i)=>{
  const pk=a+dir*s;
  if(i)d+=along(axisSlice(axis,a+dir*stations[i-1],pk)).at(-1);
  return {s,pk,d,...pointAtPK(axis,pk)};
 });
 if(samples.length<2||samples.length>1000||!Number.isFinite(d)||d<1)throw Error('Eje insuficiente para obtener un perfil.');
 return {step,samples};
}
function elevationRequest(points){
 return {inputs:{crs:4326,formato:'geojson',geom:JSON.stringify({type:'FeatureCollection',features:points.map(p=>({type:'Feature',geometry:{type:'Point',coordinates:[Number(p.lon.toFixed(8)),Number(p.lat.toFixed(8))]},properties:{}}))}),withCoord:true,outputFormat:'array'}};
}
function readElevation(json,points){
 if(!json||!Array.isArray(json.values)||json.values.length!==points.length)throw Error('MDT05: número de cotas inesperado.');
 return json.values.map((v,i)=>{
  if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite)||dist(points[i],{lon:v[0],lat:v[1]})>0.5||v[2]<-500||v[2]>5000)throw Error('MDT05: coordenadas o cotas inválidas; no se completa el perfil.');
  return v[2];
 });
}
async function loadTerrain(samples,signal,progress){
 const result=[],N=50;
 for(let i=0;i<samples.length;i+=N){
  const batch=samples.slice(i,i+N);
  const r=await fetch(ELEV,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify(elevationRequest(batch)),signal,cache:'no-store'});
  if(!r.ok)throw Error('MDT05 HTTP '+r.status);
  const values=readElevation(await r.json(),batch);
  batch.forEach((p,j)=>result.push({...p,z:values[j]}));
  progress(result.length,samples.length);
 }
 return result;
}
// Interpolación exclusivamente para visualizar la malla de muestras o promediar
// pendientes del terreno en ventanas de 100 m de distancia cartográfica.
function interpolateProfile(points,d,key){
 if(d<=points[0].d)return points[0][key];
 if(d>=points.at(-1).d)return points.at(-1)[key];
 let i=1;while(points[i].d<d)i++;
 const a=points[i-1],b=points[i],f=(d-a.d)/(b.d-a.d||1);
 return a[key]+(b[key]-a[key])*f;
}
function terrainStats(points){
 const z=points.map(p=>p.z),total=points.at(-1).d,slopes=[];
 if(total>=100){
  const starts=[...points.filter(p=>p.d<=total-100).map(p=>p.d),total-100];
  for(const d of starts)slopes.push(interpolateProfile(points,d+100,'z')-interpolateProfile(points,d,'z')); // 100*dZ/100
 }
 return {min:Math.min(...z),max:Math.max(...z),delta:z.at(-1)-z[0],length:total,grade:slopes.length?[Math.min(...slopes),Math.max(...slopes)]:null};
}
function renderTerrain(container,points,proposal,step){
 const stats=terrainStats(points),nf=n=>Number(n.toFixed(1)).toLocaleString('es-ES'),signed=n=>(n>0?'+':'')+nf(n);
 const metric=document.createElement('p');metric.className='hint';
 metric.textContent='Cotas '+nf(stats.min)+'–'+nf(stats.max)+' m · desnivel neto '+signed(stats.delta)+' m · '+Math.round(stats.length)+' m sobre eje cartográfico.';
 container.append(metric);
 const width=520,height=244,L=55,R=15,T=23,B=47,W=width-L-R,H=height-T-B;
 const range=Math.max(5,stats.max-stats.min),z0=(stats.min+stats.max-range)/2-range*.08,z1=(stats.min+stats.max+range)/2+range*.08;
 const X=d=>L+W*d/stats.length,Y=z=>T+H*(z1-z)/(z1-z0);
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 '+width+' '+height);svg.setAttribute('role','img');svg.setAttribute('aria-label','Perfil del terreno MDT05, de PK '+formatPK(Math.round(points[0].pk))+' a PK '+formatPK(Math.round(points.at(-1).pk)));svg.style.cssText='display:block;width:100%;height:auto;background:#fff;border:1px solid #d5dee6;border-radius:8px';
 function add(tag,attrs,label){
  const el=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));if(label!=null)el.textContent=label;svg.append(el);return el;
 }
 add('rect',{x:L,y:T,width:W,height:H,fill:'#f1f5f9'});
 const findS=s=>points.find(p=>Math.abs(p.s-s)<0.00002);
 for(const [,s0,s1,color] of proposal.stages){
  const p=findS(s0),q=findS(s1);if(!p||!q)continue;
  add('rect',{x:X(p.d),y:T,width:Math.max(0,X(q.d)-X(p.d)),height:H,fill:color,opacity:.08});
  add('rect',{x:X(p.d),y:T+H,width:Math.max(0,X(q.d)-X(p.d)),height:5,fill:color});
 }
 for(let k=0;k<=4;k++){
  const z=z0+(z1-z0)*k/4,y=Y(z);
  add('line',{x1:L,x2:width-R,y1:y,y2:y,stroke:'#dae2e9','stroke-width':1});
  add('text',{x:L-6,y:y+4,'text-anchor':'end',fill:'#334155','font-size':13},nf(z));
 }
 add('text',{x:L,y:15,fill:'#334155','font-size':13},'Cota (m)');
 for(const [s,label] of [[0,'I'],[proposal.len,'F']]){
  const p=findS(s);if(!p)continue;
  add('line',{x1:X(p.d),x2:X(p.d),y1:T,y2:T+H,stroke:'#64748b','stroke-width':1.2,'stroke-dasharray':'4 3'});
  add('text',{x:X(p.d)+(label==='I'?-3:3),y:T+12,'text-anchor':label==='I'?'end':'start',fill:'#334155','font-weight':'bold','font-size':12},label);
 }
 add('polyline',{points:points.map(p=>X(p.d).toFixed(2)+','+Y(p.z).toFixed(2)).join(' '),fill:'none',stroke:'#173e62','stroke-width':2.3,'stroke-linejoin':'round'});
 const stationGroups=new Map();
 for(const item of proposal.items){const p=findS(item.s);if(!p)continue;if(!stationGroups.has(p))stationGroups.set(p,[]);stationGroups.get(p).push(item.label);}
 for(const [p,ids] of stationGroups){const mark=add('circle',{cx:X(p.d),cy:Y(p.z),r:3.3,fill:'#fff',stroke:'#173e62','stroke-width':1.4});const title=document.createElementNS(ns,'title');title.textContent=ids.join(' / ')+' · PK '+formatPK(Math.round(p.pk))+' · '+nf(p.z)+' m';mark.append(title);}
 for(let k=0;k<=2;k++){
  const d=stats.length*k/2,pk=interpolateProfile(points,d,'pk');
  add('text',{x:X(d),y:T+H+21,'text-anchor':k===0?'start':k===2?'end':'middle','font-size':13,fill:'#334155'},formatPK(Math.round(pk)));
 }
 add('text',{x:L+W/2,y:height-4,'text-anchor':'middle','font-size':12,fill:'#334155'},'PK nominal · sentido de marcha →');
 container.append(svg);
 const info=document.createElement('p');info.className='hint';info.textContent='I/F: inicio y fin de obra · círculos: estaciones de señalización · colores: zonas del mapa. '+points.length+' cotas (paso nominal '+step+' m, más estaciones y límites).';container.append(info);
 if(stats.grade){const p=document.createElement('p');p.className='hint';p.textContent='Pendiente media del terreno en ventanas de 100 m: '+signed(stats.grade[0])+' % a '+signed(stats.grade[1])+' % (en sentido de marcha).';container.append(p);}
 const detail=document.createElement('details');detail.className='configGroup';const summary=document.createElement('summary');summary.textContent='Cotas del terreno en estaciones de señalización';detail.append(summary);
 const wrap=document.createElement('div');wrap.style.overflowX='auto';const table=document.createElement('table');
 const th=document.createElement('thead'),hr=document.createElement('tr');for(const v of ['Elemento','PK estimado','Cota MDT (m)']){const el=document.createElement('th');el.textContent=v;hr.append(el);}th.append(hr);table.append(th);const tb=document.createElement('tbody');
 for(const [p,ids] of stationGroups){const tr=document.createElement('tr');for(const value of [ids.join(' / '),formatPK(Math.round(p.pk)),nf(p.z)]){const td=document.createElement('td');td.textContent=value;tr.append(td);}tb.append(tr);}table.append(tb);wrap.append(table);detail.append(wrap);container.append(detail);
}

// Cribado longitudinal 2D sobre MDT, no línea visual espacial ni comprobación normativa.
function profileScreen(points,target,D,eye,sign){
 const start=target.d-D;
 if(start<points[0].d-0.001)return {state:'Sin cobertura previa'};
 const z=interpolateProfile(points,start,'z')+eye;
 let clearance=Infinity,at=null;
 for(const p of points){
  if(p.d<=start||p.d>=target.d)continue;
  const line=z+(target.z+sign-z)*(p.d-start)/D;
  const c=line-p.z;
  if(c<clearance){clearance=c;at=p;}
 }
 if(!at)return {state:'Muestreo insuficiente'};
 return {state:clearance<=0?'Posible ocultación':'Sin corte en perfil muestreado',clearance,at};
}
function renderVisibility(container,points,proposal){
 const panel=document.createElement('details');panel.className='configGroup';
 panel.innerHTML='<summary>Visibilidad longitudinal · experimental</summary><p class="notice">Cribado 2D sobre el perfil del terreno, no sobre la rasante. No considera curvas en planta, obstáculos laterales, vegetación, estructuras ni orientación de señales. No acredita visibilidad ni cumplimiento normativo.</p><div class="two"><div><label>Distancia de ensayo (m)<input type="number" min="20" max="500" step="10" value="150"></label></div><div><label>Altura del ojo (m)<input type="number" min="0.5" max="3" step="0.1" value="1.1"></label></div><div><label>Altura del punto de señal (m)<input type="number" min="0.1" max="5" step="0.1" value="1.5"></label></div></div><p class="hint">Valores de ensayo editables, no prescripciones de la 8.3-IC. Se aplica una altura común a señales y paneles.</p><div></div>';
 const inputs=[...panel.querySelectorAll('input')],out=panel.lastElementChild;
 function draw(){
  out.replaceChildren();
  if(inputs.some(e=>!e.value||!e.checkValidity())){out.textContent='Introduce valores de ensayo válidos.';return;}
  const [D,eye,sign]=inputs.map(e=>Number(e.value));
  const table=document.createElement('table'),head=table.createTHead().insertRow();
  for(const name of ['Elemento / PK','Resultado','Holgura mínima (m)']){const th=document.createElement('th');th.textContent=name;head.append(th);}
  const body=table.createTBody(),groups=new Map();
  for(const item of proposal.items){const p=points.find(p=>Math.abs(p.s-item.s)<0.00002);if(!p)continue;if(!groups.has(p))groups.set(p,[]);groups.get(p).push(item.label);}
  for(const [p,ids] of groups){const v=profileScreen(points,p,D,eye,sign),tr=body.insertRow();for(const t of [ids.join(' / ')+' · '+formatPK(Math.round(p.pk)),v.state,Number.isFinite(v.clearance)?v.clearance.toFixed(2)+' (PK '+formatPK(Math.round(v.at.pk))+')':'—'])tr.insertCell().textContent=t;}
  const wrap=document.createElement('div');wrap.style.overflowX='auto';wrap.append(table);out.append(wrap);
 }
 inputs.forEach(e=>e.addEventListener('input',draw));panel.addEventListener('toggle',()=>{if(panel.open)draw();});container.append(panel);
}

// Ampliar únicamente el eje de análisis; no cambia el mapa ni las posiciones propuestas.
async function approachAxis(axis,proposal,a,dir,getEntries,signal){
 const first=a+dir*proposal.start,desired=Math.max(0,Math.min(9999999,first-dir*1000));
 const edge=dir===1?axis.pieces[0].km*1000:(axis.pieces.at(-1).km+1)*1000;
 let extended=axis,warning='';
 if((desired-edge)*dir<0){
  try{
   const entries=await getEntries(desired,edge,signal);
   const extra=await reconstruct(entries,dir,desired,edge,signal);
   const pieces=[...axis.pieces,...extra.pieces].sort((x,y)=>x.km-y.km);
   for(let i=1;i<pieces.length;i++){
    if(pieces[i].km!==pieces[i-1].km+1||dist(pieces[i-1].full.at(-1),pieces[i].full[0])>2)throw Error('Eje previo discontinuo.');
   }
   extended={...axis,pieces};
  }catch(e){warning='No se pudo ampliar el eje previo; se utiliza la cobertura ya localizada.';}
 }
 const min=extended.pieces[0].km*1000,max=(extended.pieces.at(-1).km+1)*1000;
 const start=(Math.max(min,Math.min(max,desired))-a)*dir;
 const coverage=along(axisSlice(extended,a+dir*start,first)).at(-1);
 return {axis:extended,proposal:{...proposal,start},coverage,warning};
}
function horizontalScreen(axis,startPK,targetPK,D){
 const path=axisSlice(axis,startPK,targetPK),ss=along(path),total=ss.at(-1);
 if(total<D-0.001)return {state:'Sin cobertura previa'};
 const line=cut(path,ss,Math.max(0,total-D),total),origin=line[0],end=line.at(-1);
 const rad=Math.PI/180,k=6371000*rad,scale=Math.cos((origin.lat+end.lat)/2*rad);
 const xy=p=>[(p.lon-origin.lon)*k*scale,(p.lat-origin.lat)*k];
 const coords=line.map(xy),[dx,dy]=coords.at(-1),L=Math.hypot(dx,dy);
 if(L<1)return {state:'Cuerda insuficiente'};
 let offset=0,furthest=coords[0];
 for(const p of coords){
  const t=Math.max(0,Math.min(1,(p[0]*dx+p[1]*dy)/(L*L)));
  const d=Math.hypot(p[0]-t*dx,p[1]-t*dy);
  if(d>offset){offset=d;furthest=p;}
 }
 return {state:'Indicador geométrico',offset,chord:L,coords,furthest};
}
function showCurve(out,v,label){
 const coords=v.coords,dx=coords.at(-1)[0],dy=coords.at(-1)[1],L=v.chord;
 // Rotar respecto a la cuerda, sin exageración transversal.
 const rot=p=>[(p[0]*dx+p[1]*dy)/L,(-p[0]*dy+p[1]*dx)/L];
 const points=coords.map(rot),xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
 const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
 const scale=Math.min(450/Math.max(1,x1-x0),170/Math.max(1,y1-y0));
 const X=x=>260+(x-(x0+x1)/2)*scale,Y=y=>110-(y-(y0+y1)/2)*scale;
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','0 0 520 230');svg.setAttribute('role','img');svg.setAttribute('aria-label','Eje y cuerda de aproximación a '+label);svg.style.cssText='display:block;width:100%;height:auto;background:#fff;border:1px solid #d5dee6;border-radius:8px';
 const add=(tag,attrs,t)=>{const e=document.createElementNS(svg.namespaceURI,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));if(t)e.textContent=t;svg.append(e);};
 add('line',{x1:X(0),y1:Y(0),x2:X(L),y2:Y(0),stroke:'#d97706','stroke-width':2,'stroke-dasharray':'6 4'});
 add('polyline',{points:points.map(p=>X(p[0])+','+Y(p[1])).join(' '),fill:'none',stroke:'#173e62','stroke-width':3,'stroke-linejoin':'round'});
 const f=rot(v.furthest),t=Math.max(0,Math.min(L,f[0]));
 add('line',{x1:X(t),y1:Y(0),x2:X(f[0]),y2:Y(f[1]),stroke:'#be123c','stroke-width':2});
 for(const [x,color] of [[0,'#173e62'],[L,'#be123c']])add('circle',{cx:X(x),cy:Y(0),r:5,fill:color});
 add('text',{x:16,y:20,fill:'#173e62','font-size':13},'Observador → señal · '+label);
 add('text',{x:16,y:218,fill:'#173e62','font-size':12},'Eje azul · cuerda discontinua · separación máxima roja');
 out.append(svg);
}
function attachHorizontal(out,context,proposal,a,dir,parentSignal){
 const panel=document.createElement('details');panel.className='configGroup';
 panel.innerHTML='<summary>Curvas en planta · análisis geométrico</summary><p class="notice">Separación máxima entre el eje cartográfico y la cuerda recta de aproximación. No representa una línea visual real ni determina ocultación: faltan márgenes, anchuras, obstáculos y posición efectiva de observador y señal.</p><label>Distancia de ensayo sobre el eje (m)<input type="number" min="20" max="500" step="10" value="150"></label><p class="hint" role="status"></p><div></div><label>Estación para el gráfico<select></select></label><div></div>';
 const input=panel.querySelector('input'),status=panel.querySelector('[role=status]'),results=status.nextElementSibling,select=panel.querySelector('select'),chart=panel.lastElementChild;
 let data=null,loading=false,rows=[];
 function graph(){chart.replaceChildren();const r=rows[Number(select.value)];if(r&&Number.isFinite(r.v.offset))showCurve(chart,r.v,r.label);}
 function draw(){
  results.replaceChildren();chart.replaceChildren();select.replaceChildren();rows=[];
  if(!data)return;
  if(!input.value||!input.checkValidity()){results.textContent='Introduce una distancia entre 20 y 500 m.';return;}
  const D=Number(input.value),groups=new Map();
  for(const item of proposal.items){if(!groups.has(item.s))groups.set(item.s,[]);groups.get(item.s).push(item.label);}
  const table=document.createElement('table'),head=table.createTHead().insertRow();
  for(const name of ['Elemento / PK','Separación máxima (m)','Cuerda (m)']){const th=document.createElement('th');th.textContent=name;head.append(th);}
  const body=table.createTBody();
  for(const [s,ids] of groups){
   const pk=a+dir*s,label=ids.join(' / ')+' · '+formatPK(Math.round(pk));
   const v=horizontalScreen(data.axis,a+dir*data.proposal.start,pk,D);
   const tr=body.insertRow();for(const t of [label,Number.isFinite(v.offset)?v.offset.toFixed(2):v.state,Number.isFinite(v.chord)?v.chord.toFixed(1):'—'])tr.insertCell().textContent=t;
   if(Number.isFinite(v.offset))rows.push({label,v});
  }
  const wrap=document.createElement('div');wrap.style.overflowX='auto';wrap.append(table);results.append(wrap);
  let worst=0;rows.forEach((r,i)=>{const option=document.createElement('option');option.value=String(i);option.textContent=r.label;select.append(option);if(r.v.offset>rows[worst].v.offset)worst=i;});
  select.disabled=!rows.length;if(rows.length){select.value=String(worst);graph();}
 }
 input.addEventListener('input',draw);select.addEventListener('change',graph);
 panel.addEventListener('toggle',async()=>{
  if(!panel.open||loading||data||parentSignal.aborted)return;
  loading=true;status.textContent='Comprobando cobertura previa…';
  try{data=await context();if(parentSignal.aborted||!panel.isConnected)return;status.textContent='Cobertura previa al ámbito: '+Math.round(data.coverage)+' m. '+data.warning;draw();}
  catch(e){if(!parentSignal.aborted)status.textContent='Análisis no disponible: '+e.message;}finally{loading=false;}
 });
 out.append(panel);
}

// Ensayo aislado: no cambia M, los cuadros, los planos ni las exportaciones.
function adjustmentPosition(proposal,item,delta,coverageStart){
 if(!item||!proposal.items.includes(item)||!/^S\d+$/.test(item.label))throw Error('Selecciona una señal.');
 if(!Number.isInteger(delta)||Math.abs(delta)>100)throw Error('Desplazamiento de ensayo: entre −100 y +100 m enteros.');
 const target=item.s+delta;
 if(target<coverageStart-1e-6||target>proposal.end+1e-6)throw Error('El nuevo PK queda fuera del ámbito cartográfico disponible.');
 const others=proposal.items.filter(x=>x!==item);
 if(delta&&others.some(x=>delta>0?x.s>item.s&&x.s<=target:x.s<item.s&&x.s>=target))throw Error('El desplazamiento alcanza o rebasa otra estación. Reduce la distancia de ensayo.');
 const coincident=others.some(x=>x.s===item.s);
 const gaps=s=>{
  const before=others.filter(x=>x.s<s).map(x=>s-x.s),after=others.filter(x=>x.s>s).map(x=>x.s-s);
  return [before.length?Math.min(...before):null,after.length?Math.min(...after):null];
 };
 return {target,coincident,before:gaps(item.s),after:gaps(target)};
}
function trialProfile(axis,startPK,targetPK,D){
 const path=axisSlice(axis,startPK,targetPK),ss=along(path),total=ss.at(-1);
 if(total<D-0.001)return null;
 // Mismas abscisas relativas y distancia física para las dos posiciones.
 const n=Math.ceil(D/10);
 return Array.from({length:n+1},(_,i)=>{
  const d=D*i/n;return {d,...at(path,ss,Math.max(0,total-D+d))};
 });
}
async function trialClearances(samples,D,eye,sign,signal,progress){
 const joined=samples.flatMap(x=>x||[]);
 if(!joined.length)return samples.map(()=>({state:'Sin cobertura previa'}));
 const points=await loadTerrain(joined,signal,progress);
 let index=0;
 return samples.map(x=>{
  if(!x)return {state:'Sin cobertura previa'};
  const p=points.slice(index,index+x.length);index+=x.length;
  return profileScreen(p,p.at(-1),D,eye,sign);
 });
}
function attachAdjustment(out,context,proposal,a,dir,parentSignal){
 const panel=document.createElement('details');panel.className='configGroup';
 panel.innerHTML='<summary>Ajuste individual de señales · ensayo</summary><p class="notice">Alternativa provisional independiente. No modifica la propuesta original, el esquema, los planos ni los listados. Los resultados no acreditan visibilidad ni cumplimiento normativo.</p><label>Señal<select></select></label><div class="two"><div><label>Desplazamiento (m)<input type="number" min="-100" max="100" step="1" value="-20"></label></div><div><label>Distancia de ensayo (m)<input type="number" min="20" max="500" step="1" value="150"></label></div><div><label>Altura del ojo (m)<input type="number" min="0.5" max="3" step="0.1" value="1.1"></label></div><div><label>Altura del punto de señal (m)<input type="number" min="0.1" max="5" step="0.1" value="1.5"></label></div></div><p class="hint">− desplaza aguas arriba (antes en sentido de marcha); + desplaza aguas abajo. Máximo 100 m nominales por ensayo; una pareja de señales se desplaza como una estación. Parámetros de ensayo independientes, no valores prescritos.</p><div class="buttons"><button type="button">Comparar posiciones</button><button type="button" class="secondary">Restablecer</button></div><p role="status" aria-live="polite" class="hint"></p><div></div>';
 const select=panel.querySelector('select'),inputs=[...panel.querySelectorAll('input')],[run,reset]=panel.querySelectorAll('button'),status=panel.querySelector('[role=status]'),result=panel.lastElementChild;
 const items=proposal.items.filter(x=>/^S\d+$/.test(x.label));
 for(const item of items){const option=document.createElement('option');option.value=item.label;option.textContent=item.label+' · '+item.name+' · '+formatPK(Math.round(a+dir*item.s));select.append(option);}
 let revision=0,controller=null;
 const clear=()=>{revision++;if(controller)controller.abort();result.replaceChildren();status.textContent='';run.disabled=!items.length;};
 for(const e of [select,...inputs]){e.addEventListener('input',clear);e.addEventListener('change',clear);}
 reset.addEventListener('click',()=>{select.selectedIndex=0;['-20','150','1.1','1.5'].forEach((v,i)=>inputs[i].value=v);clear();});
 if(!items.length){run.disabled=true;status.textContent='No hay señales verticales para ensayar.';}
 run.addEventListener('click',async()=>{
  clear();const rev=revision;run.disabled=true;
  const c=new AbortController();controller=c;
  const cancel=()=>c.abort();parentSignal.addEventListener('abort',cancel,{once:true});if(parentSignal.aborted)cancel();
  const timer=setTimeout(cancel,90000),current=()=>rev===revision&&!parentSignal.aborted&&panel.isConnected;
  try{
   if(inputs.some(e=>!e.value||!e.checkValidity()))throw Error('Introduce valores de ensayo válidos.');
   const [delta,D,eye,sign]=inputs.map(e=>Number(e.value)),item=items.find(x=>x.label===select.value);
   status.textContent='Comprobando eje y cobertura previa…';
   const data=await context();if(!current())return;if(c.signal.aborted)throw new DOMException('Cancelado','AbortError');
   const position=adjustmentPosition(proposal,item,delta,data.proposal.start);
   const pks=[a+dir*item.s,a+dir*position.target],startPK=a+dir*data.proposal.start;
   const geom=pks.map(pk=>horizontalScreen(data.axis,startPK,pk,D));
   const samples=pks.map(pk=>trialProfile(data.axis,startPK,pk,D));
   const nf=n=>Number.isFinite(n)?n.toFixed(2):'—',gap=n=>Number.isFinite(n)?n.toFixed(1)+' m':'—';
   const table=document.createElement('table'),head=table.createTHead().insertRow(),body=table.createTBody();
   for(const name of ['Indicador','Original','Alternativa']){const th=document.createElement('th');th.textContent=name;head.append(th);}
   const row=(name,x,y)=>{const tr=body.insertRow();for(const t of [name,x,y])tr.insertCell().textContent=t;return tr;};
   row('PK estimado',...pks.map(x=>formatPK(Math.round(x))));
   row('Estación nominal (m)',item.s.toFixed(1),position.target.toFixed(1));
   row('Separación eje–cuerda (m)',...geom.map(v=>Number.isFinite(v.offset)?nf(v.offset):v.state));
   row('Distancia a estación anterior',gap(position.before[0]),gap(position.after[0]));
   row('Distancia a estación posterior',gap(position.before[1]),gap(position.after[1]));
   const vertical=row('Holgura mínima MDT (m)','Consultando…','Consultando…');
   const wrap=document.createElement('div');wrap.style.overflowX='auto';wrap.append(table);result.append(wrap);
   const note=document.createElement('p');note.className='hint';note.textContent='Distancias entre estaciones nominales; no son una comprobación de separación reglamentaria. '+(position.coincident?'La señal original coincide con otro elemento; el resto no se desplaza. ':'')+'Fases de obra y demás elementos sin cambios.';result.append(note);
   const lo=Math.max(data.proposal.start,Math.min(item.s,position.target)-80),hi=Math.min(proposal.end,Math.max(item.s,position.target)+80);
   const local=axisSlice(data.axis,a+dir*lo,a+dir*hi);
   showMap(result,pks.map(pk=>pointAtPK(data.axis,pk)),{selected:local,other:null},null,['O','A']);
   status.textContent='Consultando cotas de ambas aproximaciones…';
   try{
    const vv=await trialClearances(samples,D,eye,sign,c.signal,(n,total)=>{if(current())status.textContent='MDT05: '+n+'/'+total+' cotas.';});
    if(!current())return;
    vv.forEach((v,i)=>vertical.cells[i+1].textContent=Number.isFinite(v.clearance)?nf(v.clearance)+' · '+v.state:v.state);
    status.textContent='Comparación calculada con muestreo MDT de hasta 10 m. '+data.warning;
   }catch(e){if(!current())return;vertical.cells[1].textContent=vertical.cells[2].textContent='MDT no disponible';status.textContent='Comparación en planta disponible; no se ha calculado la holgura longitudinal.';}
  }catch(e){if(current())status.textContent=e.name==='AbortError'?'Tiempo agotado. Vuelve a comparar.':e.message;}
  finally{clearTimeout(timer);parentSignal.removeEventListener('abort',cancel);if(current())run.disabled=false;}
 });
 out.append(panel);
}

function attachTerrain(out,axis,proposal,a,dir,parentSignal,context){
 const panel=document.createElement('details');panel.className='configGroup';
 panel.innerHTML='<summary>Perfil del terreno · IGN MDT05</summary><p class="hint">Cotas del terreno sobre el eje cartográfico. No equivalen necesariamente a la rasante de la calzada, especialmente en puentes, túneles, enlaces y zonas modificadas. No acreditan la distancia de visibilidad.</p><div role="status" aria-live="polite" class="hint"></div><div></div><button type="button" class="secondary" hidden>Reintentar perfil</button>';
 const state=panel.querySelector('[role=status]'),result=state.nextElementSibling,retry=panel.querySelector('button');
 let loading=false,complete=false;
 async function obtain(){
  if(loading||complete||parentSignal.aborted||!panel.isConnected)return;
  loading=true;retry.hidden=true;result.replaceChildren();
  const c=new AbortController(),cancel=()=>c.abort();parentSignal.addEventListener('abort',cancel,{once:true});const timer=setTimeout(cancel,90000);
  try{
   const data=await context();
   if(c.signal.aborted)throw new DOMException("Consulta cancelada","AbortError");
   let {step,samples}=terrainSamples(data.axis,data.proposal,a,dir);
   state.textContent='Consultando '+samples.length+' cotas MDT05…';
   const progress=(n,total)=>{if(panel.isConnected)state.textContent='MDT05: '+n+'/'+total+' cotas.';};
   let points,coverage=data.coverage,warning=data.warning;
   try{points=await loadTerrain(samples,c.signal,progress);}
   catch(e){
    if(c.signal.aborted||data.proposal.start>=proposal.start)throw e;
    state.textContent='MDT ampliado no disponible; consultando el ámbito original…';
    ({step,samples}=terrainSamples(axis,proposal,a,dir));
    points=await loadTerrain(samples,c.signal,progress);
    coverage=0;warning='No se obtuvieron las cotas del tramo previo.';
   }
   if(parentSignal.aborted||!panel.isConnected)return;
   renderTerrain(result,points,proposal,step);renderVisibility(result,points,proposal);state.textContent='Fuente: IGN / PNOA, modelo digital del terreno MDT05. Cobertura previa: '+Math.round(coverage)+' m. '+warning;complete=true;
  }catch(e){
   if(parentSignal.aborted||!panel.isConnected)return;
   state.textContent=e.name==='AbortError'?'Tiempo agotado al consultar MDT05.':'Perfil no disponible: '+(e instanceof TypeError?'no se pudo acceder al servicio IGN (red o permisos del navegador).':e.message);
   result.replaceChildren();retry.hidden=false;
  }finally{clearTimeout(timer);parentSignal.removeEventListener('abort',cancel);loading=false;}
 }
 retry.addEventListener('click',obtain);panel.addEventListener('toggle',()=>{if(panel.open)obtain();});out.append(panel);
}
// Perspectiva plana: planta IGR-RT, sección del modelo y cotas horizontales.
function driverAxis(axis,a,dir,start,end){
 const ref=pointAtPK(axis,a),r=Math.PI/180,k=6371000*r,c=Math.cos(ref.lat*r);
 const xy=p=>({x:(p.lon-ref.lon)*k*c,y:(p.lat-ref.lat)*k});
 const lo=Math.min(a+dir*start,a+dir*end),hi=Math.max(a+dir*start,a+dir*end),points=[];
 for(const q of axis.pieces){
  const km=q.km*1000,l=Math.max(lo,km),h=Math.min(hi,km+1000);if(h<=l)continue;
  const ss=along(q.full),L=ss.at(-1),d0=L*(l-km)/1000,d1=L*(h-km)/1000;
  const ds=[d0,...ss.filter(d=>d>d0&&d<d1),d1];
  for(const d of ds)points.push({s:(km+1000*d/L-a)*dir,...xy(at(q.full,ss,d)),boundary:Math.abs(d-d0)<1e-6||Math.abs(d-d1)<1e-6});
 }
 points.sort((p,q)=>p.s-q.s);
 const line=points.filter((p,i)=>!i||p.s-points[i-1].s>1e-6);
 if(line.length<2||Math.abs(line[0].s-start)>1e-4||Math.abs(line.at(-1).s-end)>1e-4)throw Error('Eje de perspectiva incompleto.');
 return line;
}
// Regularización exclusiva del visor. Las estaciones y datos IGN originales no cambian.
function regularGrid(start,end,step){
 const n=Math.max(1,Math.ceil((end-start)/step));return Array.from({length:n+1},(_,i)=>start+(end-start)*i/n);
}
function localTrend(grid,index,key,radius){
 const center=grid[index].s;
 let W=0,X=0,Y=0,XX=0,XY=0;
 for(let j=index;j>=0&&center-grid[j].s<radius;j--)accumulate(grid[j]);
 for(let j=index+1;j<grid.length&&grid[j].s-center<radius;j++)accumulate(grid[j]);
 function accumulate(p){
  const x=p.s-center,weight=(1-Math.pow(Math.abs(x)/radius,3))**3,y=p[key];
  W+=weight;X+=weight*x;Y+=weight*y;XX+=weight*x*x;XY+=weight*x*y;
 }
 const den=W*XX-X*X;
 return den>1e-10?(Y*XX-X*XY)/den: grid[index][key];
}
// Recuperación visual de cuerdas largas dentro de una curva de giro compatible.
// No cambia la geometría IGN utilizada para los mapas, PPKK o análisis.
function curveChordRecovery(raw){
 const turn=(a,b)=>Math.atan2(a.dx*b.dy-a.dy*b.dx,a.dx*b.dx+a.dy*b.dy);
 // Quitar únicamente vértices artificiales de corte kilométrico que caen
 // sobre una cuerda (no eliminar vértices reales de una recta).
 const baseKnots=raw.filter((p,i)=>{
  if(!i||i===raw.length-1||!p.boundary)return true;
  const a=raw[i-1],b=raw[i+1],u={dx:p.x-a.x,dy:p.y-a.y},v={dx:b.x-p.x,dy:b.y-p.y};
  return Math.abs(turn(u,v))>.0005||Math.hypot(u.dx,u.dy)<.1||Math.hypot(v.dx,v.dy)<.1;
 });
 // Un giro débil y aislado de signo contrario no basta para definir una
 // inflexión: exigir continuidad a ambos lados y comprobar la desviación
 // que supondría omitir ese vértice, exclusivamente para el visor.
 const vector=(a,b)=>({dx:b.x-a.x,dy:b.y-a.y});
 const initial=baseKnots.slice(1).map((b,i)=>{const v=vector(baseKnots[i],b);return {...v,L:Math.hypot(v.dx,v.dy)};});
 const turns=baseKnots.map((_,i)=>i&&i<baseKnots.length-1?turn(initial[i-1],initial[i]):0);
 const suppressed=[];
 const knots=baseKnots.filter((p,i)=>{
  if(i<2||i>baseKnots.length-3||p.boundary)return true;
  const t=turns[i],before=turns[i-1],after=turns[i+1],sign=Math.sign(before);
  if(before*after<=0||before*t>=0||Math.abs(t)>.044||Math.abs(t)>.55*Math.min(Math.abs(before),Math.abs(after)))return true;
  if(Math.abs(before)<.012||Math.abs(after)<.012||Math.sign(turns[i-2])!==sign&&Math.sign(turns[i+2])!==sign)return true;
  if(initial.slice(i-2,i+2).some(q=>q.L<5)||baseKnots[i+2].s-baseKnots[i-2].s>200)return true;
  const a=baseKnots[i-1],b=baseKnots[i+1],v=vector(a,b),u=vector(a,p),L=Math.hypot(v.dx,v.dy);
  if(L<1||Math.abs(v.dx*u.dy-v.dy*u.dx)/L>1)return true;
  suppressed.push({station:p.s,turnDegrees:t*180/Math.PI});return false;
 });
 const chords=knots.slice(1).map((b,i)=>{const a=knots[i],dx=b.x-a.x,dy=b.y-a.y;return {dx,dy,L:Math.hypot(dx,dy),a,b};});
 const points=[knots[0]],protectedStraights=[],recoveredIntervals=[];let recovered=0,maxCorrection=0;
 for(let i=0;i<chords.length;i++){
  const q=chords[i],prev=chords[i-1],next=chords[i+1];
  if(prev&&next&&Math.min(prev.L,q.L,next.L)>1){
   const t0=turn(prev,q),t1=turn(q,next);
   const significant=.003;
   if(t0*t1<0&&Math.abs(t0)>significant&&Math.abs(t1)>significant&&q.L>=12){
    protectedStraights.push([q.a.s,q.b.s]);
   }else if(t0*t1>0&&Math.abs(t0)>significant&&Math.abs(t1)>significant&&q.L>=12&&q.L<=300){
    // Tangentes estimadas ponderando las longitudes de cuerdas contiguas.
    const m0=Math.tan(-t0*q.L/(prev.L+q.L)),m1=Math.tan(t1*q.L/(q.L+next.L)),ratio=Math.abs(m0/m1);
    // Solo giros coherentes y sin inflexión dentro de la cuerda.
    if(ratio>=.5&&ratio<=2&&Math.max(Math.abs(m0),Math.abs(m1))<=.45){
     const n=Math.max(2,Math.ceil(q.L/5)),curve=t=>q.L*(t*(1-t)*(1-t)*m0-t*t*(1-t)*m1);
     let dev=0;for(let j=1;j<n;j++)dev=Math.max(dev,Math.abs(curve(j/n)));
     // Límite de ensayo para no inventar desplazamientos grandes de geometría.
     const scale=Math.min(1,8/Math.max(dev,1e-8)),nx=-q.dy/q.L,ny=q.dx/q.L;
     if(dev*scale>.03){
      recovered++;maxCorrection=Math.max(maxCorrection,dev*scale);recoveredIntervals.push({start:q.a.s,end:q.b.s,correction:dev*scale});
      for(let j=1;j<n;j++){
       const t=j/n,v=curve(t)*scale;
       points.push({s:q.a.s+(q.b.s-q.a.s)*t,x:q.a.x+q.dx*t+nx*v,y:q.a.y+q.dy*t+ny*v});
      }
     }
    }
   }
  }
  points.push(q.b);
 }
 return {points,protectedStraights,recovered,recoveredIntervals,maxCorrection,suppressed};
}

function smoothDriverAxis(raw){
 const reconstruction=curveChordRecovery(raw);
 const grid=regularGrid(raw[0].s,raw.at(-1).s,5).map(s=>({...driverAt(reconstruction.points,s),s}));
 const line=grid.map((p,i)=>{
  const dx=localTrend(grid,i,'x',25)-p.x,dy=localTrend(grid,i,'y',25)-p.y,L=Math.hypot(dx,dy),k=L>1.5?1.5/L:1;
  let blend=1;
  for(const [a,b] of reconstruction.protectedStraights){
   if(p.s<a||p.s>b)continue;
   const h=Math.min(12,(b-a)/3),t=Math.min(1,Math.min(p.s-a,b-p.s)/h);
   blend=Math.min(blend,1-t*t*(3-2*t));
  }
  return {s:p.s,x:p.x+dx*k*blend,y:p.y+dy*k*blend};
 });
 // Derivadas compartidas: interpolación cúbica C1 en todos los enlaces.
 for(let i=0;i<line.length;i++){
  const a=line[Math.max(0,i-1)],b=line[Math.min(line.length-1,i+1)],d=b.s-a.s;
  line[i].dx=(b.x-a.x)/d;line[i].dy=(b.y-a.y)/d;
 }
 let deviation=0;
 for(const s of [...regularGrid(raw[0].s,raw.at(-1).s,2),...raw.map(p=>p.s)]){
  const p=driverAt(raw,s),q=driverAt(line,s);deviation=Math.max(deviation,Math.hypot(p.x-q.x,p.y-q.y));
 }
 line.deviation=deviation;line.recovered=reconstruction.recovered;line.protectedStraights=reconstruction.protectedStraights.length;line.suppressed=reconstruction.suppressed.length;
 return line;
}
function hermiteValue(a,b,t,d,key,slope){
 return (2*t*t*t-3*t*t+1)*a[key]+(t*t*t-2*t*t+t)*d*a[slope]+(-2*t*t*t+3*t*t)*b[key]+(t*t*t-t*t)*d*b[slope];
}
// Tendencia local y simplificación en pendientes largas, con acuerdos parabólicos.
function smoothDriverProfile(raw){
 const grid=regularGrid(raw[0].s,raw.at(-1).s,10).map(s=>({s,z:driverElevation(raw,s)}));
 const trend=grid.map((p,i)=>({s:p.s,z:localTrend(grid,i,'z',90)}));
 const keep=new Set([0,trend.length-1]);
 function simplify(lo,hi){
  const a=trend[lo],b=trend[hi];let worst=.5,split=-1;
  for(let i=lo+1;i<hi;i++){
   const p=trend[i];if(p.s-a.s<90||b.s-p.s<90)continue;
   const z=a.z+(b.z-a.z)*(p.s-a.s)/(b.s-a.s),err=Math.abs(z-p.z);
   if(err>worst){worst=err;split=i;}
  }
  if(split>=0){keep.add(split);simplify(lo,split);simplify(split,hi);}
 }
 simplify(0,trend.length-1);
 const knots=[...keep].sort((a,b)=>a-b).map(i=>trend[i]),segments=[];
 const slope=(a,b)=>(b.z-a.z)/(b.s-a.s);
 const line=(start,end,z,g)=>{if(end-start>1e-8)segments.push({start,end,z,g,acc:0});};
 let cursor=knots[0].s,z=knots[0].z,g=slope(knots[0],knots[1]);
 for(let i=1;i<knots.length-1;i++){
  const a=knots[i-1],p=knots[i],q=knots[i+1],next=slope(p,q),h=Math.min(45,(p.s-a.s)*.35,(q.s-p.s)*.35),beg=p.s-h,end=p.s+h,zb=p.z-g*h;
  line(cursor,beg,z,g);
  segments.push({start:beg,end,z:zb,g,acc:(next-g)/(2*h)});
  cursor=end;z=p.z+next*h;g=next;
 }
 line(cursor,knots.at(-1).s,z,g);
 const profile=segments.map(p=>({s:p.start,z:p.z}));
 const last=segments.at(-1),d=last.end-last.start;profile.push({s:last.end,z:last.z+last.g*d+last.acc*d*d/2});
 profile.segments=segments;profile.maxDeviation=Math.max(...raw.map(p=>Math.abs(p.z-driverElevation(profile,p.s))));profile.knots=knots.length;
 return profile;
}

function driverAt(line,s){
 if(s<=line[0].s)return line[0];if(s>=line.at(-1).s)return line.at(-1);
 let lo=0,hi=line.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(line[m].s<=s)lo=m;else hi=m;}
 const a=line[lo],b=line[hi],t=(s-a.s)/(b.s-a.s);
 if(Number.isFinite(a.dx)&&Number.isFinite(b.dx)){const d=b.s-a.s;return {x:hermiteValue(a,b,t,d,'x','dx'),y:hermiteValue(a,b,t,d,'y','dy'),s};}
 return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,s};
}
function driverFrame(line,s){
 const p=driverAt(line,s),a=driverAt(line,s-5),b=driverAt(line,s+5),dx=b.x-a.x,dy=b.y-a.y,L=Math.hypot(dx,dy);
 if(L<.01)throw Error('Tangente no definida.');
 return {...p,tx:dx/L,ty:dy/L,rx:dy/L,ry:-dx/L};
}
function driverProjector(line,s,lateral,eye,f,W,H,axisX,profile=null){
 const c=driverFrame(line,s),cx=c.x+(lateral-axisX)*c.rx,cy=c.y+(lateral-axisX)*c.ry;
 const grade=profile?driverGrade(line,profile,s):0,pitch=Math.atan(grade),cos=Math.cos(pitch),sin=Math.sin(pitch),cz=driverElevation(profile,s)+eye;
 const camera=(p,a,z=0)=>{const dx=p.x+(a-axisX)*p.rx-cx,dy=p.y+(a-axisX)*p.ry-cy,depth=dx*c.tx+dy*c.ty,dz=driverElevation(profile,p.s)+z-cz;return {u:dx*c.rx+dy*c.ry,d:depth*cos+dz*sin,v:depth*sin-dz*cos};};
 const screen=p=>[W/2+p.u*f/p.d,H*.43+p.v*f/p.d,f/p.d];
 const frames=new Map();
 const frame=(s,a,z=0)=>{if(!frames.has(s))frames.set(s,driverFrame(line,s));return camera(frames.get(s),a,z);};
 return {frame,screen,camera,pitch,grade,observer:{x:cx,y:cy}};
}
// Recorte de polígonos contra el plano cercano: impide saltos al pasar curvas.
function driverClip(poly,near=1.5){
 const out=[];for(let i=0;i<poly.length;i++){
  const p=poly[i],q=poly[(i+1)%poly.length],inside=p.d>=near,next=q.d>=near;
  if(inside)out.push(p);
  if(inside!==next){const t=(near-p.d)/(q.d-p.d);out.push({u:p.u+(q.u-p.u)*t,d:near,v:p.v+(q.v-p.v)*t});}
 }return out;
}
function driverMesh(line,start,end){
 const ss=[start,end,...(Number.isFinite(line[0].dx)?[]:line.filter(p=>p.s>start&&p.s<end).map(p=>p.s))];
 for(let s=Math.ceil(start/3)*3;s<end;s+=3)ss.push(s);
 return [...new Set(ss)].sort((a,b)=>a-b);
}
// Interpolación de cotas en estaciones nominales; no reconstruye una rasante de proyecto.
function driverElevation(points,s){
 if(!points?.length)return 0;
 if(s<=points[0].s)return points[0].z;if(s>=points.at(-1).s)return points.at(-1).z;
 if(points.segments){let lo=0,hi=points.segments.length-1;while(lo<hi){const m=(lo+hi)>>1;if(s>points.segments[m].end)lo=m+1;else hi=m;}const p=points.segments[lo],d=s-p.start;return p.z+p.g*d+p.acc*d*d/2;}

 let lo=0,hi=points.length-1;while(hi-lo>1){const mid=(lo+hi)>>1;if(points[mid].s<=s)lo=mid;else hi=mid;}
 const p=points[lo],q=points[hi];return p.z+(q.z-p.z)*(s-p.s)/(q.s-p.s);
}
function driverGrade(line,points,s){
 const p=driverAt(line,s-10),q=driverAt(line,s+10),L=Math.hypot(q.x-p.x,q.y-p.y);
 return L>.01?(driverElevation(points,q.s)-driverElevation(points,p.s))/L:0;
}
function reliefMesh(line,points,start,end,model){
 const ss=[...driverMesh(line,start,end),...points.map(p=>p.s),0,model.len,model.start,model.end,model.len+model.recovery];
 for(let s=Math.floor(start/18)*18;s<end;s+=18)ss.push(s,s+10);
 return [...new Set(ss.filter(s=>s>=start&&s<=end))].sort((a,b)=>a-b).filter((s,i,a)=>!i||s-a[i-1]>1e-6);
}
// Ordenación aproximada por profundidad. Los segmentos próximos pueden cubrir
// los elementos más alejados; no es un cálculo de visibilidad certificado.
function reliefPaintOrder(mesh,objects,proj,axisX,start,end){
 const entries=[];
 for(let i=1;i<mesh.length;i++){
  const a=mesh[i-1],b=mesh[i],p=proj.frame((a+b)/2,axisX);
  const pa=proj.frame(a,axisX),pb=proj.frame(b,axisX);
  if(Math.max(pa.d,pb.d)>1.5)entries.push({kind:'surface',a,b,d:p.d});
 }
 for(const o of objects){
  if(o.s<start||o.s>end)continue;
  const p=proj.frame(o.s,o.x,o.base+o.h/2);
  if(p.d>1.5)entries.push({kind:'object',o,p,d:p.d});
 }
 return entries.sort((a,b)=>b.d-a.d||(Number(a.kind==='object')-Number(b.kind==='object')));
}

// Cara de la placa transversal a la tangente local del eje (hipótesis del modelo).
function plateIncidence(line,observer,axisX,o){
 const f=driverFrame(line,o.s),x=f.x+(o.x-axisX)*f.rx,y=f.y+(o.x-axisX)*f.ry;
 const dx=observer.x-x,dy=observer.y-y,L=Math.hypot(dx,dy);
 if(L<1e-6)return {angle:90,front:false};
 const cos=Math.max(-1,Math.min(1,-(dx*f.tx+dy*f.ty)/L));
 return {angle:Math.acos(cos)*180/Math.PI,front:cos>0};
}
function plateVertex(proj,o,u,v){
 return {...proj.frame(o.s,o.x+(u-.5)*o.w,o.base+(1-v)*o.h),U:u,V:v};
}
// Recorte con coordenadas de textura: conserva la correspondencia del SVG.
function plateClip(poly,near=1.5){
 const out=[];
 for(let i=0;i<poly.length;i++){
  const p=poly[i],q=poly[(i+1)%poly.length],inside=p.d>=near,next=q.d>=near;
  if(inside)out.push(p);
  if(inside!==next){
   const t=(near-p.d)/(q.d-p.d);
   out.push({u:p.u+(q.u-p.u)*t,d:near,v:p.v+(q.v-p.v)*t,U:p.U+(q.U-p.U)*t,V:p.V+(q.V-p.V)*t});
  }
 }
 return out;
}
function plateAffine(src,dst){
 const [p,q,r]=src,[a,b,c]=dst,u=q.U-p.U,v=q.V-p.V,w=r.U-p.U,z=r.V-p.V,det=u*z-v*w;
 if(Math.abs(det)<1e-10)return null;
 const x=b[0]-a[0],y=c[0]-a[0],xx=b[1]-a[1],yy=c[1]-a[1];
 const A=(x*z-y*v)/det,C=(u*y-w*x)/det,B=(xx*z-yy*v)/det,D=(u*yy-w*xx)/det;
 const matrix=[A,B,C,D,a[0]-A*p.U-C*p.V,a[1]-B*p.U-D*p.V];
 return matrix.every(Number.isFinite)?matrix:null;
}
function plateTriangles(proj,o){
 const corners=[plateVertex(proj,o,0,0),plateVertex(proj,o,1,0),plateVertex(proj,o,1,1),plateVertex(proj,o,0,1)];
 if(corners.every(p=>p.d<1.5))return [];
 const depths=corners.map(p=>p.d),spread=(Math.max(...depths)-Math.min(...depths))/Math.max(1.5,Math.min(...depths));
 // Subdividir solo cuando la perspectiva es acusada; conserva rendimiento móvil.
 const n=spread<.025?1:spread<.12?2:spread<.3?3:spread<.7?4:6;
 const triangles=[];
 for(let i=0;i<n;i++)for(let j=0;j<n;j++){
  const u=i/n,v=j/n,U=(i+1)/n,V=(j+1)/n;
  const a=plateVertex(proj,o,u,v),b=plateVertex(proj,o,U,v),c=plateVertex(proj,o,U,V),d=plateVertex(proj,o,u,V);
  for(const tri of [[a,b,c],[a,c,d]]){
   const clipped=plateClip(tri);
   for(let k=1;k+1<clipped.length;k++){
    const src=[clipped[0],clipped[k],clipped[k+1]],dst=src.map(proj.screen);
    const area=Math.abs((dst[1][0]-dst[0][0])*(dst[2][1]-dst[0][1])-(dst[2][0]-dst[0][0])*(dst[1][1]-dst[0][1]));
    if(area<.003)continue;
    const matrix=plateAffine(src,dst);if(matrix)triangles.push({dst,matrix});
   }
  }
 }
 return triangles;
}
function paintPlateImage(ctx,proj,o,image){
 for(const {dst,matrix} of plateTriangles(proj,o)){
  ctx.save();ctx.beginPath();
  // Una fracción de píxel de solape evita costuras entre triángulos.
  const cx=dst.reduce((s,p)=>s+p[0],0)/3,cy=dst.reduce((s,p)=>s+p[1],0)/3;
  dst.forEach((p,i)=>{const dx=p[0]-cx,dy=p[1]-cy,L=Math.hypot(dx,dy)||1,x=p[0]+.22*dx/L,y=p[1]+.22*dy/L;i?ctx.lineTo(x,y):ctx.moveTo(x,y);});
  ctx.closePath();ctx.clip();ctx.transform(...matrix);ctx.drawImage(image,0,0,1,1);ctx.restore();
 }
}
function plateBack(proj,o){
 let uv;
 if(o.key==='works'||o.key==='narrow'||o.key==='signalWarn')uv=[[.5,0],[1,.99],[0,.99]];
 else if(o.k==='panel'||o.key.startsWith('merge')||o.key==='transfer')uv=[[0,0],[1,0],[1,1],[0,1]];
 else uv=Array.from({length:28},(_,i)=>[.5+.5*Math.cos(i*Math.PI/14),.5+.5*Math.sin(i*Math.PI/14)]);
 return uv.map(([u,v])=>plateVertex(proj,o,u,v));
}

// Distancia acumulada sobre el eje visual, no sobre la numeración nominal de PK.
function driverTravelTable(line,profile,start,end){
 const ss=regularGrid(start,end,2),points=[];let d=0,last=null;
 for(const s of ss){
  const p={...driverAt(line,s),s,z:driverElevation(profile,s)};
  if(last)d+=Math.hypot(p.x-last.x,p.y-last.y,p.z-last.z);
  points.push({s,d});last=p;
 }
 if(!(d>0)||points.some((p,i)=>i&&p.d<=points[i-1].d))throw Error('Distancia de recorrido inválida.');
 return points;
}
function travelInterpolate(table,value,from,to){
 if(value<=table[0][from])return table[0][to];if(value>=table.at(-1)[from])return table.at(-1)[to];
 let lo=0,hi=table.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(table[m][from]<=value)lo=m;else hi=m;}
 const a=table[lo],b=table[hi],t=(value-a[from])/(b[from]-a[from]);return a[to]+(b[to]-a[to])*t;
}
function travelAdvance(table,distance,kmh,rate,elapsed,maxStation){
 const end=travelInterpolate(table,maxStation,'s','d');
 const d=Math.min(end,distance+kmh/3.6*rate*Math.max(0,elapsed)/1000);
 return {d,s:travelInterpolate(table,d,'d','s'),ended:d>=end-1e-8};
}

// Malla lateral del MDT: cotas absolutas consultadas fuera de la plataforma
// teórica. Los bordes se cosen al alzado visual, no a una sección medida.
function topographySamples(line,ref,model,g,start,end){
 const step=Math.max(25,Math.ceil((end-start)/60/5)*5);
 const ss=regularGrid(start,end,step),offsets=[5,15,30,50];
 const edges=[-g.i,2*model.w+g.o],xs=[...offsets.map(d=>edges[0]-d),...offsets.map(d=>edges[1]+d)];
 const k=6371000*Math.PI/180,c=Math.cos(ref.lat*Math.PI/180),samples=[];
 for(const s of ss){
  const f=driverFrame(line,s);
  for(const x of xs){
   const lon=ref.lon+(f.x+(x-model.w)*f.rx)/(k*c),lat=ref.lat+(f.y+(x-model.w)*f.ry)/k;
   if(!valid(lon,lat))throw Error('Muestra lateral fuera de la cobertura cartográfica.');
   samples.push({s,x,lon,lat});
  }
 }
 if(samples.length>500)throw Error('Malla lateral demasiado extensa.');
 return {ss,xs,edges,offsets,step,samples};
}
function topographyGrid(plan,points){
 if(points.length!==plan.samples.length||points.some((p,i)=>!Number.isFinite(p.z)||Math.abs(p.s-plan.samples[i].s)>1e-6||Math.abs(p.x-plan.samples[i].x)>1e-6))throw Error('Cotas laterales incompletas.');
 const rows=plan.ss.map((s,i)=>({s,z:points.slice(i*plan.xs.length,(i+1)*plan.xs.length).map(p=>p.z)}));
 return {...plan,rows};
}
function topographyRow(grid,s){
 const r=grid.rows;if(s<=r[0].s)return r[0].z;if(s>=r.at(-1).s)return r.at(-1).z;
 let lo=0,hi=r.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(r[m].s<=s)lo=m;else hi=m;}
 const a=r[lo],b=r[hi],t=(s-a.s)/(b.s-a.s);return a.z.map((z,i)=>z+(b.z[i]-z)*t);
}
function topoColor(rise,side){
 // Colores mates con sombreado simple de la pendiente transversal.
 const shade=Math.round(Math.max(-24,Math.min(16,-rise*18*(side===0?1:-1))));
 return 'rgb('+(177+shade)+','+(164+shade)+','+(136+shade)+')';
}
function topographyFacets(grid,profile,proj,start,end){
 const lo=Math.max(start,grid.rows[0].s),hi=Math.min(end,grid.rows.at(-1).s);if(hi<=lo)return [];
 const stations=[...new Set([lo,hi,...regularGrid(lo,hi,12),...grid.ss.filter(s=>s>lo&&s<hi)])].sort((a,b)=>a-b);
 const vertices=stations.map(s=>{
  const z=topographyRow(grid,s),base=driverElevation(profile,s);
  return [0,1].map(side=>{
   const n=grid.offsets.length;
   const cols=[{x:grid.edges[side],z:base},...grid.offsets.map((_,j)=>({x:grid.xs[side*n+j],z:z[side*n+j]}))];
   return cols.map(p=>({...p,p:proj.frame(s,p.x,p.z-base)}));
  });
 });
 const facets=[];
 for(let i=1;i<stations.length;i++)for(let side=0;side<2;side++){
  const a=vertices[i-1][side],b=vertices[i][side];
  for(let j=1;j<a.length;j++){
   const v=[a[j-1],b[j-1],b[j],a[j]],pts=v.map(x=>x.p);
   if(pts.every(p=>p.d<1.5))continue;
   const rise=((a[j].z-a[j-1].z)+(b[j].z-b[j-1].z))/2/Math.abs(a[j].x-a[j-1].x);
   facets.push({kind:'topography',pts,color:topoColor(rise,side),d:pts.reduce((x,p)=>x+p.d,0)/4});
  }
 }
 return facets;
}

// Cribado geométrico 3D sobre la misma superficie aproximada del visor.
// No es una comprobación de visibilidad normativa ni de legibilidad.
function sightMesh(line,profile,grid,axisX){
 const start=Math.max(line[0].s,profile[0].s,grid.rows[0].s),end=Math.min(line.at(-1).s,profile.at(-1).s,grid.rows.at(-1).s);
 if(!(end>start))throw Error('No hay superficie común para el análisis.');
 const ss=[...new Set([...regularGrid(start,end,5),...grid.ss.filter(s=>s>start&&s<end)])].sort((a,b)=>a-b);
 const vertices=ss.map(s=>{
  const f=driverFrame(line,s),base=driverElevation(profile,s),z=topographyRow(grid,s),n=grid.offsets.length;
  const cols=[...grid.xs.slice(0,n).map((x,i)=>({x,z:z[i]})),{x:grid.edges[0],z:base},{x:grid.edges[1],z:base},...grid.xs.slice(n).map((x,i)=>({x,z:z[n+i]}))].sort((a,b)=>a.x-b.x);
  return cols.map(p=>({x:f.x+(p.x-axisX)*f.rx,y:f.y+(p.x-axisX)*f.ry,z:p.z}));
 });
 const triangles=[];
 function add(a,b,c,kind){
  const ux=b.x-a.x,uy=b.y-a.y,vx=c.x-a.x,vy=c.y-a.y,det=ux*vy-uy*vx;
  if(Math.abs(det)<1e-8)return;
  triangles.push({a,b,c,ux,uy,vx,vy,det,kind,xmin:Math.min(a.x,b.x,c.x),xmax:Math.max(a.x,b.x,c.x),ymin:Math.min(a.y,b.y,c.y),ymax:Math.max(a.y,b.y,c.y)});
 }
 for(let i=1;i<vertices.length;i++){
  const a=vertices[i-1],b=vertices[i];
  for(let j=1;j<a.length;j++){
   const kind=j===grid.offsets.length+1?'plataforma':'terreno lateral';
   add(a[j-1],b[j-1],b[j],kind);add(a[j-1],b[j],a[j],kind);
  }
 }
 return triangles;
}
// Recortar la proyección horizontal del rayo por coordenadas baricéntricas.
// En cada intervalo, tanto la cota del rayo como la superficie son lineales.
function sightRay(mesh,a,b){
 const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
 if(Math.hypot(dx,dy)<.01)return {state:'unknown'};
 const xmin=Math.min(a.x,b.x),xmax=Math.max(a.x,b.x),ymin=Math.min(a.y,b.y),ymax=Math.max(a.y,b.y),intervals=[];
 let clearance=Infinity,kind=null;
 for(const q of mesh){
  if(q.xmax<xmin-1e-7||q.xmin>xmax+1e-7||q.ymax<ymin-1e-7||q.ymin>ymax+1e-7)continue;
  const x=a.x-q.a.x,y=a.y-q.a.y;
  const u=(x*q.vy-y*q.vx)/q.det,v=(q.ux*y-q.uy*x)/q.det,du=(dx*q.vy-dy*q.vx)/q.det,dv=(q.ux*dy-q.uy*dx)/q.det;
  let lo=0,hi=1;
  for(const [p,d] of [[u,du],[v,dv],[1-u-v,-du-dv]]){
   if(Math.abs(d)<1e-12){if(p< -1e-9){lo=2;break;}}
   else if(d>0)lo=Math.max(lo,(-1e-9-p)/d);else hi=Math.min(hi,(-1e-9-p)/d);
  }
  if(hi-lo<1e-9)continue;
  intervals.push([lo,hi]);
  for(const t of [lo,hi]){
   const z=q.a.z+(u+du*t)*(q.b.z-q.a.z)+(v+dv*t)*(q.c.z-q.a.z),c=a.z+dz*t-z;
   if(c<clearance){clearance=c;kind=q.kind;}
  }
 }
 // Un corte confirmado no se descarta por falta de cobertura en otro punto.
 if(clearance<=0)return {state:'blocked',clearance,kind};
 intervals.sort((a,b)=>a[0]-b[0]);let covered=0;
 for(const [lo,hi] of intervals){if(lo>covered+1e-6)break;covered=Math.max(covered,hi);}
 if(covered<1-1e-6)return {state:'unknown',clearance};
 return {state:'clear',clearance,kind};
}
function sightPoint(line,profile,s,x,h,axisX){
 const f=driverFrame(line,s);return {x:f.x+(x-axisX)*f.rx,y:f.y+(x-axisX)*f.ry,z:driverElevation(profile,s)+h};
}
function sightCameraX(m,s,right){
 const t=Math.max(0,Math.min(1,(s-m.start)/m.taper));const easing=t*t*(3-2*t);
 return m.side==='left'?m.w/2+m.w*(right?1:easing):m.w/2+(right?m.w*(1-easing):0);
}
function sightPlateAt(mesh,line,profile,model,o,s,right,eye){
 const obs=sightPoint(line,profile,s,sightCameraX(model,s,right),eye,model.w);
 if(!plateIncidence(line,obs,model.w,o).front)return {state:'back',kind:'reverso'};
 const rays=[.2,.5,.8].map(t=>sightRay(mesh,obs,sightPoint(line,profile,o.s,o.x,o.base+o.h*t,model.w)));
 const blocked=rays.filter(r=>r.state==='blocked'),unknown=rays.filter(r=>r.state==='unknown');
 if(blocked.length)return {state:blocked.length===3?'blocked':'partial',kind:[...new Set(blocked.map(r=>r.kind))].join(' / '),unknown:unknown.length};
 if(unknown.length)return {state:'unknown'};
 return {state:'clear',clearance:Math.min(...rays.map(r=>r.clearance))};
}
// Muestras discretas, distancia física sobre el eje visual, no distancia reglamentaria.
function sightPlateRange(mesh,line,profile,travel,model,o,right,eye,D,step=10){
 const end=travel.at(-1).s,start=travel[0].s;
 const ds=[...Array.from({length:Math.floor(D/step)},(_,i)=>(i+1)*step),D].filter((d,i,a)=>i===0||d!==a[i-1]);
 const target=o.s<start||o.s>end?null:travelInterpolate(travel,o.s,'s','d');
 let continuous=0,first=null,at=null,problem=false,incomplete=false;
 const samples=[];
 for(const d of ds){
  const station=target===null||target-d<travel[0].d-1e-6?null:travelInterpolate(travel,target-d,'d','s');
  const v=station===null?{state:'unknown'}:sightPlateAt(mesh,line,profile,model,o,station,right,eye);
  if(v.state==='unknown'||v.unknown)incomplete=true;
  if(['blocked','partial','back'].includes(v.state))problem=true;
  if(!first){if(v.state==='clear')continuous=d;else first={...v,d};}
  samples.push({...v,d,station});at=v;
 }
 return {at,continuous,first,problem,incomplete,samples};
}
function sightPanelCandidates(proposal,item,model,minGap){
 const n=model.panels.findIndex(p=>Math.abs(p.s-item.s)<1e-6);
 if(n<=0||n>=model.panels.length-1||!Number.isFinite(minGap)||minGap<=0)return [];
 const others=proposal.items.filter(x=>x!==item);
 if(others.some(x=>Math.abs(x.s-item.s)<1e-6))return [];
 const prev=model.panels[n-1].s,next=model.panels[n+1].s,candidates=[];
 for(let shift=5;shift<=100;shift+=5)for(const delta of [-shift,shift]){
  const target=item.s+delta;
  if(target-prev<minGap-1e-6||next-target<minGap-1e-6||target<=prev||target>=next)continue;
  if(others.some(x=>delta<0?x.s<item.s&&x.s>=target:x.s>item.s&&x.s<=target))continue;
  const x=panelXAtStation(target,model),layout=model.panels.map((p,j)=>j===n?{s:target,x}:p);
  if(!panelLayoutOK(model,layout))continue;
  candidates.push({target,delta,x,before:[item.s-prev,next-item.s],after:[target-prev,next-target]});
 }
 return candidates;
}

// Ensayos independientes, solo señales anteriores a la transición.
// El umbral de separación lo define el técnico, no se infiere de la norma.
function sightAlternativeCandidates(proposal,item,model,coverageStart,minGap){
 if(!item||!/^S\d+$/.test(item.label)||!(item.s<model.start)||!Number.isFinite(minGap)||minGap<=0)return [];
 const others=proposal.items.filter(x=>x!==item);
 // No separar estaciones coincidentes ni desplazar parejas por separado.
 if(others.some(x=>Math.abs(x.s-item.s)<1e-6))return [];
 const candidates=[];
 for(let shift=10;shift<=100;shift+=10){
  const delta=-shift,target=item.s+delta;
  if(target<coverageStart-1e-6||target>=model.start)continue;
  let p;try{p=adjustmentPosition(proposal,item,delta,coverageStart);}catch(_){continue;}
  if(p.after.some(g=>g!==null&&g<minGap-1e-6))continue;
  candidates.push({delta,...p});
 }
 return candidates;
}
function sightStationRanges(mesh,line,profile,travel,model,plaques,right,eye,D,step=10){
 const ranges=plaques.map(o=>sightPlateRange(mesh,line,profile,travel,model,o,right,eye,D,step));
 return {ranges,continuous:ranges.length?Math.min(...ranges.map(v=>v.continuous)):0,
  full:ranges.length>0&&ranges.every(v=>v.continuous===D),
  problem:ranges.some(v=>v.problem),
  incomplete:ranges.some(v=>v.incomplete)};
}
function streetViewURL(p,frame){
 const heading=(Math.atan2(frame.tx,frame.ty)*180/Math.PI+360)%360;
 return 'https://www.google.com/maps/@?'+new URLSearchParams({api:'1',map_action:'pano',viewpoint:p.lat.toFixed(7)+','+p.lon.toFixed(7),heading:heading.toFixed(1),pitch:'0',fov:'80'});
}


function driverSpriteSVG(key,value,mirror){
 const svg=graphic(key,value);
 return mirror?svg.replace(/^(<svg\b[^>]*>)([\s\S]*)(<\/svg>)$/,'$1<g transform="translate(100 0) scale(-1 1)">$2</g>$3'):svg;
}
function leftDriverMarks(m){
 return m.workMark==='none'?[]:[{a:m.start,b:m.end,x0:0,x1:m.w},{a:m.end,b:m.len+m.recovery,x0:m.w,x1:m.w}].filter(q=>q.b>q.a);
}
// Adaptador del modelo izquierdo al motor de perspectiva compartido.
// Los elementos fuera de la envolvente se conservan en mediciones, pero no se dibujan.
function leftDriverModel(m,p,road,category,cfg,read,select){
 const signConfig={...cfg,height:read('signHeight'),sd:read('signSupportD'),support:select('signSupport')};
 const model={...m,category,signConfig,panelHeight:read('panelHeight'),geo:{inside:m.inside,outside:m.outside,median:read('median'),barrier:select('existingBarrier')},workMark:select('workMark'),workMarkWidth:read('workMarkWidth'),viewObjects:[],omitted:[]};
 const items=[],pad=i=>String(i+1).padStart(2,'0');
 p.rows.forEach((row,i)=>{
  const label='S'+pad(i),[w,h]=dims(row.key,category),half=Math.max(w,cfg.sw)/2;
  const name=assets[row.key].code+(row.value?' · '+row.value+' km/h':'')+' · '+assets[row.key].name;
  let valid=0;
  for(const q of leftSignalSides(row,m,cfg,category)){
   const inner=q.side==='interior',x=inner?-cfg.gapIn-half:2*m.w+cfg.gapOut+half;
   if(!q.fit){model.omitted.push(label+(inner?'‑I':'‑E'));continue;}
   model.viewObjects.push({s:row.s,x,key:row.key,value:row.value,w,h,base:signConfig.height,k:'sign',side:q.side,label});valid++;
  }
  if(valid)items.push({s:row.s,label,name:name+(valid!==row.qty?' · un margen omitido':'')});
 });
 const pk=m.panelCode==='TB-2'?'tb2':'tb1',[w,h]=dims(pk,category);
 m.panels.forEach((q,i)=>{
  const label='P'+pad(i);if(!q.fit){model.omitted.push(label);return;}
  model.viewObjects.push({s:q.s,x:q.x,key:pk,w,h,base:model.panelHeight,k:'panel',label});
  items.push({s:q.s,label,name:m.panelCode+' · hacia la derecha'});
 });
 for(const q of m.cones)model.viewObjects.push({s:q.s,x:q.x,key:'cone',w:m.coneBase,h:dimTable[category].cone,base:0,k:'cone'});
 return {model,proposal:{road,start:p.start,end:p.end,items:items.sort((a,b)=>a.s-b.s),len:m.len}};
}


function driverOptions(){
 const details=document.createElement('details');details.className='driver-options configGroup';
 const summary=document.createElement('summary');summary.textContent='Ajustes y análisis del visor';details.append(summary);return details;
}
function driverSpeedRow(speed,rate){
 const row=speed.closest('.two');if(!row||row!==rate.closest('.two'))return null;
 const speedCell=speed.closest('div'),rateCell=rate.closest('div');
 const rename=(el,label)=>{const l=el.closest('label')||el.previousElementSibling;if(l?.tagName==='LABEL'){const t=[...l.childNodes].find(n=>n.nodeType===3);if(t)t.nodeValue=label;}};
 rename(speed,'Velocidad (km/h)');rename(rate,'Ritmo');
 row.classList.add('driver-speed-row');row.prepend(speedCell,rateCell);
 return row;
}
function driverNotice(text,critical=false){
 const el=document.createElement('p');el.className='driver-notice'+(critical?' driver-critical':'');el.textContent=text;return el;
}
function organizeRealDriver(panel,controls,status,canvas,slider,position,relief,driveSpeed,playRate,lane,eye,fov,reliefStatus,play,playStatus,topo,topoStatus,left,model){
 panel.classList.add('driver-view');controls.classList.add('driver-controls');
 const detail=driverOptions(),longNote=controls.lastElementChild,original=panel.querySelector('p.notice');
 const view=canvas.parentElement,loc=panel.querySelector('[data-position]').parentElement,next=panel.querySelector('[data-next]'),angle=panel.querySelector('[data-angle]'),jumps=controls.querySelector('.jump');
 const speedRow=driverSpeedRow(driveSpeed,playRate),cameraRow=lane.closest('.two');
 const positionDetail=document.createElement('p');positionDetail.className='hint';positionDetail.dataset.positionDetail='';
 const overlay=driverNotice('Simulación geométrica · no acredita la visibilidad ni la implantación.');
 const omitted=left&&model.omitted?.length?driverNotice('Elementos omitidos por falta de encaje: '+model.omitted.join(', ')+'.',true):null;
 if(omitted)controls.prepend(omitted);
 controls.append(view,overlay,loc,next,speedRow,play,playStatus,slider.closest('label'),jumps);
 detail.append(relief.closest('label'),reliefStatus,topo.closest('label'),topoStatus,cameraRow,positionDetail,angle,controls.querySelector('[data-sight]'),controls.querySelector('[data-compare]').closest('details'),original,longNote);
 // Los avisos de cobertura y fallo permanecen visibles; el diagnóstico ordinario se agrupa.
 const axisWarning=driverNotice('');axisWarning.hidden=true;view.after(axisWarning);
 controls.append(detail);
 return {details:detail,axisWarning,ready(warning){detail.append(status);axisWarning.textContent=warning||'';axisWarning.hidden=!warning;},error(){panel.prepend(status);}};
}
function organizeSchematicDriver(root){
 const canvas=root.querySelector('#scene'),speed=root.querySelector('#driveSpeed'),rate=root.querySelector('#playRate');if(!canvas||!speed||!rate)return driverOptions();
 root.classList.add('driver-view');
 const speedRow=driverSpeedRow(speed,rate),cells=[...speedRow.children],detail=driverOptions();
 const view=canvas.parentElement,head=root.querySelector('.sceneHead'),camera=root.querySelector('#camera'),jumps=root.querySelector('.jump'),actions=root.querySelector('#play').closest('.buttons'),note=root.lastElementChild;
 const cameraOptions=document.createElement('div');cameraOptions.className='driver-camera-grid';
 for(const c of cells.slice(2))cameraOptions.append(c);
 detail.append(cameraOptions,head,note);
 root.append(view,driverNotice('Vista esquemática · carretera recta · visibilidad real no comprobada.'),root.querySelector('#cameraLabel'),root.querySelector('#nextSign'),speedRow,actions,camera.previousElementSibling,camera,jumps,detail);
 return detail;
}
function organizeShoulderDriver(){
 const root=document.getElementById('shView'),canvas=document.getElementById('shScene');if(!root||!canvas)return;
 const view=canvas.parentElement,camera=document.getElementById('shCam'),cameraLabel=document.getElementById('shCamLabel'),options=root.querySelector('.two'),actions=root.querySelector('.buttons'),label=camera.previousElementSibling,detail=driverOptions();
 root.classList.add('driver-view');detail.append(options);root.append(view,driverNotice('Vista esquemática · visibilidad real no comprobada.'),cameraLabel,actions,label,camera,detail);
}
function makeViewerAlert(alert,title,...children){
 const box=document.createElement('details');box.className='driver-alert-details';const summary=document.createElement('summary');summary.append(title);box.append(summary,...children);
 box.open=!document.getElementById('rightMain')?.classList.contains('ws-driving');alert.replaceChildren(box);
}
function initDriverLayout(output,mapBox){
 const style=document.createElement('style');style.textContent=`
 .driver-view{min-width:0}
 .driver-view .view{margin:0 0 6px;border-radius:8px;overflow:hidden}
 .driver-view .view canvas{display:block;width:100%;height:auto;max-width:100%}
 .driver-view .driver-speed-row,.driver-view .driver-camera-grid{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:8px;align-items:end;margin:8px 0}
 .driver-view .driver-speed-row>div,.driver-view .driver-camera-grid>div{min-width:0}
 .driver-view .driver-speed-row label{display:block;font-size:13px;font-weight:650;margin:0 0 4px;line-height:1.3}
 .driver-view .driver-speed-row select{display:block;width:100%;height:44px;min-height:44px;margin:4px 0 0;box-sizing:border-box;font-size:16px}
 .driver-view .driver-notice{margin:5px 0;font-size:12px;color:#526373;line-height:1.4}
 .driver-view .driver-critical{background:#fff1f1;color:#842525;border-left:3px solid #b91c1c;padding:7px 9px;border-radius:4px}
 .driver-view .driver-notice[hidden],.driver-view .hint:empty,.driver-view .muted:empty{display:none!important}
 .driver-view .nextSign{margin:4px 0;padding:7px 9px;font-size:12px;line-height:1.4}
 .driver-view .driver-options{margin:9px 0!important;padding:7px 10px!important}
 .driver-view .driver-options>summary{min-height:42px;align-content:center;font-size:13px;font-weight:650;color:#173e62;cursor:pointer}
 .driver-view .driver-options .sceneHead{margin:8px 0}
 .driver-view .driver-options .sceneHead .hint,.driver-view .driver-options .sceneHead strong{display:none}
 .driver-view .driver-options .sceneHead>div:has(strong){display:none}
 .driver-view .jump{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;margin:6px 0}
 .driver-view .jump button{min-width:0;padding:6px 3px;font-size:12px}
 .driver-view .buttons:not(.jump){margin:7px 0}
 .driver-view [data-play]{margin:4px 0!important}
 .driver-alert-details>summary{cursor:pointer;line-height:1.5}
 #rightMain.ws-driving #metrics,#rightMain.ws-driving #tabs>details,#rightMain.ws-driving .ws-map:not(.ws-left-map){display:none!important}
 #rightMain.ws-driving #status{font-size:12px;padding:7px 9px;margin:5px 0}
 #rightMain.ws-driving .ws-alert{padding:6px 9px;margin:5px 0;font-size:12px}
 #rightMain.ws-driving .ws-alert details:not([open])>summary{min-height:0}
 #rightMain.ws-driving #geoOutput>.ws-alert{margin-bottom:5px}
 @media screen and (max-width:850px){
  .driver-view .driver-speed-row select{height:46px;min-height:46px}
  .driver-view .jump button{min-height:40px;font-size:11px}
  .driver-view .driver-options .configGroup{margin:5px 0!important}
  #rightMain.ws-driving #wsGeoMirror{font-size:11px;line-height:1.35;margin:3px 0}
  #rightMain.ws-driving #wsMobileHeading{font-size:16px}
 }
 `;document.head.append(style);
 const main=document.getElementById('rightMain'),persp=document.getElementById('persp');mapBox.classList.add('ws-map');
 let previous=null;
 const sync=()=>{
  const left=!mapBox.hidden&&!!mapBox.querySelector('.ws-left-section[data-view=viewer]:not([hidden])'),right=!output.classList.contains('hidden')&&!persp.classList.contains('hidden');
  const on=left||right;if(on===previous)return;previous=on;main.classList.toggle('ws-driving',on);
  for(const d of main.querySelectorAll('.driver-alert-details'))d.open=!on;
 };
 const obs=new MutationObserver(sync);obs.observe(persp,{attributes:true,attributeFilter:['class']});obs.observe(output,{attributes:true,attributeFilter:['class']});obs.observe(mapBox,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});sync();
}

function attachDriverView(slot,context,proposal,a,dir,model,parentSignal,saveStreetSession,resumeView){
 const left=model.side==='left';
 const panel=document.createElement('div');
 panel.innerHTML='<p class="notice">Eje IGN IGR-RT suavizado para el visor · sección transversal del proyecto. El modo MDT05 aproxima el alzado mediante pendientes uniformes y acuerdos suavizados; no es la rasante medida. El entorno lateral es una malla aproximada del terreno MDT05. No reproduce puentes, túneles, peraltes, vegetación, obstáculos ni la calzada opuesta; no acredita visibilidad.</p><div role="status" aria-live="polite" class="hint">Preparando el eje…</div><div hidden><label>Geometría vertical<select data-relief><option value="flat">Horizontal</option><option value="mdt">Rasante visual suavizada · MDT05</option></select></label><p class="hint" data-relief-status role="status" aria-live="polite"></p><label style="display:flex;align-items:center;gap:8px;min-height:44px"><input type="checkbox" data-topography disabled style="width:auto;margin:0"> Entorno topográfico MDT05</label><p class="hint" data-topo-status role="status" aria-live="polite">Disponible al activar la rasante visual MDT05.</p><div class="view"><canvas width="960" height="540" style="display:block;width:100%;height:auto" role="img" aria-label="Perspectiva del conductor sobre las curvas de la carretera"></canvas></div><div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><p class="muted" data-position style="margin:6px 0"></p><a data-streetview target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;min-height:44px;font-weight:600">Ver Street View</a></div><div class="nextSign" data-next></div><p class="hint" data-angle style="margin:5px 0"></p><div class="two"><div><label>Velocidad de recorrido (km/h)<select data-speed><option>40</option><option>60</option><option selected>80</option><option>100</option><option>120</option></select></label></div><div><label>Ritmo<select data-rate><option value="1" selected>Tiempo real ×1</option><option value="2">×2</option><option value="4">×4</option></select></label></div></div><button type="button" data-play style="width:100%;min-height:44px;margin:6px 0" aria-pressed="false">Recorrer tramo</button><p class="hint" data-play-status role="status" aria-live="polite"></p><label>Posición del observador<input type="range" step="1"></label><div class="buttons jump"><button type="button" class="secondary" data-jump="0">Aproximación</button><button type="button" class="secondary" data-jump="1">Cierre</button><button type="button" class="secondary" data-jump="2">Obra</button><button type="button" class="secondary" data-jump="3">Salida</button></div><div class="two"><div><label>Carril inicial<select><option value="left">Izquierdo</option><option value="right">Derecho · cambio ilustrativo</option></select></label></div><div><label>Altura de ojos<select><option value="1.2">1,20 m</option><option value="1.6" selected>1,60 m</option><option value="2.5">2,50 m</option></select></label></div><div><label>Campo visual<select><option value="55">55°</option><option value="74" selected>74°</option><option value="90">90°</option></select></label></div><div><label>Posición de cámara (m)<input type="number" step="1"></label></div></div><details class="configGroup" data-sight><summary>Visibilidad de señales y paneles · ensayo</summary><p class="hint">Requiere rasante visual y entorno lateral MDT05. Usa el carril y altura de ojos seleccionados arriba. Evalúa tres puntos sobre el eje vertical de cada placa, a intervalos de 5 o 10 m de aproximación; no mide legibilidad ni certifica visibilidad.</p><div class="two" style="align-items:end"><div><label>Distancia de ensayo (m)<input data-sight-distance type="number" min="20" max="250" step="10" value="150"></label></div><div><label>Intervalo de muestreo<select data-sight-step><option value="10">10 m</option><option value="5">5 m</option></select></label></div><button type="button" data-sight-run style="min-height:44px">Analizar placas</button></div><p data-sight-status class="hint" role="status" aria-live="polite"></p><div data-sight-result></div><details class="configGroup" data-alt><summary>Buscar posiciones alternativas</summary><p class="hint">Solo señales de preseñalización con posible corte o reverso. Ensaya adelantarlas 10–100 m, sin cruzar otras estaciones ni mover paneles. Cada resultado es independiente; no modifica la propuesta.</p><div class="two" style="align-items:end"><div><label>Separación mínima de ensayo (m)<input data-alt-gap type="number" min="1" max="2000" step="1" placeholder="Indicar"></label></div><button type="button" data-alt-run style="min-height:44px">Buscar alternativas</button></div><p data-alt-status class="hint" role="status" aria-live="polite"></p><div data-alt-result></div></details><details class="configGroup" data-panel-review><summary>Revisar paneles direccionales</summary><p class="hint">Ensayo de desplazamiento de paneles intermedios. Mantiene el número de paneles y los extremos fijos. Busca posiciones sin corte en los puntos muestreados, sin cruzar estaciones ni infringir la envolvente modelada.</p><div class="two" style="align-items:end"><div><label>Separación mínima de ensayo entre paneles (m)<input data-panel-gap type="number" min="1" max="2000" step="1" placeholder="Indicar"></label></div><button type="button" data-panel-run style="min-height:44px">Revisar paneles</button></div><p data-panel-status class="hint" role="status" aria-live="polite"></p><div data-panel-result></div></details></details><details class="configGroup"><summary>Contrastar eje del visor con ortofotografía</summary><div class="buttons"><button type="button" class="secondary" data-compare>Mostrar entorno del observador</button><button type="button" class="secondary" data-export-axis>Descargar diagnóstico JSON</button></div><p class="hint" data-export-status role="status" aria-live="polite"></p><div data-compare-map></div></details><p class="hint">Estaciones nominales relativas al inicio de obra. Las placas de señales y paneles se dibujan transversales a la tangente local del eje; su cara se deforma en perspectiva. Los márgenes, alturas y dimensiones son los del esquema, no mediciones reales. El MDT lateral se interpola entre muestras; el borde se une al alzado visual. Las barreras metálicas son las declaradas en la configuración, no detectadas automáticamente. Ocultaciones solo gráficas y aproximadas; faltan obstáculos y rasante comprobada.</p></div>';
 const status=panel.querySelector('[role=status]'),controls=status.nextElementSibling,canvas=panel.querySelector('canvas'),ctx=canvas.getContext('2d'),slider=panel.querySelector('input[type=range]'),position=panel.querySelector('input[type=number]'),[relief,driveSpeed,playRate,lane,eye,fov]=panel.querySelectorAll('select'),reliefStatus=panel.querySelector('[data-relief-status]'),play=panel.querySelector('[data-play]'),playStatus=panel.querySelector('[data-play-status]'),topo=panel.querySelector('[data-topography]'),topoStatus=panel.querySelector('[data-topo-status]');
 slot.replaceChildren(panel);
 let line,min,max,ready=false,scheduled=false,objects=[],bounds,g,data,profile=null,profileStep=0,loadingProfile=false;
 let travel=null,station=0,distance=0,playing=false,played=false,lastTick=null,lastDraw=-Infinity,topography=null,loadingTopo=false;
 const sight=panel.querySelector('[data-sight]'),sightDistance=sight.querySelector('[data-sight-distance]'),sightRun=sight.querySelector('[data-sight-run]'),sightStatus=sight.querySelector('[data-sight-status]'),sightResult=sight.querySelector('[data-sight-result]');
 const alt=panel.querySelector('[data-alt]'),altGap=alt.querySelector('[data-alt-gap]'),altRun=alt.querySelector('[data-alt-run]'),altStatus=alt.querySelector('[data-alt-status]'),altResult=alt.querySelector('[data-alt-result]');
 const sightStep=sight.querySelector('[data-sight-step]'),panelReview=panel.querySelector('[data-panel-review]'),panelGap=panelReview.querySelector('[data-panel-gap]'),panelRun=panelReview.querySelector('[data-panel-run]'),panelStatus=panelReview.querySelector('[data-panel-status]'),panelResult=panelReview.querySelector('[data-panel-result]');
 if(left){
  lane.options[0].textContent='Izquierdo · cambio ilustrativo';lane.options[1].textContent='Derecho · carril abierto';lane.value='right';
  // Las variantes de implantación todavía emplean la evaluación del cierre derecho.
  alt.style.display='none';panelReview.style.display='none';
  const notice=document.createElement('p');notice.className='notice';
  notice.textContent='CIERRE IZQUIERDO · simulación del prediseño. '+(model.omitted.length?model.omitted.length+' elementos sin encaje transversal se omiten del visor y del ensayo de visibilidad: '+model.omitted.join(', ')+'. ':'')+'Los conos longitudinales son ilustrativos. No se acredita una solución utilizable; revisa la tabla de encaje. Búsqueda automática de posiciones alternativas no disponible para este caso.';
  panel.prepend(notice);
 }
 const layout=organizeRealDriver(panel,controls,status,canvas,slider,position,relief,driveSpeed,playRate,lane,eye,fov,reliefStatus,play,playStatus,topo,topoStatus,left,model);
 if(left){const detailed=panel.querySelector(':scope > p.notice');if(detailed)layout.details.append(detailed);}
 let sightEpoch=0,sightSurface=null,altEpoch=0,panelEpoch=0;
 function resetPanelReview(){panelEpoch++;panelRun.disabled=false;panelResult.replaceChildren();panelStatus.textContent='';}
 panelGap.addEventListener('input',resetPanelReview);
 function resetAlt(){altEpoch++;altRun.disabled=false;altResult.replaceChildren();altStatus.textContent='';}
 altGap.addEventListener('input',resetAlt);

 function resetSight(){
  sightEpoch++;sightRun.disabled=false;sightResult.replaceChildren();resetAlt();resetPanelReview();
  sightStatus.textContent=profile&&topography&&relief.value==='mdt'&&topo.checked?'Listo para analizar.':'Activa la rasante visual MDT05 y el entorno topográfico lateral.';
 }
 for(const el of [relief,topo,lane,eye,sightDistance,sightStep])el.addEventListener('change',resetSight);
 sight.addEventListener('toggle',()=>{if(sight.open&&!sightResult.childNodes.length&&!sightRun.disabled)resetSight();});
 const sightText=v=>v.state==='clear'?'Sin corte en 3 puntos':v.state==='unknown'?'Sin cobertura':v.state==='back'?'Reverso':(v.state==='partial'?'Posible corte parcial':'Posible corte en 3 puntos')+(v.kind?' · '+v.kind:'')+(v.unknown?' · cobertura parcial':'');
 function renderSightDetail(results,step){
  const block=document.createElement('details');block.className='configGroup';block.open=true;
  const title=document.createElement('summary');title.textContent='Detalle por placa · mapa y muestras';block.append(title);
  const label=document.createElement('label');label.textContent='Placa a revisar';const select=document.createElement('select');label.append(select);block.append(label);
  results.forEach((r,i)=>{const opt=document.createElement('option');opt.value=String(i);opt.textContent=r.label;select.append(opt);});
  const legend=document.createElement('p');legend.className='hint';legend.textContent='Verde: sin corte en los tres puntos · rojo: posible corte o reverso · gris: sin cobertura. Selecciona una muestra para localizarla.';block.append(legend);
  const strip=document.createElement('div');strip.style.cssText='display:flex;flex-wrap:wrap;gap:4px;margin:8px 0';block.append(strip);
  const info=document.createElement('p');info.className='hint';info.setAttribute('aria-live','polite');block.append(info);
  const map=document.createElement('div');block.append(map);
  const jump=document.createElement('button');jump.type='button';jump.className='secondary';jump.textContent='Situar conductor en esta muestra';jump.style.cssText='width:100%;min-height:44px;margin:8px 0';block.append(jump);
  let sample=null;
  function show(r,v,button){
   sample=v;for(const btn of strip.children){btn.setAttribute('aria-pressed',String(btn===button));btn.style.outline=btn===button?'2px solid #2563eb':'none';btn.style.outlineOffset='1px';}
   map.replaceChildren();jump.disabled=v.station===null||v.station<min||v.station>max;
   info.textContent=v.d+' m de aproximación · '+sightText(v)+(v.station===null?' · PK del observador fuera de cobertura':' · PK observador '+formatPK(Math.round(a+dir*v.station)));
   if(v.station===null)return;
   try{
    const lo=Math.max(bounds[0],Math.min(v.station,r.o.s)-40),hi=Math.min(bounds[1],Math.max(v.station,r.o.s)+40),pk=s=>a+dir*s;
    const axis=axisSlice(data.axis,pk(lo),pk(hi)),pts=[pointAtPK(data.axis,pk(v.station)),pointAtPK(data.axis,pk(r.o.s))];
    showMap(map,pts,{selected:axis,other:null},null,['C','P'],false,'PNOA / IGN · C: estación del conductor · P: estación de la placa · naranja: eje cartográfico. No son las posiciones transversales reales ni el rayo visual.');
   }catch(e){map.textContent='Mapa de detalle no disponible: '+e.message;}
  }
  function fill(){
   strip.replaceChildren();const r=results[Number(select.value)];if(!r)return;
   let selected=-1;
   r.v.samples.forEach((v,i)=>{
    const btn=document.createElement('button');btn.type='button';btn.className='secondary';btn.textContent=v.d+' m';
    const color=v.state==='clear'?'#166534':v.state==='unknown'?'#475569':'#b91c1c';
    btn.style.cssText='min-height:44px;min-width:52px;padding:4px 6px;background:'+color+';color:white;border:2px solid transparent;';btn.setAttribute('aria-label',v.d+' m · '+sightText(v));btn.title=sightText(v);
    btn.addEventListener('click',()=>show(r,v,btn));strip.append(btn);
    if(selected<0&&['blocked','partial','back'].includes(v.state))selected=i;
   });
   if(selected<0)selected=r.v.samples.findIndex(v=>v.state==='unknown');
   if(selected<0)selected=r.v.samples.length-1;
   show(r,r.v.samples[selected],strip.children[selected]);
  }
  jump.addEventListener('click',()=>{if(sample?.station!=null){put(sample.station);canvas.scrollIntoView({block:'center',behavior:'smooth'});}});
  const first=results.findIndex(r=>r.v.problem),uncertain=results.findIndex(r=>r.v.incomplete);
  select.value=String(first>=0?first:uncertain>=0?uncertain:0);select.addEventListener('change',fill);sightResult.append(block);fill();
 }
 sightRun.addEventListener('click',async()=>{
  resetSight();
  if(!ready||loadingProfile||loadingTopo||!profile||!topography||relief.value!=='mdt'||!topo.checked)return;
  if(!sightDistance.value||!sightDistance.checkValidity()){sightStatus.textContent='Introduce una distancia entre 20 y 250 m, en pasos de 10 m.';return;}
  pause('Recorrido en pausa para analizar señales.');
  const epoch=sightEpoch,D=Number(sightDistance.value),step=Number(sightStep.value),right=lane.value==='right',height=Number(eye.value),current=()=>epoch===sightEpoch&&!parentSignal.aborted&&panel.isConnected;
  sightRun.disabled=true;
  try{
   if(!sightSurface)sightSurface=sightMesh(line,profile,topography,model.w);
   const plaques=objects.filter(o=>o.k==='sign'||o.k==='panel').sort((a,b)=>a.s-b.s);
   if(!plaques.length){sightStatus.textContent='No hay placas con encaje geométrico para analizar.';return;}
   const table=document.createElement('table'),head=table.createTHead().insertRow(),body=table.createTBody();
   for(const name of ['Placa / PK','A '+D+' m','Tramo sin corte muestreado']){const th=document.createElement('th');th.textContent=name;head.append(th);}
   let clear=0,critical=0,unknown=0;const results=[];
   for(let i=0;i<plaques.length;i++){
    if(!current())return;
    sightStatus.textContent='Analizando '+(i+1)+'/'+plaques.length+' placas…';
    await new Promise(resolve=>setTimeout(resolve,0));if(!current())return;
    const o=plaques[i],v=sightPlateRange(sightSurface,line,profile,travel,model,o,right,height,D,step),row=body.insertRow(),name=proposal.items.find(x=>x.label===o.label)?.name||o.label;
    const label=o.label+' · '+name+(o.side?' · '+o.side:'')+' · PK '+formatPK(Math.round(a+dir*o.s));
    results.push({o,v,label});
    if(v.continuous===D)clear++;if(v.problem)critical++;if(v.incomplete)unknown++;
    for(const text of [label,sightText(v.at), (v.continuous?step+'–'+v.continuous+' m':'Sin tramo confirmado')+(v.first?' · '+v.first.d+' m: '+sightText(v.first):'')])row.insertCell().textContent=text;
   }
   if(!current())return;
   const wrap=document.createElement('div');wrap.style.overflowX='auto';wrap.append(table);
   const note=document.createElement('p');note.className='hint';note.textContent='Distancias sobre el eje visual. Los intervalos entre observaciones no se comprueban. La malla lateral es interpolada y la plataforma teórica; no incluye obstáculos, barreras, vegetación, estructuras, peralte ni otras placas. Un resultado sin corte no implica visibilidad real.';
   sightResult.append(wrap);
   if(results.length)renderSightDetail(results,step);
   sightResult.append(note);sightStatus.textContent=clear+'/'+plaques.length+' placas sin corte en todas las muestras · '+critical+' con posible corte o reverso · '+unknown+' con cobertura incompleta (pueden coincidir).'+(left&&model.omitted.length?' · '+model.omitted.length+' elementos sin encaje no analizados.':'');
  }catch(e){if(current())sightStatus.textContent='No se pudo analizar: '+e.message;}
  finally{if(current())sightRun.disabled=false;}
 });
 altRun.addEventListener('click',async()=>{
  resetAlt();
  if(!ready||loadingProfile||loadingTopo||!profile||!topography||relief.value!=='mdt'||!topo.checked){altStatus.textContent='Activa la rasante visual y el entorno lateral MDT05.';return;}
  if(!altGap.value||!altGap.checkValidity()){altStatus.textContent='Indica la separación mínima para el ensayo (no es un valor reglamentario automático).';return;}
  if(!sightDistance.value||!sightDistance.checkValidity()){altStatus.textContent='Introduce una distancia de visibilidad de ensayo válida.';return;}
  pause('Recorrido en pausa para buscar posiciones.');
  const epoch=altEpoch,D=Number(sightDistance.value),step=Number(sightStep.value),gap=Number(altGap.value),right=lane.value==='right',height=Number(eye.value),current=()=>epoch===altEpoch&&!parentSignal.aborted&&panel.isConnected;
  altRun.disabled=true;
  const say=()=>new Promise(resolve=>setTimeout(resolve,0));
  try{
   if(!sightSurface)sightSurface=sightMesh(line,profile,topography,model.w);
   const items=proposal.items.filter(x=>/^S\d+$/.test(x.label)&&x.s<model.start),table=document.createElement('table'),head=table.createTHead().insertRow(),body=table.createTBody();
   for(const name of ['Señal / PK original','Resultado original','Alternativa independiente','Separaciones antes / después']){const th=document.createElement('th');th.textContent=name;head.append(th);}
   const fmt=v=>v===null?'—':Math.round(v)+' m',range=v=>v.continuous?step+'–'+v.continuous+' m':'Sin tramo confirmado';
   let alternatives=0,considered=0;
   for(let i=0;i<items.length;i++){
    if(!current())return;const item=items[i],plaques=objects.filter(o=>o.label===item.label&&o.k==='sign');
    if(!plaques.length)continue;
    altStatus.textContent='Comprobando '+item.label+' ('+(i+1)+'/'+items.length+')…';await say();if(!current())return;
    const original=sightStationRanges(sightSurface,line,profile,travel,model,plaques,right,height,D,step);
    if(original.full)continue;
    considered++;
    let found=null;
    const candidates=sightAlternativeCandidates(proposal,item,model,bounds[0],gap);
    if(original.problem&&!original.incomplete)for(const candidate of candidates){
     if(!current())return;
     altStatus.textContent='Ensayando '+item.label+' · adelanto '+(-candidate.delta)+' m…';await say();if(!current())return;
     const moved=plaques.map(o=>({...o,s:candidate.target})),v=sightStationRanges(sightSurface,line,profile,travel,model,moved,right,height,D,step);
     if(v.full){found={...candidate,v};alternatives++;break;}
    }
    const row=body.insertRow(),origin=item.label+' · '+item.name+' · '+formatPK(Math.round(a+dir*item.s));
    const reason=original.incomplete?'Cobertura insuficiente: no se propone cambio':!original.problem?'Sin problema geométrico confirmado':!candidates.length?'Sin margen para desplazar respetando separación y orden':'Ninguna posición ensayada sin cortes';
    for(const text of [origin,range(original),found?formatPK(Math.round(a+dir*found.target))+' · '+(-found.delta)+' m antes · '+range(found.v):reason,found?found.before.map(fmt).join(' / ')+' → '+found.after.map(fmt).join(' / '):'—'])row.insertCell().textContent=text;
   }
   if(!current())return;
   if(considered){const wrap=document.createElement('div');wrap.style.overflowX='auto';wrap.append(table);altResult.append(wrap);}
   const note=document.createElement('p');note.className='hint';note.textContent='Separaciones nominales a la estación anterior / posterior: original → alternativa. Se elige el menor adelanto ensayado que despeja todos los puntos y distancias en ambos márgenes de esa estación, si procede. No se verifican separaciones normativas, obstáculos reales ni la validez conjunta de alternativas. Revisar antes de implantar.';altResult.append(note);
   altStatus.textContent=alternatives+' alternativa(s) entre '+considered+' estación(es) sin tramo completo; '+items.length+' estaciones de preseñalización examinadas.';
  }catch(e){if(current())altStatus.textContent='No se pudo buscar: '+e.message;}
  finally{if(current())altRun.disabled=false;}
 });
 panelRun.addEventListener('click',async()=>{
  resetPanelReview();
  if(!ready||loadingProfile||loadingTopo||!profile||!topography||relief.value!=='mdt'||!topo.checked){panelStatus.textContent='Activa la rasante visual y el entorno lateral MDT05.';return;}
  if(!panelGap.value||!panelGap.checkValidity()||!sightDistance.value||!sightDistance.checkValidity()){panelStatus.textContent='Indica la separación mínima de ensayo y una distancia de aproximación válida.';return;}
  pause('Recorrido en pausa para revisar paneles.');
  const epoch=panelEpoch,D=Number(sightDistance.value),step=Number(sightStep.value),gap=Number(panelGap.value),right=lane.value==='right',height=Number(eye.value),current=()=>epoch===panelEpoch&&!parentSignal.aborted&&panel.isConnected;
  panelRun.disabled=true;const say=()=>new Promise(resolve=>setTimeout(resolve,0));
  try{
   if(!sightSurface)sightSurface=sightMesh(line,profile,topography,model.w);
   const plaques=objects.filter(o=>o.k==='panel').sort((a,b)=>a.s-b.s),table=document.createElement('table'),head=table.createTHead().insertRow(),body=table.createTBody();
   for(const name of ['Panel / PK','Separación anterior / posterior','Resultado original','Desplazamiento de ensayo']){const th=document.createElement('th');th.textContent=name;head.append(th);}
   const fmt=v=>v==null?'—':Number(v.toFixed(1))+' m';
   let issues=0,unknown=0,alternatives=0,spacingIssues=0;
   for(let i=0;i<plaques.length;i++){
    if(!current())return;const o=plaques[i],item=proposal.items.find(x=>x.label===o.label);
    panelStatus.textContent='Revisando '+o.label+' ('+(i+1)+'/'+plaques.length+')…';await say();if(!current())return;
    const gaps=[i?o.s-plaques[i-1].s:null,i+1<plaques.length?plaques[i+1].s-o.s:null],badGap=gaps.some(v=>v!==null&&v<gap-1e-6);
    const v=sightPlateRange(sightSurface,line,profile,travel,model,o,right,height,D,step),fixed=i===0||i===plaques.length-1;
    if(v.problem)issues++;if(v.incomplete)unknown++;if(badGap)spacingIssues++;
    let found=null;
    if(item&&!fixed&&!v.incomplete&&(v.problem||badGap)){
     const candidates=sightPanelCandidates(proposal,item,model,gap);
     for(const c of candidates){
      if(!current())return;panelStatus.textContent='Ensayando '+o.label+' · '+(c.delta>0?'+':'')+c.delta+' m…';await say();if(!current())return;
      const moved={...o,s:c.target,x:c.x},test=sightPlateRange(sightSurface,line,profile,travel,model,moved,right,height,D,step);
      if(test.continuous===D){found=c;alternatives++;break;}
     }
    }
    const original=(v.continuous?step+'–'+v.continuous+' m sin corte':'Sin tramo confirmado')+(v.first?' · '+v.first.d+' m: '+sightText(v.first):'')+(v.incomplete?' · cobertura incompleta':'');
    const alternative=found?formatPK(Math.round(a+dir*found.target))+' · '+(found.delta>0?'+':'')+found.delta+' m · separaciones '+found.after.map(fmt).join(' / '):fixed?'Extremo fijo':v.incomplete?'Cobertura insuficiente: revisar en campo':v.problem||badGap?'Sin alternativa ensayada válida':'No se ensaya cambio';
    const row=body.insertRow();for(const t of [o.label+' · PK '+formatPK(Math.round(a+dir*o.s)),gaps.map(fmt).join(' / ')+(badGap?' · inferior al umbral de ensayo':''),original,alternative])row.insertCell().textContent=t;
   }
   if(!current())return;
   const wrap=document.createElement('div');wrap.style.overflowX='auto';wrap.append(table);panelResult.append(wrap);
   const note=document.createElement('p');note.className='notice';note.textContent='Se conserva el número original de paneles ('+plaques.length+'). '+(issues||unknown||spacingIssues?'Revisar el número y la distribución con el criterio técnico y la visibilidad en campo.':'No se han detectado problemas en las muestras y el umbral elegidos; esto no acredita visibilidad ni suficiencia del número de paneles.')+' Separación elegida por el usuario, no reglamentaria. Alternativas individuales, no acumulables automáticamente. No se modifica la propuesta.';panelResult.append(note);
   panelStatus.textContent=plaques.length+' paneles · '+issues+' con posible corte/reverso · '+unknown+' con cobertura incompleta · '+spacingIssues+' con separación inferior al umbral · '+alternatives+' desplazamientos de ensayo.';
  }catch(e){if(current())panelStatus.textContent='No se pudo revisar: '+e.message;}
  finally{if(current())panelRun.disabled=false;}
 });
 const W=canvas.width,H=canvas.height,images=new Map();
 function pause(message='En pausa.'){
  if(!playing)return;playing=false;lastTick=null;play.setAttribute('aria-pressed','false');
  play.textContent=station>=max-1e-6?'Volver a recorrer':'Reanudar';playStatus.textContent=message;
 }
 function syncPosition(s){
  station=Math.max(min,Math.min(max,s));slider.value=position.value=String(Math.round(station));
 }
 function rebuildTravel(){
  travel=driverTravelTable(line,relief.value==='mdt'?profile:null,bounds[0],bounds[1]);
  distance=travelInterpolate(travel,station,'s','d');
 }
 function request(){
  if(scheduled||!ready||parentSignal.aborted||!panel.isConnected)return;scheduled=true;
  requestAnimationFrame(now=>{
   scheduled=false;if(parentSignal.aborted||!panel.isConnected){pause();return;}
   if(playing&&(document.hidden||!panel.getClientRects().length)){pause('Recorrido en pausa al salir de la vista.');return;}
   if(playing){
    if(lastTick!==null){
     const dt=now-lastTick;
     if(dt>1000){pause('Recorrido en pausa tras una interrupción de la pantalla.');return;}
     const next=travelAdvance(travel,distance,Number(driveSpeed.value),Number(playRate.value),dt,max);
     distance=next.d;syncPosition(next.s);
     if(next.ended)pause('Fin del recorrido.');
    }
    lastTick=playing?now:null;
   }
   // Limitar a unos 30 fotogramas/s durante el movimiento; el reloj conserva la velocidad.
   if(!playing||now-lastDraw>=30){try{draw();lastDraw=now;}catch(e){pause('Recorrido detenido.');status.textContent='No se pudo dibujar la perspectiva: '+e.message;layout.error();}}
   if(playing)request();
  });
 }
 function startPlayback(){
  if(!ready||loadingProfile||loadingTopo||!travel||parentSignal.aborted)return;
  if(playing){pause();return;}
  if(station>=max-1e-6){syncPosition(min);distance=travelInterpolate(travel,station,'s','d');}
  played=true;playing=true;lastTick=null;play.textContent='Pausar';play.setAttribute('aria-pressed','true');playStatus.textContent='En recorrido · '+driveSpeed.value+' km/h · ×'+playRate.value;request();
 }
 function onVisibility(){if(document.hidden)pause('Recorrido en pausa al ocultar la pantalla.');}
 panel.querySelector('[data-streetview]').addEventListener('click',e=>{
  if(!ready||parentSignal.aborted){e.preventDefault();return;}
  pause('Recorrido en pausa para consultar Street View.');
  e.currentTarget.href=streetViewURL(pointAtPK(data.axis,a+dir*station),driverFrame(line,station));
  const saved=saveStreetSession({station,driveSpeed:driveSpeed.value,playRate:playRate.value,lane:lane.value,eye:eye.value,fov:fov.value});
  if(!saved)playStatus.textContent='No se pudo guardar la sesión; conserva abierta la aplicación.';
 });
 document.addEventListener('visibilitychange',onVisibility);parentSignal.addEventListener('abort',()=>{pause();document.removeEventListener('visibilitychange',onVisibility);},{once:true});
 play.addEventListener('click',startPlayback);
 [driveSpeed,playRate].forEach(e=>e.addEventListener('change',()=>{if(playing){lastTick=null;playStatus.textContent='En recorrido · '+driveSpeed.value+' km/h · ×'+playRate.value;}}));

 function sprite(key,value,mirror=false){
  const id=key+':'+(value??'')+':'+(mirror?'right':'original');if(!images.has(id)){const image=new Image();images.set(id,image);image.onload=request;image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(driverSpriteSVG(key,value,mirror));}return images.get(id);
 }
 const put=(s)=>{if(s===''||!Number.isFinite(Number(s))){position.value=slider.value;return;}pause('Recorrido en pausa por cambio de posición.');syncPosition(Math.round(Number(s)));if(travel)distance=travelInterpolate(travel,station,'s','d');if(!playing)play.textContent=station>=max-1e-6?'Volver a recorrer':played?'Reanudar':'Recorrer tramo';request();};
 slider.addEventListener('input',()=>put(slider.value));position.addEventListener('change',()=>put(position.value));
 [lane,eye,fov].forEach(e=>e.addEventListener('change',request));
 relief.addEventListener('change',async()=>{
  pause('Recorrido en pausa por cambio de alzado.');
  if(relief.value==='flat'){topo.checked=false;topo.disabled=true;topoStatus.textContent='Disponible al activar la rasante visual MDT05.';rebuildTravel();request();return;}
  if(profile){topo.disabled=false;topoStatus.textContent='Activa el entorno lateral si lo necesitas.';reliefStatus.textContent='Alzado visual regularizado a partir de MDT05 · paso de origen '+profileStep+' m · mayor diferencia en muestras '+profile.maxDeviation.toFixed(1)+' m. El análisis longitudinal conserva las cotas originales.';rebuildTravel();request();return;}
  if(loadingProfile||!ready||parentSignal.aborted)return;
  loadingProfile=true;relief.disabled=true;play.disabled=true;
  const c=new AbortController(),cancel=()=>c.abort();parentSignal.addEventListener('abort',cancel,{once:true});const timer=setTimeout(cancel,90000);
  try{
   const {step,samples}=terrainSamples(data.axis,{...proposal,start:bounds[0],end:bounds[1]},a,dir);
   reliefStatus.textContent='Consultando '+samples.length+' cotas MDT05…';
   const points=await loadTerrain(samples,c.signal,(n,total)=>{if(panel.isConnected)reliefStatus.textContent='MDT05: '+n+'/'+total+' cotas.';});
   if(parentSignal.aborted||!panel.isConnected)return;
   profile=smoothDriverProfile(points);profileStep=step;reliefStatus.textContent='Alzado visual regularizado a partir de MDT05 · paso de origen '+step+' m · mayor diferencia en muestras '+profile.maxDeviation.toFixed(1)+' m. El análisis longitudinal conserva las cotas originales.';
  }catch(e){if(!parentSignal.aborted&&panel.isConnected){relief.value='flat';reliefStatus.textContent='No se obtuvo el perfil MDT05. Se mantiene la vista horizontal; vuelve a seleccionar MDT05 para reintentar.';}}
  finally{clearTimeout(timer);parentSignal.removeEventListener('abort',cancel);loadingProfile=false;relief.disabled=false;play.disabled=false;topo.disabled=relief.value!=='mdt'||!profile;if(!topo.disabled)topoStatus.textContent='Activa el entorno lateral si lo necesitas.';if(ready&&!parentSignal.aborted){rebuildTravel();request();}}
 });

 topo.addEventListener('change',async()=>{
  pause('Recorrido en pausa por cambio de entorno.');
  if(!topo.checked){topoStatus.textContent='Entorno lateral desactivado.';request();return;}
  if(relief.value!=='mdt'||!profile){topo.checked=false;return;}
  if(topography){topoStatus.textContent='MDT05 · '+topography.rows.length+' secciones a ambos lados, hasta 50 m fuera del borde teórico. Malla ilustrativa.';request();return;}
  if(loadingTopo||parentSignal.aborted||!ready)return;
  loadingTopo=true;topo.disabled=true;relief.disabled=true;play.disabled=true;
  const c=new AbortController(),cancel=()=>c.abort();parentSignal.addEventListener('abort',cancel,{once:true});const timer=setTimeout(cancel,120000);
  try{
   const plan=topographySamples(line,pointAtPK(data.axis,a),model,g,bounds[0],bounds[1]);
   topoStatus.textContent='Consultando '+plan.samples.length+' cotas laterales del IGN…';
   const points=await loadTerrain(plan.samples,c.signal,(n,total)=>{if(panel.isConnected)topoStatus.textContent='Terreno lateral MDT05: '+n+'/'+total+' cotas.';});
   if(parentSignal.aborted||!panel.isConnected)return;
   topography=topographyGrid(plan,points);topoStatus.textContent='MDT05 · '+plan.ss.length+' secciones a ambos lados (paso aproximado '+plan.step+' m), hasta 50 m fuera del borde teórico. Malla ilustrativa.';
  }catch(e){if(!parentSignal.aborted&&panel.isConnected){topo.checked=false;topoStatus.textContent='Entorno lateral no disponible ('+(e.name==='AbortError'?'consulta agotada':e.message)+'). Se conserva la vista anterior; activa la opción para reintentar.';}}
  finally{clearTimeout(timer);parentSignal.removeEventListener('abort',cancel);loadingTopo=false;topo.disabled=false;relief.disabled=false;play.disabled=false;resetSight();request();}
 });
 panel.querySelector('[data-compare]').addEventListener('click',()=>{
  if(!ready||parentSignal.aborted)return;
  pause('Recorrido en pausa para contrastar el eje.');
  const result=panel.querySelector('[data-compare-map]'),lo=Math.max(bounds[0],station-180),hi=Math.min(bounds[1],station+240),ref=pointAtPK(data.axis,a),k=6371000*Math.PI/180,c=Math.cos(ref.lat*Math.PI/180);
  const geo=p=>({lon:ref.lon+p.x/(k*c),lat:ref.lat+p.y/k});
  const raw=axisSlice(data.axis,a+dir*lo,a+dir*hi),visual=regularGrid(lo,hi,3).map(s=>geo(driverAt(line,s)));
  result.replaceChildren();showMap(result,[geo(driverAt(line,station))],{selected:visual,other:raw},null,['C'],true);
  const note=document.createElement('p');note.className='hint';note.textContent='PK '+formatPK(Math.round(a+dir*station))+' · comparación local, no levantamiento geométrico.';result.append(note);
 });
 panel.querySelector('[data-export-axis]').addEventListener('click',()=>{
  if(!ready||parentSignal.aborted)return;
  pause('Recorrido en pausa para exportar el eje.');
  const report=panel.querySelector('[data-export-status]');
  try{
   const raw=driverAxis(data.axis,a,dir,bounds[0],bounds[1]),recovery=curveChordRecovery(raw);
   const payload={version:'0.12.4',road:proposal.road,pkOrigin:a,direction:dir,observerPK:Math.round(a+dir*station),observerStation:station,extent:bounds,reference:pointAtPK(data.axis,a),coordinates:'local east/north metres; s = nominal station from pkOrigin',rawAxis:raw,visualAxis:line.map(p=>({s:p.s,x:p.x,y:p.y,dx:p.dx,dy:p.dy})),recoveredIntervals:recovery.recoveredIntervals,protectedStraights:recovery.protectedStraights,suppressedTurns:recovery.suppressed,maximumSampledDeviation:line.deviation};
   const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob);
   const link=document.createElement('a');link.href=url;link.download='senalobra-eje-'+proposal.road+'-'+Math.round(a+dir*station)+'.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
   report.textContent='Diagnóstico preparado. Incluye únicamente el eje cartográfico de este tramo, su reconstrucción y el PK del observador.';
  }catch(e){report.textContent='No se pudo preparar el diagnóstico: '+e.message;}
 });
 panel.querySelectorAll('[data-jump]').forEach(btn=>btn.addEventListener('click',()=>put([min,model.start-65,-45,model.len+model.recovery][Number(btn.dataset.jump)])));
 function draw(){
  const m=model,s=station,cameraX=sightCameraX(m,s,lane.value==='right');
  const terrain=relief.value==='mdt'?profile:null,f=W/(2*Math.tan(Number(fov.value)*Math.PI/360)),proj=driverProjector(line,s,cameraX,Number(eye.value),f,W,H,m.w,terrain),start=Math.max(bounds[0],s-10),end=Math.min(bounds[1],s+850);
  const poly=(pts,color)=>{const clipped=driverClip(pts);if(clipped.length<3)return;ctx.beginPath();clipped.forEach((p,i)=>{const q=proj.screen(p);i?ctx.lineTo(q[0],q[1]):ctx.moveTo(q[0],q[1]);});ctx.closePath();ctx.fillStyle=color;ctx.fill();};
  const face=(a,b,l,r,color,z=0)=>poly([proj.frame(a,l,z),proj.frame(b,l,z),proj.frame(b,r,z),proj.frame(a,r,z)],color);
  const segment=(a,x,z,b,y,h,color,width)=>{const pts=[proj.frame(a,x,z),proj.frame(b,y,h)];const clipped=driverClip(pts);if(clipped.length<2)return;const p=proj.screen(clipped[0]),q=proj.screen(clipped[1]);ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(q[0],q[1]);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();};
  const horizon=Math.max(0,Math.min(H,H*.43+f*Math.tan(proj.pitch)));const sky=ctx.createLinearGradient(0,0,0,Math.max(1,horizon));sky.addColorStop(0,'#83afd0');sky.addColorStop(1,'#e1e9ed');ctx.fillStyle=sky;ctx.fillRect(0,0,W,H);ctx.fillStyle='#b9b19a';ctx.fillRect(0,horizon,W,H-horizon);
  function paintObject(o){
   const mid=proj.screen(proj.frame(o.s,o.x,o.base+o.h/2)),scale=mid[2];
   if(!Number.isFinite(scale)||scale<=0||mid[0]<-W||mid[0]>W*2)return;
   if(o.base>0){
    const support=m.signConfig,sw=o.k==='panel'?m.supportWidth:support.sw,sd=o.k==='panel'?m.supportDepth:support.sd;
    const a=Math.max(bounds[0],o.s-sd/2),b=Math.min(bounds[1],o.s+sd/2);
    if(o.k==='sign'&&support.support==='tripod'){
     for(const x of [o.x-sw/2,o.x+sw/2])segment(a,x,0,o.s,o.x,o.base+o.h*.2,'#858d90',Math.max(.7,scale*.04));
     segment(b,o.x,0,o.s,o.x,o.base+o.h*.2,'#858d90',Math.max(.7,scale*.04));
    }else{
     for(const x of o.k==='panel'?[o.x-o.w*.33,o.x+o.w*.33]:[o.x]){
      segment(o.s,x,0,o.s,x,o.base+o.h*.6,'#858d90',Math.max(.7,scale*.04));
      segment(a,x,0,b,x,0,'#737b80',Math.max(.8,scale*.05));
     }
    }
   }
   if(o.k==='sign'||o.k==='panel'){
    const view=plateIncidence(line,proj.observer,m.w,o);
    if(view.front){const im=sprite(o.key,o.value,left&&o.k==='panel');if(im.complete&&im.naturalWidth)paintPlateImage(ctx,proj,o,im);}
    else poly(plateBack(proj,o),'#929a9e');
   }else{const im=sprite(o.key,o.value);if(im.complete&&im.naturalWidth)ctx.drawImage(im,mid[0]-o.w*scale/2,mid[1]-o.h*scale/2,o.w*scale,o.h*scale);}

  }
  {
   const workMarks=left?leftDriverMarks(m):workMarkSegments(m),ss=reliefMesh(line,terrain||[],start,end,m);
   const entries=reliefPaintOrder(ss,objects,proj,m.w,start,end),showTopo=terrain&&topo.checked&&topography;
   if(showTopo){entries.push(...topographyFacets(topography,terrain,proj,start,end));entries.sort((a,b)=>b.d-a.d||(Number(a.kind==='object')-Number(b.kind==='object')));}
   const rails=(g.rails||[]).filter(x=>x>=-g.i-.5&&x<=2*m.w+g.o+.5);
   // Franja transversal teórica, a la misma cota que el eje. No es el terreno lateral.
   const verge=Math.max(0,Number(m.signConfig.verge)||0),outer=2*m.w+g.o+verge,inner=-g.i-Math.max(0,g.d/2||0);
   for(const e of entries){
    if(e.kind==='object'){paintObject(e.o);continue;}
    if(e.kind==='topography'){poly(e.pts,e.color);continue;}
    const a=e.a,b=e.b,mid=(a+b)/2;
    // Solape mínimo de superficies adyacentes para evitar líneas claras de antialias.
    const aa=Math.max(start,a-.12),bb=Math.min(end,b+.12);
    if(terrain&&!showTopo)face(aa,bb,inner,outer,'#a8a38e');
    face(aa,bb,-g.i,2*m.w+g.o,'#74787b');face(aa,bb,0,2*m.w,'#50585d');
    if(mid>=0&&mid<m.len)face(a,b,left?0:m.w,left?m.w:2*m.w,'#68665f');
    for(const x of [0,2*m.w])face(aa,bb,x-.065,x+.065,'#f2f1e9',.008);
    const dash=((mid%18)+18)%18<10;
    if(dash&&(m.workMark==='none'||mid<m.start||mid>=m.len+m.recovery))face(a,b,m.w-.06,m.w+.06,'#f2f1e9',.009);
    for(const q of workMarks){if(mid<q.a||mid>=q.b)continue;const at=s=>q.x0+(q.x1-q.x0)*(s-q.a)/(q.b-q.a),d=m.workMarkWidth/2;
     poly([proj.frame(a,at(a)-d,.01),proj.frame(b,at(b)-d,.01),proj.frame(b,at(b)+d,.01),proj.frame(a,at(a)+d,.01)],markingColor(m));
    }
    // Barrera metálica solo cuando está declarada en la sección; no se detecta en MDT.
    for(const x of rails){
     poly([proj.frame(a,x,.5),proj.frame(b,x,.5),proj.frame(b,x,.75),proj.frame(a,x,.75)],'#aab3b7');
     segment(a,x,.64,b,x,.64,'#d7dcde',.65);
     for(let q=Math.ceil(a/4)*4;q<b;q+=4){const p=proj.frame(q,x,.5);if(p.d>1.5)segment(q,x,0,q,x,.73,'#777e81',Math.max(.7,proj.screen(p)[2]*.045));}
    }
   }
  }
  ctx.fillStyle='#142c42';ctx.fillRect(0,0,W,36);ctx.fillStyle='white';ctx.font='bold 14px system-ui';ctx.textAlign='left';ctx.fillText(left?(terrain?'CIERRE IZQ. · EJE IGN · ALZADO VISUAL':'CIERRE IZQ. · EJE IGN · RASANTE HORIZONTAL'):(terrain?'EJE IGN · ALZADO REGULARIZADO · ENSAYO':'EJE IGN SUAVIZADO · RASANTE HORIZONTAL'),12,23);
  ctx.textAlign='right';ctx.fillText(proposal.road+' · '+formatPK(Math.round(a+dir*s)),W-12,23);
  panel.querySelector('[data-streetview]').href=streetViewURL(pointAtPK(data.axis,a+dir*s),driverFrame(line,s));
  const phase=s<m.start?'Aproximación':s<m.end?'Transición':s<0?'Resguardo':s<m.len?'Obra':s<m.len+m.recovery?'Recuperación':'Salida';
  panel.querySelector('[data-position]').textContent=phase+' · PK '+formatPK(Math.round(a+dir*s));
  panel.querySelector('[data-position-detail]').textContent='Estación '+Math.round(s)+' m'+(terrain?' · Cota visual '+driverElevation(terrain,s).toFixed(1)+' m · Pendiente visual '+(proj.grade*100).toFixed(1)+' %':'');
  const next=proposal.items.find(x=>x.label.startsWith('S')&&x.s>=s);const nextPanel=proposal.items.find(x=>x.label.startsWith('P')&&x.s>=s);
  const ahead=q=>Math.max(0,Math.round(travel?travelInterpolate(travel,q.s,'s','d')-travelInterpolate(travel,s,'s','d'):q.s-s));
  panel.querySelector('[data-next]').textContent=(next?'Señal: '+next.name+' · '+ahead(next)+' m':'Sin más señales representadas.')+(nextPanel?' · Panel '+nextPanel.label+' · '+ahead(nextPanel)+' m':'')+(next||nextPanel?' (distancia geométrica)':'');
  const ang=o=>{const v=plateIncidence(line,proj.observer,m.w,o);return Math.round(v.angle)+'°'+(v.front?'':' (reverso)');};
  const aa=[];
  if(next){const list=objects.filter(o=>o.label===next.label);if(list.length)aa.push(next.label+': '+list.map(o=>o.side+' '+ang(o)).join(' / '));}
  if(nextPanel){const q=objects.find(o=>o.label===nextPanel.label);if(q)aa.push(nextPanel.label+': '+ang(q));}
  panel.querySelector('[data-angle]').textContent=aa.length?'Incidencia horizontal desde el observador (0° = frontal): '+aa.join(' · ')+'. Indicador geométrico, no de legibilidad.':'';

 }
 (async()=>{
  try{
   if(!ctx)throw Error('Canvas no disponible en este navegador.');
   data=await context();if(parentSignal.aborted||!panel.isConnected)return;
   const edge=dir===1?(data.axis.pieces.at(-1).km+1)*1000:data.axis.pieces[0].km*1000;
   const start=Math.max(data.proposal.start,proposal.start-400),end=Math.min(proposal.end+100,(edge-a)*dir);
   line=smoothDriverAxis(driverAxis(data.axis,a,dir,start,end));bounds=[start,end];
   min=Math.ceil(start);max=Math.floor(end-3);if(max<=min)throw Error('Eje demasiado corto.');
   slider.min=position.min=String(min);slider.max=position.max=String(max);
   g=roadGeometry(model);
   if(left)objects=model.viewObjects.slice();else{
   objects=allSigns(model).map(q=>({s:q.s,x:q.x,key:q.r.key,value:q.r.value,w:q.width,h:q.height,base:model.signConfig.height,k:'sign',side:q.side,label:'S'+String(model.rows.indexOf(q.r)+1).padStart(2,'0')}));
   const ps=panelSpec(model);model.panels.forEach((q,i)=>objects.push({s:q.s,x:q.x,key:ps.key,w:ps.width,h:ps.height,base:model.panelHeight,k:'panel',label:'P'+String(i+1).padStart(2,'0')}));
   for(const q of allCones(model))objects.push({s:q.s,x:q.x,key:'cone',w:model.coneBase,h:dimTable[model.category].cone,base:0,k:'cone'});
   if(model.longType!=='pending')for(const q of model.longs){const [w,h]=dims(model.longType,model.category);objects.push({s:q.s,x:q.x,key:model.longType,w,h,base:0,k:'baliza'});}
   }
   status.textContent='Eje disponible: PK '+formatPK(Math.round(a+dir*start))+' → '+formatPK(Math.round(a+dir*end))+'. Suavizado visual del eje: diferencia máxima muestreada '+line.deviation.toFixed(1)+' m. Cuerdas curvadas por continuidad: '+line.recovered+'; rectas protegidas entre giros contrarios: '+line.protectedStraights+'; microgiros aislados regularizados: '+line.suppressed+'. '+data.warning;
   ready=true;controls.hidden=false;layout.ready(data.warning);
   if(resumeView){for(const [el,key] of [[driveSpeed,'driveSpeed'],[playRate,'playRate'],[lane,'lane'],[eye,'eye'],[fov,'fov']])if([...el.options].some(o=>o.value===resumeView[key]))el.value=resumeView[key];}
   syncPosition(resumeView&&Number.isFinite(resumeView.station)?resumeView.station:Math.max(min,Math.ceil(proposal.start-150)));rebuildTravel();request();
   if(resumeView)playStatus.textContent='Posición recuperada de Street View · recorrido en pausa.';
  }catch(e){if(!parentSignal.aborted&&panel.isConnected){status.textContent='Vista geométrica no disponible: '+e.message;layout.error();}}
 })();
}

const PROJECT_KEY='senalobra:projects:v1',PROJECT_LIMIT=50;
function validatedCalibration(value,proposal){
 if(value==null)return {uniform:0,points:[]};
 if(!Number.isFinite(value.uniform)||Math.abs(value.uniform)>10||!Array.isArray(value.points)||value.points.length>30)throw Error('Ajuste cartográfico inválido.');
 const points=value.points.map(p=>{
  if(!p||!Number.isFinite(p.s)||p.s<proposal.start-1e-5||p.s>proposal.end+1e-5||!Number.isFinite(p.offset)||Math.abs(p.offset)>10)throw Error('Punto de ajuste fuera del ámbito.');
  return {s:p.s,offset:p.offset};
 }).sort((a,b)=>a.s-b.s);
 if(points.some((p,i)=>i&&p.s-points[i-1].s<=1e-5))throw Error('Puntos de ajuste duplicados.');
 return {uniform:value.uniform,points};
}
function validateProjectState(state){
 if(!state||!state.values||typeof state.values!=='object'||Array.isArray(state.values)||typeof state.proposal!=='string'||state.proposal.length>40000)throw Error('Formato de proyecto no válido.');
 const values=Object.create(null);
 for(const [key,value] of Object.entries(state.values)){
  if(!/^[a-zA-Z][a-zA-Z0-9_-]{0,80}$/.test(key)||!(typeof value==='boolean'||typeof value==='string'&&value.length<=1000&&!/[<>]/.test(value)))throw Error('Campo guardado no válido.');
  values[key]=value;
 }
 if(!['right','left'].includes(values.case)||typeof values.road!=='string'||!/^[A-Z0-9-]{1,20}$/.test(norm(values.road))||!/^\d{1,2}$/.test(values.geoProvince)||Number(values.geoProvince)<1||Number(values.geoProvince)>52)throw Error('El gestor admite cierres de carril derecho e izquierdo con carretera y provincia válidas.');
 const pair=pkPair(values.pk||'',values.geoEnd||''),p=JSON.parse(state.proposal);
 if(!p||p.road!==norm(values.road)||p.pk!==values.pk||p.dir!==pair.dir||p.len!==pair.len||!Number.isFinite(p.start)||!Number.isFinite(p.end)||p.start>0||p.end<pair.len||p.start < -20000||p.end>20000)throw Error('Localización o ámbito guardado incompatible.');
 if(!Array.isArray(state.rows)||state.rows.length<1||state.rows.length>100||!state.rows.every(v=>Number.isFinite(v)&&Math.abs(v)<=20000)||!Array.isArray(state.panels)||state.panels.length<2||state.panels.length>30||!state.panels.every(v=>Number.isFinite(v)&&Math.abs(v)<=20000))throw Error('Estaciones guardadas inválidas.');
 if(values.case==='left'){
  if(p.side!=='left'||!Array.isArray(p.items)||p.items.length!==state.rows.length+state.panels.length||!p.items.every((it,i)=>it&&it.s===(i<state.rows.length?state.rows[i]:state.panels[i-state.rows.length])))throw Error('Estaciones del proyecto izquierdo incompatibles.');
  if(state.rows[0]!==p.start||state.rows.at(-1)!==p.end||state.rows.some((s,i)=>i&&s<state.rows[i-1])||state.panels.some((s,i)=>i&&s<=state.panels[i-1]))throw Error('Orden de estaciones guardadas inválido.');
  const cal=validatedCalibration(state.calibration,p);if(cal.uniform!==0||cal.points.length)throw Error('El cierre izquierdo todavía no admite corrección transversal.');
 }
 return {version:1,values,proposal:state.proposal,rows:state.rows.slice(),panels:state.panels.slice(),calibration:validatedCalibration(state.calibration,p)};
}
function readProjects(storage){
 const raw=storage.getItem(PROJECT_KEY);if(raw==null)return [];
 let data;try{data=JSON.parse(raw);}catch(_){throw Error('El almacén local no se puede leer. No se sobrescribirá.');}
 if(!Array.isArray(data)||data.length>PROJECT_LIMIT)throw Error('Almacén local incompatible. No se sobrescribirá.');
 const ids=new Set();return data.map(p=>{
  if(!p||typeof p.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(p.id)||typeof p.name!=='string'||!p.name.trim()||p.name.length>100||!Number.isFinite(p.created)||!Number.isFinite(p.updated))throw Error('Proyecto local incompatible.');
  if(ids.has(p.id))throw Error('Identificadores de proyecto duplicados.');ids.add(p.id);return {...p,state:validateProjectState(p.state)};
 });
}
function writeProjects(storage,projects){
 if(projects.length>PROJECT_LIMIT)throw Error('Límite de '+PROJECT_LIMIT+' proyectos. Exporta y elimina alguno para continuar.');
 storage.setItem(PROJECT_KEY,JSON.stringify(projects));
}

// Modelo lateral común: x=0 borde interior, x=2w borde exterior, s=0 inicio de obra.
// Únicamente conectado al prediseño izquierdo en esta versión.
function lateralDraft(v){
 const {side,w,len,taper,buffer,recovery,inside,outside,spacing,workSpacing,coneBase,panelCount,panelWidth,supportWidth,supportDepth,clearance}=v;
 if(!['left','right'].includes(side)||![w,len,taper,buffer,recovery,inside,outside,spacing,workSpacing,coneBase,panelCount,panelWidth,supportWidth,supportDepth,clearance].every(Number.isFinite)||w<=0||len<=0||taper<=0||buffer<0||recovery<=0||inside<0||outside<0||spacing<5||spacing>10||workSpacing<5||workSpacing>20||coneBase<=0||panelCount<2||panelCount>30||!Number.isInteger(panelCount)||panelWidth<=0||supportWidth<0||supportDepth<=0||clearance<0)throw Error('Parámetros geométricos no válidos.');
 const start=-buffer-taper,end=-buffer,finish=len+recovery,sgn=side==='left'?1:-1;
 const edge=s=>side==='left'?w*Math.max(0,Math.min(1,(s-start)/taper)):2*w-w*Math.max(0,Math.min(1,(s-start)/taper));
 const diag=Math.hypot(taper,w),n=Math.max(1,Math.min(Math.floor(diag/5),Math.ceil(diag/spacing)));
 const straight=finish-end,k=Math.max(1,Math.min(Math.floor(straight/5),Math.ceil(straight/workSpacing)));
 const cones=Array.from({length:n+1},(_,i)=>{const s=start+taper*i/n;return {s,x:edge(s)};});
 for(let i=1;i<=k;i++)cones.push({s:end+straight*i/k,x:w});
 const half=Math.max(panelWidth,supportWidth)/2,depth=supportDepth,r=coneBase/2;
 const panels=Array.from({length:panelCount},(_,i)=>{
  const s=start+i*taper/(panelCount-1),x=edge(s-depth/2-r)-sgn*(r+clearance+half);
  const fit=x-half>=-inside-1e-8&&x+half<=2*w+outside+1e-8&&(i===0||taper/(panelCount-1)>=depth);
  return {s,x,fit};
 });
 return {...v,start,end,finish,edge,cones,panels,transitionGap:diag/n,longGap:straight/k,half};
}

// Preseñalización de estudio del cierre interior. No es una reproducción literal de 3.5.1.
// Referencias: 8.3-IC §§2 (calzada 2+2), 3.3, 3.4, 4.2, 5 y 6.2.
function leftSignalSequence(start,finish,va,decel){
 if(![start,finish,va,decel].every(Number.isFinite)||start>=finish||va<80||va>180||decel<5||decel>10)throw Error('Datos de velocidad no válidos.');
 const required=(from,to,reaction)=> (reaction?2*from/3.6:0)+Math.max(0,from*from-to*to)/(7.2*decel);
 const firstGap=Math.max(100,Math.ceil(required(va,100,true)/10)*10);
 const secondGap=Math.max(300,Math.ceil(required(100,80,false)/10)*10);
 const speed80=start-100,speed100=speed80-secondGap;
 const rows=[
  {key:'works',s:speed100-firstGap,qty:2},
  {key:'speed100',value:100,s:speed100,qty:2},
  {key:'mergeLeft',s:speed80-200,qty:2},
  {key:'pass',s:speed80-100,qty:2},
  {key:'speed100',value:80,s:speed80,qty:2}
 ];
 // Intervalo de ensayo conservador (no un intervalo fijo normativo): hay que medir
 // desde el punto de percepción real y ajustar el límite de un minuto del §5.
 const last=finish+50,repeatGap=800;
 for(const base of [rows[3],rows[4]])for(let s=base.s+repeatGap;last-s>0&&last-(s-repeatGap)>repeatGap;s+=repeatGap){
  // Mantener 50 m de separación respecto al fin; evitar dos estaciones contiguas.
  if(last-s<50)s=last-50;
  if(s>base.s)rows.push({...base,s,repeat:true});
  if(last-s<=50)break;
 }
 // Si un último repetidor quedara dentro de la envolvente de otro, se señala revisión.
 rows.push({key:'end',s:last,qty:1});
 rows.sort((a,b)=>a.s-b.s);
 return {rows,firstGap,secondGap,firstRequired:required(va,100,true),secondRequired:required(100,80,false),repeatGap,start:rows[0].s,end:last};
}

// Edición del prediseño izquierdo: estaciones nominales, sin alterar la tipología ni el número.
// Las restricciones conservan el orden y las hipótesis del cálculo; no acreditan normativa.
function applyLeftStations(m,p,edit){
 if(!edit)return {m,p};
 const {rows,panels}=edit,eps=1e-6;
 if(!Array.isArray(rows)||rows.length!==p.rows.length||!Array.isArray(panels)||panels.length!==m.panels.length||![...rows,...panels].every(Number.isFinite))throw Error('Número de estaciones incompatible.');
 if(rows.some((s,i)=>Math.abs(s-p.rows[i].s)>200+eps))throw Error('Desplazamiento de señal superior a 200 m respecto al cálculo inicial.');
 if(Math.abs(rows.at(-1)-p.end)>eps)throw Error('La estación de fin permanece fija.');
 for(let i=1;i<rows.length;i++){
  const gap=rows[i]-rows[i-1],original=p.rows[i].s-p.rows[i-1].s;
  if(gap+eps<Math.min(50,original)||gap<0)throw Error('Las estaciones S'+i+' y S'+(i+1)+' se cruzan o reducen la separación de ensayo.');
 }
 const firstGap=rows[1]-rows[0],secondGap=rows[4]-rows[1];
 if(firstGap+eps<p.firstRequired||secondGap+eps<p.secondRequired||rows[4]>m.start-100+eps)throw Error('El ajuste no conserva el cálculo de deceleración o el resguardo de ensayo de 100 m antes de la cuña.');
 for(const idx of [3,4]){
  const indexes=p.rows.map((r,i)=>i).filter(i=>p.rows[i].key===p.rows[idx].key&&p.rows[i].value===p.rows[idx].value);
  const stations=[...indexes.map(i=>rows[i]),p.end];
  if(stations.some((s,i)=>i&&s-stations[i-1]>p.repeatGap+eps))throw Error('El ajuste supera el intervalo de reiteración de ensayo.');
 }
 if(Math.abs(panels[0]-m.start)>eps||Math.abs(panels.at(-1)-m.end)>eps)throw Error('Los paneles extremos permanecen fijos.');
 const nextPanels=panels.map((s,i)=>{
  if(s<m.start-eps||s>m.end+eps||(i&&s-panels[i-1]<m.supportDepth-eps))throw Error('Panel fuera de la cuña o soportes solapados.');
  const r=m.coneBase/2,x=m.edge(s-m.supportDepth/2-r)-(r+m.clearance+m.half),fit=x-m.half>=-m.inside-1e-8&&x+m.half<=2*m.w+m.outside+1e-8;
  if(!fit&&Math.abs(s-m.panels[i].s)>eps)throw Error('El panel P'+(i+1)+' desplazado no cabe en la sección modelada.');
  return {s,x,fit};
 });
 return {m:{...m,panels:nextPanels},p:{...p,start:rows[0],rows:p.rows.map((r,i)=>({...r,s:rows[i]})),firstGap,secondGap}};
}
function leftProjectProposal(m,p,road,pk,dir){
 return {road,pk,dir,len:m.len,side:'left',start:p.start,end:p.end,
  items:[...p.rows.map((r,i)=>({s:r.s,key:r.key,value:r.value??null,qty:r.qty,label:'S'+(i+1)})),...m.panels.map((q,i)=>({s:q.s,x:q.x,fit:q.fit,label:'P'+(i+1)}))]};
}
function attachLeftEditor(out,m,p,baseM,baseP,a,dir,apply,reset){
 const box=document.createElement('details');box.className='configGroup no-print';
 const title=document.createElement('summary');title.textContent='Editor de estaciones · cierre izquierdo';box.append(title);
 const note=document.createElement('p');note.className='hint';note.textContent='Introduce desplazamientos en metros respecto a la posición actual: positivo en sentido de marcha, negativo hacia la aproximación. Se mantienen el número de elementos, los paneles extremos y la estación final. Los cambios recalculan el plano y la cartografía. No constituyen una validación técnica.';box.append(note);
 const table=document.createElement('table');table.style.minWidth='400px';table.innerHTML='<thead><tr><th>Elemento</th><th>PK actual</th><th>Desplazar (m)</th></tr></thead>';const body=document.createElement('tbody');
 const inputs=[];
 const add=(name,s,locked)=>{
  const tr=document.createElement('tr');for(const txt of [name,formatPK(Math.round(a+dir*s))]){const td=document.createElement('td');td.textContent=txt;tr.append(td);}
  const td=document.createElement('td'),input=document.createElement('input');input.type='number';input.min='-200';input.max='200';input.step='1';input.value='0';input.disabled=locked;input.setAttribute('aria-label','Desplazar '+name+' en metros');input.style.minWidth='84px';td.append(input);tr.append(td);body.append(tr);inputs.push({input,s});
 };
 p.rows.forEach((r,i)=>add('S'+String(i+1).padStart(2,'0')+' · '+assets[r.key].code+(r.value?' '+r.value:''),r.s,i===p.rows.length-1));
 m.panels.forEach((q,i)=>add('P'+String(i+1).padStart(2,'0')+' · '+m.panelCode,q.s,i===0||i===m.panels.length-1));
 table.append(body);const wrap=document.createElement('div');wrap.style.overflowX='auto';wrap.append(table);box.append(wrap);
 const buttons=document.createElement('div');buttons.className='buttons';const save=document.createElement('button');save.type='button';save.textContent='Aplicar desplazamientos';const restore=document.createElement('button');restore.type='button';restore.className='secondary';restore.textContent='Restablecer posiciones';buttons.append(save,restore);box.append(buttons);
 const status=document.createElement('p');status.className='hint';status.setAttribute('role','status');box.append(status);
 save.addEventListener('click',()=>{
  try{
   if(inputs.some(({input})=>!input.disabled&&(!input.value.trim()||!input.checkValidity())))throw Error('Introduce desplazamientos enteros entre −200 y 200 m.');
   const values=inputs.map(({input,s})=>s+(input.disabled?0:Number(input.value)));
   const edit={rows:values.slice(0,p.rows.length),panels:values.slice(p.rows.length)};
   applyLeftStations(baseM,baseP,edit);
   apply(edit);
  }catch(e){status.textContent='No se aplica: '+e.message;}
 });
 restore.addEventListener('click',()=>{if(window.confirm('¿Volver a las estaciones calculadas inicialmente?'))reset();});
 out.append(box);
}


// En el margen interior, la anchura de la mediana no equivale automáticamente
// a terreno disponible. Hipótesis de sección coherente con el cierre derecho;
// con barrera en mediana declarada no se presume espacio adicional.
function leftInteriorSignSpace(median,barrier,manual){
 if(!Number.isFinite(median)||median<0)throw Error('Anchura de mediana no válida.');
 const cap=median/2,blocked=['median','both'].includes(barrier),text=String(manual??'').trim();
 if(text==='')return {extra:blocked?0:cap,source:blocked?'sin espacio adicional presumido por barrera declarada':'hipótesis de media mediana, pendiente de verificar'};
 const extra=Number(text);
 if(!Number.isFinite(extra)||extra<0||extra>cap+1e-8)throw Error('El espacio útil interior no puede superar la mitad de la mediana modelada.');
 if(blocked&&extra>0)throw Error('Con barrera en la mediana, no se computa espacio adicional en este prediseño. Requiere estudiar el emplazamiento real.');
 return {extra,source:'espacio adicional declarado por el técnico, pendiente de verificar'};
}

function leftSignalSides(row,m,c,category){
 const width=dims(row.key,category)[0],envelope=Math.max(width,c.sw);
 return (row.qty===2?['interior','exterior']:['exterior']).map(side=>{
  const inner=side==='interior',gap=inner?c.gapIn:c.gapOut,available=inner?m.inside+(c.innerExtra??0):m.outside+c.verge;
  return {side,available,required:gap+envelope,fit:gap+envelope<=available+1e-8};
 });
}
function renderLeftSignals(out,m,p,a,dir,raw,c,category){
 const f=n=>Number(n).toFixed(2).replace('.',','),pk=s=>formatPK(Math.round(a+dir*s));
 const heading=document.createElement('h3');heading.textContent='Señalización vertical · secuencia de estudio';out.append(heading);
 const info=document.createElement('p');info.className='notice';info.textContent='Adaptación propia al cierre interior conforme al supuesto general de la 8.3-IC. Secuencia inicial 100/80 km/h de ensayo y márgenes propuestos: no es una lámina oficial del Manual ni una solución aprobada. TR-500 condicionado a la restitución de la ordenación previa.';heading.after(info);
 const tableWrap=document.createElement('div');tableWrap.style.overflowX='auto';
 const table=document.createElement('table');table.style.minWidth='560px';table.innerHTML='<thead><tr><th>Estación</th><th>Señal</th><th>PK</th><th>Interior</th><th>Exterior</th></tr></thead>';
 const tb=document.createElement('tbody');
 const fitText=q=>q?(q.fit?'Cabe en sección':'NO CABE')+' · '+f(q.required)+' / '+f(q.available)+' m':'—';
 p.rows.forEach((row,i)=>{
  const tr=document.createElement('tr'),sides=leftSignalSides(row,m,c,category);
  const title=assets[row.key].name+(row.value?' · '+row.value+' km/h':'')+(row.repeat?' · reiteración':'');
  const cell=document.createElement('td');cell.textContent='S'+String(i+1).padStart(2,'0');tr.append(cell);
  const icon=document.createElement('td');icon.textContent=assets[row.key].code+' · '+title;tr.append(icon);
  const k=document.createElement('td');k.textContent=pk(row.s);tr.append(k);
  for(const side of ['interior','exterior']){
   const q=sides.find(v=>v.side===side),td=document.createElement('td');
   if(q){const pic=document.createElement('div');pic.style.cssText='width:44px;display:inline-block;vertical-align:middle;margin:2px 6px 2px 0';pic.innerHTML=graphic(row.key,row.value);pic.querySelector('svg').style.cssText='max-width:44px;width:100%;height:auto;max-height:52px';if(!q.fit){pic.style.opacity='.45';td.style.color='#b91c1c';td.style.fontWeight='bold';}td.append(pic,document.createTextNode(fitText(q)));}
   else td.textContent='—';tr.append(td);
  }
  tb.append(tr);
 });
 table.append(tb);tableWrap.append(table);info.after(tableWrap);
 const summary=document.createElement('p');summary.className='hint';summary.textContent=p.rows.length+' estaciones · '+p.rows.reduce((n,r)=>n+r.qty,0)+' señales verticales de ensayo · '+p.rows.reduce((n,r)=>n+leftSignalSides(r,m,c,category).filter(q=>q.fit).length,0)+' con encaje teórico. Las parejas se dibujan en ambas columnas. Interior: arcén '+f(m.inside)+' m + '+f(c.innerExtra??0)+' m ('+c.innerSource+'). Exterior: arcén y espacio adicional declarado. No se acredita terreno útil, barreras, taludes ni obstáculos.';tableWrap.after(summary);
 const technical=document.createElement('details');technical.className='configGroup';const checks=document.createElement('summary');checks.textContent='Detalles técnicos y condiciones pendientes';technical.append(checks);out.append(technical);
 const list=document.createElement('ul');
 const pairs=[
  '§3.3–3.4 · VA '+(raw.vaKnown?'declarada: ':'no medida; ensayo: ')+raw.va+' km/h. Deceleración '+raw.decel+' km/h/s; rasante horizontal. TP-18 → TR-301 (100): '+p.firstGap+' m (cálculo '+f(p.firstRequired)+' m); 100 → 80: '+p.secondGap+' m (cálculo '+f(p.secondRequired)+' m). Verificar visibilidad sucesiva y velocidad real.',
  '§4.2 · Cuña '+m.taper+' m; referencia mínima '+f(m.w*80/1.6)+' m para VL 80.',
  '§5 · Reiteraciones de ensayo a intervalos de hasta '+p.repeatGap+' m por tipo; verificar en campo el tiempo desde la percepción, las separaciones y la señalización ordinaria.',
  '§6.2.1 · Paneles de referencia: '+(m.taper>150?4:3)+'; adoptados '+m.panels.length+'. Comprobar percepción, estabilidad y encaje de todos los paneles. Conos TB-6 en cuña: '+f(m.transitionGap)+' m.',
  '§6.2.4 · '+(raw.risk==='high'?'Riesgo grave: estudiar TB-7 / TB-11 o TB-8 / TB-9 según el soporte, y defensa si procede.':raw.risk==='low'?'Riesgo declarado bajo: estudiar TB-5 y, si procede, TB-13.':'Riesgo sin evaluar: no puede seleccionarse el balizamiento longitudinal definitivo.')+' Los conos longitudinales del esquema son ilustrativos.',
  'Anchura libre: '+(raw.clearWidth===null?'pendiente de medir.':f(raw.clearWidth)+' m declarados; contrastar con tabla 2, sección y obstáculos reales.')+' No equivale al ancho nominal del carril.',
  'Accesos de personal y equipos, resguardo, recuperación, visibilidad, afección al tráfico, defensa y señalización previa: pendientes de revisión.',
  ...(p.rows.some((r,i)=>i>0&&r.s-p.rows[i-1].s<50)?['Hay estaciones próximas entre sí: revisar separación y soportes antes de adoptar.']:[]),
  ...(raw.hours===null?['Duración no definida: confirmar carácter diurno y de corta duración.']:[])
 ];
 for(const s of pairs){const li=document.createElement('li');li.textContent=s;list.append(li);}technical.append(list);
 const refs=document.createElement('p');refs.className='hint';
 const link=document.createElement('a');link.href='https://www.boe.es/buscar/doc.php?id=BOE-A-1987-21608';link.target='_blank';link.rel='noopener';link.textContent='8.3-IC (BOE)';
 const ex=document.createElement('a');ex.href='https://cdn.fomento.gob.es/portal-web-drupal/49-M-14700/3/anejo_10_soluciones_al_trafico_fiii_v04_14-m114700-3.pdf';ex.target='_blank';ex.rel='noopener';ex.textContent='Anejo 10, §2.3.4, proyecto A-2 (ejemplo de adaptación parcial de 3.5.1)';
 refs.append(link,document.createTextNode(' · '),ex);list.after(refs);
}

function drawLateralDraft(out,m,a,dir,inventory=out){
 const {inside,outside,w,start,end,len,finish}=m;
 const h=310,W=820,min=start-Math.max(25,(finish-start)*.07),max=finish+Math.max(25,(finish-start)*.07);
 const x=s=>48+724*(s-min)/(max-min),y=z=>62+162*(z+inside)/(2*w+inside+outside);
 const color='#f59e0b',left=m.side==='left',closedEdge=left?0:2*w,openCenter=left?1.5*w:.5*w;
 const pk=s=>formatPK(Math.round(a+dir*s)),f=n=>Number(n).toFixed(2).replace('.',',');
 const svg=document.createElement('div');svg.style.cssText='overflow-x:auto;margin:8px 0';
 svg.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+W+' '+h+'" style="width:100%;min-width:560px;height:auto" role="img" aria-label="Esquema de cierre por el carril '+(left?'izquierdo':'derecho')+'"><defs><pattern id="ldHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="#624624"/><path d="M0 0V8" stroke="#f59e0b" stroke-width="2"/></pattern><marker id="ldArrow" markerWidth="7" markerHeight="7" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#fff"/></marker></defs>'+
 '<rect x="48" y="62" width="724" height="162" rx="4" fill="#424952"/><rect x="48" y="'+y(0)+'" width="724" height="'+(y(2*w)-y(0))+'" fill="#252c34"/>'+
 [0,w,2*w].map(z=>'<line x1="48" x2="772" y1="'+y(z)+'" y2="'+y(z)+'" stroke="#fff" stroke-width="1.7" '+(z===w?'stroke-dasharray="14 12"':'')+'/>').join('')+
 '<polygon points="'+[[start,closedEdge],[end,w],[finish,w],[finish,closedEdge]].map(([s,z])=>x(s)+','+y(z)).join(' ')+'" fill="url(#ldHatch)" opacity=".85"/>'+
 '<rect x="'+x(0)+'" y="'+Math.min(y(w),y(closedEdge))+'" width="'+(x(len)-x(0))+'" height="'+Math.abs(y(w)-y(closedEdge))+'" fill="#b91c1c" opacity=".8"/>'+
 '<path d="M'+x(start)+' '+y(closedEdge)+'L'+x(end)+' '+y(w)+'H'+x(finish)+'" fill="none" stroke="'+color+'" stroke-width="2.5"/>'+
 m.cones.map(c=>'<circle cx="'+x(c.s)+'" cy="'+y(c.x)+'" r="2.7" fill="#fb923c" stroke="#fff" stroke-width=".6"/>').join('')+
 m.panels.map((p,i)=>p.fit?'<g><line x1="'+x(p.s)+'" x2="'+x(p.s)+'" y1="'+y(p.x-m.half)+'" y2="'+y(p.x+m.half)+'" stroke="#fde047" stroke-width="5"/><text x="'+(x(p.s)+6)+'" y="'+(y(p.x)+4)+'" font-size="12" fill="white">P'+(i+1)+'</text></g>':'<g><circle cx="'+x(p.s)+'" cy="'+y(closedEdge)+'" r="8" fill="#dc2626" stroke="white"/><text x="'+x(p.s)+'" y="'+(y(closedEdge)+4)+'" text-anchor="middle" fill="white" font-size="12" font-weight="bold">!</text></g>').join('')+
 '<line x1="'+x(start)+'" x2="'+x(finish)+'" y1="'+y(openCenter)+'" y2="'+y(openCenter)+'" stroke="white" opacity=".8" stroke-width="2" marker-end="url(#ldArrow)"/>'+
 '<text x="54" y="25" fill="currentColor" font-size="15" font-weight="bold">Mediana / arcén interior</text><text x="54" y="246" fill="currentColor" font-size="13">Arcén exterior · sentido de circulación →</text>'+
 [[start,'Inicio transición',39],[0,'Inicio obra',264],[len,'Fin obra',286],[finish,'Fin recuperación',39]].map(([s,t,ty])=>'<g><line x1="'+x(s)+'" x2="'+x(s)+'" y1="'+(ty<62?44:224)+'" y2="'+(ty<62?62:ty-14)+'" stroke="currentColor" stroke-dasharray="3 3"/><text x="'+x(s)+'" y="'+ty+'" fill="currentColor" font-size="11" text-anchor="'+(s===start?'start':s===finish?'end':'middle')+'">'+t+' · '+pk(s)+'</text></g>').join('')+
 '</svg>';
 out.append(svg);
 const note=document.createElement('p');note.className='hint';note.textContent='Planta esquemática, escala transversal exagerada. Naranja: zona excluida y conos de ensayo; rojo: obra; !: panel cuya envolvente no cabe. No se representa la preseñalización.';out.append(note);
 const metrics=document.createElement('div');metrics.className='metrics';metrics.style.gridTemplateColumns='repeat(auto-fit,minmax(115px,1fr))';
 for(const [name,value] of [['Carril abierto',left?'Derecho':'Izquierdo'],['Transición',m.taper+' m'],['Ámbito geométrico',(finish-start)+' m'],['Conos de ensayo',String(m.cones.length)],['Paneles que caben',m.panels.filter(q=>q.fit).length+' / '+m.panels.length]]){const el=document.createElement('div');el.className='metric';const b=document.createElement('strong');b.textContent=value;const t=document.createElement('div');t.textContent=name;el.append(b,t);metrics.append(el);}out.append(metrics);
 const head=document.createElement('h3');head.textContent='Paneles direccionales · inventario y encaje';inventory.append(head);
 const msg=document.createElement('p');msg.className='hint';msg.textContent='Panel '+m.panelCode+' · chevrones hacia la '+(left?'derecha':'izquierda')+' · ancho de envolvente '+f(m.half*2)+' m. Se usa solo el arcén adyacente, sin invadir la mediana. Conos: separación de ensayo '+f(m.transitionGap)+' m en cuña y '+f(m.longGap)+' m en tramo longitudinal.';inventory.append(msg);
 const wrap=document.createElement('div');wrap.style.overflowX='auto';const table=document.createElement('table');
 table.innerHTML='<thead><tr><th>Panel de ensayo</th><th>PK</th><th>Encaje transversal</th></tr></thead><tbody>'+m.panels.map((p,i)=>'<tr><td>P'+(i+1)+'</td><td>'+pk(p.s)+'</td><td>'+ (p.fit?'Cabe en sección teórica':'NO CABE · revisar espacio y solución')+'</td></tr>').join('')+'</tbody>';wrap.append(table);inventory.append(wrap);
 const warning=document.createElement('p');warning.className='notice';warning.textContent='Pendiente: idoneidad de la secuencia de estudio y del número y posición de paneles, anchura libre real, visibilidad, acceso a la zona de obra, balizamiento longitudinal según riesgo y solución de recuperación. No es un esquema normativo completo, ni medición contractual, ni autorización de implantación.';out.append(warning);
}


function leftWorkspace(out,m,p,raw,c,category){
 const alert=document.createElement('div');alert.className='ws-alert';
 const omitted=m.panels.filter(q=>!q.fit).length, signs=p.rows.reduce((n,r)=>n+leftSignalSides(r,m,c,category).filter(q=>!q.fit).length,0);
 const caption=document.createElement('strong');caption.textContent='Avisos automáticos · prediseño';
 const reasons=document.createElement('ul');
 for(const t of [...(omitted?[omitted+' paneles sin encaje en la sección de ensayo.']:[]),...(signs?[signs+' señales sin encaje en la sección de ensayo.']:[]),...(raw.clearWidth===null?['Anchura libre real desconocida.']:[]),...(!raw.vaKnown?['Velocidad de aproximación no medida.']:[]),...(raw.risk==='unknown'?['Riesgo sin evaluar: balizamiento longitudinal no resuelto.']:[]),'Visibilidad y condiciones reales no verificadas. No apto para implantación.']){const li=document.createElement('li');li.textContent=t;reasons.append(li);}
 makeViewerAlert(alert,caption,reasons);if(omitted||signs)alert.classList.add('ws-critical');out.append(alert);
 const nav=document.createElement('div');nav.className='ws-tabs no-print';nav.setAttribute('role','group');nav.setAttribute('aria-label','Resultados del cierre izquierdo');
 const sections={},buttons={};
 function select(key){for(const k of Object.keys(sections)){sections[k].hidden=k!==key;buttons[k].classList.toggle('active',k===key);buttons[k].setAttribute('aria-pressed',String(k===key));}}
 for(const [key,label] of [['plan','Plano'],['viewer','Visor'],['inventory','Inventario']]){
  const b=document.createElement('button');b.type='button';b.textContent=label;b.className='secondary';b.addEventListener('click',()=>select(key));nav.append(b);buttons[key]=b;
  sections[key]=document.createElement('section');sections[key].className='ws-left-section';sections[key].dataset.view=key;
 }
 out.append(nav,...Object.values(sections));select('plan');
 sections.viewer.textContent='Genera y localiza la actuación para abrir el visor sobre el eje real de la calzada.';
 const h=document.createElement('h3');h.textContent='Elementos necesarios · estimación preliminar';sections.inventory.append(h);
 const metrics=document.createElement('div');metrics.className='metrics';
 const groups=new Map();
 for(const r of p.rows){const key=assets[r.key].code+(r.value?' · '+r.value+' km/h':'');groups.set(key,(groups.get(key)||0)+r.qty);}
 groups.set(m.panelCode,m.panels.length);groups.set('TB-6 · conos de ensayo',m.cones.length);
 const table=document.createElement('table');table.innerHTML='<thead><tr><th>Elemento</th><th>Unidades previstas</th></tr></thead>';const body=table.createTBody();
 for(const [label,count] of groups){const tr=body.insertRow();tr.insertCell().textContent=label;tr.insertCell().textContent=String(count);}
 sections.inventory.append(table);const hint=document.createElement('p');hint.className='hint';hint.textContent='Incluye elementos previstos aunque no quepan en la sección de ensayo. Balizamiento definitivo pendiente según riesgo; no es una medición contractual.';sections.inventory.append(hint);
 return {...sections,select};
}
function simplifyWorkspace(form,first,section,output,mapBox,projectBox){
 const style=document.createElement('style');style.textContent=`
 #rightMain .ws-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:12px 0}
 #rightMain .ws-tabs button{min-height:44px;font-weight:700;white-space:normal;padding:8px;min-width:0}
 #rightMain .ws-tabs button.active{background:#173e62;color:#fff;border-color:#173e62}
 #rightMain .ws-tabs details{grid-column:1/-1;margin:0;font-size:13px;border:0;padding:0}
 #rightMain .ws-tabs details summary{cursor:pointer;color:#526373;padding:7px 0;font-weight:600}
 #rightMain .ws-more{display:flex;flex-wrap:wrap;gap:6px}
 #rightMain .ws-more button{min-height:36px;font-size:12px;font-weight:500;flex:1}
 #rightMain .ws-alert{border:1px solid #e7c56e;background:#fff8e6;color:#604610;border-radius:8px;padding:10px 12px;margin:8px 0;line-height:1.45;font-size:13px}
 #rightMain .ws-alert.ws-critical{border-color:#e0a1a1;background:#fff1f1;color:#842525}
 #rightMain .ws-alert ul{margin:5px 0 0;padding-left:19px}
 #rightMain .ws-alert button{margin-top:7px;min-height:36px}
 #rightMain #wsAdvanced>summary{font-size:13px}
 #rightMain .ws-left-section[hidden],#rightMain .ws-alert[hidden]{display:none!important}
 #rightMain #geoLocate{width:100%;margin-top:10px}
 #rightMain .ws-actions{display:grid;grid-template-columns:1fr!important;gap:5px}
 #rightMain .ws-actions button{min-height:40px}
 #rightMain #geoStatus:empty{display:none}
 @media print{#rightMain .ws-tabs{display:none!important}#rightMain .ws-alert{break-inside:avoid}}
 `;document.head.append(style);
 const regime=document.getElementById('regime');if(regime&&regime.previousElementSibling?.tagName==='LABEL'){const label=regime.previousElementSibling;label.textContent='Horario / régimen';first.insertBefore(label,section);first.insertBefore(regime,section);}
 first.querySelector('summary').textContent='Localización y actuación';first.open=true;
 const topDetails=Array.from(form.children).filter(el=>el.tagName==='DETAILS'&&el!==first);
 const advanced=document.createElement('details');advanced.id='wsAdvanced';advanced.className='configGroup';const a=document.createElement('summary');a.textContent='Ajustes avanzados · hipótesis de cálculo';advanced.append(a);
 const hint=document.createElement('p');hint.className='hint';hint.textContent='Modifica únicamente los valores que conozcas. Los valores precargados son hipótesis, no mediciones reales.';advanced.append(hint);
 if(topDetails.length){form.insertBefore(advanced,topDetails[0]);for(const d of topDetails){d.open=false;advanced.append(d);}}
 const geoBtn=document.getElementById('geoLocate'),province=document.getElementById('geoProvince');const geoRow=geoBtn.parentNode;
 geoRow.style.gridTemplateColumns='1fr';const label=province.parentNode.querySelector('label');if(label)label.textContent='Provincia (código INE)';
 geoBtn.textContent='Generar y localizar';const buttons=form.querySelector(':scope > .buttons');if(buttons){buttons.classList.add('ws-actions');const submit=buttons.querySelector('button[type=submit]');if(submit){submit.classList.add('secondary');submit.textContent='Generar plano sin mapa';}const reset=document.getElementById('reset');if(reset){reset.textContent='Restablecer ejemplo';advanced.append(reset);}}
 form.after(projectBox);
 const tabs=document.getElementById('tabs');if(!tabs)return;
 tabs.classList.add('ws-tabs');const list=Array.from(tabs.querySelectorAll('[data-tab]'));
 const more=document.createElement('details'),summary=document.createElement('summary'),extra=document.createElement('div');summary.textContent='Láminas, detalles técnicos y fuentes';extra.className='ws-more';more.append(summary,extra);
 const names={plan:'Plano',persp:'Visor',inventory:'Inventario',sheets:'Láminas / PDF',checks:'Detalles técnicos',library:'Biblioteca',sources:'Fuentes'};
 for(const id of ['plan','persp','inventory','sheets','checks','library','sources']){const b=list.find(b=>b.dataset.tab===id);if(!b)continue;b.textContent=names[id];if(['plan','persp','inventory'].includes(id))tabs.append(b);else extra.append(b);}
 tabs.append(more);
 const alert=document.createElement('div');alert.className='ws-alert';alert.hidden=true;alert.setAttribute('role','status');alert.setAttribute('aria-live','polite');output.insertBefore(alert,tabs);
 const refresh=()=>{
  const checks=document.getElementById('checksBody');
  if(!checks||output.classList.contains('hidden')||!M){alert.hidden=true;return;}
  const critical=[...checks.querySelectorAll('.critical')].map(e=>e.textContent.replace(/^✕\\s*/,'')),warn=checks.querySelectorAll('.warn').length;
  const report=typeof normReport==='function'?normReport(M):[];
  const moreCritical=report.filter(r=>r.status==='critical').map(r=>'§'+r.ref+' · '+r.detail);
  const title=document.createElement('strong');title.textContent='Avisos automáticos · '+(critical.length||moreCritical.length?'incidencias del modelo':'condiciones pendientes de confirmar');
  const ul=document.createElement('ul');for(const t of [...new Set([...critical,...moreCritical]),'Visibilidad, espacio y condiciones reales sin verificar. No apto para implantación.']){const li=document.createElement('li');li.textContent=t;ul.append(li);}
  const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent='Ver detalles técnicos ('+warn+' avisos del modelo)';b.addEventListener('click',()=>{more.open=true;tab('checks');});
  makeViewerAlert(alert,title,ul,b);alert.classList.toggle('ws-critical',!!(critical.length||moreCritical.length));alert.hidden=false;
 };
 const checks=document.getElementById('checksBody');if(checks)new MutationObserver(refresh).observe(checks,{childList:true,subtree:true,characterData:true});
 new MutationObserver(refresh).observe(output,{attributes:true,attributeFilter:['class']});refresh();
}


function mobileWorkspace(form,first,section,output,mapBox,projectBox,preferReal){
 const main=document.getElementById('rightMain'),config=form.closest('.config'),result=output.closest('.panel'),media=matchMedia('(max-width:850px)');
 const style=document.createElement('style');style.textContent=`
 #wsMobileNav,#wsReturn,#wsGeoMirror,#wsFit,#wsMobileHeading{display:none}
 #wsProvince summary{display:none}
 #wsPlanDetails,#wsInvDetails{margin:12px 0}
 @media screen and (min-width:851px){#wsPlanDetails,#wsInvDetails{display:contents}#wsPlanDetails>summary,#wsInvDetails>summary{display:none}}
 #wsPlanDetails>summary,#wsInvDetails>summary{cursor:pointer;font-weight:650;padding:9px 0;color:#173e62}
 @media screen and (max-width:850px){
  body:has(#rightMain.ws-mobile-shell:not(.hidden)) #mobileBar{display:none!important}
  body:has(#rightMain.ws-mobile-shell:not(.hidden)){padding-bottom:0}
  body:has(#rightMain.ws-mobile-result:not(.hidden)){padding-bottom:calc(68px + env(safe-area-inset-bottom,0px))}
  body:has(#rightMain.ws-mobile-result:not(.hidden)) #caseNav{display:none!important}
  #rightMain.ws-mobile-shell:not(.ws-mobile-result)>.panel:not(.config){display:none!important}
  #rightMain.ws-mobile-result>.config{display:none!important}
  #rightMain.ws-mobile-shell{padding:8px!important;gap:0!important}
  #rightMain.ws-mobile-shell>.panel{padding:12px!important;border-radius:12px!important}
  #rightMain.ws-mobile-shell #form>details:first-child{border:0!important;padding:0!important;margin:0!important;background:transparent}
  #rightMain.ws-mobile-shell #form>details:first-child>summary{display:none!important}
  #rightMain.ws-mobile-shell .config h2{font-size:20px;margin:0 0 10px}
  #rightMain.ws-mobile-shell #form label{font-size:13px;margin:12px 0 4px;color:#40566a}
  #rightMain.ws-mobile-shell #form input:not([type=checkbox]),#rightMain.ws-mobile-shell #form select{border-radius:8px}
  #rightMain.ws-mobile-shell #geoLocate{min-height:50px;font-size:16px;border-radius:9px}
  #rightMain.ws-mobile-shell .ws-actions{margin-top:0!important}
  #rightMain.ws-mobile-shell .ws-actions button{background:transparent!important;color:#173e62!important;font-weight:600;min-height:44px}
  #rightMain.ws-mobile-shell #wsProvince summary{display:list-item;cursor:pointer;min-height:44px;align-content:center;color:#40566a;font-size:13px}
  #rightMain.ws-mobile-shell #wsAdvanced>summary,#rightMain.ws-mobile-shell .config>details>summary{font-size:13px}
  #rightMain.ws-mobile-shell #wsReturn:not([hidden]){display:block;width:100%;margin:8px 0}
  #rightMain.ws-mobile-result #wsGeoMirror:not([hidden]){display:block;font-size:12px;margin:6px 0;padding:7px 9px;border-radius:6px;background:#edf2f6;color:#304d64;overflow-wrap:anywhere}
  #rightMain.ws-mobile-result #wsMobileHeading{display:block;font-weight:750;font-size:18px;margin:0 0 8px;line-height:1.3}
  #rightMain.ws-mobile-result #status{font-size:12px;padding:8px;margin-bottom:8px}
  #rightMain.ws-mobile-result #geoOutput>h3:first-child,#rightMain.ws-mobile-result #summary{display:none}
  #rightMain.ws-mobile-result #geoOutput{min-width:0}
  #rightMain.ws-mobile-result .ws-left-map>summary{display:none!important}
  #rightMain.ws-mobile-result .ws-left-map{border:0!important;padding:0!important;margin:0!important}
  #rightMain.ws-mobile-result #tabs.ws-tabs{display:block;margin:4px 0!important}
  #rightMain.ws-mobile-result #tabs.ws-tabs>button,#rightMain.ws-mobile-result #geoOutput>.ws-tabs{display:none!important}
  #rightMain.ws-mobile-result #tabs.ws-tabs>details{margin:0!important}
  #rightMain.ws-mobile-result #metrics{grid-template-columns:repeat(4,minmax(0,1fr));gap:4px!important}
  #rightMain.ws-mobile-result #metrics .metric{font-size:10px;padding:6px 3px!important;overflow-wrap:anywhere;line-height:1.2}
  #rightMain.ws-mobile-result #metrics .metric strong{font-size:16px}
  #rightMain.ws-mobile-result .ws-alert{font-size:12px;margin:8px 0;padding:8px 10px}
  #rightMain.ws-mobile-result .ws-alert button{min-height:40px}
  #rightMain.ws-mobile-result .editorBar .sceneHead .hint{display:none}
  #rightMain.ws-mobile-result .editorBar .sceneHead strong{font-size:13px}
  #rightMain.ws-mobile-result #wsFit{display:inline-block;margin:4px 0;min-height:40px}
  #rightMain.ws-mobile-result #wsPlanDetails,#rightMain.ws-mobile-result #wsInvDetails{border:1px solid #d5dfe6;border-radius:8px;padding:0 9px;margin:10px 0}
  #rightMain.ws-mobile-result #wsPlanDetails>summary,#rightMain.ws-mobile-result #wsInvDetails>summary{min-height:44px;align-content:center;font-size:13px}
  body.mobileFit #rightMain .ws-left-drawing svg{min-width:0!important;width:100%}
  #wsMobileNav{position:fixed;left:0;right:0;bottom:0;z-index:101;background:#142c42;display:none;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;padding:6px max(8px,env(safe-area-inset-right,0px)) calc(6px + env(safe-area-inset-bottom,0px)) max(8px,env(safe-area-inset-left,0px));box-shadow:0 -3px 12px #0002}
  body:has(#rightMain.ws-mobile-result:not(.hidden)) #wsMobileNav{display:grid}
  #wsMobileNav button{background:transparent;color:#e5edf5;border-radius:8px;font-size:12px;min-height:48px;padding:5px 2px;white-space:normal;line-height:1.2}
  #wsMobileNav button[aria-pressed=true]{background:#e8eef4;color:#142c42}
  #wsMobileNav button:disabled{opacity:.42}
  #wsMobileNav button span{display:block;font-size:18px;margin-bottom:3px;line-height:1}
 }
 @media print{#wsMobileNav,#wsReturn,#wsGeoMirror,#wsFit,#wsMobileHeading{display:none!important}}
 `;document.head.append(style);main.classList.add('ws-mobile-shell');
 const province=document.getElementById('geoProvince'),geoBtn=document.getElementById('geoLocate'),geoStatus=document.getElementById('geoStatus'),row=province.parentElement;
 const prov=document.createElement('details'),provLabel=document.createElement('summary');prov.id='wsProvince';prov.append(provLabel);row.before(prov);prov.append(row);
 const provTitle=()=>provLabel.textContent='Provincia (INE): '+(province.value||'sin indicar');province.addEventListener('input',provTitle);province.addEventListener('change',provTitle);provTitle();
 const back=document.createElement('button');back.id='wsReturn';back.type='button';back.className='secondary';back.textContent='Volver al resultado';back.hidden=true;form.before(back);
 const heading=document.createElement('div');heading.id='wsMobileHeading';result.prepend(heading);
 const mirror=document.createElement('div');mirror.id='wsGeoMirror';mirror.setAttribute('role','status');mirror.setAttribute('aria-live','polite');heading.after(mirror);
 const reflect=()=>{mirror.textContent=geoStatus.textContent;mirror.hidden=!mirror.textContent.trim();};new MutationObserver(reflect).observe(geoStatus,{childList:true,subtree:true,characterData:true});reflect();
 const plan=document.getElementById('plan'),drawing=document.getElementById('drawing'),cross=document.getElementById('crossSection'),legend=plan?.querySelector(':scope > .legend');
 const planDetails=document.createElement('details');planDetails.id='wsPlanDetails';const planSummary=document.createElement('summary');planSummary.textContent='Sección y detalles de implantación';planDetails.append(planSummary);
 if(cross?.previousElementSibling&&legend){let el=cross.previousElementSibling;el.before(planDetails);while(el&&el!==legend){const next=el.nextElementSibling;planDetails.append(el);el=next;} // mantener cuadros y leyenda a mano
  const actions=plan.querySelector(':scope > .buttons');if(actions){const note=legend.nextElementSibling;planDetails.before(legend);if(note&&note!==actions)planDetails.before(note);planDetails.before(actions);}
 }
 const inv=document.getElementById('inventory'),materials=document.getElementById('materials'),stations=document.getElementById('stationTable');
 const invDetails=document.createElement('details');invDetails.id='wsInvDetails';const invSummary=document.createElement('summary');invSummary.textContent='Estaciones y detalle de señales y paneles';invDetails.append(invSummary);
 if(inv&&materials?.previousElementSibling&&stations){const h=materials.previousElementSibling;inv.prepend(h,materials);let el=materials.nextElementSibling;if(el){el.before(invDetails);while(el&&el.classList&&!el.classList.contains('buttons')){const next=el.nextElementSibling;invDetails.append(el);el=next;}if(el)invDetails.before(el);}}
 const fit=document.createElement('button');fit.type='button';fit.id='wsFit';fit.className='secondary';fit.textContent='Ajustar plano';drawing?.before(fit);
 function toggleFit(){const pressed=document.body.classList.toggle('mobileFit');fit.textContent=pressed?'Ver a tamaño detalle':'Ajustar plano';fit.setAttribute('aria-pressed',String(pressed));document.getElementById('mobFit')?.setAttribute('aria-pressed',String(pressed));if(drawing)drawing.scrollLeft=0;}
 fit.addEventListener('click',toggleFit);
 let available=false,active='plan';
 const nav=document.createElement('nav');nav.id='wsMobileNav';nav.className='no-print';nav.setAttribute('aria-label','Resultados de la actuación');
 const navButtons={};
 for(const [key,icon,label] of [['data','↩','Datos'],['plan','▱','Plano'],['viewer','◉','Visor'],['inventory','☷','Inventario']]){const b=document.createElement('button');b.type='button';b.dataset.view=key;const pic=document.createElement('span');pic.setAttribute('aria-hidden','true');pic.textContent=icon;b.append(pic,document.createTextNode(label));b.setAttribute('aria-pressed','false');nav.append(b);navButtons[key]=b;b.addEventListener('click',()=>key==='data'?showForm():select(key,true));}document.body.append(nav);
 function currentLeft(){return document.getElementById('case').value==='left'&&!mapBox.hidden&&!!mapBox.querySelector('.ws-tabs');}
 function mark(){const left=currentLeft(),right=!output.classList.contains('hidden');mapBox.classList.toggle('ws-left-map',left);for(const [k,b] of Object.entries(navButtons)){b.disabled=k!=='data'&&!left&&!right;b.setAttribute('aria-pressed',String(k===active));}}
 function syncFromTabs(){if(currentLeft()){const b=mapBox.querySelector('.ws-tabs button[aria-pressed=true]');if(b)active=b.textContent==='Visor'?'viewer':b.textContent==='Inventario'?'inventory':'plan';}else if(!output.classList.contains('hidden')){const b=document.querySelector('#tabs [data-tab].active');active=b?.dataset.tab==='persp'?'viewer':b?.dataset.tab==='inventory'?'inventory':b?.dataset.tab==='plan'?'plan':'';}else active='';mark();}
 new MutationObserver(syncFromTabs).observe(document.getElementById('tabs'),{subtree:true,attributes:true,attributeFilter:['class']});
 new MutationObserver(syncFromTabs).observe(mapBox,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','aria-pressed']});
 new MutationObserver(syncFromTabs).observe(output,{attributes:true,attributeFilter:['class']});
 function select(key,scroll=false){
  if(currentLeft()){const label=key==='viewer'?'Visor':key==='inventory'?'Inventario':'Plano';const b=[...mapBox.querySelectorAll('.ws-tabs button')].find(x=>x.textContent===label);b?.click();if(key==='viewer'){const open=Array.from(mapBox.querySelectorAll('button')).find(b=>b.textContent==='Abrir vista del conductor · cierre izquierdo');open?.click();}}
  else if(!output.classList.contains('hidden')){const id=key==='viewer'?'persp':key;document.querySelector('#tabs [data-tab="'+id+'"]')?.click();if(key==='viewer')preferReal?.();}
  active=key;mark();if(scroll&&media.matches)result.scrollIntoView({block:'start',behavior:'smooth'});
 }
 function updateHeading(){const road=document.getElementById('road').value,pk=document.getElementById('pk').value,end=document.getElementById('geoEnd').value,kind=document.getElementById('case').value;heading.textContent=road+(pk?' · '+pk+(end?' → '+end:''):'')+' · '+(kind==='left'?'Cierre izquierdo':kind==='right'?'Cierre derecho':'Actuación');provTitle();}
 function showResult(reset=true){available=true;back.hidden=true;updateHeading();main.classList.add('ws-mobile-result');if(media.matches){if(reset&&!output.classList.contains('hidden'))select('plan');else syncFromTabs();if(reset)result.scrollIntoView({block:'start',behavior:'smooth'});}else syncFromTabs();}
 function showForm(){main.classList.remove('ws-mobile-result');first.open=true;back.hidden=!available;try{stop();}catch(_){}if(media.matches)config.scrollIntoView({block:'start',behavior:'smooth'});}
 back.addEventListener('click',()=>{if(available)showResult(false);});
 const dirty=()=>{available=false;back.hidden=true;};form.addEventListener('input',dirty,true);form.addEventListener('change',dirty,true);form.addEventListener('reset',()=>{dirty();showForm();});
 function adapt(){prov.open=!media.matches;planDetails.open=!media.matches;invDetails.open=!media.matches;if(media.matches)first.open=true;geoBtn.textContent='Generar actuación';}
 media.addEventListener('change',adapt);adapt();
 // En impresión los detalles se conservan; al volver, recuperar su estado.
 let printState;window.addEventListener('beforeprint',()=>{printState=[planDetails.open,invDetails.open];planDetails.open=invDetails.open=true;});window.addEventListener('afterprint',()=>{if(printState){[planDetails.open,invDetails.open]=printState;printState=null;}});
 form.addEventListener('submit',()=>{if(document.getElementById('case').value!=='left'&&form.checkValidity()&&!main.classList.contains('hidden'))showResult();});
 return {showResult,showForm,select};
}



function simplifyEntry(form,first,section,projectBox){
 const style=document.createElement('style');style.textContent=`
 #rightMain .ws-direct-map{border:0!important;padding:0!important;background:transparent!important;margin:0 0 14px!important}
 #rightMain .ws-direct-map>summary{display:none!important}
 #rightMain .ws-aerial{min-width:0;margin:0 0 12px}
 #rightMain .ws-aerial h3{font-size:17px;margin:6px 0 4px;line-height:1.3}
 #rightMain .ws-aerial .hint,#rightMain .ws-aerial .notice{font-size:12px;line-height:1.4;margin:4px 0}
 #rightMain .ws-map-details{margin:8px 0 14px}
 #rightMain #form>details:first-child{border:0;padding:0;background:transparent}
 #rightMain #form>details:first-child>summary{display:none}
 #rightMain #wsAdvanced>summary{font-weight:600}
 #rightMain #wsAdvanced #wsProvince>summary{display:list-item!important;cursor:pointer}
 #rightMain .entry-action{width:100%;min-height:50px;margin:13px 0 3px!important;font-weight:700}
 #rightMain #wsAdvanced .ws-actions{margin-top:8px!important}
 #rightMain #wsAdvanced #geoSection{margin:8px 0}
 #rightMain #wsAdvanced #wsProvince{margin:0}
 #rightMain #form #geoStatus:empty{display:none}
 @media screen and (max-width:850px){
  body:has(#rightMain.ws-mobile-shell:not(.ws-mobile-result):not(.hidden)) #caseNav{display:none!important}
  #rightMain .config h2{font-size:19px!important;margin-bottom:8px!important}
  #rightMain #form label{margin:8px 0 4px!important}
  #rightMain #form #wsRoadKind{margin:2px 0 7px!important}
  #rightMain #form #wsRoadKind>summary{padding:1px 0!important;min-height:0!important}
  #rightMain .entry-action{margin-top:14px!important}
  #rightMain .ws-aerial h3{font-size:16px}
  #rightMain .ws-aerial>div:has(>img){margin:6px 0!important}
 }
 @media screen and (min-width:851px){#rightMain .entry-catalog{display:none}}
 `;document.head.append(style);
 const advanced=document.getElementById('wsAdvanced'),prov=document.getElementById('wsProvince'),btn=document.getElementById('geoLocate'),status=document.getElementById('geoStatus'),regime=document.getElementById('regime');
 if(!advanced||!btn||!status||!regime)return;
 const title=form.closest('.config')?.querySelector('h2');if(title)title.textContent='Nueva actuación';
 const regimeLabel=regime.previousElementSibling;
 const summary=advanced.querySelector('summary');
 const updateOptions=()=>{summary.textContent='Más opciones'+(regime.value==='short'?'':' · '+(regime.value==='night'?'Nocturna':'Otro horario'));};
 regime.addEventListener('change',updateOptions);form.addEventListener('reset',()=>queueMicrotask(updateOptions));updateOptions();
 // Mantener los campos cartográficos en su contenedor original para conservar sus escuchas de invalidación.
 first.append(btn,status);btn.classList.add('entry-action');btn.textContent='Generar actuación';
 advanced.insertBefore(section,summary.nextSibling);
 if(prov)prov.open=false;
 if(regimeLabel?.tagName==='LABEL'){regimeLabel.textContent='Horario';summary.after(regimeLabel,regime);}else summary.after(regime);
 const actions=form.querySelector(':scope > .buttons');if(actions)advanced.append(actions);
 const hint=[...form.querySelectorAll(':scope > .hint')].find(x=>x.textContent.includes('valores precargados'));if(hint)advanced.append(hint);
 const catalog=document.createElement('button');catalog.type='button';catalog.className='secondary entry-catalog';catalog.textContent='Catálogo de casos';catalog.style.cssText='width:100%;margin:8px 0 0;min-height:44px';catalog.addEventListener('click',()=>document.getElementById('openCatalog')?.click());advanced.append(catalog);
 advanced.open=false;first.open=true;applyRceEntry(form,first,advanced,projectBox,btn,status);
}

function applyRceEntry(form,first,advanced,projectBox,btn,status){
 first.classList.add('rce-entry-card');
 projectBox.classList.add('rce-projects');
 first.after(btn,status);
 const style=document.createElement('style');style.id='rce-identity';style.textContent=`
 :root{background:#f1f5f9;color:#10243d;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
 body{background:#f1f5f9}
 header{background:#10243d;gap:12px}
 header .rce-brand-logo{width:62px;height:62px;flex:none;object-fit:contain;display:block}
 header .rce-brand-copy{min-width:0}
 header .rce-brand-copy h1{letter-spacing:-.4px;font-weight:750}
 header .rce-brand-copy p{color:#cad9e9}
 #rightMain #geoLocate{background:#f0e513!important;color:#10243d!important;border:1px solid #e6dc16;font-weight:750;border-radius:10px;box-shadow:none}
 #rightMain #geoLocate:disabled{opacity:.6}
 #rightMain .rce-entry-card input:not([type=range]):not([type=checkbox]),#rightMain .rce-entry-card select{border:1px solid #aebed0;border-radius:9px;color:#10243d;background:#fff;min-height:44px}
 #rightMain .rce-entry-card input:focus,#rightMain .rce-entry-card select:focus,#rightMain #geoLocate:focus-visible,#rightMain #wsAdvanced>summary:focus-visible,#rightMain .rce-projects>summary:focus-visible{outline:3px solid #317ac6;outline-offset:2px}
 #rightMain #wsAdvanced,#rightMain .rce-projects{background:#fff;border:1px solid #dbe3eb;border-radius:12px}
 #rightMain #wsAdvanced>summary,#rightMain .rce-projects>summary{color:#10243d;font-weight:700;list-style:none!important;display:flex!important;align-items:center;justify-content:space-between;gap:8px;min-height:44px}
 #rightMain #wsAdvanced>summary::-webkit-details-marker,#rightMain .rce-projects>summary::-webkit-details-marker{display:none}
 #rightMain #wsAdvanced>summary::after,#rightMain .rce-projects>summary::after{content:"";width:9px;height:9px;border-right:2px solid #51647a;border-bottom:2px solid #51647a;transform:rotate(45deg);margin:0 6px 5px 0;flex:none}
 #rightMain #wsAdvanced[open]>summary::after,#rightMain .rce-projects[open]>summary::after{transform:rotate(225deg);margin:5px 6px 0 0}
 @media screen and (max-width:850px){
  header{padding:12px 14px!important;padding-top:max(12px,env(safe-area-inset-top,0px))!important;gap:8px!important;align-items:center!important}
  header .rce-brand-logo{width:51px;height:51px}
  header .rce-brand-copy h1{font-size:21px!important;letter-spacing:-.35px!important;line-height:1.15}
  header .rce-brand-copy p:not(#pwaState){font-size:11.5px!important;line-height:1.35!important;margin:3px 0 0}
  header .version{display:none}
  header #pwaState{font-size:10px!important;line-height:1.25;color:#cad9e9}
  #rightMain.ws-mobile-shell:not(.ws-mobile-result){padding:14px!important}
  #rightMain.ws-mobile-shell:not(.ws-mobile-result)>.config{padding:0!important;border:0!important;background:transparent!important}
  #rightMain.ws-mobile-shell:not(.ws-mobile-result)>.config h2{font-size:26px!important;line-height:1.18;font-weight:750;letter-spacing:-.65px;margin:6px 0 13px!important;color:#10243d}
  #rightMain.ws-mobile-shell #form>.rce-entry-card{background:#fff!important;border:1px solid #dbe3eb!important;border-radius:14px!important;padding:12px 13px 15px!important;margin:0!important}
  #rightMain #form>.rce-entry-card label{font-size:14px!important;font-weight:650;color:#10243d!important;margin:10px 0 5px!important}
  #rightMain #form>.rce-entry-card>label:first-of-type{margin-top:0!important}
  #rightMain #form>.rce-entry-card .two{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:9px}
  #rightMain #form>.rce-entry-card .two>*{min-width:0}
  #rightMain #form>.rce-entry-card input,#rightMain #form>.rce-entry-card select{min-height:46px;font-size:16px}
  #rightMain.ws-mobile-shell #geoLocate{min-height:53px;font-size:16px;border-radius:11px;margin:12px 0 7px!important}
  #rightMain #wsAdvanced,#rightMain .rce-projects{padding:5px 13px!important;margin:8px 0!important}
  #rightMain #wsAdvanced>summary,#rightMain .rce-projects>summary{min-height:46px!important;font-size:15px!important}
  #rightMain #wsAdvanced[open]>summary,#rightMain .rce-projects[open]>summary{border-bottom:1px solid #dbe3eb;margin-bottom:8px!important}
 }
 @media screen and (max-width:350px){header .rce-brand-logo{width:42px;height:42px}header .rce-brand-copy h1{font-size:19px!important}header .rce-brand-copy p:not(#pwaState){font-size:10.5px!important}}
 @media print{body{background:#fff}}
 `;document.head.append(style);
}

function normalizeRoadCode(value){
 return norm(value).replace(/\s+/g,'').replace(/^([A-Z]+)(\d)/,'$1-$2');
}
// Clasificación orientativa por matrícula, no comprobación de la sección en el PK.
function roadKind(value){
 const code=normalizeRoadCode(value);
 if(/^AP-\d{1,2}[A-Z]?$/.test(code)||/^A-(?:[1-8]|11|12|14|15|21|22|23|24|25|26|27|30|31|32|33|35|36|38|40|42|43|44|45|46|47|48|49|50|51|52|54|55|56|57|58|59|60|61|62|63|64|65|66|67|68|70|71|72|73|74|75|76|77|79|80|81|83|91|92[MN]?)$/.test(code))return 'dual';
 if(/^N-\d{1,3}[A-Z]?$/.test(code))return 'single';
 return '';
}
const roadCases={
 dual:[['shoulder','Corte de arcén'],['right','Corte de carril derecho'],['left','Corte de carril izquierdo'],['transfer','Transfer · pendiente']],
 single:[['convShoulder','Corte de arcén · pendiente'],['single','Paso alternativo · pendiente']]
};
function caseRoadKind(value){return Object.keys(roadCases).find(k=>roadCases[k].some(x=>x[0]===value))||'';}
function roadCaseSelector(form,road,caseSelect){
 const initialCase=caseSelect.value;
 const box=document.createElement('details');box.id='wsRoadKind';box.className='no-print';
 const summary=document.createElement('summary');summary.setAttribute('aria-live','polite');
 const hint=document.createElement('p');hint.className='hint';hint.textContent='Tipo orientativo por matrícula. Corrígelo si la sección real del tramo es distinta; los tramos multicarril u otros casos especiales no se resuelven automáticamente.';
 const label=document.createElement('label');label.textContent='Tipo de vía';
 const kind=document.createElement('select');kind.setAttribute('aria-label','Tipo de vía');kind.innerHTML='<option value="">Selecciona el tipo de vía</option><option value="dual">Autovía / autopista</option><option value="single">Carretera convencional</option>';
 label.append(kind);box.append(summary,label,hint);road.after(box);
 const style=document.createElement('style');style.textContent='#wsRoadKind{margin:4px 0 8px}#wsRoadKind>summary{cursor:pointer;font-size:12px;color:#40566a;line-height:1.5;padding:4px 0}#wsRoadKind label{margin:4px 0}#wsRoadKind .hint{margin:4px 0}#case option:disabled{color:#607385}';document.head.append(style);
 const names={dual:'Autovía / autopista',single:'Convencional'};
 let key=null,manual=false,rendered=null;
 function render(value,preferred,force=false){
  if(rendered!==value||force){
   const keep=preferred!==undefined?preferred:caseSelect.value;const placeholder=new Option('Selecciona la actuación','',false,false);placeholder.disabled=true;
   caseSelect.replaceChildren(placeholder,...(roadCases[value]||[]).map(([v,t])=>new Option(t,v,v==='right',false)));
   caseSelect.value=roadCases[value]?.some(x=>x[0]===keep)?keep:'';
   rendered=value;
  }else if(preferred!==undefined){caseSelect.value=roadCases[value]?.some(x=>x[0]===preferred)?preferred:'';}
  kind.value=value;caseSelect.required=true;
  summary.textContent=value?names[value]+' · '+(manual?'manual · ':'')+'cambiar':'Tipo de vía no identificado · seleccionar';
  // Matrícula reconocida: el selector técnico queda en Más opciones. Si no se
  // reconoce una carretera introducida, solicitar el tipo antes de generar.
  const advanced=document.getElementById('wsAdvanced');
  const unresolved=!value&&!!normalizeRoadCode(road.value);
  if(unresolved){if(box.previousElementSibling!==road)road.after(box);box.open=true;}
  else if(advanced){if(box.parentElement!==advanced){advanced.querySelector('summary').after(box);box.open=false;}}
  else if(value){box.open=false;}
  // Mantener toda selección técnicamente pendiente accesible, pero sin realizar un cálculo no implementado.
  caseSelect.disabled=!value;
  kind.required=!value;
 }
 function refresh(preferred,force=false){
  const next=normalizeRoadCode(road.value);if(next!==key){key=next;manual=false;}
  render(manual?kind.value:roadKind(next),preferred,force);
 }
 function restore(values){
  key=normalizeRoadCode(values.road??road.value);
  const detected=roadKind(key),saved=caseRoadKind(values.case);
  // Un proyecto antiguo ya eligió una tipología: conservar la decisión explícita, no el estado de otro proyecto.
  manual=!!saved&&saved!==detected;render(saved||detected,values.case,true);box.open=!kind.value;
 }
 road.addEventListener('input',()=>refresh());
 road.addEventListener('change',()=>{road.value=normalizeRoadCode(road.value);refresh();});
 road.addEventListener('blur',()=>{road.value=normalizeRoadCode(road.value);refresh();});
 kind.addEventListener('change',()=>{manual=true;render(kind.value,undefined,true);if(kind.value)box.open=false;caseSelect.dispatchEvent(new Event('change',{bubbles:true}));});
 const caseLabel=caseSelect.previousElementSibling;if(caseLabel?.tagName==='LABEL'){caseLabel.textContent='Actuación';caseLabel.htmlFor='case';}
 const roadLabel=road.previousElementSibling;if(roadLabel?.tagName==='LABEL')roadLabel.htmlFor=road.id;
 road.required=true;refresh(initialCase,true);
 form.addEventListener('reset',()=>queueMicrotask(()=>{key=null;manual=false;refresh('right',true);box.open=false;if(caseSelect.value==='right'){build();tab('plan');}}));
 return {refresh,restore,kind:()=>kind.value};
}

function init(){
 const form=document.querySelector('#rightMain .config form');if(!form||document.getElementById('geoSection'))return;
 const first=form.querySelector('details');
 const initial=document.getElementById('pk'),direction=document.getElementById('direction'),length=document.getElementById('length'),destination=document.getElementById('destination');
 if(!first||!initial||!direction||!length)return;
 // El sentido de los PPKK es suficiente; conservar el dato interno para planos/exportaciones.
 if(destination){const label=destination.previousElementSibling;if(label?.tagName==='LABEL'&&label.textContent.trim()==='Sentido / destino')label.remove();destination.style.display='none';destination.tabIndex=-1;destination.readOnly=true;destination.setAttribute('aria-hidden','true');}
 const row=initial.parentElement.parentElement;
 row.style.gridTemplateColumns='minmax(0,1fr) minmax(0,1fr)';
 const initialLabel=initial.parentElement.querySelector('label');initialLabel.textContent='PK inicial';initialLabel.htmlFor='pk';
 const endCell=direction.parentElement;
 // El motor existente conserva el control interno #direction, pero ya no se muestra.
 direction.style.display='none';direction.tabIndex=-1;direction.setAttribute('aria-hidden','true');
 endCell.querySelector('label').remove();
 const endLabel=document.createElement('label');endLabel.htmlFor='geoEnd';endLabel.textContent='PK final';
 const end=document.createElement('input');end.id='geoEnd';end.placeholder='750+650';end.inputMode='numeric';
 endCell.prepend(endLabel,end);
 const pkHint=document.createElement('div');pkHint.className='hint';pkHint.id='pkDerived';pkHint.setAttribute('aria-live','polite');row.after(pkHint);
 initial.setAttribute('aria-describedby','pkDerived');end.setAttribute('aria-describedby','pkDerived');
 const lengthLabel=length.parentElement.querySelector('label');if(lengthLabel)lengthLabel.htmlFor='length';
 const section=document.createElement('div');section.id='geoSection';
 section.innerHTML='<div class="two" style="align-items:end"><div><label for="geoProvince">Provincia (INE)</label><input id="geoProvince" value="04" inputmode="numeric" maxlength="2"></div><button type="button" id="geoLocate" style="min-height:44px">Generar y localizar</button></div><div id="geoStatus" role="status" aria-live="polite" class="status"></div>';
 first.append(section);
 const mapBox=document.createElement('details');mapBox.className='configGroup no-print';mapBox.hidden=true;mapBox.style.cssText='margin:10px 0';mapBox.innerHTML='<summary>Mapa real · ámbito de señalización</summary><div id="geoOutput"></div>';
 const output=document.getElementById('output');output.before(mapBox);
 const persp=document.getElementById('persp');
 const modeBox=document.createElement('div');modeBox.className='two no-print';modeBox.style.marginBottom='8px';
 modeBox.innerHTML='<div><label>Tipo de vista del conductor<select><option value="schematic">Esquemática</option><option value="real" disabled>Geometría real · localizar primero</option></select></label></div>';
 const mode=modeBox.querySelector('select'),schematic=document.createElement('div'),real=document.createElement('div');real.hidden=true;
 modeBox.className='no-print';modeBox.querySelector('label').firstChild.nodeValue='Tipo de vista';
 let schematicOptions;
 if(persp){schematic.append(...persp.childNodes);persp.append(schematic,real);schematicOptions=organizeSchematicDriver(schematic);schematicOptions.querySelector('summary').after(modeBox);}
 let launchDriver=null,userPickedMode=false;
 function switchDriver(){const on=mode.value==='real'&&!!launchDriver;schematic.hidden=on;real.hidden=!on;if(on){stop();launchDriver();const opts=real.querySelector('.driver-options');if(opts)opts.insertBefore(modeBox,opts.querySelector('summary').nextSibling);}else if(schematicOptions)schematicOptions.insertBefore(modeBox,schematicOptions.querySelector('summary').nextSibling);modeBox.hidden=!launchDriver;}
 mode.addEventListener('change',()=>{userPickedMode=true;switchDriver();});
 function preferGeoMode(){if(launchDriver&&!userPickedMode&&mode.value!=='real'){mode.value='real';switchDriver();}}
 document.querySelector('#tabs [data-tab=persp]')?.addEventListener('click',preferGeoMode);
 function resetDriver(){launchDriver=null;userPickedMode=false;if(schematicOptions)schematicOptions.insertBefore(modeBox,schematicOptions.querySelector('summary').nextSibling);real.replaceChildren();mode.options[1].disabled=true;mode.options[1].textContent='Geometría real · localizar primero';mode.value='schematic';switchDriver();}
 modeBox.hidden=true;

 const status=section.querySelector('#geoStatus'),out=mapBox.querySelector('#geoOutput'),btn=section.querySelector('#geoLocate'),province=section.querySelector('#geoProvince');
 const fields=['road','pk','direction'].map(id=>document.getElementById(id));let revision=0,controller,signature=null,calibration={uniform:0,points:[]},activeProjectId=null,leftCurrent=null;
 // Borrador local para volver desde Street View. La cartografía se reconstruye con el motor habitual.
 const storageKey='senalobra:streetview:v1';
 let resume=null;
 function clearStreetSession(){try{localStorage.removeItem(storageKey);}catch(_){}}
 function formValues(){
  const values=Object.create(null);
  for(const el of form.querySelectorAll('input[id],select[id],textarea[id]')){
   if(['file','password','button','submit','reset'].includes(el.type)||el.id==='leftMedianUse'&&(document.getElementById('case').value!=='left'||!el.value.trim()))continue;
   values[el.id]=['checkbox','radio'].includes(el.type)?el.checked:el.value;
  }
  return values;
 }
 function captureProject(){
  if(document.getElementById('case').value==='left'){
   if(!leftCurrent||JSON.stringify(leftCurrent.values)!==JSON.stringify(formValues()))throw Error('Genera primero el prediseño izquierdo con los parámetros actuales.');
   return validateProjectState(leftCurrent);
  }
  const p=activeProposal();if(!p)throw Error('Genera primero una propuesta válida de cierre de carril derecho.');
  return validateProjectState({version:1,values:formValues(),proposal:JSON.stringify(p),rows:M.rows.map(r=>r.s),panels:M.panels.map(p=>p.s),calibration});
 }
 function saveStreetSession(view){
  try{
   if(signature===null||signature!==JSON.stringify(activeProposal()))return false;
   const state={...captureProject(),time:Date.now(),view,projectId:activeProjectId};
   localStorage.setItem(storageKey,JSON.stringify(state));return true;
  }catch(_){return false;}
 }
 function readStreetSession(){
  try{
   const state=JSON.parse(localStorage.getItem(storageKey)||'null');
   if(!state||state.version!==1||!Number.isFinite(state.time)||Date.now()-state.time>86400000||!state.values||!state.view||(state.kind==='left'?state.values.case!=='left':typeof state.proposal!=='string')){clearStreetSession();return null;}
   return state;
  }catch(_){clearStreetSession();return null;}
 }
 function restoreFormValues(values){
  if(typeof values.road==='string')fields[0].value=values.road;
  roadSelector.restore(values);
  leftMedianUse.value=typeof values.leftMedianUse==='string'?values.leftMedianUse:'';
  for(const el of form.querySelectorAll('input[id],select[id],textarea[id]')){
   if(!Object.prototype.hasOwnProperty.call(values,el.id))continue;
   const value=values[el.id];
   if(['checkbox','radio'].includes(el.type)){if(typeof value==='boolean')el.checked=value;}
   else if(typeof value==='string'&&!['file','password','button','submit','reset'].includes(el.type)){
    if(el.tagName!=='SELECT'||[...el.options].some(o=>o.value===value&&!o.disabled))el.value=value;
   }
  }
  updateLeftMedian();
 }
 function restoreStreetSession(state,strict=false){
  if(strict){const expected=formValues();for(const key of Object.keys(expected))if(key!=='leftMedianUse'&&(!Object.prototype.hasOwnProperty.call(state.values,key)||typeof state.values[key]!==typeof expected[key]))throw Error('Falta el parámetro '+key+'; el proyecto no es compatible con esta versión.');}
  restoreFormValues(state.values);
  if(strict){const restored=formValues();for(const key of Object.keys(restored))if(restored[key]!==state.values[key])throw Error('No se pudo restaurar '+key+'.');}
  first.open=true;sync();if(strict&&!form.reportValidity())throw Error('Los parámetros guardados requieren revisión.');build();
  if(!activeProposal())throw Error('Los parámetros requieren revisión.');
  if(!Array.isArray(state.rows)||state.rows.length!==M.rows.length||!state.rows.every(v=>Number.isFinite(v)&&Math.abs(v)<=20000)||!Array.isArray(state.panels)||state.panels.length!==M.panels.length||!state.panels.every(v=>Number.isFinite(v)&&v>=M.start&&v<=M.end))throw Error('Edición de estaciones incompatible.');
  const panels=state.panels.map(s=>({s,x:panelXAtStation(s,M)}));
  if(Math.abs(panels[0].s-M.start)>1e-6||Math.abs(panels.at(-1).s-M.end)>1e-6||!panelLayoutOK(M,panels))throw Error('La implantación guardada requiere revisión.');
  const original=snapshot();
  const recovered={...original,rows:M.rows.map((r,i)=>({...r,s:state.rows[i]})),panels,panelVisibility:'pending',panelReason:''};
  restoreSnapshot(recovered);
  if(JSON.stringify(activeProposal())!==state.proposal){restoreSnapshot(original);renderAll();throw Error('La propuesta ha cambiado; comprueba el cálculo antes de localizar.');}
  renderAll();
 }

 document.querySelectorAll('input').forEach(el=>{if(el===end||el===fields[1]||/^(?:sh|shoulder)?pk(?:start|end|initial|final)?$/i.test(el.id)||el.pattern==='[0-9]{1,4}\\+[0-9]{3}')attachPKMask(el);});
 const sync=()=>syncPKPair(initial,end,direction,length,pkHint,destination);
 for(const el of [initial,end]){el.addEventListener('input',sync);el.addEventListener('change',sync);el.addEventListener('blur',sync);}
 sync();
 function invalidate(message=''){leftCurrent=null;resetDriver();revision++;if(controller)controller.abort();out.replaceChildren();mapBox.hidden=true;output.before(mapBox);mapBox.classList.remove('ws-direct-map');mapBox.querySelector('summary').textContent='Mapa real · ámbito de señalización';status.textContent=message;btn.disabled=false;signature=null;calibration={uniform:0,points:[]};}
 // Los campos cartográficos no modifican por sí solos el modelo de señalización.
 section.addEventListener('input',e=>{e.stopPropagation();clearStreetSession();resume=null;invalidate();});
 section.addEventListener('change',e=>{e.stopPropagation();clearStreetSession();resume=null;invalidate();});
 form.addEventListener('input',()=>{clearStreetSession();resume=null;invalidate();});
 form.addEventListener('change',()=>{clearStreetSession();resume=null;invalidate();});
 form.addEventListener('submit',()=>{clearStreetSession();resume=null;});
 form.addEventListener('reset',()=>{clearStreetSession();resume=null;end.value='';if(destination)destination.value='';initial.setCustomValidity('');end.setCustomValidity('');length.readOnly=false;pkHint.textContent='';invalidate();});
 const monitor=()=>{if(signature!==null&&JSON.stringify(activeProposal())!==signature){clearStreetSession();resume=null;invalidate('Propuesta modificada · vuelve a localizar el ámbito.');}};
 const observer=new MutationObserver(monitor);
 for(const id of ['signLocations','panelTable']){const el=document.getElementById(id);if(el)observer.observe(el,{childList:true,subtree:true,characterData:true});}
 observer.observe(output,{attributes:true,attributeFilter:['class']});
 
 // El caso derecho conserva su motor, edición, proyectos y vista de conductor.
 const caseSelect=document.getElementById('case');
 const roadSelector=roadCaseSelector(form,fields[0],caseSelect);
 const laneNav=document.getElementById('openRight');if(laneNav)laneNav.textContent='Actuación';
 const catalogNav=document.getElementById('openCatalog');if(catalogNav)catalogNav.textContent='Catálogo de casos';
 const shoulderNav=document.getElementById('openShoulder');if(shoulderNav)shoulderNav.hidden=true;
 const navStyle=document.createElement('style');navStyle.textContent='#caseNav #openShoulder[hidden]{display:none!important}';document.head.append(navStyle);
 let mobileUi=null;
 const leftSelected=()=>caseSelect.value==='left';
 const medianInput=document.getElementById('median'),medianField=document.createElement('div');medianField.className='no-print';
 medianField.innerHTML='<label for="leftMedianUse">Espacio adicional utilizable desde el arcén interior (m)</label><input id="leftMedianUse" type="number" min="0" max="10" step="0.05" placeholder="Automático: hasta media mediana"><div class="hint" id="leftMedianHint"></div>';
 medianInput.after(medianField);
 const leftMedianUse=medianField.querySelector('input'),leftMedianHint=medianField.querySelector('.hint');
 function updateLeftMedian(){
  const on=leftSelected(),blocked=['median','both'].includes(document.getElementById('existingBarrier').value),cap=Number(medianInput.value)/2;
  medianField.hidden=!on;leftMedianUse.disabled=!on;
  leftMedianUse.max=String(blocked?0:Math.max(0,cap));
  leftMedianHint.textContent=blocked?'Barrera en mediana declarada: no se presume espacio adicional. Estudiar ubicación real de las señales.':'En blanco: se ensaya con la mitad de la mediana ('+cap.toFixed(2)+' m), igual que en el cierre derecho. Introduce 0 o el espacio realmente disponible si es menor. Hipótesis geométrica, no medición ni autorización.';
 }
 updateLeftMedian();medianInput.addEventListener('input',updateLeftMedian);document.getElementById('existingBarrier').addEventListener('change',updateLeftMedian);form.addEventListener('reset',()=>queueMicrotask(updateLeftMedian));
 async function generateLeft(locate,resumeView=null,edit=null,expectedProposal=null){
  clearStreetSession();resume=null;invalidate();const rev=revision;
  showBlocked('CIERRE IZQUIERDO · prediseño de señalización experimental. No apto para implantación.');
  document.getElementById('nightRoute').classList.add('hidden');
  if(!form.reportValidity())return;
  const c=new AbortController();controller=c;const timer=setTimeout(()=>c.abort(),75000);btn.disabled=true;
  try{
   const {a,b,dir,len}=pkPair(initial.value,end.value);sync();
   const road=norm(fields[0].value),raw=province.value.trim(),code=raw.padStart(2,'0');
   if(!/^[A-Z0-9-]{1,20}$/.test(road))throw Error('Carretera inválida.');
   if(document.getElementById('regime').value!=='short'||document.getElementById('visibility').value==='complex')throw Error('Este prediseño solo admite el estudio geométrico inicial diurno de corta duración sin singularidades declaradas.');
   const v=id=>Number(document.getElementById(id).value),sel=id=>document.getElementById(id).value;
   if(v('closureHours')>168)throw Error('Duración fuera del alcance del prediseño de corta duración.');
   const category=sel('category'),panelCode=sel('panelChoice')==='auto'?(v('imd')<2000?'TB-2':'TB-1'):sel('panelChoice');
   if(!['mg','g'].includes(category)||!['TB-1','TB-2'].includes(panelCode)||panelCode==='TB-2'&&v('imd')>=2000)throw Error('Revisar categoría y tipo de panel conforme a los límites del modelo.');
   if(v('panelHeight')<=dimTable[category].cone)throw Error('El borde inferior del panel no supera la altura del cono, según criterio geométrico adoptado.');
   const min=v('width')*v('speed')/1.6;
   if(v('taper')<min)throw Error('Transición inferior a la referencia de cálculo existente ('+Math.ceil(min)+' m). Revisar longitud adoptada.');
   let m=lateralDraft({side:'left',w:v('width'),len,taper:v('taper'),buffer:v('buffer'),recovery:v('recovery'),inside:v('inside'),outside:v('outside'),spacing:v('spacing'),workSpacing:v('workSpacing'),coneBase:v('coneBase'),panelCount:sel('panelMode')==='manual'?v('panelCount'):v('taper')>150?4:3,panelWidth:dims(panelCode==='TB-1'?'tb1':'tb2',category)[0],supportWidth:v('supportWidth'),supportDepth:v('supportDepth'),clearance:v('panelClearance'),panelCode});
   if(v('existing')!==120||v('speed')!==80)throw Error('La secuencia de estudio de esta versión se limita a aproximación señalizada de 120 km/h y cierre a 80 km/h; otras secuencias requieren justificación.');
   const rawNorm={...normInputs(v('existing')),risk:sel('risk')};
   const interior=leftInteriorSignSpace(v('median'),sel('existingBarrier'),leftMedianUse.value);
   const signConfig={sw:v('signSupportW'),gapIn:v('signGapIn'),gapOut:v('signGapOut'),verge:v('signVerge'),innerExtra:interior.extra,innerSource:interior.source};
   if(v('signHeight')<1&&sel('signSupport')!=='tripod')throw Error('Altura inferior a 1 m: el modelo solo admite soporte tipo trípode con justificación.');
   if(Math.abs(v('signHeight')-1)>1e-8&&!sel('signReason').trim())throw Error('Justifica la altura de implantación distinta de 1 m.');
   let p=leftSignalSequence(m.start,m.finish,rawNorm.va,rawNorm.decel);
   const baseM=m,baseP=p;
   ({m,p}=applyLeftStations(m,p,edit));
   const snapshot=JSON.stringify(leftProjectProposal(m,p,road,initial.value,dir));
   if(expectedProposal!==null&&snapshot!==expectedProposal)throw Error('El cálculo guardado no coincide con esta versión; revisa el proyecto.');
   const badSigns=p.rows.some(row=>leftSignalSides(row,m,signConfig,category).some(q=>!q.fit));
   const bounds=[a+dir*p.start,a+dir*p.end];
   if(Math.min(...bounds)<0||Math.max(...bounds)>9999999)throw Error('Ámbito fuera del rango de PPKK.');
   mapBox.querySelector('summary').textContent='Cierre izquierdo · señalización y geometría';
   mapBox.hidden=false;mapBox.open=true;
   const title=document.createElement('h3');title.textContent=road+' · '+formatPK(a)+' → '+formatPK(b)+' · carril izquierdo';out.append(title);
   const ws=leftWorkspace(out,m,p,rawNorm,signConfig,category);
   drawLateralDraft(ws.plan,m,a,dir,ws.inventory);
   ws.plan.firstElementChild?.classList.add('ws-left-drawing');
   const fit=document.createElement('button');fit.type='button';fit.className='secondary no-print';fit.textContent='Ajustar plano';fit.addEventListener('click',()=>{const on=document.body.classList.toggle('mobileFit');fit.textContent=on?'Ver a tamaño detalle':'Ajustar plano';fit.setAttribute('aria-pressed',String(on));});fit.style.margin='4px 0';ws.plan.firstElementChild?.before(fit);
   renderLeftSignals(ws.inventory,m,p,a,dir,rawNorm,signConfig,category);
   leftCurrent={version:1,values:formValues(),proposal:snapshot,rows:p.rows.map(r=>r.s),panels:m.panels.map(q=>q.s),calibration:{uniform:0,points:[]}};
   attachLeftEditor(ws.plan,m,p,baseM,baseP,a,dir,next=>generateLeft(locate,null,next),()=>generateLeft(locate));
   if(edit&&!expectedProposal)ws.plan.lastElementChild.open=true;
   status.textContent=m.panels.every(p=>p.fit)&&!badSigns?'Prediseño · revisión técnica pendiente.':'Prediseño · hay paneles o señales que no caben.';
   mobileUi?.showResult(!resumeView);
   if(!locate)return true;
   if(!/^\d{1,2}$/.test(raw)||Number(raw)<1||Number(raw)>52)throw Error('Código INE inválido.');
   const low=Math.floor(Math.min(...bounds)/1000),high=Math.ceil(Math.max(...bounds)/1000),kms=Array.from({length:high-low+1},(_,i)=>low+i);
   if(kms.length>12)throw Error('Ámbito demasiado largo para la consulta automática.');
   status.textContent='Localizando el ámbito de señalización en IGN…';
   const entriesCache=new Map();
   async function getEntries(x,y,signal){
    const lo=Math.floor(Math.min(x,y)/1000),hi=Math.ceil(Math.max(x,y)/1000),km=Array.from({length:hi-lo+1},(_,i)=>lo+i);
    if(km.length>12)throw Error('Ámbito demasiado largo para la consulta automática.');
    const result=[];
    for(let i=0;i<km.length;i+=4)result.push(...await Promise.all(km.slice(i,i+4).map(async k=>{if(!entriesCache.has(k))entriesCache.set(k,await query(road,k,code,signal));return entriesCache.get(k);})));
    return result;
   }
   const entries=await getEntries(...bounds,c.signal);
   const axis=await reconstruct(entries,dir,...bounds,c.signal);
   if(rev!==revision||c.signal.aborted||!leftSelected())return;
   const pts=[a,b].map(pk=>({...pointAtPK(axis,pk),pk}));
   const stages=[['Preseñalización',p.start,m.start,'#facc15'],['Transición',m.start,m.end,'#f97316'],['Resguardo',m.end,0,'#fb923c'],['Obra',0,len,'#ef4444'],['Recuperación',len,p.end,'#22c55e']].filter(t=>t[2]>t[1]);
   const aerial=document.createElement('section');aerial.className='ws-aerial';const heading=document.createElement('h3');heading.textContent='Ámbito de señalización sobre ortofoto';aerial.append(heading);
   showMap(aerial,pts,axis,{stages:stages.map(([label,l,h,color])=>({label,color,line:axisSlice(axis,a+dir*l,a+dir*h)})),markers:p.rows.map((row,i)=>({number:i+1,items:[{label:'S'+String(i+1).padStart(2,'0'),name:assets[row.key].code+(row.value?' '+row.value:'')+(row.qty===2?' · pareja interior/exterior':' · exterior')}],...pointAtPK(axis,a+dir*row.s)}))},null,false,'PNOA / IGN · amarillo preseñalización, naranja transición / resguardo, rojo obra, verde recuperación y salida; azul calzada opuesta si disponible. Los números agrupan las parejas interior/exterior en una estación (salvo fin); no son posiciones transversales aprobadas.');
   ws.plan.prepend(aerial);
   const driver=leftDriverModel(m,p,road,category,signConfig,v,sel);
   const slot=document.createElement('div');ws.viewer.replaceChildren(slot);
   let launched=false;
   const context=async()=>{
    const ac=new AbortController(),cancel=()=>ac.abort();
    c.signal.addEventListener('abort',cancel,{once:true});if(c.signal.aborted)cancel();
    const timeout=setTimeout(cancel,25000);
    try{return await approachAxis(axis,driver.proposal,a,dir,getEntries,ac.signal);}
    finally{clearTimeout(timeout);c.signal.removeEventListener('abort',cancel);}
   };
   const saveView=view=>{
    if(rev!==revision||c.signal.aborted||!leftSelected())return false;
    try{localStorage.setItem(storageKey,JSON.stringify({...captureProject(),kind:'left',time:Date.now(),view,projectId:activeProjectId}));return true;}catch(_){return false;}
   };
   function launch(){if(launched||c.signal.aborted)return;launched=true;attachDriverView(slot,context,driver.proposal,a,dir,driver.model,c.signal,saveView,resumeView);}
   const lazy=new MutationObserver(()=>{if(!ws.viewer.hidden)launch();});lazy.observe(ws.viewer,{attributes:true,attributeFilter:['hidden']});c.signal.addEventListener('abort',()=>lazy.disconnect(),{once:true});
   if(resumeView){ws.select('viewer');launch();ws.viewer.scrollIntoView({block:'start'});}else if(!ws.viewer.hidden){launch();}
   status.textContent='Prediseño localizado · '+(m.panels.some(p=>!p.fit)||badSigns?'Hay paneles o señales que no caben. ':'')+'Vista del conductor disponible. Revisar espacio, visibilidad y señalización completa.';
   return true;
  }catch(e){if(rev===revision)status.textContent=(e.name==='AbortError'?'IGN: consulta cancelada o tiempo agotado.':e.message)+' · No apto para implantación.';}finally{clearTimeout(timer);if(rev===revision){btn.disabled=false;if(!resumeView&&matchMedia('(max-width:850px)').matches&&!mapBox.hidden)mapBox.scrollIntoView({block:'start',behavior:'smooth'});}}
 }
 // Único acceso a las actuaciones desde la ficha de carretera y PPKK.
 function openShoulderFromForm(){
  try{
   const p=pkPair(initial.value,end.value);sync();
   const road=normalizeRoadCode(fields[0].value);
   if(!/^[A-Z0-9-]{1,20}$/.test(road))throw Error('Carretera inválida.');
   // El módulo 3.2 es exclusivamente autovía 2+2; jamás se reutiliza para convencional.
   if(roadSelector.kind()!=='dual')throw Error('El módulo de arcén disponible solo admite autovía 2+2.');
   const shForm=document.getElementById('shForm');HTMLFormElement.prototype.reset.call(shForm);
   const map={shRoad:road,shPK:formatPK(p.a),shDir:String(p.dir),shLen:String(p.len),shW:document.getElementById('width').value,shO:document.getElementById('outside').value,shI:document.getElementById('inside').value,shMedian:document.getElementById('median').value,shIMD:document.getElementById('imd').value,shCat:document.getElementById('category').value,shConditions:document.getElementById('regime').value==='short'&&document.getElementById('visibility').value!=='complex'?'pending':'complex'};
   for(const [id,value] of Object.entries(map))document.getElementById(id).value=value;
   if(!shForm.checkValidity())throw Error('Algún parámetro no es compatible con el supuesto de arcén. Revisa los ajustes avanzados.');
   showBlocked('Corte de arcén · consulta el módulo 3.2.');
   shBlock('Generando corte de arcén con los datos introducidos…');
   mobileUi?.showForm();document.getElementById('openShoulder').click();
   if(matchMedia('(max-width:850px)').matches)requestAnimationFrame(()=>document.querySelector('#shoulderMain>.panel:not(.config)')?.scrollIntoView({block:'start'}));
  }catch(e){status.textContent=e.message;}
 }
 form.addEventListener('submit',e=>{
  const selected=caseSelect.value;
  if(leftSelected()){e.preventDefault();e.stopImmediatePropagation();generateLeft(false,null,leftCurrent);return;}
  if(selected==='shoulder'){e.preventDefault();e.stopImmediatePropagation();openShoulderFromForm();return;}
  if(['transfer','convShoulder','single'].includes(selected)){
   e.preventDefault();e.stopImmediatePropagation();
   const title=roadCases[roadSelector.kind()]?.find(q=>q[0]===selected)?.[1]?.replace(' · pendiente','')||'Actuación';
   showBlocked(title+' · generación automática aún no disponible. No se genera un plano ni un inventario. Puedes consultar los casos del Manual en el catálogo.');
   document.getElementById('nightRoute').classList.add('hidden');
   mobileUi?.showResult(false);return;
  }
 },true);
 caseSelect.addEventListener('change',()=>{updateLeftMedian();if(leftSelected())showBlocked('Cierre izquierdo seleccionado · genera la actuación.');});
 fields[0].addEventListener('input',()=>updateLeftMedian());

 btn.addEventListener('click',async()=>{
 fields[0].value=normalizeRoadCode(fields[0].value);roadSelector.refresh();if(!form.reportValidity())return;
 if(leftSelected()){const current=leftCurrent;await generateLeft(true,null,current);return;}
 if(document.getElementById('case').value!=='right'||document.getElementById('regime').value!=='short'){form.requestSubmit();return;}
 const returning=resume;resume=null;if(!returning)clearStreetSession();
 const priorCal=signature!==null&&signature===JSON.stringify(activeProposal())?calibration:null;
 invalidate();const rev=revision;btn.disabled=true;const c=new AbortController();controller=c;const timer=setTimeout(()=>c.abort(),75000);
 try{
 const road=norm(fields[0].value),raw=province.value.trim(),code=raw.padStart(2,'0');
 const {a,b,dir,len}=pkPair(initial.value,end.value);sync();
 if(!/^[A-Z0-9-]{1,20}$/.test(road))throw Error('Carretera inválida.');
 if(!/^\d{1,2}$/.test(raw)||Number(raw)<1||Number(raw)>52)throw Error('Código INE inválido.');
 if(document.getElementById('case').value!=='right')throw Error('Mapa disponible por ahora para cierre de carril derecho (3.5.2).');
 let proposal=activeProposal();
 if(!proposal||proposal.road!==road||proposal.pk!==fields[1].value||proposal.dir!==dir||proposal.len!==len||Number(length.value)!==len){
  length.value=String(len);build();proposal=activeProposal();
 }
 if(!proposal||proposal.road!==road||proposal.pk!==fields[1].value||proposal.dir!==dir||proposal.len!==len){mobileUi?.showResult(false);throw Error('No hay una propuesta válida de cierre derecho. Consulta los avisos del cálculo.');}
 mobileUi?.showResult(!returning?.view);
 signature=JSON.stringify(proposal);
 calibration=validatedCalibration(returning?.calibration??priorCal,proposal);
 const bounds=[a+dir*proposal.start,a+dir*proposal.end];
 if(Math.min(...bounds)<0||Math.max(...bounds)>9999999)throw Error('Parte de la señalización queda fuera del rango de PPKK.');
 const entriesCache=new Map();
 async function getEntries(x,y,signal=c.signal){
  const low=Math.floor(Math.min(x,y)/1000),high=Math.ceil(Math.max(x,y)/1000),kms=Array.from({length:high-low+1},(_,i)=>low+i);
  if(kms.length>12)throw Error('Ámbito demasiado largo para la consulta automática.');
  const result=[];
  for(let i=0;i<kms.length;i+=4){const batch=await Promise.all(kms.slice(i,i+4).map(async k=>{if(!entriesCache.has(k))entriesCache.set(k,await query(road,k,code,signal));return entriesCache.get(k);}));result.push(...batch);}
  return result;
 }
 let axis=null,plan=null,axisError='',entries;
 status.textContent='Consultando hitos de todo el ámbito…';
 try{
  entries=await getEntries(...bounds);
  status.textContent='Reconstruyendo calzadas y estaciones…';
  axis=await reconstruct(entries,dir,...bounds,c.signal);plan=projectProposal(axis,proposal,a,dir);
 }catch(e){
  if(c.signal.aborted)throw e;axisError=e.message;axis=null;plan=null;
  status.textContent='Ámbito incompleto · intentando localizar solo la obra…';
  entries=await getEntries(a,b);
  try{axis=await reconstruct(entries,dir,a,b,c.signal);}catch(e2){if(c.signal.aborted)throw e2;}
 }
 if(rev!==revision||signature!==JSON.stringify(activeProposal()))return;
 const byKm=new Map(entries.map(v=>[v.km,v]));
 const pts=axis?[{...pointAtPK(axis,a),pk:a},{...pointAtPK(axis,b),pk:b}]:[a,b].map(m=>estimate(m,byKm.get(Math.floor(m/1000)),byKm.get(Math.ceil(m/1000))));
 if(dist(...pts)<1)throw Error('Extremos coincidentes o demasiado próximos.');
 status.textContent=plan?'Ámbito localizado · mapa y PPKK disponibles':axis?'Solo eje de obra · ámbito incompleto':'Solo extremos aproximados · sin eje';
 const p=document.createElement('p');p.className='hint';p.textContent=road+' · Obra '+formatPK(a)+' → '+formatPK(b)+' · '+len+' m nominales.';out.append(p);
 if(plan){const info=document.createElement('p');info.className='hint';info.textContent='Ámbito '+formatPK(Math.round(bounds[0]))+' → '+formatPK(Math.round(bounds[1]))+' · '+Math.round(proposal.end-proposal.start)+' m nominales · '+Math.round(axis.length)+' m sobre eje cartográfico.';out.append(info);}
 const aerial=document.createElement('section');aerial.className='ws-aerial';const aerialTitle=document.createElement('h3');aerialTitle.textContent=plan?'Ámbito de señalización sobre ortofoto':'Localización aproximada de la obra';aerial.append(aerialTitle);out.prepend(aerial);showMap(aerial,pts,axis,plan);if(plan){
  renderProposal(out,plan);
  attachPlacement(out,axis,proposal,a,dir,M,c.signal,calibration,next=>{if(rev===revision&&!c.signal.aborted)calibration=next;});
  let analysis;
  const context=()=>analysis||(analysis=(async()=>{
   const ac=new AbortController(),cancel=()=>ac.abort();
   c.signal.addEventListener('abort',cancel,{once:true});if(c.signal.aborted)cancel();
   const timeout=setTimeout(cancel,25000);
   try{return await approachAxis(axis,proposal,a,dir,getEntries,ac.signal);}
   finally{clearTimeout(timeout);c.signal.removeEventListener('abort',cancel);}
  })());
  attachHorizontal(out,context,proposal,a,dir,c.signal);
  attachTerrain(out,axis,proposal,a,dir,c.signal,context);
  attachAdjustment(out,context,proposal,a,dir,c.signal);
  if(persp){
   const model=M;let started=false;
   launchDriver=()=>{if(started)return;started=true;attachDriverView(real,context,proposal,a,dir,model,c.signal,saveStreetSession,returning?.view);};
   mode.options[1].disabled=false;mode.options[1].textContent='Geometría real · experimental';modeBox.hidden=false;
   if(document.querySelector('#tabs [data-tab=persp].active')&&!returning?.view)preferGeoMode();
   // El visor se abre desde su pestaña principal, sin acceso duplicado en el mapa.
  }

 }
 const warning=document.createElement('p');warning.className='notice';warning.textContent=plan?'Posiciones longitudinales estimadas sobre el eje IGR-RT por calibración entre hitos. Las parejas se agrupan en una estación en el mapa general. Consulta Implantación georreferenciada para ver sus posiciones transversales teóricas. No verifica visibilidad, obstáculos ni implantación real.': 'Ámbito completo no localizado: '+axisError+'. No se colocan señales sobre un eje incompleto. '+(axis?'Se muestra únicamente el tramo de obra.':'Extremos aproximados por interpolación recta entre hitos.');out.append(warning);
 const technical=document.createElement('details');technical.className='configGroup ws-map-details';const technicalTitle=document.createElement('summary');technicalTitle.textContent='Detalles cartográficos e implantación';technical.append(technicalTitle);
 for(const el of [...out.children])if(el!==aerial&&el!==warning){if(el.tagName==='DIV'&&el.style.display==='flex')aerial.append(el);else technical.append(el);}
 aerial.append(warning);if(technical.childElementCount>1)out.append(technical);
 mapBox.classList.add('ws-direct-map');mapBox.hidden=false;mapBox.open=true;document.getElementById('plan').prepend(mapBox);
 if(returning?.view&&plan&&persp){tab('persp');mode.value='real';switchDriver();persp.scrollIntoView({block:'start'});}
 else if(matchMedia('(max-width:850px)').matches)output.scrollIntoView({block:'start',behavior:'smooth'});
 }catch(e){if(rev===revision)status.textContent=e.name==='AbortError'?'IGN: tiempo agotado o consulta cancelada.':'No se pudo localizar (IGN): '+e.message;}finally{clearTimeout(timer);if(rev===revision){btn.disabled=false;}}
 });
 // Gestor local. No se guarda cartografía ni resultados de visibilidad: se reconstruyen al abrir.
 const projectBox=document.createElement('details');projectBox.className='configGroup no-print';projectBox.open=false;
 projectBox.innerHTML='<summary>Mis proyectos</summary><p class="hint">Guarda cierres derechos e izquierdos, parámetros y estaciones editadas. El ajuste transversal cartográfico se conserva en el cierre derecho. Los proyectos viven en este navegador; exporta copias JSON para conservarlos o trasladarlos a otro dispositivo.</p><p data-project-active class="hint" aria-live="polite"></p><label>Nombre de la obra<input data-project-name type="text" maxlength="100" placeholder="Ej. A-7 · Viator"></label><div class="buttons"><button type="button" data-project-save>Guardar como nuevo</button><button type="button" class="secondary" data-project-update>Guardar cambios</button></div><label>Proyectos guardados<select data-project-list></select></label><div class="buttons"><button type="button" data-project-open>Abrir y localizar</button><button type="button" class="secondary" data-project-copy>Duplicar</button><button type="button" class="secondary" data-project-delete>Eliminar</button></div><div class="buttons"><button type="button" class="secondary" data-project-export>Exportar JSON</button><button type="button" class="secondary" data-project-import>Importar JSON</button><button type="button" class="secondary" data-project-new>Nueva obra</button></div><input data-project-file type="file" accept=".json,application/json" hidden><p data-project-status class="hint" role="status" aria-live="polite"></p>';
 form.before(projectBox);
 const pn=projectBox.querySelector('[data-project-name]'),pl=projectBox.querySelector('[data-project-list]'),ps=projectBox.querySelector('[data-project-status]'),pa=projectBox.querySelector('[data-project-active]'),pf=projectBox.querySelector('[data-project-file]'),pu=projectBox.querySelector('[data-project-update]');
 const projectButtons=['open','copy','delete','export'].map(k=>projectBox.querySelector('[data-project-'+k+']'));
 const projectId=()=>window.crypto?.randomUUID?.()||'p-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
 const projectName=(fallback)=>{const n=pn.value.trim()||fallback;if(!n||n.length>100)throw Error('Indica un nombre de hasta 100 caracteres.');return n;};
 const saved=()=>readProjects(localStorage);
 const current=projects=>projects.find(p=>p.id===pl.value);
 const dateLabel=t=>new Date(t).toLocaleDateString('es-ES');
 function reloadProjects(selected){
  try{
   const projects=saved(),old=selected??pl.value;pl.replaceChildren();
   const empty=document.createElement('option');empty.value='';empty.textContent=projects.length?'Seleccionar proyecto':'No hay proyectos guardados';pl.append(empty);
   for(const p of projects.slice().sort((x,y)=>y.updated-x.updated)){
    const o=document.createElement('option');o.value=p.id;o.textContent=p.name+' · '+p.state.values.road+' · '+(p.state.values.case==='left'?'Izq.':'Der.')+' · '+dateLabel(p.updated);pl.append(o);
   }
   if(projects.some(p=>p.id===old))pl.value=old;
   const loaded=projects.find(p=>p.id===activeProjectId);
   if(!loaded)activeProjectId=null;
   pa.textContent=loaded?'Obra abierta: '+loaded.name+' · guarda los cambios cuando termines.':'Obra sin vincular a un proyecto guardado.';
   projectBox.querySelector('summary').textContent=loaded?'Mis proyectos · '+loaded.name:'Mis proyectos ('+projects.length+')';
   pu.disabled=!loaded;
   for(const b of projectButtons)b.disabled=!pl.value;
  }catch(e){ps.textContent='Almacenamiento no disponible: '+e.message;pu.disabled=true;for(const b of projectButtons)b.disabled=true;}
 }
 const onProjectAction=(key,fn)=>projectBox.querySelector('[data-project-'+key+']').addEventListener('click',async()=>{try{await fn();}catch(e){ps.textContent='No se ha completado: '+e.message;}});
 pl.addEventListener('change',()=>reloadProjects(pl.value));
 function makeProject(name,state){
  const now=Date.now();return {id:projectId(),name,created:now,updated:now,state:validateProjectState(state)};
 }
 onProjectAction('save',()=>{
  const state=captureProject(),name=projectName(state.values.road+' · '+state.values.pk+' → '+state.values.geoEnd),projects=saved();
  const p=makeProject(name,state);writeProjects(localStorage,[...projects,p]);activeProjectId=p.id;pn.value=p.name;reloadProjects(p.id);ps.textContent='Proyecto guardado en este dispositivo.';
 });
 onProjectAction('update',()=>{
  const projects=saved(),p=projects.find(q=>q.id===activeProjectId);if(!p)throw Error('Abre o guarda una obra primero.');
  const state=captureProject();if(state.values.case!==p.state.values.case)throw Error('La tipología ha cambiado. Guarda como nuevo proyecto para no sustituir el original.');
  const name=projectName(p.name),next={...p,name,updated:Date.now(),state};
  writeProjects(localStorage,projects.map(q=>q.id===p.id?next:q));pn.value=name;reloadProjects(p.id);ps.textContent='Cambios guardados.';
 });
 onProjectAction('open',async()=>{
  const p=current(saved());if(!p)throw Error('Selecciona un proyecto.');
  if(!window.confirm('Abrir «'+p.name+'» sustituirá la obra en pantalla. Guarda previamente los cambios que quieras conservar. ¿Continuar?'))return;
  const state=validateProjectState(p.state),oldValues=formValues(),oldId=activeProjectId;let old=null;try{old=captureProject();}catch(_){}
  clearStreetSession();resume=null;invalidate();
  try{
   if(state.values.case==='left'){
    restoreFormValues(state.values);first.open=true;sync();
    const actual=formValues();if(Object.keys(actual).some(k=>actual[k]!==state.values[k]))throw Error('Parámetros guardados incompatibles.');
    if(!await generateLeft(false,null,state,state.proposal))throw Error('Prediseño izquierdo incompatible.');
    activeProjectId=p.id;pn.value=p.name;reloadProjects(p.id);
    ps.textContent='Prediseño izquierdo recuperado · reconstruyendo cartografía IGN.';
    generateLeft(true,null,state,state.proposal);
   }else{
    restoreStreetSession(state,true);calibration=state.calibration;activeProjectId=p.id;pn.value=p.name;reloadProjects(p.id);
    ps.textContent='Proyecto recuperado. Se recalcula la cartografía IGN; verifica de nuevo los ajustes sobre la ortofoto.';
    resume=state;btn.click();
   }
  }catch(e){
   invalidate();activeProjectId=oldId;
   try{if(old?.values.case==='left'){restoreFormValues(old.values);await generateLeft(false,null,old,old.proposal);}else if(old){restoreStreetSession(old,true);calibration=old.calibration;}else{restoreFormValues(oldValues);sync();output.classList.add('hidden');M=null;}}catch(_){output.classList.add('hidden');M=null;}
   reloadProjects();throw Error('No se pudo reconstruir el proyecto: '+e.message);
  }
 });
 onProjectAction('copy',()=>{
  const projects=saved(),p=current(projects);if(!p)throw Error('Selecciona un proyecto.');
  const copy=makeProject((p.name.slice(0,92)+' (copia)').slice(0,100),p.state);writeProjects(localStorage,[...projects,copy]);reloadProjects(copy.id);ps.textContent='Copia creada. Ábrela para editarla por separado.';
 });
 onProjectAction('delete',()=>{
  const projects=saved(),p=current(projects);if(!p)throw Error('Selecciona un proyecto.');
  if(!window.confirm('¿Eliminar «'+p.name+'» de este dispositivo? No se puede deshacer.'))return;
  writeProjects(localStorage,projects.filter(q=>q.id!==p.id));if(activeProjectId===p.id)activeProjectId=null;reloadProjects('');ps.textContent='Proyecto eliminado. No se altera la obra que está en pantalla.';
 });
 onProjectAction('export',()=>{
  const p=current(saved());if(!p)throw Error('Selecciona un proyecto.');
  const file={format:'SENALOBRA_PROJECT',version:1,name:p.name,state:p.state};
  download('senalobra-proyecto-'+p.state.values.road+'-'+p.state.values.pk.replace('+','')+'.json',JSON.stringify(file,null,2),'application/json');
  ps.textContent='Preparada la copia del proyecto guardado.';
 });
 onProjectAction('import',()=>pf.click());
 pf.addEventListener('change',async()=>{
  try{
   const file=pf.files?.[0];if(!file)return;if(file.size>150000)throw Error('Archivo demasiado grande.');
   const doc=JSON.parse(await file.text());
   if(doc?.format!=='SENALOBRA_PROJECT'||doc.version!==1||typeof doc.name!=='string'||!doc.name.trim()||doc.name.length>100)throw Error('Selecciona un JSON exportado por el gestor de SEÑALOBRA.');
   const p=makeProject(doc.name.trim(),doc.state),projects=saved();writeProjects(localStorage,[...projects,p]);reloadProjects(p.id);ps.textContent='Proyecto importado como copia. Pulsa Abrir y localizar para cargarlo.';
  }catch(e){ps.textContent='No se pudo importar: '+e.message;}finally{pf.value='';}
 });
 onProjectAction('new',()=>{
  if(!window.confirm('¿Iniciar una obra nueva? Guarda primero los cambios que quieras conservar.'))return;
  activeProjectId=null;pn.value='';document.getElementById('reset').click();reloadProjects('');ps.textContent='Nueva obra sin vincular a un proyecto.';
 });
 form.addEventListener('reset',()=>{activeProjectId=null;pn.value='';reloadProjects('');});
 window.addEventListener('storage',e=>{if(e.key===PROJECT_KEY)reloadProjects();});
 reloadProjects();
 simplifyWorkspace(form,first,section,output,mapBox,projectBox);
 mobileUi=mobileWorkspace(form,first,section,output,mapBox,projectBox,preferGeoMode);
 initDriverLayout(output,mapBox);organizeShoulderDriver();simplifyEntry(form,first,section,projectBox);roadSelector.refresh();
 const stored=readStreetSession();
 if(stored){try{
  if(stored.kind==='left'){
   restoreFormValues(stored.values);first.open=true;sync();if(!leftSelected())throw Error('No se pudo recuperar el cierre izquierdo.');
   if(typeof stored.projectId==='string'){try{const p=saved().find(q=>q.id===stored.projectId);if(p&&p.state.values.case==='left'){activeProjectId=p.id;pn.value=p.name;reloadProjects(p.id);}}catch(_){}}
   const state=typeof stored.proposal==='string'?validateProjectState(stored):null;
   generateLeft(true,stored.view,state,state?.proposal??null);return;
  }
  restoreStreetSession(stored);calibration=validatedCalibration(stored.calibration,activeProposal());
  if(typeof stored.projectId==='string'){try{activeProjectId=stored.projectId;const p=saved().find(q=>q.id===activeProjectId);if(p)pn.value=p.name;reloadProjects(activeProjectId);}catch(_){activeProjectId=null;}}
  resume=stored;status.textContent='Sesión recuperada · reconstruyendo la localización…';btn.click();
 }catch(e){clearStreetSession();status.textContent='Datos recuperados de Street View · '+e.message;}}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();



/* Actualización de la PWA: el identificador de versión se obtiene del script
   versionado que publica index.html; no requiere mantener otro fichero de versión. */
(function(){
 'use strict';
 const script=document.currentScript;
 const currentBuild=script?new URL(script.src,location.href).searchParams.get('v'):'';
 if(!/^\d{6}$/.test(currentBuild||''))return;
 let interacted=false,checking=false,lastCheck=0,available=null,reloading=false;
 const touch=()=>{interacted=true;};
 for(const event of ['pointerdown','touchstart','keydown','input','change','submit','click'])document.addEventListener(event,touch,{capture:true,passive:true});
 function safeToReload(){
  if(interacted||document.hidden)return false;
  const form=document.getElementById('form'),main=document.getElementById('rightMain');
  if(!form||!main||main.classList.contains('hidden')||main.classList.contains('ws-mobile-result'))return false;
  if(['pk','geoEnd'].some(id=>document.getElementById(id)?.value.trim()))return false;
  // No interrumpir una recuperación de Street View, ni una sesión con almacenamiento inaccesible.
  try{if(localStorage.getItem('senalobra:streetview:v1'))return false;}catch(_){return false;}
  return true;
 }
 function alreadyAttempted(build){
  return new URL(location.href).searchParams.get('__senalobra_update')?.split('-')[0]===build;
 }
 function renew(build,manual=false){
  if(reloading)return;
  if(manual&&!safeToReload()&&!window.confirm('Se recargará SEÑALOBRA. Los proyectos guardados se conservan; los cambios no guardados de la actuación actual pueden perderse. ¿Actualizar ahora?'))return;
  reloading=true;
  const next=new URL(location.href);
  next.searchParams.set('__senalobra_update',build+'-'+Date.now());
  location.replace(next.href);
 }
 function showUpdate(build,version){
  available={build,version};
  let notice=document.getElementById('senalobraUpdate');
  if(!notice){
   notice=document.createElement('div');notice.id='senalobraUpdate';notice.className='no-print';notice.setAttribute('role','status');
   notice.style.cssText='display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;padding:8px 12px;margin:6px auto;max-width:1380px;background:#e8f1f8;border:1px solid #b1c9da;border-radius:8px;color:#142c42;font:600 13px/1.35 system-ui,sans-serif;box-sizing:border-box';
   const message=document.createElement('span');message.dataset.updateMessage='';
   const button=document.createElement('button');button.type='button';button.textContent='Actualizar';button.style.cssText='min-height:44px;padding:8px 14px;border:0;border-radius:7px;background:#173e62;color:#fff;font:600 14px system-ui,sans-serif;cursor:pointer';
   button.addEventListener('click',()=>{if(available)renew(available.build,true);});notice.append(message,button);
   const header=document.querySelector('header');if(header)header.after(notice);else document.body.prepend(notice);
  }
  notice.querySelector('[data-update-message]').textContent='SEÑALOBRA '+version+' disponible. Guarda los cambios antes de actualizar.';
 }
 async function check(force=false){
  if(checking||reloading||document.hidden||navigator.onLine===false||(!force&&Date.now()-lastCheck<15000))return;
  checking=true;lastCheck=Date.now();
  const ac=new AbortController(),timeout=setTimeout(()=>ac.abort(),10000);
  try{
   // Consultar el propio cargador publicado, fuera de la caché HTTP y del modo sin conexión.
   const url=new URL('index.html',location.href);url.searchParams.set('__senalobra_check',String(Date.now()));
   const response=await fetch(url.href,{cache:'no-store',signal:ac.signal,credentials:'same-origin'});
   if(!response.ok)return;
   const source=await response.text();
   const build=source.match(/geo\.js\?v=(\d{6})/)?.[1],version=source.match(/Versión (\d+\.\d+\.\d+(?:\.\d+)?)/)?.[1];
   if(!build||!version||Number(build)<=Number(currentBuild))return;
   if(safeToReload()&&!alreadyAttempted(build)){renew(build);return;}
   showUpdate(build,version);
  }catch(_){/* Sin red: mantener la aplicación local, sin mensajes ni recargas. */}
  finally{clearTimeout(timeout);checking=false;}
 }
 function onWake(force=false){
  if(document.hidden)return;
  if('serviceWorker' in navigator){navigator.serviceWorker.getRegistration().then(r=>r?.update()).catch(()=>{});}
  void check(force);
 }
 function start(){
  onWake(true);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)onWake();});
  window.addEventListener('pageshow',()=>onWake());
  window.addEventListener('focus',()=>onWake());
  window.addEventListener('online',()=>onWake(true));
  setInterval(()=>{if(!document.hidden)onWake();},240000);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
