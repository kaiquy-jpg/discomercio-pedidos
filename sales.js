import {api} from './api.js';

// This module is activated only when the server grants the pilot capability.
// No CPF, address or customer inputs are stored in browser storage.
const $ = id => document.getElementById(id);
const root = $('sales');
let current = null, busy = false, request = null;
const stageNames = {received:'Solicitação recebida',queued:'Aguardando o computador',
  awaiting_customer:'Dados do cliente',awaiting_customer_confirmation:'Confirmar cadastro',
  awaiting_details:'Conferir dados da venda',awaiting_confirmation:'Confirmar orçamento',
  awaiting_store:'Conversão pela loja',order_created:'Pedido criado',adjusted:'Ajuste conferido',
  linked:'Margem vinculada',payment_pending:'Pedido ajustado · pagamento pendente',review:'Conferência necessária'};
const actionNames = {inspect:'Consultar novamente',create_customer:'Confirmar cadastro do cliente',
  create_quote:'Criar orçamento',create_preorder:'Confirmar orçamento e gerar pré-pedido',
  convert_order:'Autorizar conversão pela loja',adjust_order:'Ajustar conforme a margem',
  link_margin:'Vincular pedido à margem'};

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function error(message) {$('error').textContent=message; $('error').hidden=false;}
function lock(value) {
  busy=value;
  $('home-back').disabled=value;
  for (const button of root.querySelectorAll('button')) button.disabled=value;
}
function show() {
  for (const id of ['home','form','review','split','my-jobs']) $(id).hidden=true;
  root.hidden=false; $('home-back').hidden=false; $('error').hidden=true;
  $('title').textContent='Criar venda pela margem';
  $('subtitle').textContent='Produtos da margem, cliente conferido e confirmação em cada etapa.';
  window.dispatchEvent(new Event('sales-open'));
}
function addPair(parent, name, value) {
  if (value === undefined || value === null || value === '') return;
  const row=el('div');row.append(el('dt',name),el('dd',String(value)));parent.append(row);
}
function field(definition, parent) {
  const label=el('label',definition.label);
  let input;
  if (Array.isArray(definition.options)) {
    input=el('select');input.append(new Option('Selecione…',''));
    for(const option of definition.options) input.append(new Option(option.label,String(option.value)));
  } else {
    input=el('input');input.maxLength=definition.key==='phone'?20:definition.key.endsWith('postal_code')?9:definition.max_length||180;
    input.type=definition.key==='email'?'email':'text';
    if (/phone|postal_code/.test(definition.key)) input.inputMode='numeric';
  }
  input.name=definition.key;input.required=true;input.autocomplete='off';
  label.append(input);parent.append(label);
}
function render(sale) {
  current=sale;root.replaceChildren();request=null;
  const summary=sale.summary||{},card=el('section',undefined,'card');
  card.append(el('h2',stageNames[sale.stage]||'Acompanhar venda'));
  const details=el('dl');
  for(const [name,key] of [['Margem','margin'],['Cliente','document_masked']])addPair(details,name,sale[key]);
  for(const [name,key] of [['Orçamento','quote_id'],['Pré-pedido','preorder_id'],['Pedido definitivo','order_id'],
    ['Valor inicial do portal','initial_total'],['Valor após ajuste','negotiated_total'],['Pagamento','payment_text']])addPair(details,name,summary[key]);
  card.append(details);
  if(summary.message)card.append(el('p',summary.message,'notice'));
  if(summary.customer) {
    const customer=el('dl');
    for(const [name,value] of Object.entries(summary.customer))addPair(customer,name,value);
    card.append(customer);
  }
  if(summary.items?.length) {
    const table=el('table',undefined,'items-table'),head=el('thead'),hr=el('tr');
    for(const name of ['Código / produto','Qtd'])hr.append(el('th',name));head.append(hr);table.append(head);
    const body=el('tbody');
    for(const item of summary.items) {
      const row=el('tr'),product=el('td');product.append(el('b',item.code),el('small',item.description));
      row.append(product,el('td',String(item.quantity)));body.append(row);
    }
    table.append(body);card.append(table);
  }
  root.append(card);
  if(sale.stage!=='queued'&&summary.fields?.length) {
    const form=el('form',undefined,'card');form.id='sales-customer-fields';
    form.append(el('h2',summary.customer_exists===false?'Cadastrar cliente e conferir venda':'Completar dados da venda'));
    form.append(el('p','Informe somente os dados solicitados. O cadastro será consultado novamente antes de salvar.','helper'));
    for(const definition of summary.fields)field(definition,form);
    root.append(form);
  }
  for(const command of (sale.stage==='queued'?[]:summary.actions||[])) {
    if(!actionNames[command])continue;
    const button=el('button',command==='inspect'&&summary.fields?.length?'Conferir dados do cliente':actionNames[command],'primary');button.type='button';
    button.onclick=()=>send(command);root.append(button);
  }
  if(summary.actions?.includes('create_preorder'))root.append(el('p','Essa confirmação gera um pré-pedido. A conversão pela loja e a análise de crédito são etapas separadas.','notice'));
  if(summary.actions?.includes('convert_order'))root.append(el('p','A autorização da loja cria o pedido definitivo. Ela não aprova crédito nem realiza pagamento.','notice'));
  const refresh=el('button','Atualizar esta solicitação','secondary');refresh.type='button';refresh.onclick=()=>status(sale.id);root.append(refresh);
  const list=el('button','Minhas vendas','secondary');list.type='button';list.onclick=listSales;root.append(list);
}
async function status(id) {
  if(busy)return;lock(true);
  try {const result=await api('sales_status',{sale_id:id});render(result.sales[0]);}
  catch(e){error(e.message);}finally{lock(false);}
}
async function send(command) {
  if(busy||!current)return;
  const form=$('sales-customer-fields');if(form&&!form.reportValidity())return;
  const fields=form?Object.fromEntries(new FormData(form)):{};
  const body={sale_id:current.id,revision:current.revision,command,
    summary_hash:current.summary_hash,customer_fields:fields};
  const signature=JSON.stringify(body);
  if(!request||request.signature!==signature)request={signature,id:crypto.randomUUID()};
  lock(true);$('error').hidden=true;
  try {const result=await api('sales_command',{...body,request_id:request.id});render(result.sales[0]);}
  catch(e){error(e.message);}finally{lock(false);}
}
async function listSales() {
  if(busy)return;show();lock(true);
  try {
    const result=await api('sales_status');root.replaceChildren();
    const create=el('button','Nova venda pela margem','primary');create.type='button';create.onclick=startForm;root.append(create);
    if(!result.sales.length)root.append(el('p','Você ainda não iniciou uma venda por aqui.'));
    for(const sale of result.sales){const button=el('button','Margem '+sale.margin+' · '+(stageNames[sale.stage]||sale.stage),'operation');button.type='button';button.onclick=()=>render(sale);root.append(button);}
  }catch(e){error(e.message);}finally{lock(false);}
}
function startForm() {
  current=null;request=null;root.replaceChildren();
  const form=el('form',undefined,'card');form.append(el('h2','Margem e cliente'));
  field({key:'margin',label:'Número da margem aprovada',max_length:20},form);
  field({key:'document',label:'CPF ou CNPJ do cliente',max_length:18},form);
  form.append(el('p','Se o cliente não estiver cadastrado, você poderá informar os dados obrigatórios e confirmar o cadastro.','notice'));
  const submit=el('button','Consultar margem e cliente','primary');submit.type='submit';form.append(submit);root.append(form);
  form.onsubmit=async event=>{
    event.preventDefault();if(busy)return;
    const values=Object.fromEntries(new FormData(form));
    const margin=values.margin.trim(),document=values.document.replace(/[.\/\- ]/g,'');
    if(!/^[1-9][0-9]{0,19}$/.test(margin)||!/^([0-9]{11}|[0-9]{14})$/.test(document)){error('Confira o número da margem e o CPF/CNPJ.');return;}
    const signature=JSON.stringify({margin,document});
    if(!request||request.signature!==signature)request={signature,id:crypto.randomUUID()};
    lock(true);$('error').hidden=true;
    try{const result=await api('sales_start',{margin,document,request_id:request.id});render(result.sales[0]);}
    catch(e){error(e.message);}finally{lock(false);}
  };
}
if(root) {
  $('go-sales').onclick=listSales;
  $('home-back').addEventListener('click',()=>{if(!busy)root.hidden=true;});
  if(window.Telegram?.WebApp?.initData)api('sales_capabilities').then(result=>{
    $('go-sales').hidden=result.enabled!==true;
  }).catch(()=>{}); // Old server: leave the unreleased feature hidden.
}
