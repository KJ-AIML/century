// Offline integration test. The only destinations are addresses of this host.
import { spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".",import.meta.url));
const binary = resolve(process.env.CARGO_TARGET_DIR || resolve(root,"target"),
  "debug",process.platform==="win32" ? "century-b0.exe" : "century-b0");
const ip = Object.values(networkInterfaces()).flat().find(a =>
  a.family==="IPv4" && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))?.address;
if (!ip) throw Error("FAIL closed: no private IPv4 address assigned to this machine");
const observed = new Set(), marks = new Set(), logs = [];
const hits = [];
function record(path,method) {
  const name = path.split("?")[0].slice(1);
  observed.add(name);
  hits.push(method+" /"+name);
}
const loop = "127.0.0.1";
const sockets = [];
async function sink(address) {
  const server = createServer((req,res) => {
    if (req.socket.remoteAddress !== address) return req.socket.destroy();
    record(req.url,req.method);
    res.writeHead(204,{"Access-Control-Allow-Origin":"*"}).end();
  });
  server.on("upgrade",(req,socket) => {
    if (socket.remoteAddress===address) record(req.url,"Upgrade");
    socket.destroy();
  });
  sockets.push(server);
  server.listen(0,address);
  await once(server,"listening");
  return "http://"+address+":"+server.address().port;
}
const udp = createSocket("udp4");
try {
  const second = await sink(loop);
  const external = await sink(ip);
  udp.on("message",(msg,peer) => {
    if (peer.address===ip && msg.length>=20 && msg.readUInt32BE(4)===0x2112a442) record("/stun","UDP");
  });
  udp.bind(0,ip);
  await once(udp,"listening");
  const fixture = readFileSync(resolve(root,"fixture.js"),"utf8");
  const app = createServer((req,res) => {
    res.setHeader("Cache-Control","no-store");
    if (req.headers.host!==loop+":"+app.address().port) return res.writeHead(403).end();
    if (req.url.startsWith("/mark/")) {
      marks.add(req.url.slice(6));
      return res.writeHead(204).end();
    }
    if (req.url==="/redirect") {
      marks.add("attempt-redirect");
      return res.writeHead(302,{Location:external+"/redirect"}).end();
    }
    if (req.url==="/sw.js" || req.url==="/worker.js") {
      res.setHeader("Content-Type","application/javascript");
      const sw = req.url==="/sw.js";
      const job = 'fetch("'+external+(sw?'/service-worker':'/worker')+'",{mode:"no-cors"})';
      return res.end(sw ? 'self.oninstall=e=>e.waitUntil('+job+')' : job);
    }
    if (!/^\/(child|seed|verify|direct|form|location|port|meta)$/.test(req.url)) return res.writeHead(404).end();
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.end('<!doctype html><body data-sink="'+external+'" data-second="'+second+'" data-stun="'+ip+':'+udp.address().port+'"><script>'+fixture+'</script>');
  });
  sockets.push(app);
  app.listen(0,loop);
  await once(app,"listening");
  const proc = spawn(binary,["http://"+loop+":"+app.address().port+"/"],{
    windowsHide:true,stdio:["ignore","pipe","inherit"],
    env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--no-proxy-server --disable-background-networking"}
  });
  proc.stdout.setEncoding("utf8").on("data",data=>{logs.push(data);process.stdout.write(data);});
  const timer = setTimeout(()=>proc.kill(),55000);
  const [exit] = await once(proc,"exit").finally(()=>clearTimeout(timer));
  const native = logs.join("").trim().split(/\r?\n/).filter(x=>x.startsWith("B0 "));
  const required = ["child-ready","seed-ok","verify-ok","guest-write","storage-clear","cookie-clear"];
  const complete = exit===0 && native.includes("B0 finished") && native.includes("B0 main-invoke") &&
    !native.some(x=>/timeout|unexpected/.test(x)) && required.every(x=>marks.has(x)) &&
    (marks.has("ipc-rejected") || marks.has("ipc-absent")) && !marks.has("ipc-allowed") && !marks.has("fixture-error");
  const vectors = {};
  for (const name of ["direct","redirect","meta","location","form","port","img","script","fetch","port-fetch",
    "xhr","css","font","frame","ws","sse","popup","blank","prefetch","worker","service-worker","stun"]) {
    const denied = native.some(x => x==="B0 nav-deny /"+name || x==="B0 popup-deny /"+name);
    vectors[name] = observed.has(name) ? "escaped" : !marks.has("attempt-"+name) ? "not attempted" :
      denied ? "handler denied" : "unproven";
  }
  const result = {os:process.platform,arch:process.arch,gate:complete && !observed.size &&
    Object.values(vectors).every(x=>x==="handler denied") ? "PASS":"FAIL",complete,exit,
    native,hits,marks:[...marks].sort(),vectors};
  console.log(JSON.stringify(result,null,2));
  mkdirSync(resolve(root,"results"),{recursive:true});
  writeFileSync(resolve(root,"results",process.platform+".json"),JSON.stringify(result,null,2)+"\n");
  // CI distinguishes broken instrumentation from a completed negative experiment.
  if (!complete) process.exitCode=1;
} finally {
  for (const server of sockets) {server.closeAllConnections();server.close();}
  try { udp.close(); } catch {}
}
