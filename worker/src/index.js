// Recibe {clave, obs, csv} desde la web y actualiza data.js (línea «const OBS = …»)
// y guarda el CSV original en data/dinapsis/ en los dos repos publicados.
const DESTINOS = [
  { owner: "AMMAConsulting", repo: "observatorio-ambiental-marbella", branch: "master", token: "GH_AMMA" },
  { owner: "AMMAConsulting", repo: "ambiental", branch: "main", token: "GH_AMMA" },
];
const ORIGENES = ["https://ammaconsulting.github.io", "https://josehino.github.io", "http://127.0.0.1:8768"];
const CODIGOS = ["co2","albedo","calveg","compac","lumin","humveg","playa","no2","pm25","cobveg","isla","so2","sellado","alttemp","verdehab","tempsup"];

function cors(req) {
  const o = req.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGENES.includes(o) ? o : ORIGENES[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}
const json = (req, body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors(req) } });

function igual(a, b) {               // comparación de la clave en tiempo constante
  const x = new TextEncoder().encode(a || ""), y = new TextEncoder().encode(b || "");
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}
function validar(obs) {
  if (!obs || typeof obs !== "object") return "Faltan los datos.";
  const { fechas, zonas, units, rec } = obs;
  if (!Array.isArray(fechas) || !fechas.length || fechas.length > 600 || !fechas.every(f => /^\d{4}-\d{2}-01$/.test(f))) return "Fechas no válidas.";
  if (!Array.isArray(zonas) || !zonas.length || zonas.length > 200 || !zonas.every(z => typeof z === "string" && z.length < 120)) return "Zonas no válidas.";
  if (!units || typeof units !== "object" || !Object.keys(units).every(k => CODIGOS.includes(k))) return "Indicadores no válidos.";
  if (!Array.isArray(rec) || rec.length < 500 || rec.length > 100000) return "Número de registros fuera de rango.";
  for (const r of rec) {
    if (!Array.isArray(r) || r.length !== 4) return "Registro mal formado.";
    const [fi, c, zi, v] = r;
    if (!Number.isInteger(fi) || fi < 0 || fi >= fechas.length) return "Registro con fecha fuera de rango.";
    if (!CODIGOS.includes(c)) return "Registro con indicador desconocido.";
    if (!Number.isInteger(zi) || zi < 0 || zi >= zonas.length) return "Registro con zona fuera de rango.";
    if (typeof v !== "number" || !Number.isFinite(v)) return "Registro con valor no numérico.";
  }
  return null;
}
const b64 = (txt) => {
  const bytes = new TextEncoder().encode(txt); let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (b) => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\n/g, "")), c => c.charCodeAt(0)));

async function gh(env, d, path, init = {}) {
  const r = await fetch(`https://api.github.com/repos/${d.owner}/${d.repo}/contents/${path}${init.method ? "" : "?ref=" + d.branch}`, {
    ...init,
    headers: { "Authorization": "Bearer " + env[d.token], "Accept": "application/vnd.github+json",
               "User-Agent": "observatorio-ambiental-datos", "Content-Type": "application/json" },
  });
  return r;
}
async function guardar(env, d, path, contenido, mensaje, transformar) {
  for (let intento = 0; intento < 2; intento++) {
    const g = await gh(env, d, path);
    let sha, actual = null;
    if (g.ok) { const j = await g.json(); sha = j.sha; actual = unb64(j.content); }
    else if (g.status !== 404) throw new Error(`${d.owner}/${d.repo}: lectura ${g.status}`);
    const nuevo = transformar ? transformar(actual) : contenido;
    const p = await gh(env, d, path, { method: "PUT", body: JSON.stringify({ message: mensaje, content: b64(nuevo), branch: d.branch, ...(sha ? { sha } : {}) }) });
    if (p.ok) return (await p.json()).commit.sha;
    if (p.status !== 409 && p.status !== 422) throw new Error(`${d.owner}/${d.repo}: escritura ${p.status}`);
  }
  throw new Error(`${d.owner}/${d.repo}: conflicto al guardar`);
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
    if (req.method !== "POST") return json(req, { ok: false, error: "Usa POST." }, 405);
    let body;
    try { body = await req.json(); } catch { return json(req, { ok: false, error: "Petición no válida." }, 400); }
    if (!igual(body.clave, env.CLAVE)) {
      await new Promise(r => setTimeout(r, 1500));
      return json(req, { ok: false, error: "Clave incorrecta." }, 403);
    }
    const err = validar(body.obs);
    if (err) return json(req, { ok: false, error: err }, 400);
    if (typeof body.csv !== "string" || body.csv.length > 4e6) return json(req, { ok: false, error: "CSV no válido." }, 400);

    const hoy = new Date().toISOString().slice(0, 10);
    const ult = body.obs.fechas[body.obs.fechas.length - 1].slice(0, 7);
    const linea = "const OBS = " + JSON.stringify(body.obs) + ";";
    const msg = `Datos Dinapsis hasta ${ult} subidos desde la web (${hoy})`;
    const resultado = [];
    for (const d of DESTINOS) {
      try {
        await guardar(env, d, `data/dinapsis/${hoy}.csv`, body.csv, msg + " · CSV original");
        const sha = await guardar(env, d, "data.js", null, msg, (actual) => {
          if (!actual) throw new Error("no existe data.js");
          const lineas = actual.split("\n");
          const i = lineas.findIndex(l => l.startsWith("const OBS = "));
          if (i < 0) throw new Error("data.js sin la línea OBS");
          lineas[i] = linea;
          return lineas.join("\n");
        });
        resultado.push({ repo: `${d.owner}/${d.repo}`, ok: true, commit: sha.slice(0, 7) });
      } catch (e) {
        resultado.push({ repo: `${d.owner}/${d.repo}`, ok: false, error: String(e.message || e) });
      }
    }
    return json(req, { ok: resultado.every(r => r.ok), resultado, hasta: ult, registros: body.obs.rec.length });
  },
};
