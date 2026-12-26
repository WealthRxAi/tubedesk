// Starts a hosted TubeDesk server with a mock Google and YouTube and signs in a test customer. Used by tests and by
// scripts that render the web app.
import { spawn } from 'node:child_process'; import http from 'node:http'; import crypto from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { startMock } from './mock-youtube.js';
const YT='https://www.googleapis.com/auth/youtube.force-ssl', YTA='https://www.googleapis.com/auth/yt-analytics.readonly';
// bob manages the same YouTube channel as alice (two Google accounts, one channel), for tests of who may connect it
const USERS={ alice:{sub:'g-alice',email:'alice@example.com',name:'Alice Baker',channel:'UCowner00000000000000001'}, bob:{sub:'g-bob',email:'bob@example.com',name:'Bob Carter',channel:'UCowner00000000000000001'}, carol:{sub:'g-carol',email:'carol@example.com',name:'Carol Stone',channel:'UCboo0000000000000000004'} };
/** Sign a test user in through the mock Google. Returns { cookie, location (where the app sent them), call }. */
export async function signIn(base, name, cookie='') {
  const take=r=>{for(const c of r.headers.getSetCookie()){const kv=c.split('; ')[0]; const n=kv.split('=')[0]; cookie=cookie.split('; ').filter(x=>x&&!x.startsWith(n+'=')).concat(c.includes('Max-Age=0')?[]:[kv]).join('; ');}};
  let r=await fetch(base+'/auth/google',{redirect:'manual',headers:{cookie}}); take(r); const state=new URL(r.headers.get('location')).searchParams.get('state');
  r=await fetch(base+`/oauth/callback?code=CODE_${name}&state=${state}`,{redirect:'manual',headers:{cookie}}); take(r);
  const call=async(p,{method='GET',body}={})=>{const res=await fetch(base+p,{method,headers:{cookie,origin:base,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}); const t=await res.text(); try{return JSON.parse(t)}catch{return t}};
  return {cookie,location:r.headers.get('location'),call};
}
export async function boot(port, extraEnv={}) {
  const m=await startMock(0);
  const g=await new Promise(r=>{ const s=http.createServer((req,res)=>{ const u=new URL(req.url,'http://x'); const json=(o,c=200)=>{res.writeHead(c,{'content-type':'application/json'});res.end(JSON.stringify(o));}; const who=(req.headers.authorization||'').replace('Bearer AT_','');
    const fwd=()=>{const p=http.request({host:'127.0.0.1',port:m.port,path:req.url,method:req.method,headers:req.headers},r2=>{res.writeHead(r2.statusCode,r2.headers);r2.pipe(res);});req.pipe(p);};
    if(u.pathname==='/youtube/v3/channels'&&u.searchParams.get('mine')){req.url=`/youtube/v3/channels?part=snippet&id=${USERS[who]?.channel}`;return fwd();}
    if(!['/token','/userinfo','/revoke'].includes(u.pathname)) return fwd();
    let b='';req.on('data',d=>b+=d);req.on('end',()=>{const f=Object.fromEntries(new URLSearchParams(b)); if(u.pathname==='/token'){ if(f.grant_type==='refresh_token') return json({access_token:'AT_'+f.refresh_token.replace('RT_',''),expires_in:3600}); const n=String(f.code||'').replace('CODE_',''); return json({access_token:'AT_'+n,refresh_token:'RT_'+n,expires_in:3600,scope:`openid ${YT} ${YTA}`}); }
      if(u.pathname==='/userinfo') return json({sub:USERS[who].sub,email:USERS[who].email,email_verified:true,name:USERS[who].name}); json({}); }); }); s.listen(0,'127.0.0.1',()=>r(s)); });
  const G=`http://127.0.0.1:${g.address().port}`; const base=`http://127.0.0.1:${port}`;
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'td-shape-'));
  const child=spawn(process.execPath,['src/cloud/main.js'],{cwd:new URL('..', import.meta.url).pathname,stdio:['ignore','inherit','inherit'],env:{...process.env,TUBEDESK_CLOUD:'1',TUBEDESK_CONNECTOR_YOUTUBE:'1',PORT:String(port),TUBEDESK_BIND:'127.0.0.1',TUBEDESK_DATA_DIR:dataDir,TUBEDESK_NO_SCHEDULER:'1',TUBEDESK_SECRET_KEY:crypto.randomBytes(32).toString('hex'),TUBEDESK_PUBLIC_URL:base,TUBEDESK_GOOGLE_CLIENT_ID:'c',TUBEDESK_GOOGLE_CLIENT_SECRET:'s',TUBEDESK_YT_API_KEY:'k',GOOGLE_TOKEN_URL:`${G}/token`,GOOGLE_AUTH_URL:`${G}/auth`,GOOGLE_USERINFO_URL:`${G}/userinfo`,GOOGLE_REVOKE_URL:`${G}/revoke`,YT_API_BASE:`${G}/youtube/v3`,YT_UPLOAD_BASE:`${G}/youtube/v3`+'/upload',YT_ANALYTICS_BASE:`${G}/v2/reports`,YT_SUGGEST_URL:`${G}/complete/search`,TUBEDESK_RETRY_BASE_MS:'5',...extraEnv}});
  for(let i=0;i<80;i++){try{if((await fetch(base+'/healthz')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  // sign in
  let cookie=''; const take=r=>{for(const c of r.headers.getSetCookie()){const kv=c.split('; ')[0]; const n=kv.split('=')[0]; cookie=cookie.split('; ').filter(x=>x&&!x.startsWith(n+'=')).concat(c.includes('Max-Age=0')?[]:[kv]).join('; ');}};
  let r=await fetch(base+'/auth/google',{redirect:'manual'}); take(r); const state=new URL(r.headers.get('location')).searchParams.get('state');
  r=await fetch(base+`/oauth/callback?code=CODE_alice&state=${state}`,{redirect:'manual',headers:{cookie}}); take(r);
  const call=async(p,{method='GET',body}={})=>{const res=await fetch(base+p,{method,headers:{cookie,origin:base,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}); const t=await res.text(); try{return JSON.parse(t)}catch{return t}};
  return {base,cookie,call,child,stop:()=>{child.kill();g.close();m.server.close();},dataDir};
}
