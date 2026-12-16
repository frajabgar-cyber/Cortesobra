/* SEÑALOBRA 0.9.0 experimental: referencia kilométrica, no eje de calzada. */
(function(){
'use strict';
const endpoint='https://gis.dgt.es/server/rest/services/Geoprocesos/PKaXY/GPServer/PKaXY/execute';
function parsePK(s){const m=/^(\d{1,4})\+(\d{3})$/.exec(s.trim());if(!m)throw Error('Introduce los PPKK en formato 438+200.');return Number(m[1])*1000+Number(m[2]);}
async function locate(road,metres,province,signal){
 const q=new URLSearchParams({Provincia:province,Carretera:road,Km:String(metres/1000),f:'json'});
 const res=await fetch(endpoint+'?'+q,{signal,cache:'no-store'});
 if(!res.ok)throw Error('DGT: HTTP '+res.status);
 const data=await res.json();if(data.error)throw Error('DGT: consulta rechazada.');
 const out=Object.fromEntries((data.results||[]).map(r=>[r.paramName,r.value]));
 const lon=Number(out.X_long),lat=Number(out.Y_lat);
 if(out.X_long==null||out.Y_lat==null||!Number.isFinite(lon)||!Number.isFinite(lat)||lon< -19||lon>5||lat<27||lat>44)throw Error('DGT no devolvió coordenadas válidas.');
 return {pk:metres,lon,lat,info:out.info,text:String(out.text||'')};
}
function init(){
 const form=document.querySelector('#rightMain .config form');if(!form||document.getElementById('geoSection'))return;
 const section=document.createElement('details');section.id='geoSection';section.className='configGroup';
 section.innerHTML='<summary>Localización real · PPKK (experimental)</summary><div class="hint">Consulta DGT para Almería (04). El sentido se conserva como dato de diseño; DGT PKaXY no distingue calzadas. No acredita visibilidad.</div><label for="geoEnd">PK final de obra</label><input id="geoEnd" placeholder="438+650" inputmode="text"><div class="buttons"><button type="button" id="geoLocate">Localizar tramo</button></div><div id="geoStatus" role="status" aria-live="polite" class="status"></div><div id="geoOutput"></div>';
 const first=form.querySelector('details');if(first)first.after(section);else form.prepend(section);
 const end=section.querySelector('#geoEnd'),status=section.querySelector('#geoStatus'),out=section.querySelector('#geoOutput'),btn=section.querySelector('#geoLocate');
 const fields=['road','pk','direction'].map(id=>document.getElementById(id));let revision=0,controller;
 function invalidate(){revision++;if(controller)controller.abort();out.replaceChildren();status.textContent='';btn.disabled=false;}
 [...fields,end].filter(Boolean).forEach(el=>{el.addEventListener('input',invalidate);el.addEventListener('change',invalidate);});
 btn.addEventListener('click',async()=>{
 invalidate();const rev=revision;btn.disabled=true;controller=new AbortController();const timer=setTimeout(()=>controller.abort(),20000);
 try{
 const road=fields[0].value.trim().toUpperCase(),a=parsePK(fields[1].value),b=parsePK(end.value),dir=Number(fields[2].value);
 if(!/^[A-Z0-9-]{1,20}$/.test(road))throw Error('Introduce una carretera válida.');
 if(![1,-1].includes(dir)||(b-a)*dir<=0)throw Error('El PK final debe avanzar en el sentido seleccionado.');
 if(Math.abs(b-a)>5000)throw Error('Longitud superior a 5 km: revisa los PPKK.');
 status.textContent='Consultando los dos extremos en DGT…';
 const pts=await Promise.all([locate(road,a,'04',controller.signal),locate(road,b,'04',controller.signal)]);
 if(rev!==revision)return;
 if(Math.hypot(pts[0].lon-pts[1].lon,pts[0].lat-pts[1].lat)<1e-8)throw Error('Los dos PPKK devuelven el mismo punto; revisa la referencia.');
 status.textContent='Extremos obtenidos. Calzada y trazado intermedio sin verificar.';
 const p=document.createElement('p');p.className='hint';p.textContent='Longitud nominal: '+Math.abs(b-a)+' m. No equivale a longitud medida sobre el eje.';out.append(p);
 pts.forEach((v,i)=>{const line=document.createElement('p');line.className='hint';line.textContent=(i?'Final: ':'Inicio: ')+v.lat.toFixed(6)+', '+v.lon.toFixed(6);out.append(line);const link=document.createElement('a');link.href='https://www.openstreetmap.org/?mlat='+v.lat+'&mlon='+v.lon+'#map=17/'+v.lat+'/'+v.lon;link.target='_blank';link.rel='noopener noreferrer';link.textContent=i?'Ver final en mapa':'Ver inicio en mapa';out.append(link);});
 const warning=document.createElement('p');warning.className='notice';warning.textContent='No se ha reconstruido el eje ni calculado la visibilidad. Comprueba los puntos en cartografía y campo.';out.append(warning);
 }catch(e){if(rev===revision)status.textContent=e.name==='AbortError'?'Consulta cancelada o tiempo agotado.':'No se pudo localizar: '+e.message;}finally{clearTimeout(timer);if(rev===revision)btn.disabled=false;}
 });
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();