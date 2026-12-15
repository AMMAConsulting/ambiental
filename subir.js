/* Pestaña «Actualizar datos»: lee el CSV de Dinapsis en el navegador, enseña qué cambia
   y lo manda al Worker, que lo publica en los dos repos. */
(function(){
const WORKER="https://observatorio-ambiental-datos.josemariahf612.workers.dev";
const norm=s=>s.normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase().replace(/\s+/g," ").trim();
const NOMBRES={"absorcion de co2 de la vegetacion":"co2","albedo":"albedo","calidad de la vegetacion":"calveg",
 "compacidad absoluta":"compac","contaminacion luminica":"lumin","indice de humedad de superficies de vegetacion":"humveg",
 "linea de playa":"playa","no2 eliminado por la vegetacion":"no2","pm2,5 eliminado por la vegetacion":"pm25",
 "porcentaje de cobertura vegetal":"cobveg","riesgo de isla de calor (utfvi)":"isla","so2 eliminado por la vegetacion":"so2",
 "suelo sellado":"sellado","superficie afectada por altas temperaturas":"alttemp",
 "superficie de cobertura verde por habitante":"verdehab","temperatura superficial":"tempsup"};
const NOMBRE_DE={co2:"Absorción de CO₂ de la vegetación",albedo:"Albedo",calveg:"Calidad de la vegetación",compac:"Compacidad absoluta",
 lumin:"Contaminación lumínica",humveg:"Índice de humedad de la vegetación",playa:"Línea de playa",no2:"NO₂ eliminado por la vegetación",
 pm25:"PM2,5 eliminado por la vegetación",cobveg:"Cobertura vegetal",isla:"Riesgo de isla de calor (UTFVI)",so2:"SO₂ eliminado por la vegetación",
 sellado:"Suelo sellado",alttemp:"Superficie con altas temperaturas",verdehab:"Superficie verde por habitante",tempsup:"Temperatura superficial"};
const $=id=>document.getElementById(id);
const MES=["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const fm=f=>MES[+f.slice(5,7)-1]+" "+f.slice(0,4);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
let listo=null; // {obs, csv, nombre}

function decodificar(buf){
  try{ return new TextDecoder("utf-8",{fatal:true}).decode(buf).replace(/^﻿/,""); }
  catch(e){ return new TextDecoder("windows-1252").decode(buf); }
}
function fechaISO(t){
  t=t.trim(); let m;
  if((m=t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/))) return `${m[3]}-${m[2].padStart(2,"0")}-01`;
  if((m=t.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/))) return `${m[1]}-${m[2].padStart(2,"0")}-01`;
  return null;
}
function leer(texto){
  const lineas=texto.split(/\r?\n/).filter(l=>l.trim());
  if(lineas.length<2) throw new Error("El fichero está vacío.");
  const cab=lineas[0].split(";").map(norm);
  const col=k=>cab.indexOf(k);
  const iF=col("fecha"),iI=col("indicador"),iZ=col("nombrezona"),iV=col("valor"),iU=col("unidad");
  if([iF,iI,iZ,iV].some(i=>i<0)) throw new Error("No es el formato de Dinapsis: la primera fila debe ser «Fecha;Indicador;NombreZona;Valor;Unidad», separada por punto y coma.");
  const zonas=OBS.zonas.slice(), zNorm=zonas.map(norm), units=Object.assign({},OBS.units);
  const malos={indic:new Set(),fecha:0,valor:0}, nuevasZ=[], avisoU=new Set(), mapa=new Map();
  for(let k=1;k<lineas.length;k++){
    const c=lineas[k].split(";"); if(c.length<4) continue;
    const f=fechaISO(c[iF]||""); if(!f){malos.fecha++;continue;}
    const code=NOMBRES[norm(c[iI]||"")]; if(!code){malos.indic.add((c[iI]||"").trim());continue;}
    const vt=(c[iV]||"").trim(); if(vt===""){continue;}
    const v=parseFloat(vt.includes(",")?vt.replace(/\./g,"").replace(",","."):vt)+0; // «1.234,5», «12.5» o «-0»
    if(!isFinite(v)){malos.valor++;continue;}
    const zn=(c[iZ]||"").trim(); let zi=zNorm.indexOf(norm(zn));
    if(zi<0){zonas.push(zn);zNorm.push(norm(zn));nuevasZ.push(zn);zi=zonas.length-1;}
    if(iU>=0&&c[iU]&&units[code]&&norm(c[iU])!==norm(units[code])) avisoU.add(`${NOMBRE_DE[code]}: «${c[iU].trim()}» (antes «${units[code]}»)`);
    mapa.set(f+"|"+code+"|"+zi,v);
  }
  if(malos.indic.size) throw new Error("Hay indicadores que el observatorio no conoce: «"+[...malos.indic].join("», «")+"». Avisa para añadirlos.");
  if(mapa.size<500) throw new Error("El fichero solo trae "+mapa.size+" datos: parece incompleto.");
  const fechas=[...new Set([...mapa.keys()].map(k=>k.split("|")[0]))].sort();
  const fIdx=Object.fromEntries(fechas.map((f,i)=>[f,i]));
  const orden=Object.keys(units);
  const rec=[...mapa].map(([k,v])=>{const [f,c,zi]=k.split("|");return [fIdx[f],c,+zi,v];})
    .sort((a,b)=>orden.indexOf(a[1])-orden.indexOf(b[1])||a[2]-b[2]||a[0]-b[0]);
  return {obs:{fechas,zonas,units,rec},malos,nuevasZ,avisoU:[...avisoU]};
}
function comparar(nuevo){
  const viejo=new Map(OBS.rec.map(([fi,c,zi,v])=>[OBS.fechas[fi]+"|"+c+"|"+OBS.zonas[zi],v]));
  const nm=new Map(nuevo.rec.map(([fi,c,zi,v])=>[nuevo.fechas[fi]+"|"+c+"|"+nuevo.zonas[zi],v]));
  let nuevos=0,cambiados=0,quitados=0;
  for(const [k,v] of nm){ if(!viejo.has(k)) nuevos++; else if(Math.abs(viejo.get(k)-v)>1e-9) cambiados++; }
  for(const k of viejo.keys()) if(!nm.has(k)) quitados++;
  // último mes por indicador (municipio o cualquier zona)
  const ult={},ultViejo={};
  for(const [fi,c] of nuevo.rec){ const f=nuevo.fechas[fi]; if(!ult[c]||f>ult[c]) ult[c]=f; }
  for(const [fi,c] of OBS.rec){ const f=OBS.fechas[fi]; if(!ultViejo[c]||f>ultViejo[c]) ultViejo[c]=f; }
  return {nuevos,cambiados,quitados,ult,ultViejo,total:viejo.size};
}
function pintar(r,cmp,nombre){
  const o=r.obs, fin=o.fechas[o.fechas.length-1];
  const filas=Object.keys(o.units).map(c=>{
    const u=cmp.ult[c], antes=cmp.ultViejo[c];
    const est=!u?'<span class="up-bad">sin datos</span>':u===fin?'<span class="up-ok">al día</span>':'<span class="up-warn">pendiente</span>';
    return `<tr><td>${esc(NOMBRE_DE[c])}</td><td>${antes?fm(antes):"—"}</td><td><b>${u?fm(u):"—"}</b></td><td>${est}</td></tr>`;}).join("");
  const peligro=cmp.quitados>cmp.total*0.05;
  let avisos="";
  if(r.nuevasZ.length) avisos+=`<li>Zonas nuevas: ${r.nuevasZ.map(esc).join(", ")}. Saldrán en las gráficas; si es una playa nueva, no aparecerá en el mapa hasta que se añada su posición.</li>`;
  if(r.avisoU.length) avisos+=`<li>Cambia la unidad de: ${r.avisoU.map(esc).join("; ")}.</li>`;
  if(r.malos.fecha||r.malos.valor) avisos+=`<li>Se han saltado ${r.malos.fecha+r.malos.valor} filas con fecha o valor ilegible.</li>`;
  if(cmp.quitados) avisos+=`<li>${cmp.quitados.toLocaleString("es-ES")} datos que hoy están en la web no vienen en este fichero y desaparecerán.</li>`;
  $("upRes").innerHTML=`
    <div class="up-cifras">
      <div><span>Fichero</span><b>${esc(nombre)}</b></div>
      <div><span>Periodo</span><b>${fm(o.fechas[0])} – ${fm(fin)}</b></div>
      <div><span>Datos</span><b>${o.rec.length.toLocaleString("es-ES")}</b></div>
      <div><span>Nuevos</span><b>${cmp.nuevos.toLocaleString("es-ES")}</b></div>
      <div><span>Corregidos por Dinapsis</span><b>${cmp.cambiados.toLocaleString("es-ES")}</b></div>
      <div><span>Retirados</span><b>${cmp.quitados.toLocaleString("es-ES")}</b></div>
    </div>
    ${avisos?`<ul class="up-avisos">${avisos}</ul>`:""}
    <h3 class="up-h">Último mes de cada indicador</h3>
    <div class="up-tabla"><table><thead><tr><th>Indicador</th><th>En la web ahora</th><th>Con este fichero</th><th></th></tr></thead><tbody>${filas}</tbody></table></div>
    ${peligro?`<label class="up-check"><input type="checkbox" id="upForzar"> Faltan muchos datos que hoy están en la web (${cmp.quitados.toLocaleString("es-ES")}). Marca esta casilla solo si estás seguro de que el fichero está completo.</label>`:""}
    <div class="up-pub">
      <input type="password" id="upClave" placeholder="Clave de publicación" autocomplete="current-password">
      <button class="mapbtn up-main" id="upBtn">Publicar en el observatorio</button>
    </div>
    <p class="bnote" id="upMsg"></p>`;
  $("upBtn").addEventListener("click",publicar);
}
async function publicar(){
  const msg=$("upMsg"), btn=$("upBtn"), f=$("upForzar");
  if(f&&!f.checked){msg.innerHTML='<span class="up-bad">Marca la casilla de arriba para confirmar.</span>';return;}
  const clave=$("upClave").value.trim(); if(!clave){msg.innerHTML='<span class="up-bad">Escribe la clave.</span>';return;}
  btn.disabled=true; msg.textContent="Publicando…";
  try{
    const r=await fetch(WORKER,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({clave,obs:listo.obs,csv:listo.csv})});
    const j=await r.json().catch(()=>({ok:false,error:"Respuesta no válida ("+r.status+")"}));
    if(!j.ok&&!j.resultado){msg.innerHTML=`<span class="up-bad">${esc(j.error||"Error")}</span>`;btn.disabled=false;return;}
    const lin=j.resultado.map(x=>`${x.ok?"✔":"✖"} ${esc(x.repo)}${x.ok?"":" — "+esc(x.error)}`).join("<br>");
    msg.innerHTML=(j.ok?`<span class="up-ok">Hecho: datos hasta ${fm(j.hasta+"-01")} publicados.</span> La web se regenera en 1-2 minutos; después recarga la página.`:`<span class="up-bad">Solo se ha publicado en parte:</span>`)+"<br>"+lin;
    if(!j.ok) btn.disabled=false;
  }catch(e){ msg.innerHTML=`<span class="up-bad">No se ha podido conectar con el servidor (${esc(e.message)}).</span>`; btn.disabled=false; }
}
async function abrir(file){
  $("upRes").innerHTML='<p class="bnote">Leyendo…</p>';
  try{
    if(!/\.csv$/i.test(file.name)) throw new Error("Sube el fichero .csv tal como lo descarga Dinapsis.");
    const texto=decodificar(await file.arrayBuffer());
    const r=leer(texto); const cmp=comparar(r.obs);
    listo={obs:r.obs,csv:texto};
    pintar(r,cmp,file.name);
  }catch(e){ listo=null; $("upRes").innerHTML=`<p class="up-err">${esc(e.message)}</p>`; }
}
const zona=$("upZona"), inp=$("upFile");
inp.addEventListener("change",()=>inp.files[0]&&abrir(inp.files[0]));
["dragenter","dragover"].forEach(t=>zona.addEventListener(t,e=>{e.preventDefault();zona.classList.add("drag");}));
["dragleave","drop"].forEach(t=>zona.addEventListener(t,e=>{e.preventDefault();zona.classList.remove("drag");}));
zona.addEventListener("drop",e=>{const f=e.dataTransfer.files[0]; if(f) abrir(f);});
})();
