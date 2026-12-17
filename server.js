'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { createDesk, Problem } = require('./lib/desk');
const { previewProvider, previewCatalog } = require('./lib/provider');

const publicFiles = {
  '/': 'index.html', '/admin': 'admin.html', '/admin/': 'admin.html',
  '/styles.css':'styles.css', '/app.js':'app.js', '/admin.js':'admin.js',
  '/sim.svg':'sim.svg', '/mark.svg':'mark.svg', '/common.js':'common.js'
};
const types = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'};

function previewSecret(directory) {
  const file = path.join(directory,'preview.key');
  if (!fs.existsSync(file)) fs.writeFileSync(file,crypto.randomBytes(32),{mode:0o600,flag:'wx'});
  const key = fs.readFileSync(file);
  if (key.length !== 32) throw new Error('本地预览密钥损坏。');
  return key;
}
function json(res,status,value) {
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.writeHead(status); res.end(JSON.stringify(value));
}
async function bodyOf(req) {
  if (req.headers['content-type']?.split(';')[0].toLowerCase() !== 'application/json')
    throw new Problem(415,'请求格式错误。');
  const chunks=[]; let length=0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 4096) throw new Problem(413,'内容过长。');
    chunks.push(chunk);
  }
  try {
    const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body==='object' && !Array.isArray(body)) return body;
  } catch {}
  throw new Problem(400,'无法读取请求。');
}
function limiter() {
  const bins=new Map();
  return function take(id,limit,period=60000) {
    const time=Date.now();
    if (bins.size>1000) for (const [k,v] of bins) if (v.end<=time) bins.delete(k);
    let bin=bins.get(id);
    if (!bin || bin.end<=time) { bin={n:0,end:time+period}; bins.set(id,bin); }
    if (++bin.n>limit) throw new Problem(429,'操作频繁，请稍后再试。');
  };
}
function credential(req) {
  const auth=req.headers.authorization;
  return auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
}
function createApp(options={}) {
  if (options.mock !== undefined && options.mock !== true)
    throw new Error('公开交接包只支持本地模拟模式。');
  const directory=options.directory || path.join(__dirname,'data');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const desk=createDesk({
    filename:path.join(directory,'preview.sqlite'),
    ceiling:1000000, catalog:previewCatalog,
    secret:previewSecret(directory), allocate:previewProvider
  });
  const take=limiter();
  const cleanup=setInterval(()=>{try{desk.maintain();}catch{}},30000).unref();
  async function serve(req,res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; img-src 'self'; connect-src 'self'");
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    const host=req.headers.host;
    const port=req.socket.localPort;
    if (!['127.0.0.1:'+port,'localhost:'+port].includes(host) ||
        (req.headers.origin && req.headers.origin!=='http://'+host) ||
        (req.headers['sec-fetch-site']==='cross-site' && req.method!=='GET'))
      throw new Problem(403,'此来源不可用。');
    const url=new URL(req.url,'http://localhost');
    const route=url.pathname, method=req.method;
    if (method==='GET' && Object.hasOwn(publicFiles,route)) {
      const file=publicFiles[route];
      res.setHeader('Content-Type',types[path.extname(file)]);
      return res.end(await fs.promises.readFile(path.join(__dirname,'public',file)));
    }
    const ip=req.socket.remoteAddress;
    if (method==='GET' && route==='/api/health')
      return json(res,200,{ok:true,mode:'mock',demoCard:true});
    if (route==='/api/choices' && method==='POST') {
      take('choices:'+ip,30); take('all-choices',16,1000);
      const {code}=await bodyOf(req);
      return json(res,200,{services:await desk.choices(code)});
    }
    if (route==='/api/redeem' && method==='POST') {
      take('redeem:'+ip,24); take('all-redemptions',10,1000);
      const body=await bodyOf(req);
      return json(res,200,{order:await desk.redeem(body.code,credential(req),body.choice),serverTime:Date.now()});
    }
    if (route==='/api/order' && method==='GET') {
      take('read:'+ip,160);
      return json(res,200,{order:desk.read(credential(req)),serverTime:Date.now()});
    }
    if (route.startsWith('/api/admin/')) {
      take('admin:'+ip,100);
      if (route==='/api/admin/cards' && method==='GET') {
        const page=Number(url.searchParams.get('page')||1);
        const view=desk.inventory(Number.isSafeInteger(page)&&page>0?page:1,{
          query:url.searchParams.get('q')||'',state:url.searchParams.get('state')||''
        });
        return json(res,200,{...view,ceiling:100});
      }
      if (route==='/api/admin/cards' && method==='POST')
        return json(res,201,{cards:desk.issue(await bodyOf(req))});
      const m=route.match(/^\/api\/admin\/cards\/(\d+)\/(void|release|close)$/);
      if (m && method==='POST') {
        const {orderId}=await bodyOf(req);
        return json(res,200,desk.change(Number(m[1]),m[2],orderId));
      }
    }
    throw new Problem(404,'未找到请求的内容。');
  }
  const server=http.createServer((req,res)=>serve(req,res).catch(error=>{
    if (res.headersSent || res.destroyed) return;
    json(res,error instanceof Problem?error.status:500,
      {error:error instanceof Problem?error.message:'操作结果暂时无法确认。'});
  }));
  server.on('close',()=>{clearInterval(cleanup);desk.close();});
  return server;
}
if (require.main===module) {
  const port=Number(process.env.PORT||8787);
  if (!Number.isInteger(port)||port<1||port>65535) { console.error('端口无效。'); process.exitCode=1; }
  else {
    const server=createApp({directory:path.join(__dirname,'data')});
    server.on('error',error=>{
      console.error(error.code==='EADDRINUSE'?'端口已被占用，请更换 PORT。':'本地服务启动失败。');
      server.close();
      process.exitCode=1;
    });
    server.listen(port,'127.0.0.1',()=>{
      console.log('本地演示，管理页无登录保护。请勿向外网开放。');
      console.log('兑换页  http://127.0.0.1:'+port+'/');
      console.log('管理页  http://127.0.0.1:'+port+'/admin');
    });
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>server.close());
  }
}
module.exports={createApp};
