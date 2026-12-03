const endpoint='https://gmtqkxtzmmpywxoljcix.supabase.co/functions/v1/bot-mini';
export async function api(action, data={}) {
 const init=window.Telegram?.WebApp?.initData;
 if(!init)throw new Error('Feche esta tela, envie /start ao bot e use o botão Abrir formulário da nova mensagem.');
 let response;
 try { response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,action,init_data:init}),signal:AbortSignal.timeout(20000)}); }
 catch { throw new Error('Conexão interrompida. Tente novamente: manteremos o mesmo protocolo para evitar duplicação.'); }
 const body=await response.json();
 if(!response.ok||body.error)throw Object.assign(new Error(body.error||'Serviço indisponível. Tente novamente.'),{status:response.status,terminal:[400,401,403,404,409].includes(response.status)});
 return body;
}
