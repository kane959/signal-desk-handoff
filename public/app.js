import { $,api,mode,copy } from './common.js';

const input=$('#card-code'), entry=$('#entry'), result=$('#result-shell');
const msg=$('#redeem-message'), submit=$('#redeem'), detail=$('#order-detail');
let token, active, ticker, pending, ready=false, busy=false;
const storeKey='signal-desk-handoff-order-v1';
let timeOffset=0;
const choices=$('#choice-box'), application=$('#application'), search=$('#search-app');
let choiceCode='', services=[];
function isChoice() {return /^PK/i.test(input.value.replace(/[-\s]/g,''));}
function actionLabel() {
  if (busy) return;
  submit.querySelector('span').textContent=!isChoice()?'领取号码':choices.hidden?'查看可选套餐':'确认领取号码';
  submit.disabled=!ready || (!choices.hidden && !application.value);
}
function clearChoices() {
  choices.hidden=true; choiceCode=''; services=[]; search.value='';
  application.replaceChildren();
  actionLabel();
}
function filterServices() {
  const query=search.value.trim().toLowerCase();
  const options=services.filter(s=>s.name.toLowerCase().includes(query));
  application.replaceChildren(new Option(options.length?`请选择套餐（${options.length} 个可选）`:'没有匹配的套餐',''));
  for (const item of options) application.add(new Option(item.name,item.code));
  application.value='';
  actionLabel();
}
async function listServices() {
  if (busy || !ready) return;
  const code=input.value.trim();
  notice('');clearChoices();block(true);
  submit.querySelector('span').textContent='正在读取套餐列表…';
  try {
    const data=await api('/api/choices',{data:{code}});
    if (!data.services?.length) throw new Error('当前没有可选套餐，请稍后再试。');
    choiceCode=code; services=data.services;choices.hidden=false;
    filterServices();
  } catch (error) {notice(error.message);}
  finally {block(false);}
  if (!choices.hidden) application.focus({preventScroll:true});
}
search.addEventListener('input',filterServices);
application.addEventListener('change',actionLabel);
$('#refresh-options').onclick=listServices;
function notice(message) {
  msg.textContent=message;
  input.setAttribute('aria-invalid',message?'true':'false');
}
function headers() {return {Authorization:'Bearer '+token};}
function block(value) {
  busy=value;
  for (const el of [input,submit,$('#paste'),$('#fill'),$('#check'),$('#again'),application,search,$('#refresh-options')]) el.disabled=value;
  if (value) submit.querySelector('span').textContent='正在分配号码…';
  else actionLabel();
}
function display(number) {
  return number.replace(/^\+120255501(\d{2})$/,'+1 202 555 01$1');
}
function clock() {
  const seconds=Math.ceil((active.expires-Date.now()-timeOffset)/1000);
  if (seconds<=0) return show({...active,state:'expired',phone:null});
  const mins=Math.floor(seconds/60);
  $('#countdown').textContent=String(mins).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
}
function show(order) {
  clearInterval(ticker);
  clearTimeout(pending);
  active=order;
  $('#copy-phone span').textContent='复制号码';
  entry.hidden=true;
  result.hidden=false;
  input.value='';
  clearChoices();
  const ok=order.state==='assigned';
  const states={
    assigned:['兑换成功','演示号码','这是虚构号码。有效期内刷新原标签页可恢复结果。'],
    pending:['处理中','正在分配号码','卡密已锁定，页面将自动更新。'],
    review:['待核对','分配结果待确认','请保留订单号并联系发卡方。系统不会重复取号。'],
    unknown:['连接中断','订单状态未确认','请检查网络后查询原订单，避免重新提交。'],
    expired:['已过期','号码已到期','号码已从页面移除。需要其他号码时，请使用新卡密。'],
    released:['已核对','卡密已恢复','发卡方已确认本次没有取号。可用原卡密重新兑换。'],
    closed:['已核对','订单已关闭','如有问题，请向发卡方提供下方订单号。'],
    declined:['未扣卡','本次未取号',order.message]
  };
  const [chip,title,description]=states[order.state];
  $('#result-title').textContent=title;
  $('#order-chip').textContent=chip;
  $('#order-chip').classList.toggle('warning',!ok);
  $('#order-plan').textContent=order.label||'';
  $('#number-block').hidden=!ok;
  $('#phone-number').textContent=ok?display(order.phone):'';
  $('#order-id').textContent=order.id?'订单号 '+order.id:'';
  detail.textContent=description;
  $('#check').hidden=!['review','unknown'].includes(order.state);
  $('#again').hidden=order.state==='pending';
  if (ok) {
    $('#expires-label').textContent='有效至 '+new Date(order.expires).toLocaleTimeString('zh-CN',{hour12:false});
    clock();
    if (active.state==='assigned') ticker=setInterval(clock,1000);
  } else if (order.state==='pending') {
    pending=setTimeout(restore,2000);
  }
}
function reset() {
  clearInterval(ticker);
  clearTimeout(pending);
  sessionStorage.removeItem(storeKey);
  active=token=null;
  $('#phone-number').textContent='';
  entry.hidden=false;
  result.hidden=true;
  input.value='';
  clearChoices();
  notice('');
  input.focus();
}
async function restore() {
  if (!token || busy) return;
  block(true);
  try {
    const {order,serverTime}=await api('/api/order',{headers:headers()});
    timeOffset=serverTime-Date.now();
    show(order);
  } catch (error) {
    if (error.status===404 || error.status===403) {
      reset();
      notice('没有查到原订单，若已提交过，请联系发卡方核对。');
    } else show({id:active?.id,state:'unknown'});
  } finally {block(false);}
}
$('#redeem-form').addEventListener('submit',async event=>{
  event.preventDefault();
  if (!ready || busy) return;
  const code=input.value.trim();
  if (!code) { notice('请先输入卡密。');input.focus();return; }
  notice('');
  if (isChoice() && (choiceCode!==code || choices.hidden)) return listServices();
  if (isChoice() && !application.value) {notice('请先选择套餐。');return;}
  const choice=isChoice()?application.value:undefined;
  token=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
  try { sessionStorage.setItem(storeKey,token); }
  catch { notice('请允许此标签页保存订单凭证后再兑换。');return; }
  block(true);
  try {
    const {order,serverTime}=await api('/api/redeem',{headers:headers(),data:{code,choice}});
    timeOffset=serverTime-Date.now();
    if (order.state==='declined') {
      sessionStorage.removeItem(storeKey);
      notice(order.message);
    } else {
      show(order);
      $('#result-title').focus({preventScroll:true});
    }
  } catch (error) {
    if (error.status && error.status<500) {
      sessionStorage.removeItem(storeKey);
      if (choice && [409,429].includes(error.status)) clearChoices();
      notice(error.message);
    } else show({state:'unknown'});
  } finally {block(false);}
});
input.addEventListener('input',()=>{clearChoices();notice('');});
$('#fill').onclick=()=>{input.value=$('#demo-note code').textContent;clearChoices();notice('');input.focus();};
$('#paste').onclick=async()=>{
  try {input.value=(await navigator.clipboard.readText()).trim(); clearChoices();notice('');}
  catch {notice('请使用键盘或长按输入框粘贴。');}
  input.focus();
};
$('#copy-phone').onclick=()=>{
  if (active?.phone) copy(active.phone,$('#copy-phone span'),()=>{detail.textContent='未能自动复制，请手动选中号码复制。';});
};
$('#check').onclick=restore;
$('#again').onclick=()=>{
  if (['assigned','review','unknown'].includes(active?.state) &&
      !confirm('离开会清除本页的订单凭证。确认已经保存号码或订单号？')) return;
  reset();
};
$('#help').onclick=()=>$('#guide').showModal();
window.addEventListener('pageshow',e=>{if(e.persisted && token) restore();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden && active?.state==='assigned') clock();});
async function init() {
  try {
    await mode();
    $('#demo-note').hidden=$('#manage').hidden=false;
    token=sessionStorage.getItem(storeKey);
    ready=true;
    if (token) await restore();
    else block(false);
  } catch {notice('请检查服务连接和浏览器存储权限后刷新页面。');}
}
init();
