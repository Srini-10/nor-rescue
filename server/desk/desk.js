const el = id => document.getElementById(id);
const reasons = {
  CUSTOMER_NOT_REACHABLE:'Unreachable', ADDRESS_ISSUE:'Address issue', CUSTOMER_REFUSED:'Refused',
  FUTURE_DELIVERY_REQUESTED:'Reschedule', COD_NOT_READY:'COD not ready',
};
const languages = { en:'English', hi:'Hindi', ta:'Tamil', hinglish:'Hinglish' };
const statuses = { open:'Open', confirming:'Confirming', authorized:'Awaiting TMS',
  resolved:'Resolved', handoff:'Handoff', 'opted-out':'Opted out' };
const caseStatus = row => row.operator_owned && row.status==='handoff' ? 'Taken over' : statuses[row.status];
const actions = { address:'Address update', 'payment-mode':'Prepaid', reattempt:'Reattempt', rto:'Return to sender', 'opt-out':'Opt-out' };
const events = {
  opening:'Opened conversation', propose:'Requested change', reject:'Declined proposal',
  stop:'Requested opt-out', reminder:'Reminder prepared', takeover:'Operator took over',
  confirmed:'Confirmed TMS result', review:'Awaiting verification', invalid:'Validation failed',
  clarify:'Asked for details', unknown:'Reply received · text hidden', pending:'Write queued',
  in_flight:'Write claimed', succeeded:'Write verified', uncertain:'Outcome unverified',
  failed:'Write failed or cancelled', handoff:'Referred to operator',
};
const actors = {customer:'Customer',assistant:'Assistant',operator:'Operator',tms:'TMS'};
const clock = new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hour12:false});
for (const [id,label] of Object.entries(reasons)) el('reason').add(new Option(label,id));
let draft;
let token = '', selected, page = 0, generation = 0, busy = false;
let reviewedId, reviewText = '';
let turnId, turns = [];
const validSuffix = value => value === '' || /^[a-zA-Z0-9_-]{4}$/.test(value);
function incompleteSearch() {
  generation++;
  el('suffixHelp').hidden=false;
  el('sync').textContent='Search incomplete · Showing previous results';
  for (const id of ['takeover','reconcile','deliver','clarify','review','sendCustomer']) el(id).disabled=true;
}
function node(tag,text,style) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (style) element.className = style;
  return element;
}
function clearSession() {
  generation++;
  token='';
  selected=draft=undefined;
  turnId=undefined;
  turns=[];
  el('turns').replaceChildren();
  el('customerText').value='';
  el('simulator').hidden=true;
  reviewedId=undefined;
  reviewText='';
  el('reconcileResult').hidden=true;
  el('reconcileResult').textContent='';
  page=0;
  for (const id of ['queue','pilot','activity','inbox']) el(id).replaceChildren();
  for (const id of ['preview','context','shipment','sync','notice','page','total','waiting','resolved','uncertain','outcome']) el(id).textContent='';
  for (const id of ['token','suffix','status','reason']) el(id).value='';
  el('uncertainOnly').checked=false;
  for (const id of ['draft','deliver','workspace','logout','reconcile']) el(id).hidden=true;
  el('login').hidden=false;
  el('token').focus();
}
async function request(path,method='GET',body) {
  const version=generation;
  const headers={Authorization:'Bearer '+token};
  if (body !== undefined) headers['Content-Type']='application/json';
  const response = await fetch('/api/desk'+path,{method,headers,body:body===undefined ? undefined : JSON.stringify(body),cache:'no-store'});
  if (response.status === 401) {
    const message='Check your desk token and sign in again.';
    if (version===generation) {
      clearSession();
      el('notice').textContent=message;
    }
    throw new Error(message);
  }
  if (response.status === 409) throw new Error('This case has changed. Refreshing the queue.');
  if (!response.ok) throw new Error('Desk unavailable. Please try again.');
  return response.status === 204 ? null : response.json();
}
function display(row) {
  const button = node('button','','case');
  button.dataset.id=row.id;
  button.setAttribute('aria-pressed',String(row.id===selected));
  const id = node('span','•• '+row.suffix);
  id.append(node('small',languages[row.language]));
  const info = node('span',reasons[row.reason]);
  if (row.write_state) info.append(node('small','TMS · '+row.write_state.replace('_',' ')));
  const statusClass = row.operator_owned && row.status==='handoff' ? 'owned' : row.status;
  button.append(id,info,node('span',caseStatus(row),'pill '+statusClass),node('time',clock.format(new Date(row.updated_at))));
  button.onclick = () => { if (!busy) { draft=undefined; el('preview').textContent=''; el('draft').hidden=true; selected = row.id; refresh(); } };
  return button;
}
function eventRow(entry) {
  const item = node('li','');
  item.dataset.source = entry.source;
  const confirm = entry.source === 'customer' ? 'Confirmed proposal' : 'Requested confirmation';
  const description = entry.source === 'operator' && entry.kind !== 'takeover'
    ? 'Draft prepared · '+(entry.kind === 'review' ? 'Review pending' : 'Ask for details')
    : entry.kind === 'confirm' ? confirm : events[entry.kind];
  const action = entry.action ? ' · '+actions[entry.action] : '';
  item.append(node('small',actors[entry.source]+' · '+clock.format(new Date(entry.occurred_at))),node('span',description+action));
  return item;
}
function showPilot(p) {
  const ratio = (a,b) => b ? Math.round(100*a/b)+'% ('+a+'/'+b+')' : 'Unavailable';
  const time = value => value === null ? 'Unavailable' : value+' min';
  const measures = [
    ['Contact within 30 min',ratio(p.within30,p.cases)],
    ['Median first contact',time(p.contactMinutes)],
    ['Median resolution',time(p.resolutionMinutes)],
    ['Return to origin',ratio(p.returned,p.delivered+p.returned)],
    ['Reattempt success',ratio(p.successful,p.attempted)],
    ['Cost per rescue',p.rupeesPerRescue === null ? 'Unavailable' : '₹'+p.rupeesPerRescue.toFixed(2)],
  ];
  el('pilot').replaceChildren(...measures.map(([label,value])=>{
    const item=node('div',label);
    item.append(node('strong',value));
    return item;
  }));
  if (p.rupeesPerRescue > 10) el('pilot').append(node('p','Above ₹10 per rescue. Review case costs and the number delivered.'));
}
async function refresh() {
  if (!token || busy) return;
  if (!validSuffix(el('suffix').value)) {
    incompleteSearch();
    return;
  }
  el('suffixHelp').hidden=true;
  const version = ++generation;
  const filters = new URLSearchParams({page:String(page)});
  for (const key of ['status','reason']) if (el(key).value) filters.set(key,el(key).value);
  el('takeover').disabled = true;
  el('reconcile').disabled=true;
  el('deliver').disabled=true;
  el('sendCustomer').disabled=true;
  el('clarify').disabled=el('review').disabled=true;
  if (el('uncertainOnly').checked) filters.set('uncertain','true');
  if (el('suffix').value.length===4) filters.set('suffix',el('suffix').value);
  try {
    const {items,more,metrics,canOperate,pilot,canCheck,canSimulate} = await request('?'+filters);
    if (version !== generation) return;
    const row = items.find(r => r.id===selected) ?? items[0];
    const detail = row ? await request('/'+row.id) : null;
    if (version !== generation) return;
    if (selected !== row?.id || !row?.operator_owned || row.status !== 'handoff') el('preview').textContent = '';
    el('draft').hidden = !canOperate || !row?.mine || !row?.operator_owned || row.status !== 'handoff';
    if (draft?.id !== row?.id || el('draft').hidden) draft=undefined;
    el('deliver').hidden = !draft;
    el('deliver').disabled=el('clarify').disabled=el('review').disabled=false;
    showPilot(pilot);
    el('inbox').replaceChildren(...(detail?.inbox ?? []).map(message=>{
      const line=node('div','');
      line.append(node('small',actors[message.source]+' · '+clock.format(new Date(message.at))),node('p',message.text));
      return line;
    }));
    selected = row?.id;
    if (turnId !== selected) {
      turnId=selected;
      turns=[];
      el('customerText').value='';
    }
    el('simulator').hidden=!canSimulate || !row || row.status==='opted-out';
    el('turns').replaceChildren(...turns.map(turn=>{
      const line=node('p',turn.text);
      line.prepend(node('small',turn.source+' · '));
      return line;
    }));
    el('sendCustomer').disabled=false;
    if (reviewedId !== selected) { reviewedId=undefined; reviewText=''; }
    el('reconcileResult').textContent=reviewText;
    el('reconcileResult').hidden=!reviewText;
    el('login').hidden = true;
    el('workspace').hidden = el('logout').hidden = false;
    el('notice').textContent = '';
    for (const [key,value] of Object.entries(metrics)) el(key).textContent = value;
    const focused = document.activeElement?.dataset?.id;
    el('queue').replaceChildren(...items.map(display));
    if (focused) [...el('queue').children].find(item=>item.dataset.id===focused)?.focus({preventScroll:true});
    if (!row) el('queue').append(node('p','No matching cases.','empty'));
    el('page').textContent = 'Page '+(page+1);
    el('prev').disabled = !page;
    el('next').disabled = !more;
    el('sync').textContent = 'Updated '+clock.format(new Date())+' IST · Refreshes every 15s';
    el('shipment').textContent = row ? 'Shipment •• '+row.suffix : 'Choose a case';
    el('context').textContent = row ? reasons[row.reason]+' · '+languages[row.language]+' · '+caseStatus(row) : '';
    el('outcome').textContent = !row ? '' : detail.outcome==='delivered' ? 'Delivery confirmed' :
      detail.outcome==='returned' ? 'Returned to origin' : 'No delivery outcome recorded';
    el('reconcile').hidden= !canCheck || row?.write_state!=='uncertain';
    el('reconcile').disabled=false;
    el('takeover').textContent = row?.status==='opted-out' ? 'Opted out' : row?.operator_owned ? (row.mine ? 'Taken over' : 'Assigned to another operator') : canOperate ? 'Take over case' : 'Read only';
    el('takeover').disabled = !canOperate || !row || Boolean(row.operator_owned) || !['open','confirming','handoff'].includes(row.status);
    el('activity').replaceChildren(...(detail?.activity ?? []).map(eventRow));
  } catch (error) {
    if (version !== generation) return;
    if (!el('login').hidden) token = '';
    draft=undefined;
    el('preview').textContent='';
    el('draft').hidden=el('deliver').hidden=true;
    el('notice').textContent = error.message;
    el('sync').textContent = 'Refresh failed · Showing previous data';
  }
}
el('reconcile').onclick = async () => {
  if (busy || !selected || el('reconcile').hidden) return;
  busy=true;
  generation++;
  el('reconcile').disabled=true;
  const id=selected;
  let notice;
  try {
    const result=await request('/'+selected+'/reconcile','POST');
    notice='Checked '+result.checked+' uncertain writes. Verified outcomes for '+result.settled+'.';
    if (result.observations) {
      notice+=' Visible state matches '+result.observations.matching+
        ', differs for '+result.observations.different+' and is unavailable for '+
        result.observations.unavailable+'. Matching state alone cannot identify the write.';
    }
  } catch (error) { notice=error.message; }
  finally { reviewedId=id; reviewText=notice ?? ''; busy=false; await refresh(); }
};
el('takeover').onclick = async () => {
  if (el('takeover').disabled || busy || !selected || !confirm('Take over this case? Automated replies and reminders will stop.')) return;
  busy = true;
  generation++;
  el('takeover').disabled = true;
  let notice = '';
  try { await request('/'+selected+'/takeover','POST'); }
  catch (error) { notice = error.message; }
  finally { busy = false; await refresh(); }
  if (notice) el('notice').textContent = notice;
};
for (const kind of ['clarify','review']) el(kind).onclick = async () => {
  if (busy || !selected || el('draft').hidden) return;
  busy = true;
  generation++;
  const id = selected;
  let notice = '';
  try {
    const result = await request('/'+id+'/draft/'+kind,'POST');
    if (id === selected) {
      el('preview').textContent = result.text;
      draft = {id,kind};
    }
  } catch (error) { notice = error.message; }
  finally { busy = false; await refresh(); }
  if (notice) el('notice').textContent = notice;
};
el('deliver').onclick = async () => {
  if (busy || !draft || draft.id!==selected || el('draft').hidden) return;
  busy=true;
  generation++;
  let notice='';
  try {
    await request('/'+draft.id+'/inbox/'+draft.kind,'POST');
    el('preview').textContent='';
    draft=undefined;
  } catch (error) { notice=error.message; }
  finally { busy=false; await refresh(); }
  if (notice) el('notice').textContent=notice;
};
el('customerForm').onsubmit = async event => {
  event.preventDefault();
  const text=el('customerText').value.trim();
  if (busy || el('sendCustomer').disabled || !selected || el('simulator').hidden || !text || text.length>2000) return;
  const id=selected;
  busy=true;
  generation++;
  el('sendCustomer').disabled=true;
  let notice='';
  try {
    const result=await request('/'+id+'/simulate','POST',{text});
    if (turnId===id) {
      turns.push({source:'Customer',text},...result.messages.map(message=>({source:'Assistant',text:message.text})));
      turns=turns.slice(-20);
      el('customerText').value='';
    }
  } catch { notice='Reply could not be verified. Check the case activity before trying again.'; }
  finally { busy=false; await refresh(); }
  if (notice) el('notice').textContent=notice;
};
for (const key of ['status','reason','uncertainOnly','suffix']) el(key).onchange = () => { page=0; selected=null; refresh(); };
el('suffix').oninput = () => {
  el('suffixHelp').hidden=validSuffix(el('suffix').value);
  if (!el('suffixHelp').hidden) incompleteSearch();
};
el('prev').onclick = () => { page--; refresh(); };
el('next').onclick = () => { page++; refresh(); };
el('login').onsubmit = event => {
  event.preventDefault();
  token = el('token').value;
  el('token').value = '';
  refresh();
};
el('logout').onclick = () => { clearSession(); location.reload(); };
setInterval(() => { if (!document.hidden) refresh(); },15000);
