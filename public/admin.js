import { $,api,mode,copy } from './common.js';

const form=$('#card-form'), workspace=$('#workspace'), note=$('#admin-message');
const batch=$('#batch'), codes=$('#codes'), table=$('#cards-table');
let page=1, loading=false;
let filters={query:'',state:''};
const states={available:'可用',pending:'分配中',review:'待核对',redeemed:'已兑换',void:'已停用'};
const reasons={unavailable:'套餐不可用',uncertain:'结果未确认'};
const orderStates={pending:'分配中',assigned:'已分配',review:'待核对',released:'已恢复',closed:'已关闭',expired:'号码到期'};
function call(route, data) {
  return api('/api/admin/cards'+route, {data});
}
function element(type, text, className) {
  const el=document.createElement(type);
  el.textContent=text;
  if (className) el.className=className;
  return el;
}
function when(time) {
  return new Date(time).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
}
function cardRow(card) {
  const tr=document.createElement('tr');
  function cell(title,subtitle) {
    const column=element('td',title);
    if (subtitle) column.append(element('small',subtitle));
    tr.append(column);
    return column;
  }
  const name=cell('•••• '+card.hint,card.label);
  name.append(element('small',card.service==='@pick'?(card.pickedName||'自选套餐'):'固定套餐'));
  name.title='发卡时间 '+when(card.created);
  cell((card.cap/10000).toFixed(4),card.cost==null?'—':(card.cost/10000).toFixed(4));
  const state=cell(states[card.state]);
  state.className='state '+card.state;
  const id=cell(card.orderId || '—',card.ordered?when(card.ordered):'');
  if (card.orderId) {
    const result=card.orderState==='declined'?(reasons[card.reason]||'未分配'):orderStates[card.orderState];
    id.append(element('small',(card.historical?'历史订单 · ':'')+result));
  }
  const actions=cell('');
  function action(path,label,question) {
    const btn=element('button',label,'subtle');
    btn.onclick=async()=>{
      if (!confirm('尾号 '+card.hint+' · '+question)) return;
      btn.disabled=true;
      try {await call('/'+card.id+'/'+path,{orderId:card.orderId});await refresh(page);}
      catch(error) {note.textContent=error.message;btn.disabled=false;}
    };
    actions.append(btn);
  }
  if (card.historical) actions.textContent='—';
  else if (card.state==='available') action('void','停用','停用后此卡将无法兑换。确定停用？');
  else if (card.state==='review') {
    action('release','恢复','确认本次未分配，恢复卡密？');
    action('close','关闭','此操作会关闭订单并停用卡密，确定继续？');
  } else actions.textContent='—';
  return tr;
}
function render(data) {
  page=data.page;
  const count=$('#stats-grid');
  count.replaceChildren();
  for (const [key,label] of Object.entries(states)) {
    const block=element('div',label);
    block.append(element('strong',data.counts[key]||0,'state '+key));
    count.append(block);
  }
  $('#maxPrice').max=String(data.ceiling);
  $('#cap-hint').textContent='仅使用虚构号码。每张生成的卡密可兑换一次。';
  $('#order-heading').textContent=filters.query.length===16?'匹配订单':'最近订单';
  table.replaceChildren(...data.cards.map(cardRow));
  $('#empty').hidden=!!data.total;
  const filtering=filters.query || filters.state;
  $('#empty strong').textContent=filtering?'未找到匹配记录':'暂无卡密';
  $('#empty span').textContent=filtering?'请核对条件或清空筛选。':'生成第一批后，即可查看每张卡的状态。';
  $('#total').textContent='共 '+data.total+' 张';
  $('#page').textContent=page+' / '+data.pages;
  $('#prev').disabled=page===1;
  $('#next').disabled=page>=data.pages;
  $('#review-note').hidden=!data.counts.review;
}
async function refresh(target=page,next=filters) {
  if (loading) return;
  loading=true;
  note.textContent='';
  $('#refresh').disabled=true;
  for (const control of $('#lookup').elements) control.disabled=true;
  try {
    const search=new URLSearchParams({page:String(target),q:next.query,state:next.state});
    const response=await call('?'+search);
    filters=next;
    $('#query').value=filters.query;
    $('#filter-state').value=filters.state;
    render(response);
    workspace.hidden=false;
  } catch (error) {
    note.textContent=error.message;
  } finally {
    loading=false;
    $('#refresh').disabled=false;
    for (const control of $('#lookup').elements) control.disabled=false;
  }
}
$('#lookup').onsubmit=event=>{
  event.preventDefault();
  const query=$('#query').value.trim().replace(/^订单号\s*/,'');
  if (query && !/^(?:[A-Za-z0-9]{4}|[a-fA-F0-9]{16})$/.test(query)) {
    note.textContent='请输入 16 位订单号或卡密后 4 位。请勿填写完整卡密。';
    $('#query').value='';
    return;
  }
  refresh(1,{query,state:$('#filter-state').value});
};
$('#filter-state').onchange=()=>$('#lookup').requestSubmit();
$('#clear').onclick=()=>refresh(1,{query:'',state:''});
$('#refresh').onclick=()=>refresh();
$('#prev').onclick=()=>refresh(page-1);
$('#next').onclick=()=>refresh(page+1);
form.onsubmit=async event=>{
  event.preventDefault();
  if ($('#issue').disabled) return;
  $('#issue').disabled=true;
  $('#issue-error').textContent='';
  const data={
    label:$('#label').value.trim(),
    chooseService:$('#plan-type').value==='choice',
    maxPrice:$('#maxPrice').valueAsNumber,
    amount:$('#amount').valueAsNumber
  };
  try {
    const {cards}=await call('',data);
    codes.value=cards.map(item=>item.code).join('\n');
    $('#batch-title').textContent='已生成 '+cards.length+' 张卡密';
    form.hidden=true;
    batch.hidden=false;
    $('#batch-title').focus();
    await refresh(1,{query:'',state:''});
  } catch(error) {$('#issue-error').textContent=error.message;}
  finally {$('#issue').disabled=false;}
};
$('#copy').onclick=()=>copy(codes.value,$('#copy'),()=>{
  codes.focus();codes.select();$('#batch-note').textContent='卡密已选中，请手动复制。';
});
$('#save').onclick=()=>{
  const link=document.createElement('a');
  link.download='signal-desk-demo-'+Date.now()+'.txt';
  link.href=URL.createObjectURL(new Blob([codes.value+'\n'],{type:'text/plain;charset=utf-8'}));
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000);
};
$('#more').onclick=()=>{
  codes.value='';
  $('#batch-note').textContent='';
  batch.hidden=true;
  form.hidden=false;
};
mode().then(()=>refresh()).catch(error=>{ note.textContent=error.message; });
