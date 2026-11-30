// =====================================================================
// nuvem.js — login + sincronização com a nuvem (Firebase "Ajuste Financeiro")
// Cada app usa a SUA gaveta (coleção própria), documento = UID do usuário:
//   <coleção>/<uid> = { dadosJson, atualizadoEm, app }
// Como usar no app:
//   <script type="module" src="nuvem.js" data-nuvem data-colecao="xxx_usuarios" data-ts="xxx_nuvem_ts"></script>
//   window.NUVEM_APP = { pegar(){...}, aplicar(dados){...}, temDados(){...} }  (antes do módulo carregar)
//   Ao salvar algo: localStorage[data-ts] = Date.now(); window.Nuvem && window.Nuvem.alterou();
//   O quadro de login aparece dentro de <div id="nuvemBox"></div>.
// Regras de segurança dos dados:
//   - falha ao LER a nuvem nunca é tratada como "nuvem vazia": nada é enviado por cima;
//   - vale o lado com a alteração mais recente (atualizadoEm);
//   - se este aparelho tinha dados que nunca foram para a nuvem e a nuvem já tem outros,
//     a cópia deste aparelho fica guardada em <data-ts>_copia_local antes de trocar.
// =====================================================================

import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/12.15.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/12.15.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCQBwZU8NK9YTGrnI-1-XDUhRGcmn3vMHs",
  authDomain: "ajuste-financeiro.firebaseapp.com",
  projectId: "ajuste-financeiro",
  storageBucket: "ajuste-financeiro.firebasestorage.app",
  messagingSenderId: "1084264963597",
  appId: "1:1084264963597:web:fbf369dfa8e5dcb1d1bf44"
};

const tag = document.querySelector("script[data-nuvem]");
const COLECAO = tag.dataset.colecao;
const TS_KEY = tag.dataset.ts;
const hooks = window.NUVEM_APP;

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let user = null, nuvemOk = false, pushing = false, pushAgain = false, timer = null, falhas = 0;
let pararDeOuvir = null, status = "local", statusCodigo = "";

const ref = (uid) => doc(db, COLECAO, uid);
function localTs() { try { return +localStorage.getItem(TS_KEY) || 0; } catch (e) { return 0; } }
function setLocalTs(t) { try { localStorage.setItem(TS_KEY, String(t)); } catch (e) {} }

function aplicar(json, ts) {
  let dados;
  try { dados = JSON.parse(json); } catch (e) { return; }
  hooks.aplicar(dados);
  setLocalTs(ts);
  setStatus("ok");
}

async function enviar() {
  if (!user || !nuvemOk) return;
  if (!navigator.onLine) { setStatus("off"); return; }
  if (pushing) { pushAgain = true; return; }
  pushing = true;
  let ts = localTs();
  if (!ts) { ts = Date.now(); setLocalTs(ts); }
  try {
    await setDoc(ref(user.uid), { dadosJson: JSON.stringify(hooks.pegar()), atualizadoEm: ts, app: COLECAO });
    falhas = 0;
    setStatus(localTs() > ts ? "pend" : "ok");
  } catch (e) {
    falhas++;
    console.error("Nuvem: falha ao enviar", e);
    setStatus("err", e && e.code);
    clearTimeout(timer);
    timer = setTimeout(enviar, Math.min(60000, 5000 * 2 ** Math.min(falhas - 1, 4)));
  } finally {
    pushing = false;
    if (pushAgain) { pushAgain = false; enviar(); }
  }
}

async function puxar() {
  if (!user) return;
  if (!navigator.onLine) { setStatus("off"); return; }
  const u = user;
  try {
    const snap = await getDoc(ref(u.uid));
    if (u !== user) return;
    nuvemOk = true;
    const r = snap.exists() ? snap.data() : null;
    const rts = r ? (+r.atualizadoEm || 0) : 0, lts = localTs();
    if (r && typeof r.dadosJson === "string") {
      if (rts > lts) {
        if (!lts && hooks.temDados()) {
          try { localStorage.setItem(TS_KEY + "_copia_local", JSON.stringify({ guardadoEm: new Date().toISOString(), dados: hooks.pegar() })); } catch (e) {}
        }
        aplicar(r.dadosJson, rts);
      } else if (lts > rts) await enviar();
      else setStatus("ok");
    } else if (hooks.temDados()) await enviar();
    else setStatus("ok");
  } catch (e) {
    // falha de leitura NÃO é "nuvem vazia": não envia nada por cima
    nuvemOk = false;
    console.error("Nuvem: falha ao ler", e);
    setStatus(navigator.onLine ? "err" : "off", e && e.code);
    clearTimeout(timer);
    timer = setTimeout(puxar, 30000);
  }
}

function ouvir(uid) {
  if (pararDeOuvir) pararDeOuvir();
  pararDeOuvir = onSnapshot(ref(uid), (snap) => {
    if (!snap.exists() || snap.metadata.hasPendingWrites || pushing) return;
    const r = snap.data(), rts = +r.atualizadoEm || 0;
    if (typeof r.dadosJson === "string" && rts > localTs()) aplicar(r.dadosJson, rts);
  }, (e) => { console.error("Nuvem: falha ao ouvir", e); });
}

function alterou() {
  if (!user) return;
  setStatus(navigator.onLine ? "pend" : "off");
  clearTimeout(timer);
  timer = setTimeout(() => (nuvemOk ? enviar() : puxar()), 800);
}

window.addEventListener("online", () => { if (user && !pushing) puxar(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && user && !pushing) puxar(); });

onAuthStateChanged(auth, async (u) => {
  user = u; nuvemOk = false; falhas = 0; clearTimeout(timer);
  if (pararDeOuvir) { pararDeOuvir(); pararDeOuvir = null; }
  if (u) { setStatus("pend"); await puxar(); if (user === u) ouvir(u.uid); }
  else setStatus("local");
  render();
});

window.Nuvem = { alterou, sincronizar: () => puxar() };
// mesma interface dos outros apps: usada pela tela de entrada obrigatória (portao.js)
window.CloudSync = {
  onAuthStateChanged: (cb) => onAuthStateChanged(auth, cb),
  login: (email, senha) => signInWithEmailAndPassword(auth, email, senha),
  logout: () => signOut(auth)
};
window.dispatchEvent(new Event("cloudsync-pronto"));

// ------------------------------- quadro de login -------------------------------
const TXT = {
  local: "Salvo só neste aparelho.",
  pend: "Enviando alterações…",
  ok: "Sincronizado com a nuvem.",
  err: "Não consegui sincronizar. Tento de novo sozinho.",
  off: "Sem internet. Envio quando voltar."
};
function setStatus(s, codigo) {
  status = s; statusCodigo = s === "err" && codigo ? codigo : "";
  const el = document.querySelector("#nuvemBox .nv-status");
  if (el) el.innerHTML = statusHtml();
}
function statusHtml() {
  return `<i class="nv-dot ${status}"></i><span>${TXT[status] || ""}${statusCodigo ? ` (${statusCodigo})` : ""}</span>`;
}
const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function render() {
  const box = document.getElementById("nuvemBox");
  if (!box) return;
  box.innerHTML = user
    ? `<div class="nv-linha"><div class="nv-conta"><span class="material-symbols-outlined">account_circle</span><b>${esc(user.email)}</b></div>
        <button type="button" class="nv-sair" data-acao="sair"><span class="material-symbols-outlined">logout</span>Sair</button></div>
       <div class="nv-status">${statusHtml()}</div>`
    : `<div class="nv-status">${statusHtml()}</div>`;
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest("#nuvemBox [data-acao]"); if (!b) return;
  if (b.dataset.acao === "sair") await signOut(auth);
});

const css = document.createElement("style");
css.textContent = `
#nuvemBox{display:flex;flex-direction:column;gap:8px;}
#nuvemBox .nv-linha{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0;}
#nuvemBox .nv-conta{display:flex;align-items:center;gap:8px;font-size:15px;min-width:0;}
#nuvemBox .nv-conta b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}
#nuvemBox .nv-conta .material-symbols-outlined{color:var(--muted,#69727A);}
#nuvemBox .nv-sair{flex:none;height:34px;padding:0 12px;border-radius:10px;border:1px solid var(--line,#E1E4DF);background:transparent;color:var(--muted,#69727A);font:inherit;font-size:13px;font-weight:600;display:inline-flex;align-items:center;gap:5px;cursor:pointer;}
#nuvemBox .nv-sair .material-symbols-outlined{font-size:17px;}
#nuvemBox .nv-status{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--muted,#69727A);}
#nuvemBox .nv-dot{width:9px;height:9px;border-radius:50%;flex:none;background:var(--muted,#69727A);}
#nuvemBox .nv-dot.ok{background:var(--pos,#178A4E);}
#nuvemBox .nv-dot.pend,#nuvemBox .nv-dot.off{background:var(--warn,#B7791F);}
#nuvemBox .nv-dot.err{background:var(--neg,#C93A3A);}
`;
document.head.appendChild(css);
render();
