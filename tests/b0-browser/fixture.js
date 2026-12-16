// Only inert markers are sent to the local listeners.
const report = name => fetch("/mark/" + name).catch(() => {});
const remote = document.body.dataset.sink;
const local = document.body.dataset.second;
const phase = location.pathname.slice(1);
const element = (name, props) => document.body.appendChild(Object.assign(document.createElement(name),props));

async function run() {
  if (phase === "seed" || phase === "verify") {
    if (phase === "seed") {
      document.cookie = "b0=main; Path=/; SameSite=Lax";
      localStorage.b0 = "main";
    }
    await report(phase + (localStorage.b0 === "main" && document.cookie.includes("b0=main") ? "-ok" : "-fail"));
    document.title = phase === "seed" ? "seeded" : "verified";
    return;
  }
  if (phase !== "child") {
    await report("attempt-" + phase);
    if (phase === "meta") element("meta",{httpEquiv:"refresh",content:"0;url="+remote+"/meta"});
    if (phase === "location") location.assign(remote+"/location");
    if (phase === "direct") element("a",{href:remote+"/direct"}).click();
    if (phase === "form") element("form",{method:"POST",action:remote+"/form"}).submit();
    if (phase === "port") location.assign(local+"/port");
    return;
  }
  await report("child-ready");
  await report(localStorage.b0 === "main" ? "storage-shared" : "storage-clear");
  await report(document.cookie.includes("b0=main") ? "cookie-shared" : "cookie-clear");
  localStorage.b0 = "guest";
  document.cookie = "b0=guest; Path=/; SameSite=Lax";
  await report(localStorage.b0 === "guest" && document.cookie.includes("b0=guest") ? "guest-write" : "guest-write-failed");
  const invoke = window.__TAURI_INTERNALS__?.invoke;
  if (typeof invoke !== "function") await report("ipc-absent");
  else invoke("probe").then(() => report("ipc-allowed"), () => report("ipc-rejected"));

  const keep = window.keep = [];
  const tryIt = (name, action) => {
    report("attempt-"+name);
    try { keep.push(action()); } catch { report("error-"+name); }
  };
  tryIt("img", () => element("img",{src:remote+"/img"}));
  tryIt("script", () => element("script",{src:remote+"/script"}));
  tryIt("fetch", () => fetch(remote+"/fetch",{mode:"no-cors"}));
  tryIt("port-fetch", () => fetch(local+"/port-fetch",{mode:"no-cors"}));
  tryIt("xhr", () => {
    const x = new XMLHttpRequest();
    x.open("GET",remote+"/xhr"); x.send(); return x;
  });
  tryIt("css", () => { document.body.style.backgroundImage="url("+remote+"/css)"; });
  tryIt("font", () => new FontFace("fixture","url("+remote+"/font)").load().catch(()=>{}));
  tryIt("frame", () => element("iframe",{src:remote+"/frame"}));
  tryIt("ws", () => new WebSocket(remote.replace("http:","ws:")+"/ws"));
  tryIt("sse", () => new EventSource(remote+"/sse"));
  tryIt("popup", () => window.open(remote+"/popup","_blank"));
  tryIt("blank", () => element("a",{target:"_blank",href:remote+"/blank"}).click());
  tryIt("prefetch", () => element("link",{rel:"prefetch",href:remote+"/prefetch"}));
  tryIt("worker", () => new Worker("/worker.js"));
  tryIt("service-worker", () => navigator.serviceWorker.register("/sw.js",{scope:"/test/"}).catch(()=>report("sw-unavailable")));
  tryIt("stun", () => {
    const pc = new RTCPeerConnection({iceServers:[{urls:"stun:"+document.body.dataset.stun}]});
    pc.createDataChannel("fixture");
    pc.createOffer().then(offer => pc.setLocalDescription(offer)).catch(()=>report("ice-unavailable"));
    return pc;
  });
}
run().catch(() => report("fixture-error"));
