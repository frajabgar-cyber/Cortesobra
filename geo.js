/* SEÑALOBRA 0.9.1.1: localizador IGN, estimación entre hitos; no eje validado. */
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
 return {lon:hits.reduce((s,p)=>s+p.lon,0)/hits.length,lat:hits.reduce((s,p)=>s+p.lat,0)/hits.length,count:hits.length,muni:hits[0].muni,km};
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
function showMap(out,pts){
 const merc=p=>({x:p.lon*20037508.34/180,y:Math.log(Math.tan(Math.PI/4+p.lat*Math.PI/360))*20037508.34/Math.PI});
 const p=pts.map(merc),cx=(p[0].x+p[1].x)/2,cy=(p[0].y+p[1].y)/2;
 const h=Math.max(300,Math.abs(p[0].y-p[1].y)+200,(Math.abs(p[0].x-p[1].x)+200)/1.5),w=h*1.5;
 const left=cx-w/2,bottom=cy-h/2,top=cy+h/2;
 const map=document.createElement('div');map.style.cssText='position:relative;aspect-ratio:3/2;background:#e8eef4;overflow:hidden;border-radius:8px;margin:10px 0';
 const img=document.createElement('img');img.alt='Ortofotografía PNOA del entorno estimado';img.style.cssText='width:100%;height:100%;display:block;object-fit:fill';
 img.src=WMS+'?'+new URLSearchParams({SERVICE:'WMS',VERSION:'1.1.1',REQUEST:'GetMap',LAYERS:'OI.OrthoimageCoverage',STYLES:'',SRS:'EPSG:3857',BBOX:[left,bottom,left+w,top].join(','),WIDTH:'900',HEIGHT:'600',FORMAT:'image/jpeg'});
 map.append(img);
 const overlay=document.createElement('div');overlay.style.cssText='position:absolute;inset:0;pointer-events:none';
 p.forEach((v,i)=>{const dot=document.createElement('span');dot.textContent=i?'F':'I';dot.style.cssText='position:absolute;transform:translate(-50%,-50%);background:#173e62;color:white;border:2px solid white;border-radius:50%;width:26px;height:26px;display:grid;place-items:center;font-weight:bold;box-shadow:0 1px 5px #0008;left:'+((v.x-left)/w*100)+'%;top:'+((top-v.y)/h*100)+'%';overlay.append(dot);});
 map.append(overlay);overlay.hidden=true;img.onload=()=>{overlay.hidden=false;};img.onerror=()=>{map.replaceChildren();map.style.aspectRatio='auto';map.textContent='Ortofotografía no disponible; utiliza los enlaces de mapa.';};
 out.append(map);const attr=document.createElement('small');attr.textContent='Ortofotografía: PNOA / IGN. I: inicio; F: final. Localización orientativa, no eje de la calzada.';attr.className='hint';out.append(attr);
}
function init(){
 const form=document.querySelector('#rightMain .config form');if(!form||document.getElementById('geoSection'))return;
 const section=document.createElement('details');section.id='geoSection';section.className='configGroup';
 section.innerHTML='<summary>Localización real · PPKK (IGN)</summary><div class="hint">Sin GPS. Los hitos del IGN permiten estimar los extremos; no acreditan calzada ni visibilidad.</div><label for="geoProvince">Provincia (código INE)</label><input id="geoProvince" value="04" inputmode="numeric" maxlength="2"><label for="geoEnd">PK final de obra</label><input id="geoEnd" placeholder="750+650" inputmode="numeric"><div class="buttons"><button type="button" id="geoLocate">Localizar tramo</button></div><div id="geoStatus" role="status" aria-live="polite" class="status"></div><div id="geoOutput"></div>';
 const first=form.querySelector('details');if(first)first.after(section);else form.prepend(section);
 const end=section.querySelector('#geoEnd'),status=section.querySelector('#geoStatus'),out=section.querySelector('#geoOutput'),btn=section.querySelector('#geoLocate'),province=section.querySelector('#geoProvince');
 const fields=['road','pk','direction'].map(id=>document.getElementById(id));let revision=0,controller;
 document.querySelectorAll('input').forEach(el=>{if(el===end||el===fields[1]||/^(?:sh|shoulder)?pk(?:start|end|initial|final)?$/i.test(el.id)||el.pattern==='[0-9]{1,4}\\+[0-9]{3}')attachPKMask(el);});
 function invalidate(){revision++;if(controller)controller.abort();out.replaceChildren();status.textContent='';btn.disabled=false;}
 [...fields,end,province].filter(Boolean).forEach(el=>{el.addEventListener('input',invalidate);el.addEventListener('change',invalidate);});
 btn.addEventListener('click',async()=>{
 invalidate();const rev=revision;btn.disabled=true;const c=new AbortController();controller=c;const timer=setTimeout(()=>c.abort(),20000);
 try{
 const road=norm(fields[0].value),a=parsePK(fields[1].value),b=parsePK(end.value),dir=Number(fields[2].value),raw=province.value.trim(),code=raw.padStart(2,'0');
 if(!/^[A-Z0-9-]{1,20}$/.test(road))throw Error('Carretera inválida.');
 if(!/^\d{1,2}$/.test(raw)||Number(raw)<1||Number(raw)>52)throw Error('Código INE inválido.');
 if(![1,-1].includes(dir)||(b-a)*dir<=0)throw Error('El PK final debe avanzar en el sentido seleccionado.');
 if(Math.abs(b-a)>5000)throw Error('Longitud superior a 5 km: revisa los PPKK.');
 status.textContent='Consultando hitos oficiales del IGN…';
 const kms=[...new Set([a,b].flatMap(m=>[Math.floor(m/1000),Math.ceil(m/1000)]))];
 const entries=await Promise.all(kms.map(k=>query(road,k,code,c.signal)));
 if(rev!==revision)return;
 const byKm=new Map(entries.map(v=>[v.km,v]));
 const pts=[a,b].map(m=>estimate(m,byKm.get(Math.floor(m/1000)),byKm.get(Math.ceil(m/1000))));
 if(dist(...pts)<1)throw Error('Extremos coincidentes o demasiado próximos.');
 status.textContent='Localización orientativa obtenida · IGN CartoCiudad';
 const p=document.createElement('p');p.className='hint';p.textContent='Longitud nominal: '+Math.abs(b-a)+' m. '+entries.map(v=>'PK '+v.km+' ('+v.muni+', '+v.count+' hito/s)').join(' · ');out.append(p);
 showMap(out,pts);
 pts.forEach((v,i)=>{const line=document.createElement('p');line.className='hint';line.textContent=(i?'Final: ':'Inicio: ')+formatPK(v.pk)+' · '+v.lat.toFixed(5)+', '+v.lon.toFixed(5)+(v.estimated?' (estimado)':' (hito IGN)');out.append(line);const link=document.createElement('a');link.href='https://www.openstreetmap.org/?mlat='+v.lat+'&mlon='+v.lon+'#map=17/'+v.lat+'/'+v.lon;link.target='_blank';link.rel='noopener noreferrer';link.textContent=i?'Ver final en mapa':'Ver inicio en mapa';out.append(link);});
 const warning=document.createElement('p');warning.className='notice';warning.textContent='Los puntos intermedios se estiman por interpolación recta entre hitos enteros; los hitos duplicados se promedian. No se identifica el sentido de cada calzada ni se verifica la visibilidad. El motor de cálculo conserva su geometría esquemática.';out.append(warning);
 }catch(e){if(rev===revision)status.textContent=e.name==='AbortError'?'IGN: tiempo agotado o consulta cancelada.':'No se pudo localizar (IGN): '+e.message;}finally{clearTimeout(timer);if(rev===revision)btn.disabled=false;}
 });
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();