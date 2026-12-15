import {api} from './api.js';
// Miniapp 2.0: área do gestor (sellout, pergunta), acompanhamento ao vivo e Meus pedidos completo.
const $ = id => document.getElementById(id), tg = window.Telegram?.WebApp;
const show = view => window.showView(view);
const KIND = {ajuste_preco:'Ajuste de preço', split_pedido:'Split', venda_margem:'Venda pela margem', sellout:'Sellout Daikin', pergunta:'Pergunta da base'};
const STATUS = {pending:'Na fila', running:'Em execução', succeeded:'Concluído', review:'Conferência necessária', cancelled:'Encerrado/expirado'};
let trackToken = 0, listTimer = null;

function el(tag, text, cls) {const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n;}
function err(text) {$('error').textContent = text; $('error').hidden = false; $('error').focus();}
const br = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '';
const hhmm = iso => iso ? new Date(iso).toLocaleString('pt-BR', {day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'}) : '';
function title(j) {
  const p = j.payload || {};
  if (j.kind === 'sellout') return KIND.sellout + ' · ' + br(p.inicio) + ' a ' + br(p.fim);
  if (j.kind === 'pergunta') return KIND.pergunta + (p.texto ? ' · “' + (p.texto.length > 60 ? p.texto.slice(0, 60) + '…' : p.texto) + '”' : '');
  return (KIND[j.kind] || 'Pedido') + (p.pedido ? ' · ' + p.pedido : '');
}
function elapsed(from, to) {
  const s = Math.max(0, Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 1000));
  return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s';
}

// ---------- perfil e status do PC ----------
async function loadMe() {
  try {
    const me = await api('me');
    $('who').textContent = me.seller ? 'Olá, ' + me.seller.split(' ')[0].toLowerCase().replace(/^./, c => c.toUpperCase()) : '';
    $('pc').textContent = me.online ? '● PC do trabalho ligado' : '● PC do trabalho desligado';
    $('pc').className = 'pc ' + (me.online ? 'on' : 'off');
    $('pc').hidden = false;
    $('gestor').hidden = !me.manager;
    setCovers(me.seller, me.covers || []);
  } catch {}
}

// ---------- acompanhamento ao vivo ----------
const STEPS = [['pending', 'Na fila'], ['running', 'Executando'], ['done', 'Resultado']];
async function track(id) {
  show('track');
  const token = ++trackToken, box = $('track-body');
  box.replaceChildren(el('p', 'Carregando…', 'helper'));
  let failures = 0, wait = 2000;
  while (token === trackToken && !$('track').hidden) {
    if (document.hidden) {await new Promise(r => setTimeout(r, 1000)); continue;}
    try {
      const {job} = await api('job_status', {job_id: id});
      failures = 0;
      if (job.next) {id = job.next; continue;}
      render(job);
      if (!['pending', 'running'].includes(job.status)) return;
    } catch (e) {
      if (e.terminal || ++failures >= 5) {box.replaceChildren(el('p', e.message, 'error')); return;}
    }
    await new Promise(r => setTimeout(r, wait));
    wait = Math.min(wait + 500, 5000);
  }
}
function render(job) {
  const box = $('track-body'), done = !['pending', 'running'].includes(job.status);
  const head = el('div', undefined, 'card');
  head.append(el('h2', title(job)));
  if (job.kind === 'pergunta') head.append(el('p', '“' + (job.payload?.texto || '') + '”', 'quote'));
  const steps = el('ol', undefined, 'steps');
  const at = job.status === 'pending' ? 0 : job.status === 'running' ? 1 : 2;
  STEPS.forEach(([, name], i) => {
    const li = el('li', name, i < at ? 'ok' : i === at ? (done ? (job.status === 'succeeded' ? 'ok' : 'bad') : 'now') : '');
    steps.append(li);
  });
  head.append(steps);
  let line;
  if (job.status === 'pending') line = job.online ? (job.ahead ? job.ahead + ' pedido(s) à frente. ' : 'Você é o próximo. ') + 'Aguardando há ' + elapsed(job.created_at) + '.' : 'O PC do trabalho está desligado. O pedido fica na fila e roda assim que ele ligar.';
  else if (job.status === 'running') line = 'Executando há ' + elapsed(job.started_at) + (job.kind === 'pergunta' ? '. Perguntas levam de 1 a 5 minutos.' : job.kind === 'sellout' ? '. O sellout leva cerca de 1 minuto.' : '.');
  else line = STATUS[job.status] + ' em ' + elapsed(job.created_at, job.finished_at) + '.';
  head.append(el('p', line, 'helper live'));
  box.replaceChildren(head);
  if (done) {
    const res = el('div', undefined, 'card');
    res.append(el('h2', job.status === 'succeeded' ? 'Resultado' : 'O que aconteceu'));
    res.append(el('div', job.result || (job.status === 'succeeded' ? 'Concluído.' : 'Sem detalhes.'), 'result'));
    if (job.has_file) {
      const b = el('button', 'Baixar arquivo', 'primary'); b.type = 'button';
      b.onclick = async () => {
        b.disabled = true;
        try {const {url} = await api('job_file', {job_id: job.id}); tg?.openLink ? tg.openLink(url) : window.open(url);}
        catch (e) {err(e.message);} finally {b.disabled = false;}
      };
      res.append(b, el('p', 'O arquivo também foi enviado na conversa do bot.', 'footnote'));
    }
    box.append(res);
    tg?.HapticFeedback?.notificationOccurred?.(job.status === 'succeeded' ? 'success' : 'error');
  }
}
window.addEventListener('track', e => track(e.detail));

// ---------- Meus pedidos ----------
async function list() {
  show('my-jobs');
  const box = $('jobs-list');
  box.textContent = 'Carregando…';
  clearTimeout(listTimer);
  const load = async () => {
    if ($('my-jobs').hidden) return;
    try {
      const {jobs} = await api('my_jobs');
      box.replaceChildren();
      if (!jobs.length) box.textContent = 'Você ainda não tem solicitações.';
      for (const j of jobs) {
        const item = el('button', undefined, 'job'); item.type = 'button';
        const top = el('span', undefined, 'job-top');
        top.append(el('b', title(j)), el('span', STATUS[j.status] || j.status, 'chip ' + j.status));
        item.append(top, el('small', hhmm(j.created_at) + (j.finished_at ? ' · ' + elapsed(j.created_at, j.finished_at) : '')));
        if (j.result && !['pending', 'running'].includes(j.status)) item.append(el('small', j.result.split('\n')[0].slice(0, 140), 'job-result'));
        item.onclick = () => track(j.id);
        box.append(item);
      }
      if (jobs.some(j => ['pending', 'running'].includes(j.status))) listTimer = setTimeout(load, 5000);
    } catch (e) {box.replaceChildren(el('p', e.message, 'error'));}
  };
  await load();
}
$('go-jobs').onclick = list;

// ---------- Sellout ----------
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function setPeriod(a, b) {$('so-ini').value = iso(a); $('so-fim').value = iso(b);}
let soRequest = crypto.randomUUID(), pgRequest = crypto.randomUUID();
$('go-sellout').onclick = () => {
  const t = new Date(); setPeriod(new Date(t.getFullYear(), t.getMonth(), 1), t);
  $('so-fim').max = $('so-ini').max = iso(t);
  show('sellout');
};
for (const b of document.querySelectorAll('[data-period]')) b.onclick = () => {
  const t = new Date(), k = b.dataset.period;
  for (const x of document.querySelectorAll('[data-period]')) x.classList.toggle('on', x === b);
  if (k === 'mes') setPeriod(new Date(t.getFullYear(), t.getMonth(), 1), t);
  if (k === 'anterior') setPeriod(new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0));
  if (k === '7') setPeriod(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 6), t);
  if (k === 'ano') setPeriod(new Date(t.getFullYear(), 0, 1), t);
};
$('so-ini').oninput = $('so-fim').oninput = () => {soRequest = crypto.randomUUID(); for (const x of document.querySelectorAll('[data-period]')) x.classList.remove('on');};
$('so-send').onclick = async () => {
  const inicio = $('so-ini').value, fim = $('so-fim').value;
  if (!inicio || !fim || inicio > fim) {err('Escolha a data inicial e a final.'); return;}
  $('so-send').disabled = true;
  try {const r = await api('sellout', {request_id: soRequest, inicio, fim}); soRequest = crypto.randomUUID(); track(r.job_id);}
  catch (e) {err(e.message);} finally {$('so-send').disabled = false;}
};

// ---------- Pergunta ----------
const EXAMPLES = ['Quantas condensadoras de Multi Split Daikin a 205 entregou este mês? Separe por vendedor.', 'Quem são os 10 maiores parceiros da 205 em 2026, com faturamento e margem?', 'Compare o faturamento das minhas lojas em novembro contra outubro.', 'Quais clientes compraram em 2025 e não compraram em 2026? Gere planilha.'];
$('go-pergunta').onclick = () => {
  const box = $('pg-examples'); box.replaceChildren();
  for (const x of EXAMPLES) {const b = el('button', x, 'example'); b.type = 'button'; b.onclick = () => {$('pg-text').value = x; $('pg-text').focus(); count();}; box.append(b);}
  show('pergunta');
};
const count = () => {$('pg-count').textContent = $('pg-text').value.length + '/3000'; pgRequest = crypto.randomUUID();};
$('pg-text').oninput = count;
$('pg-send').onclick = async () => {
  const texto = $('pg-text').value.trim();
  if (texto.length < 3) {err('Escreva a pergunta.'); return;}
  $('pg-send').disabled = true;
  try {const r = await api('pergunta', {request_id: pgRequest, texto}); pgRequest = crypto.randomUUID(); $('pg-text').value = ''; count(); track(r.job_id);}
  catch (e) {err(e.message);} finally {$('pg-send').disabled = false;}
};

// ---------- Cobertura de férias: "Pedido de" ----------
function setCovers(seller, covers) {
  for (const k of ['price', 'split']) {
    const sel = $('as-' + k);
    sel.replaceChildren(...(covers.length ? [new Option('Escolha de quem é o pedido…', '?')] : []), new Option('Meu (' + (seller || 'eu') + ')', ''));
    for (const c of covers) sel.append(new Option(c.titular + ' · cobertura até ' + br(c.fim), c.titular));
    $('as-' + k + '-row').hidden = !covers.length;
  }
}
window.titular = k => $('as-' + k)?.value || '';
$('as-split').onchange = () => $('split-order').dispatchEvent(new Event('input'));

// ---------- Gestor: coberturas ----------
let cvRequest = 0;
async function loadCovers() {
  const box = $('cv-list'), token = ++cvRequest;
  box.textContent = 'Carregando…';
  try {
    const r = await api('cover_admin', {op: 'list'});
    if (token !== cvRequest) return;
    for (const id of ['cv-tit', 'cv-sub']) {
      const sel = $(id), keep = sel.value;
      sel.replaceChildren(new Option('Escolha…', ''));
      for (const u of r.users) sel.append(new Option(u.seller, id === 'cv-tit' ? u.seller : u.id));
      sel.value = keep;
    }
    box.replaceChildren();
    if (!r.covers.length) box.textContent = 'Nenhuma cobertura ativa ou agendada.';
    for (const c of r.covers) {
      const row = el('div', undefined, 'cover'), info = el('span');
      info.append(el('b', c.substituto + ' cobre ' + c.titular), el('small', br(c.inicio) + ' a ' + br(c.fim) + (c.ativa ? ' · ativa agora' : ' · agendada')));
      const end = el('button', 'Encerrar', 'secondary'); end.type = 'button';
      end.onclick = async () => {
        const msg = 'Encerrar a cobertura de ' + c.substituto + ' para os pedidos de ' + c.titular + '?';
        if (!(tg?.showConfirm ? await new Promise(r => tg.showConfirm(msg, r)) : confirm(msg))) return;
        end.disabled = true;
        try {await api('cover_admin', {op: 'revoke', id: c.id}); loadCovers();} catch (e) {err(e.message); end.disabled = false;}
      };
      row.append(info, end); box.append(row);
    }
  } catch (e) {box.replaceChildren(el('p', e.message, 'error'));}
}
$('go-coberturas').onclick = () => {
  const t = new Date(); $('cv-ini').value = iso(t); $('cv-fim').value = iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 30));
  show('coberturas'); loadCovers();
};
$('cv-save').onclick = async () => {
  const titular = $('cv-tit').value, substituto = $('cv-sub').value, inicio = $('cv-ini').value, fim = $('cv-fim').value;
  if (!titular || !substituto || !inicio || !fim) {err('Escolha o titular, o substituto e as datas.'); return;}
  if ($('cv-sub').selectedOptions[0].text === titular) {err('O substituto precisa ser outro vendedor.'); return;}
  $('cv-save').disabled = true;
  try {await api('cover_admin', {op: 'save', titular, substituto, inicio, fim}); $('cv-tit').value = ''; $('cv-sub').value = ''; loadCovers();}
  catch (e) {err(e.message);} finally {$('cv-save').disabled = false;}
};

if (tg?.initData) loadMe();
