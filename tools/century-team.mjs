import https from "node:https";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { pathToFileURL } from "node:url";

function board(op, payload) {
  return new Promise((resolve,reject) => {
    const child=execFile(process.env.CENTURY_BOARD_BIN || "century-board", [op],
      {windowsHide:true, timeout:15000, maxBuffer:8*1024*1024},(err,stdout,stderr)=>{
        if (err) return reject(new Error(stderr.trim() || "Century board unavailable."));
        try {resolve(JSON.parse(stdout));} catch {reject(new Error("Invalid board response."));}
      });
    child.stdin.on("error",()=>{});
    child.stdin.end(JSON.stringify(payload));
  });
}

export async function serve(host,port,cert,key,origin) {
  const ca=await readFile(cert,"utf8");
  let active=0;
  const server=https.createServer({cert:ca,key:await readFile(key),minVersion:"TLSv1.2",
    headersTimeout:8000,requestTimeout:12000,maxHeaderSize:4096},async(req,res)=>{
    const reply=(status,data)=>{
      res.writeHead(status,{"content-type":"application/json","cache-control":"no-store"});
      res.end(JSON.stringify(data));
    };
    if (req.method!=="POST" || req.url!=="/v1/card") return reply(404,{error:"Unknown endpoint."});
    const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || "")?.[1];
    if (!token) return reply(403,{error:"Invitation unavailable."});
    if (active>=12) return reply(503,{error:"Busy."});
    active++;
    try {
      let size=0;
      const chunks=[];
      for await (const chunk of req) {
        size+=chunk.length;
        if(size>1024*1024) return reply(413,{error:"Page too large."});
        chunks.push(chunk);
      }
      const action=JSON.parse(Buffer.concat(chunks));
      reply(200,await board("team-call",{...action,token}));
    } catch(error) {
      const denied=error.message==="Group invitation unavailable.";
      reply(denied?403:400,{error:denied?"Invitation unavailable.":"Invalid group request."});
    } finally {active--;}
  });
  server.maxConnections=64;
  server.setTimeout(20000,s=>s.destroy());
  server.listen(Number(port),host);
  await once(server,"listening");
  try {
    const url=new URL(origin || "https://"+(host.includes(":")?"["+host+"]":host)+":"+server.address().port);
    if(url.protocol!=="https:" || url.username || url.password || ["0.0.0.0","[::]"].includes(url.hostname)) {
      throw new Error("Specify an HTTPS origin reachable from the other computer.");
    }
    await board("team-config",{url:url.origin,ca});
  } catch(error) { server.close(); throw error; }
  return server;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [op,...args]=process.argv.slice(2);
  if(op!=="serve" || ![4,5].includes(args.length)) {
    console.error("Usage: node tools/century-team.mjs serve HOST PORT CERT.pem KEY.pem [HTTPS_ORIGIN]");
    process.exitCode=2;
  } else {
    try {const s=await serve(...args); console.log("Century team gateway listening on port "+s.address().port);}
    catch(error){console.error(error.message);process.exitCode=1;}
  }
}
