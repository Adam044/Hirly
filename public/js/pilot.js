'use strict';
const byId = id => document.getElementById(id);
const base = location.pathname.replace(/\/$/, '');
let timer, revision = 0;

function element(parent, tag, text, style) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (style) node.className = style;
  parent.append(node);
  return node;
}
function notify(message) {
  byId('notice').hidden = !message;
  byId('notice').textContent = message;
}
async function busy(button, fn) {
  button.disabled = true;
  notify('');
  try { await fn(); }
  catch (err) { notify(err.message); }
  finally { button.disabled = false; }
}
function action(parent, label, fn, style) {
  const button = element(parent,'button',label,style);
  button.type = 'button';
  button.onclick = () => busy(button,fn);
}
async function api(path, body) {
  const options = { cache:'no-store' };
  if (body) {
    options.method = 'POST';
    options.headers = { 'X-XSRF-TOKEN': document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]+)/)?.[1] || '' };
    if (body instanceof FormData) options.body = body;
    else {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
  }
  const res = await fetch(base + path,options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(Error(data.error || 'Request failed. Refresh and try again.'),{ status:res.status });
  return data;
}
async function importFiles(path, form) {
  notify('Checking documents…');
  const result = await api(path,form);
  notify(result.skipped.length ? 'Skipped files · ' + result.skipped.join(', ') : 'Files queued for analysis.');
  await historyList();
}
byId('create').onsubmit = event => {
  event.preventDefault();
  const form = event.target;
  busy(event.submitter,async () => {
    await importFiles('',new FormData(form));
    form.reset();
    byId('history').scrollIntoView({ behavior:'smooth' });
  });
};
function share(link, password) {
  const box = byId('credentials');
  box.replaceChildren();
  for (const [name,value] of [['Link',link],['Password',password]]) {
    element(box,'p',value);
    action(box,'Copy ' + name,async () => {
      await navigator.clipboard.writeText(value);
      box.querySelector('small').textContent = name + ' copied';
    });
  }
  element(box,'small','');
  byId('share').showModal();
}
byId('share').onclose = () => byId('credentials').replaceChildren();

async function historyList() {
  clearTimeout(timer);
  const version = ++revision;
  const batches = await api('/history');
  if (version !== revision) return;
  const history = byId('history');
  history.replaceChildren();
  if (!batches.length) element(history,'p','Your first batch will appear here.');
  for (const b of batches) {
    const card = element(history,'article',null,'card');
    const path = '/batch/' + b.id + '/';
    const link = location.origin + '/applicants.html?job_id=' + b.id + '&mode=direct';
    const expiry = new Date(b.access_expires_at);
    const active = b.provisioned && b.is_direct_access_enabled && expiry > new Date();
    element(card,'small',b.company);
    const row = element(card,'div',null,'row');
    element(row,'h3',b.title);
    if (active) {
      const open = element(row,'a','Open review ↗');
      open.href = link;
      open.target = '_blank';
      open.rel = 'noopener';
    }
    const sharing = !b.provisioned
      ? (b.failed === b.total ? 'No results to share. Retry failed CVs.' : 'Password available after analysis')
      : active ? 'Expires ' + expiry.toLocaleDateString() : 'Sharing off';
    element(card,'p',b.done + ' of ' + b.total + ' analyzed · ' + b.failed + ' failed · ' + (b.stopped ? b.stopped + ' stopped · ' : '') +
      sharing);
    if (b.delete_after) element(card,'p','Scheduled deletion · '+new Date(b.delete_after).toLocaleString(),'danger');
    const progress = element(card,'progress');
    progress.max = b.total;
    progress.value = b.done + b.failed + b.stopped;
    const controls = element(card,'div',null,'actions');
    async function update(name,body = {}) {
      const data = await api(path + name,body);
      if (data.password) share(link,data.password);
      if (name !== 'reveal') await historyList();
    }
    if (active) action(controls,'Share',() => update('reveal'),'primary');
    action(controls,'Add CVs',() => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.zip,.docx,.pdf';
      input.multiple = true;
      input.onchange = async () => {
        const form = new FormData();
        for (const file of input.files) form.append('files',file);
        try { await importFiles(path + 'add',form); } catch (err) { notify(err.message); }
      };
      input.click();
    });
    if (b.failed || b.stopped) action(controls,b.stopped ? 'Retry unfinished' : 'Retry failed',() => update('retry'));
    if (b.provisioned) action(controls,'Set expiry',() => {
      const days = prompt('Enable sharing for how many days from today? (1–365)', '30');
      if (days) return update('extend',{ days });
    });
    if (b.provisioned) action(controls,'New password',() => confirm('End existing access and enable a new password for 30 days?') && update('rotate'));
    if (active) action(controls,'Disable',() => confirm('End company access now?') && update('disable'));
    if (b.delete_after) {
      action(controls,'Cancel deletion',()=>update('retention',{days:null}));
    } else {
      action(controls,'Schedule deletion',()=>{
        const input = prompt('Delete this batch in how many days from today? Enter 1–365 or cancel to keep it.');
        if (input === null) return;
        const days = Number(input);
        if (!Number.isInteger(days) || days<1 || days>365) return notify('Choose 1–365 days.');
        if (confirm('Permanently delete all CVs and results for '+b.company+' — '+b.title+' in '+days+' days? This also applies to files added later.'))
          return update('retention',{days,confirmBatch:b.id});
      });
    }
    action(controls,'Delete',() => confirm('Permanently delete ' + b.title + ', its CVs and results?') && update('delete'),'danger');
  }
  if (batches.some(b => b.done + b.failed + b.stopped < b.total || (!b.provisioned && b.done > 0)))
    timer = setTimeout(() => historyList().catch(err => notify(err.message)),5000);
}

byId('admin').hidden = byId('back').hidden = false;
historyList().catch(err => notify(err.message));
