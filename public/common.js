export const $ = selector => document.querySelector(selector);
export async function api(path, {headers={},data}={}) {
  const options = {headers,cache:'no-store',signal:AbortSignal.timeout(25000)};
  if (data) {
    options.headers = {...headers,'Content-Type':'application/json'};
    options.method = 'POST';
    options.body = JSON.stringify(data);
  }
  let response,body;
  try {
    response = await fetch(path,options);
    body = await response.json();
  } catch {
    throw new Error('无法连接服务，请检查网络。');
  }
  if (!response.ok) throw Object.assign(new Error(body.error||'请求未完成。'),{status:response.status});
  return body;
}
export async function mode() {
  const badge=$('#mode-label');
  try {
    const health=await api('/api/health');
    if (!health.ok || health.mode!=='mock') throw new Error('服务模式无法确认。');
    badge.textContent='本地演示';
    badge.dataset.state='demo';
  } catch (error) {
    badge.textContent='连接失败';
    throw error;
  }
}
export async function copy(value,button,failed) {
  try {
    await navigator.clipboard.writeText(value);
    if (!button.dataset.title) button.dataset.title=button.textContent;
    button.textContent='已复制';
    setTimeout(()=>{button.textContent=button.dataset.title;},1600);
  } catch { failed(); }
}
