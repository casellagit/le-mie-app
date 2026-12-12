const DB_NAME='ai-switcher-db', DB_VERSION=1, STORE='records';
let db, projects=[], accounts=[], conversations=[], attachments=[], driveToken=null, tokenClient=null, driveFolderId=null, vault=null, masterKey=null, unlockedMasterRaw=null, lockTimer=null, legacyData=null;
const LOCK_AFTER_MS=15*60*1000, KDF_ITERATIONS=600000;
const APP_VERSION='9';
const $=id=>document.getElementById(id);document.querySelectorAll('.app-ver').forEach(e=>e.textContent='v'+APP_VERSION);
const services=['ChatGPT','Claude','Gemini','Grok','Perplexity','Microsoft Copilot','DeepSeek','Mistral Le Chat','Meta AI','Qwen Chat','Altro'];
const serviceUrls={
 'ChatGPT':'https://chatgpt.com/',
 'Claude':'https://claude.ai/new',
 'Gemini':'https://gemini.google.com/app',
 'Grok':'https://grok.com/',
 'Perplexity':'https://www.perplexity.ai/',
 'Microsoft Copilot':'https://copilot.microsoft.com/',
 'DeepSeek':'https://chat.deepseek.com/',
 'Mistral Le Chat':'https://chat.mistral.ai/',
 'Meta AI':'https://www.meta.ai/',
 'Qwen Chat':'https://chat.qwen.ai/'
};
const EXTRACT_PROMPT_TEMPLATE = `Sto per trasferire questa conversazione a un altro assistente AI.
Prepara un riepilogo completo e strutturato di TUTTA la conversazione, destinato a essere importato in AiSwitcher e utilizzato da un altro LLM per continuare il lavoro.
Il riepilogo deve contenere:
1. Obiettivo: cosa sto cercando di ottenere e quale problema voglio risolvere.
2. Contesto: tutte le informazioni importanti che ho fornito, comprese caratteristiche tecniche, dati, preferenze e vincoli.
3. Decisioni prese: cosa abbiamo deciso, quali soluzioni abbiamo scelto e perché.
4. Attività svolte: cosa è già stato fatto concretamente e con quali risultati.
5. Situazione attuale: a che punto siamo esattamente.
6. Problemi aperti: cosa non funziona, cosa manca e quali dubbi restano.
7. Tentativi precedenti: soluzioni già provate, risultati ottenuti ed eventuali errori da non ripetere.
8. Prossimi passi: indicazioni operative precise per continuare da dove siamo arrivati.
Regole importanti:
- Non inventare informazioni.
- Non eliminare dettagli tecnici o numerici importanti.
- Distingui chiaramente i fatti verificati dalle ipotesi.
- Non ripetere inutilmente le stesse informazioni.
- Conserva le mie preferenze e i vincoli espressi.
- Non limitarti agli ultimi messaggi: considera tutta la conversazione disponibile.
- Se ci sono informazioni mancanti, segnalale esplicitamente.
Produci un documento autonomo, comprensibile senza accesso alla conversazione originale, pronto da copiare e incollare in AiSwitcher.
Alla fine aggiungi una sezione denominata ISTRUZIONI PER L'ASSISTENTE SUCCESSIVO, spiegando esattamente da dove ripartire e cosa fare come prima attività.`;

function openService(service){const url=serviceUrls[service];if(!url)return toast('Per questo servizio inserisci manualmente il sito ufficiale nel browser');window.open(url,'_blank','noopener,noreferrer')}
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,DB_VERSION);req.onupgradeneeded=()=>req.result.createObjectStore(STORE);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function get(key){return new Promise((res,rej)=>{const r=db.transaction(STORE).objectStore(STORE).get(key);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function put(key,val){return new Promise((res,rej)=>{const r=db.transaction(STORE,'readwrite').objectStore(STORE).put(val,key);r.onsuccess=()=>res();r.onerror=()=>rej(r.error)})}
function del(key){return new Promise((res,rej)=>{const r=db.transaction(STORE,'readwrite').objectStore(STORE).delete(key);r.onsuccess=()=>res();r.onerror=()=>rej(r.error)})}
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('show');setTimeout(()=>$('toast').classList.remove('show'),2600)}
function esc(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function dateLabel(v){return new Date(v).toLocaleDateString('it-IT',{day:'2-digit',month:'short',year:'numeric'})}
async function copyTextSafe(text, fallbackEl, okMsg, fallbackMsg){
  try{
    await navigator.clipboard.writeText(text);
    toast(okMsg);
  }catch{
    if(fallbackEl){fallbackEl.select();document.execCommand('copy');}
    toast(fallbackMsg||okMsg);
  }
}
async function load(){render()}
async function saveAll(){if(!masterKey)throw Error('Archivio bloccato');await persistVault();render()}
function render(){ $('projectCount').textContent=projects.length;$('conversationCount').textContent=conversations.length;$('accountCount').textContent=accounts.length;
 const cards=arr=>arr.map(p=>`<article class="project-card" data-open-project="${esc(p.id)}"><div class="card-top"><div class="project-icon">${esc(p.icon||'✦')}</div><span class="pill">${conversations.filter(c=>c.projectId===p.id).length} chat</span></div><h3>${esc(p.name)}</h3><p>${esc(p.description||'Nessuna descrizione')}</p><div class="card-meta">Aggiornato ${dateLabel(p.updatedAt||p.createdAt)} · ${checkpointText(p.id)}</div></article>`).join('');
 $('recentProjects').innerHTML=cards([...projects].sort((a,b)=>(b.updatedAt||b.createdAt)-(a.updatedAt||a.createdAt)).slice(0,3));$('allProjects').innerHTML=cards(projects);
 $('homeEmpty').classList.toggle('hidden',projects.length>0);$('projectsEmpty').classList.toggle('hidden',projects.length>0);
 $('accountList').innerHTML=accounts.map(a=>`<article class="account-card"><div class="service-icon">${esc(a.service.slice(0,2).toUpperCase())}</div><div class="account-info"><strong>${esc(a.service)}${a.label?' · '+esc(a.label):''}</strong><small>${esc(a.email||'Alias non specificato')}</small></div><button class="secondary" data-open-account="${esc(a.id)}">Apri</button><button title="Elimina account" data-delete-account="${esc(a.id)}">×</button></article>`).join('');$('accountsEmpty').classList.toggle('hidden',accounts.length>0);
 document.querySelectorAll('[data-open-account]').forEach(el=>el.onclick=()=>{const a=accounts.find(x=>x.id===el.dataset.openAccount);if(a)openService(a.service)});
 document.querySelectorAll('[data-open-service]').forEach(el=>el.onclick=()=>openService(el.dataset.openService));
 document.querySelectorAll('[data-open-project]').forEach(el=>el.onclick=()=>openProject(el.dataset.openProject));document.querySelectorAll('[data-delete-account]').forEach(el=>el.onclick=()=>deleteAccount(el.dataset.deleteAccount));
 renderSteps();
}
function showModal(html){$('modalRoot').innerHTML=`<div class="modal-backdrop"><div class="modal">${html}</div></div>`;$('modalRoot').querySelector('.modal-backdrop').addEventListener('click',e=>{if(e.target.classList.contains('modal-backdrop'))closeModal()})}
function closeModal(){$('modalRoot').innerHTML=''}
function openExtractPromptModal(){
  showModal(`
    <h2>Prompt di estrazione per fine crediti</h2>
    <p class="muted" style="font-size:12px">Quando stanno per scadere i crediti gratuiti su un assistente AI, copia questo prompt e incollalo nella chat prima di chiuderla. Poi importa qui il riepilogo generato.</p>
    <div class="form-field">
      <label for="extractPromptText">Istruzioni da incollare nell'assistente attuale</label>
      <textarea id="extractPromptText" style="min-height:260px">${esc(EXTRACT_PROMPT_TEMPLATE)}</textarea>
    </div>
    <div class="modal-actions">
      <button class="secondary" onclick="closeModal()">Chiudi</button>
      <button class="primary" id="copyExtractPromptBtn">Copia istruzioni</button>
    </div>
  `);
  $('copyExtractPromptBtn').onclick=()=>copyTextSafe(
    $('extractPromptText').value,
    $('extractPromptText'),
    'Istruzioni copiate: incollale nella chat AI che stai per chiudere',
    'Istruzioni selezionate: copiale e incollale nella chat AI'
  );
}
function newProject(){showModal(`<h2>Nuovo progetto</h2><div class="form-field"><label>Nome progetto</label><input id="pName" placeholder="Es. Impianto fotovoltaico" autofocus></div><div class="form-field"><label>Descrizione (facoltativa)</label><textarea id="pDesc" placeholder="Obiettivo, informazioni importanti..."></textarea></div><div class="modal-actions"><button class="secondary" onclick="closeModal()">Annulla</button><button class="primary" id="saveProject">Crea progetto</button></div>`);$('saveProject').onclick=async()=>{const name=$('pName').value.trim();if(!name)return toast('Inserisci un nome per il progetto');const now=Date.now();projects.unshift({id:crypto.randomUUID(),name,description:$('pDesc').value.trim(),icon:'✦',createdAt:now,updatedAt:now});await saveAll();closeModal();toast('Progetto creato')};}
function openProject(id){const p=projects.find(x=>x.id===id);if(!p)return;const chats=conversations.filter(c=>c.projectId===id).sort((a,b)=>b.createdAt-a.createdAt);showModal(`<div class="section-head" style="margin:0 0 15px"><div><p class="eyebrow">PROGETTO</p><h2>${esc(p.name)}</h2></div><button class="ghost" id="editProject">Modifica</button></div><p class="muted" style="font-size:12px">${esc(p.description||'Nessuna descrizione')}</p>${flowStrip()}${checkpointBanner(id)}<div class="section-head"><h3 style="font-size:14px">Conversazioni</h3><div class="button-row" style="margin-top:0"><button class="secondary" id="copyExtractFromProject">Prompt fine crediti</button><button class="primary" id="addConversation">＋ Aggiungi chat</button></div></div><div id="chatList">${chats.map(c=>`<div class="conversation"><strong>${esc(c.title)} · ${esc(c.service)}</strong><p>${esc(c.content||c.transcript||'')}</p>${chatBadges(c)}<div class="button-row"><button class="secondary" data-handoff="${esc(c.id)}">Trasferisci a nuovo LLM</button><button class="secondary" data-edit-chat="${esc(c.id)}">Modifica</button><button class="secondary" data-attachments="${esc(c.id)}">Allegati</button><button class="ghost" data-remove-chat="${esc(c.id)}">Elimina</button></div></div>`).join('')||'<p class="muted" style="font-size:12px">Ancora nessuna conversazione. Copia prima il prompt di estrazione nell’LLM in scadenza, poi incolla qui il riepilogo.</p>'}</div><div class="modal-actions"><button class="danger" id="deleteProject">Elimina progetto</button><button class="secondary" onclick="closeModal()">Chiudi</button></div>`);
 $('copyExtractFromProject').onclick=()=>copyTextSafe(EXTRACT_PROMPT_TEMPLATE,null,'Prompt di estrazione copiato: incollalo nell’assistente in scadenza');
 $('addConversation').onclick=()=>addConversation(id);$('editProject').onclick=()=>editProject(id);$('deleteProject').onclick=async()=>{if(confirm('Eliminare il progetto e le sue conversazioni?')){projects=projects.filter(x=>x.id!==id);const removedIds=conversations.filter(c=>c.projectId===id).map(c=>c.id);conversations=conversations.filter(c=>c.projectId!==id);attachments=attachments.filter(a=>!removedIds.includes(a.conversationId));await saveAll();closeModal();toast('Progetto eliminato')}};
 document.querySelectorAll('[data-handoff]').forEach(b=>b.onclick=()=>handoff(b.dataset.handoff));document.querySelectorAll('[data-edit-chat]').forEach(b=>b.onclick=()=>conversationForm(id,b.dataset.editChat));document.querySelectorAll('[data-attachments]').forEach(b=>b.onclick=()=>manageAttachments(b.dataset.attachments));document.querySelectorAll('[data-remove-chat]').forEach(b=>b.onclick=async()=>{const cid=b.dataset.removeChat;conversations=conversations.filter(c=>c.id!==cid);attachments=attachments.filter(a=>a.conversationId!==cid);await saveAll();openProject(id)});
}
function editProject(id){const p=projects.find(x=>x.id===id);showModal(`<h2>Modifica progetto</h2><div class="form-field"><label>Nome</label><input id="pName" value="${esc(p.name)}"></div><div class="form-field"><label>Descrizione</label><textarea id="pDesc">${esc(p.description||'')}</textarea></div><div class="modal-actions"><button class="secondary" onclick="closeModal()">Annulla</button><button class="primary" id="saveProject">Salva</button></div>`);$('saveProject').onclick=async()=>{p.name=$('pName').value.trim()||p.name;p.description=$('pDesc').value.trim();p.updatedAt=Date.now();await saveAll();openProject(id)}}
function summaryDate(c){return c.summaryUpdatedAt||(c.content?c.createdAt:null)}
function agoLabel(ts){const d=Math.floor((Date.now()-ts)/86400000);return d<=0?'oggi':d===1?'ieri':d+' giorni fa'}
function projectCheckpoint(id){const t=conversations.filter(c=>c.projectId===id).map(summaryDate).filter(Boolean);return t.length?Math.max(...t):null}
function checkpointText(id){const t=projectCheckpoint(id);return t?'checkpoint '+agoLabel(t):'nessun checkpoint'}
function checkpointBanner(id){if(!conversations.some(c=>c.projectId===id))return '';const t=projectCheckpoint(id),stale=!t||Date.now()-t>7*86400000;return `<div class="checkpoint ${stale?'warn':'ok'}"><strong>Ultimo checkpoint:</strong> ${t?dateLabel(t)+' ('+agoLabel(t)+')':'nessun riepilogo salvato'}${stale?' — conviene aggiornarlo: copia il prompt di estrazione, incolla il riepilogo con “Modifica”.':''}</div>`}
function chatBadges(c){const s=summaryDate(c),n=attachments.filter(a=>a.conversationId===c.id).length;return `<div class="badge-row"><span class="pill ${s?'good':''}">${s?'Riepilogo: '+agoLabel(s):'Nessun riepilogo'}</span><span class="pill ${c.transcript?'good':''}">${c.transcript?'Trascrizione: '+c.transcript.length.toLocaleString('it-IT')+' caratteri':'Nessuna trascrizione'}</span><span class="pill">${n} allegati</span></div>`}
function addConversation(projectId){conversationForm(projectId)}
function conversationForm(projectId,convId){
  const ex=convId?conversations.find(x=>x.id===convId):null;
  const v=ex||{service:services[0],title:'',content:'',transcript:''};
  showModal(`<h2>${ex?'Modifica conversazione':'Aggiungi conversazione'}</h2>
  <div class="tip" style="margin:0 0 12px"><div class="tip-icon">📋</div><div><strong>Checkpoint del riepilogo</strong><p>Non aspettare la fine dei crediti: copia il prompt di estrazione, incollalo nell’assistente attuale e salva qui il riepilogo. Puoi aggiornarlo quando vuoi con “Modifica”.</p><div class="button-row" style="margin-top:8px"><button type="button" class="secondary" id="copyExtractInAdd">Copia prompt di estrazione</button></div></div></div>
  <div class="form-field"><label>Assistente di provenienza</label><select id="cService">${services.map(s=>`<option${s===v.service?' selected':''}>${s}</option>`).join('')}</select></div>
  <div class="form-field"><label>Titolo</label><input id="cTitle" value="${esc(v.title)}" placeholder="Argomento della chat"></div>
  <div class="form-field"><label>Riepilogo (punti 1–8 + ISTRUZIONI PER L'ASSISTENTE SUCCESSIVO)</label><textarea id="cContent" style="min-height:150px" placeholder="Incolla qui il riepilogo prodotto dall’assistente...">${esc(v.content)}</textarea></div>
  <div class="form-field"><label>Trascrizione integrale (facoltativa)</label><textarea id="cTranscript" style="min-height:130px" placeholder="Incolla qui il testo completo della chat, se riesci a copiarlo. Se i crediti sono finiti e non hai un riepilogo, è il tuo piano B: il riepilogo lo farà l’assistente di destinazione.">${esc(v.transcript||'')}</textarea><p class="help">Al passaggio potrai scegliere se usare il riepilogo o la trascrizione (divisa in parti numerate se è lunga).</p></div>
  <div class="modal-actions"><button class="secondary" onclick="${ex?`openProject('${esc(projectId)}')`:'closeModal()'}">Annulla</button><button class="primary" id="saveChat">${ex?'Salva modifiche':'Salva nel progetto'}</button></div>`);
  $('copyExtractInAdd').onclick=()=>copyTextSafe(EXTRACT_PROMPT_TEMPLATE,null,'Prompt di estrazione copiato negli appunti');
  $('saveChat').onclick=async()=>{
    const title=$('cTitle').value.trim();if(!title)return toast('Inserisci un titolo');
    const content=$('cContent').value.trim(),transcript=$('cTranscript').value.trim(),service=$('cService').value,now=Date.now();
    if(ex){
      if(content!==(ex.content||''))ex.summaryUpdatedAt=content?now:null;
      if(transcript!==(ex.transcript||''))ex.transcriptUpdatedAt=transcript?now:null;
      Object.assign(ex,{service,title,content,transcript});
    }else{
      conversations.push({id:crypto.randomUUID(),projectId,service,title,content,transcript,createdAt:now,summaryUpdatedAt:content?now:null,transcriptUpdatedAt:transcript?now:null});
    }
    const p=projects.find(x=>x.id===projectId);if(p)p.updatedAt=now;
    try{await saveAll()}catch(e){return toast('Salvataggio non riuscito: '+e.message)}
    openProject(projectId);toast(ex?'Conversazione aggiornata':'Conversazione salvata');
  };
}
function bytesToB64(bytes){let binary='';const chunk=0x8000;for(let i=0;i<bytes.length;i+=chunk)binary+=String.fromCharCode(...bytes.subarray(i,i+chunk));return btoa(binary)}
function b64ToBytes(value){const binary=atob(value),out=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)out[i]=binary.charCodeAt(i);return out}
function formatBytes(n){if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';if(n<1073741824)return (n/1048576).toFixed(1)+' MB';return (n/1073741824).toFixed(2)+' GB'}
function attachmentIcon(type,name){if(type?.startsWith('image/'))return '🖼️';if(type?.startsWith('video/'))return '🎬';if(type?.includes('pdf')||name?.toLowerCase().endsWith('.pdf'))return '📕';if(type?.includes('word')||/\.docx?$/i.test(name||''))return '📘';return '📎'}
function manageAttachments(conversationId){const c=conversations.find(x=>x.id===conversationId);if(!c)return;const list=attachments.filter(a=>a.conversationId===conversationId);showModal(`<h2>Allegati della conversazione</h2><p class="muted" style="font-size:12px">${esc(c.title)} · ${esc(c.service)}. Aggiungi i file che hai scaricato dall'assistente AI.</p><div id="attachmentList">${list.map(a=>`<div class="attachment-row"><span class="attachment-icon">${attachmentIcon(a.type,a.name)}</span><div class="attachment-info"><strong>${esc(a.name)}</strong><small>${formatBytes(a.size)} · ${esc(a.type||'Tipo non specificato')}</small></div><button class="secondary" data-download-attachment="${esc(a.id)}">Scarica</button><button class="ghost" data-delete-attachment="${esc(a.id)}" aria-label="Elimina allegato">×</button></div>`).join('')||'<p class="muted" style="font-size:12px">Nessun allegato. Puoi aggiungere documenti, immagini, audio e video.</p>'}</div><div class="form-field"><label for="attachmentInput">Seleziona file da aggiungere</label><input id="attachmentInput" type="file" multiple><p class="help">Massimo 50 MB per file e 150 MB complessivi di allegati. I file vengono cifrati insieme all'archivio.</p></div><div class="modal-actions"><button class="secondary" onclick="closeModal()">Chiudi</button><button class="primary" id="saveAttachments">Aggiungi file</button></div>`);document.querySelectorAll('[data-download-attachment]').forEach(b=>b.onclick=()=>downloadAttachment(b.dataset.downloadAttachment));document.querySelectorAll('[data-delete-attachment]').forEach(b=>b.onclick=async()=>{attachments=attachments.filter(a=>a.id!==b.dataset.deleteAttachment);await saveAll();manageAttachments(conversationId)});$('saveAttachments').onclick=async()=>{const files=[...$('attachmentInput').files];if(!files.length)return toast('Seleziona almeno un file');const existing=attachments.reduce((n,a)=>n+(a.size||0),0),incoming=files.reduce((n,f)=>n+f.size,0);if(files.some(f=>f.size>50*1024*1024))return toast('Un file supera il limite di 50 MB');if(existing+incoming>150*1024*1024)return toast('Limite complessivo allegati: 150 MB');$('saveAttachments').disabled=true;try{for(const file of files){const bytes=new Uint8Array(await file.arrayBuffer());attachments.push({id:crypto.randomUUID(),conversationId,name:file.name,type:file.type||'application/octet-stream',size:file.size,addedAt:Date.now(),data:bytesToB64(bytes)})}await saveAll();manageAttachments(conversationId);toast('Allegati salvati e cifrati')}catch(e){toast('Errore durante il salvataggio: '+e.message)}finally{const b=$('saveAttachments');if(b)b.disabled=false}}}
function downloadAttachment(id){const a=attachments.find(x=>x.id===id);if(!a)return;const blob=new Blob([b64ToBytes(a.data)],{type:a.type||'application/octet-stream'}),url=URL.createObjectURL(blob),el=document.createElement('a');el.href=url;el.download=a.name;el.click();setTimeout(()=>URL.revokeObjectURL(url),1500)}

function isAlreadyStructured8Point(text) {
  const hasGoal = /(^|\n)\s*1\.\s*obiettivo\b/i.test(text);
  const hasContext = /(^|\n)\s*2\.\s*contesto\b/i.test(text);
  const hasNext = /(^|\n)\s*8\.\s*prossimi passi\b/i.test(text);
  const hasNextInst = /ISTRUZIONI PER L['’]ASSISTENTE SUCCESSIVO/i.test(text);
  return (hasGoal && hasContext && hasNext) || hasNextInst;
}

function buildStructuredSummary(p, c, convAttachments) {
  const rawContent = (c?.content || '').trim();
  const filesText = convAttachments.length
    ? convAttachments.map(a => `- ${a.name} (${formatBytes(a.size)})`).join('\n')
    : '- Nessuno';

  if (rawContent && isAlreadyStructured8Point(rawContent)) {
    return [
      'CONTESTO IMPORTATO DA AISWITCHER',
      `Progetto: ${p?.name || 'Senza nome'}`,
      `Assistente precedente: ${c?.service || 'Non indicato'}`,
      `Conversazione: ${c?.title || 'Senza titolo'}`,
      '',
      rawContent,
      '',
      'ALLEGATI ASSOCIATI IN AISWITCHER (DA CARICARE MANUALMENTE SE NECESSARI)',
      filesText
    ].join('\n');
  }

  const lines = rawContent.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const buckets = {
    goal: [],
    context: [],
    decisions: [],
    completed: [],
    currentState: [],
    openIssues: [],
    previousAttempts: [],
    nextSteps: []
  };

  let currentBucket = null;
  const sectionMatchers = [
    { key: 'goal', re: /^(1\.\s*)?(obiettivo|scopo|goal)\b/i },
    { key: 'context', re: /^(2\.\s*)?(contesto|preferenze|vincoli|requisiti|limiti)\b/i },
    { key: 'decisions', re: /^(3\.\s*)?(decisioni?( prese)?|scelte)\b/i },
    { key: 'completed', re: /^(4\.\s*)?(attivit[àa] svolte|attivit[àa] completate|completato|svolto)\b/i },
    { key: 'currentState', re: /^(5\.\s*)?(situazione attuale|stato attuale)\b/i },
    { key: 'openIssues', re: /^(6\.\s*)?(problemi( ancora)? aperti|dubbi|criticità|criticita|blocchi)\b/i },
    { key: 'previousAttempts', re: /^(7\.\s*)?(tentativi precedenti|gi[àa] provato)\b/i },
    { key: 'nextSteps', re: /^(8\.\s*)?(prossimi passi|da fare|next steps?|azioni)\b/i }
  ];

  for (const line of lines) {
    const clean = line.replace(/^#+\s*/, '').replace(/^\*+\s*/, '');
    const matched = sectionMatchers.find(m => m.re.test(clean));
    if (matched) {
      currentBucket = matched.key;
      const afterColon = clean.split(':').slice(1).join(':').trim();
      if (afterColon) buckets[currentBucket].push(afterColon);
      continue;
    }
    if (currentBucket) {
      buckets[currentBucket].push(line.replace(/^[-*•]\s*/, ''));
      continue;
    }
    if (/^(vincolo|requisito|deve|non deve|evitare|limite)\b/i.test(clean)) {
      buckets.context.push(line.replace(/^[-*•]\s*/, ''));
    } else if (/^(deciso|scelto|stabilito|confermato)\b/i.test(clean)) {
      buckets.decisions.push(line.replace(/^[-*•]\s*/, ''));
    } else if (/^(manca|problema|errore|dubbio|aperto)\b/i.test(clean)) {
      buckets.openIssues.push(line.replace(/^[-*•]\s*/, ''));
    } else if (/^(prossimo|fare|verificare|testare|aggiornare)\b/i.test(clean)) {
      buckets.nextSteps.push(line.replace(/^[-*•]\s*/, ''));
    } else {
      buckets.completed.push(line.replace(/^[-*•]\s*/, ''));
    }
  }

  const goalText = buckets.goal.length
    ? buckets.goal.join('\n- ')
    : (p?.description?.trim() || 'Da definire');

  const fmtList = (arr, fallback = 'Nessuno indicato') =>
    arr.length ? arr.map(item => `- ${item}`).join('\n') : `- ${fallback}`;

  return [
    'CONTESTO IMPORTATO DA AISWITCHER',
    `Progetto: ${p?.name || 'Senza nome'}`,
    `Assistente precedente: ${c?.service || 'Non indicato'}`,
    `Conversazione: ${c?.title || 'Senza titolo'}`,
    '',
    '1. Obiettivo',
    `- ${goalText}`,
    '',
    '2. Contesto (dati, preferenze e vincoli)',
    fmtList(buckets.context),
    '',
    '3. Decisioni prese',
    fmtList(buckets.decisions),
    '',
    '4. Attività svolte',
    fmtList(buckets.completed, rawContent ? 'Vedi contenuto originale' : 'Nessuna indicata'),
    '',
    '5. Situazione attuale',
    fmtList(buckets.currentState, 'Conversazione trasferita da ' + (c?.service || 'assistente precedente')),
    '',
    '6. Problemi aperti',
    fmtList(buckets.openIssues),
    '',
    '7. Tentativi precedenti',
    fmtList(buckets.previousAttempts),
    '',
    '8. Prossimi passi',
    fmtList(buckets.nextSteps),
    '',
    'ALLEGATI ASSOCIATI IN AISWITCHER (DA CARICARE MANUALMENTE SE NECESSARI)',
    filesText,
    '',
    "ISTRUZIONI PER L'ASSISTENTE SUCCESSIVO",
    'Riprendi il lavoro da questo riepilogo senza ricostruire da zero. Verifica prima i dati disponibili, distingui chiaramente fatti confermati da ipotesi e segnala eventuali informazioni mancanti prima di procedere.'
  ].join('\n');
}

const RESUME_TASK=`Quando hai ricevuto tutta la trascrizione:
1. Produci un riepilogo strutturato in 8 punti (1. Obiettivo, 2. Contesto, 3. Decisioni prese, 4. Attività svolte, 5. Situazione attuale, 6. Problemi aperti, 7. Tentativi precedenti, 8. Prossimi passi) più una sezione finale "ISTRUZIONI PER L'ASSISTENTE SUCCESSIVO".
2. Non inventare nulla: distingui ciò che è scritto nella trascrizione dalle tue ipotesi e segnala le informazioni mancanti.
3. Poi riprendi il lavoro dal punto in cui eravamo rimasti, senza ricominciare da zero, e chiedimi come procedere.`;

function splitTranscript(text,size){
  const parts=[];let rest=String(text||'').trim();
  while(rest.length>size){
    let cut=rest.lastIndexOf('\n\n',size);
    if(cut<size*0.5)cut=rest.lastIndexOf('\n',size);
    if(cut<size*0.5)cut=rest.lastIndexOf(' ',size);
    if(cut<size*0.5)cut=size;
    parts.push(rest.slice(0,cut).trim());rest=rest.slice(cut).trim();
  }
  if(rest)parts.push(rest);
  return parts;
}

function buildResumeMessages(p,c,convAttachments,size,includeSummary){
  const head=['CONTESTO IMPORTATO DA AISWITCHER',`Progetto: ${p?.name||'Senza nome'}`,`Assistente precedente: ${c?.service||'Non indicato'}`,`Conversazione: ${c?.title||'Senza titolo'}`].join('\n');
  const files=['ALLEGATI ASSOCIATI IN AISWITCHER (DA CARICARE MANUALMENTE SE NECESSARI)',convAttachments.length?convAttachments.map(a=>`- ${a.name} (${formatBytes(a.size)})`).join('\n'):'- Nessuno'].join('\n');
  const s=summaryDate(c);
  const summary=includeSummary&&c.content?`RIEPILOGO SALVATO${s?' (checkpoint del '+dateLabel(s)+')':''} — può non includere gli ultimi scambi: in caso di differenze vale la trascrizione.\n${c.content}`:'';
  const chunks=splitTranscript(c.transcript,size),n=chunks.length;
  if(n<=1){
    return [[head,'','Qui sotto trovi la trascrizione di una chat precedente con un altro assistente AI, da usare per continuare il lavoro.',summary?'\n'+summary:'','','TRASCRIZIONE',chunks[0]||'','FINE TRASCRIZIONE','',files,'',RESUME_TASK].filter(x=>x!==null).join('\n')];
  }
  return chunks.map((chunk,i)=>{
    const k=i+1;
    if(i===0)return [head,'',`Ti invierò la trascrizione di una chat precedente con un altro assistente AI, divisa in ${n} parti numerate. Per ogni parte rispondi soltanto "OK, ricevuta parte X di ${n}" e non fare altro finché non ti scrivo che la trascrizione è finita.`,summary?'\n'+summary:'','',`[PARTE 1 di ${n}]`,chunk].join('\n');
    if(k<n)return [`[PARTE ${k} di ${n}]`,chunk,'',`(Rispondi soltanto: OK, ricevuta parte ${k} di ${n})`].join('\n');
    return [`[PARTE ${k} di ${n} — ULTIMA]`,chunk,'','FINE TRASCRIZIONE','',files,'',RESUME_TASK].join('\n');
  });
}

function downloadText(text,name){const blob=new Blob([text],{type:'text/plain;charset=utf-8'}),url=URL.createObjectURL(blob),el=document.createElement('a');el.href=url;el.download=name;el.click();setTimeout(()=>URL.revokeObjectURL(url),1500)}

function handoff(id) {
  const c = conversations.find(x => x.id === id);
  if (!c) return toast('Conversazione non trovata');
  const p = projects.find(x => x.id === c.projectId);
  const convAttachments = attachments.filter(a => a.conversationId === c.id);
  const hasS = !!(c.content && c.content.trim()), hasT = !!(c.transcript && c.transcript.trim());
  let parts = [], idx = 0;

  const attachmentsHtml = convAttachments.length
    ? `<div class="form-field"><label>Allegati da scaricare e caricare manualmente</label>${
        convAttachments.map(a =>
          `<div class="attachment-row"><span class="attachment-icon">${attachmentIcon(a.type, a.name)}</span><div class="attachment-info"><strong>${esc(a.name)}</strong><small>${formatBytes(a.size)}</small></div><button type="button" class="secondary" data-handoff-dl="${esc(a.id)}">Scarica</button></div>`
        ).join('')
      }</div>`
    : '';

  showModal(`
    <h2>Continua con un altro assistente</h2>
    <p class="muted" style="font-size:12px">Scegli il nuovo LLM e cosa portare con te. AiSwitcher prepara il testo, lo copia e apre il sito ufficiale in una nuova scheda: incolla nella nuova chat.</p>
    <div class="form-field">
      <label for="handoffService">Assistente di destinazione</label>
      <select id="handoffService">${services.filter(x => x !== 'Altro').map(s => `<option>${esc(s)}</option>`).join('')}</select>
    </div>
    <div class="form-field">
      <label for="handoffMode">Cosa portare nel nuovo assistente</label>
      <select id="handoffMode">
        <option value="summary"${(!hasS && hasT) ? ' disabled' : ''}>Riepilogo a 8 punti${hasS ? '' : ' (non disponibile)'}</option>
        <option value="transcript"${hasT ? (hasS ? '' : ' selected') : ' disabled'}>Trascrizione integrale + richiesta di riepilogo${hasT ? '' : ' (non disponibile)'}</option>
      </select>
    </div>
    <div id="transcriptOpts" class="hidden">
      <div class="form-field">
        <label for="chunkSize">Dimensione delle parti (se la trascrizione è lunga)</label>
        <select id="chunkSize"><option value="6000">Piccole (~6.000 caratteri)</option><option value="12000" selected>Medie (~12.000 caratteri)</option><option value="25000">Grandi (~25.000 caratteri)</option></select>
        <p class="help">Gli assistenti gratuiti hanno limiti di lunghezza diversi per ogni messaggio: se uno rifiuta il testo, scegli parti più piccole.</p>
      </div>
      ${hasS ? '<label class="recovery-confirm"><input id="includeSummary" type="checkbox" checked> Includi anche il riepilogo salvato (checkpoint)</label>' : '<input id="includeSummary" type="checkbox" hidden>'}
      <div class="button-row" style="margin-top:0"><button type="button" class="ghost" id="downloadTranscript">Scarica trascrizione (.txt) da caricare come file</button></div>
    </div>
    <div id="partNav" class="button-row hidden" style="align-items:center"><button type="button" class="secondary" id="prevPart">← Precedente</button><strong id="partLabel" style="font-size:12px"></strong><button type="button" class="secondary" id="nextPart">Successiva →</button></div>
    <div class="form-field">
      <label for="handoffText">Testo pronto da incollare</label>
      <textarea id="handoffText" style="min-height:240px"></textarea>
    </div>
    ${attachmentsHtml}
    <p class="help">I siti ufficiali operano con il tuo account nel browser: AiSwitcher non può leggere chat esterne, verificare il login o allegare file automaticamente. Con più parti, incollale una alla volta nell'ordine, aspettando la risposta "OK" prima della successiva.</p>
    <div class="modal-actions">
      <button class="secondary" onclick="closeModal()">Chiudi</button>
      <button class="secondary hidden" id="copyPart">Copia questa parte</button>
      <button class="primary" id="copyHandoff">Copia contesto e apri assistente</button>
    </div>
  `);

  const show = () => {
    $('handoffText').value = parts[idx] || '';
    const multi = parts.length > 1;
    $('partNav').classList.toggle('hidden', !multi);
    $('copyPart').classList.toggle('hidden', !multi);
    $('partLabel').textContent = `Parte ${idx + 1} di ${parts.length}`;
    $('prevPart').disabled = idx === 0;
    $('nextPart').disabled = idx === parts.length - 1;
    $('copyPart').textContent = `Copia parte ${idx + 1}`;
    $('copyHandoff').textContent = multi ? 'Copia parte 1 e apri assistente' : 'Copia contesto e apri assistente';
  };
  const rebuild = () => {
    const isT = $('handoffMode').value === 'transcript';
    $('transcriptOpts').classList.toggle('hidden', !isT);
    parts = isT
      ? buildResumeMessages(p, c, convAttachments, Number($('chunkSize').value), $('includeSummary').checked)
      : [buildStructuredSummary(p, c, convAttachments)];
    idx = 0;
    show();
  };

  $('handoffMode').onchange = rebuild;
  $('chunkSize').onchange = rebuild;
  $('includeSummary').onchange = rebuild;
  $('handoffText').oninput = () => { parts[idx] = $('handoffText').value; };
  $('prevPart').onclick = () => { if (idx > 0) { idx--; show(); } };
  $('nextPart').onclick = () => { if (idx < parts.length - 1) { idx++; show(); } };
  $('downloadTranscript').onclick = () => {
    const safe = (c.title || 'conversazione').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'conversazione';
    downloadText(c.transcript || '', `trascrizione-${safe}.txt`);
  };
  document.querySelectorAll('[data-handoff-dl]').forEach(btn => {
    btn.onclick = () => downloadAttachment(btn.dataset.handoffDl);
  });
  $('copyPart').onclick = () => copyTextSafe(
    $('handoffText').value,
    $('handoffText'),
    `Parte ${idx + 1} di ${parts.length} copiata: incollala nella chat`,
    `Parte ${idx + 1} selezionata: copiala e incollala nella chat`
  );
  $('copyHandoff').onclick = async () => {
    openService($('handoffService').value);
    if (idx !== 0) { idx = 0; show(); }
    await copyTextSafe(
      $('handoffText').value,
      $('handoffText'),
      parts.length > 1 ? 'Parte 1 copiata: incollala nella chat appena aperta' : 'Riepilogo copiato: incollalo nella chat appena aperta',
      'Testo selezionato: copialo e incollalo nella chat'
    );
  };
  rebuild();
}

function lastBackup(){return Number(localStorage.getItem('ais_last_backup'))||0}
function backupStale(){const b=lastBackup();return !b||(Number(localStorage.getItem('ais_last_change'))||0)>b}
function markBackup(){try{localStorage.setItem('ais_last_backup',Date.now())}catch{}updateBackupStatus()}
function updateBackupStatus(){const el=$('backupStatus');if(!el)return;const b=lastBackup(),st=backupStale();el.className='checkpoint '+(st?'warn':'ok');el.textContent=b?`Ultimo backup: ${dateLabel(b)} (${agoLabel(b)})${st?' — ci sono modifiche non ancora salvate nel backup.':''}`:'Nessun backup eseguito su questo dispositivo: usa il passo 1 qui sotto.'}
function flowStrip(){return '<ol class="flow"><li><b>1</b> Copia il prompt di estrazione</li><li><b>2</b> Incolla il riepilogo (Aggiungi / Modifica chat)</li><li><b>3</b> Trasferisci a nuovo LLM</li></ol>'}
function renderSteps(){
  const el=$('steps');if(!el)return;
  const p0=projects[0],c0=conversations[0];
  const S=[
   {t:'Archivio creato e sbloccato',d:'I dati sono cifrati su questo dispositivo. Su un dispositivo nuovo importa un backup dalla schermata di accesso.',done:true},
   {t:'Crea un progetto',d:'Un contenitore per le chat dello stesso argomento.',done:projects.length>0,b:'＋ Nuovo progetto',f:newProject},
   {t:'Salva il riepilogo o la trascrizione di una chat',d:'Copia il prompt di estrazione, incollalo nell’assistente e incolla qui il risultato.',done:conversations.length>0,b:'Apri il progetto e aggiungi la chat',f:()=>p0&&openProject(p0.id),off:!p0},
   {t:'Aggiungi gli allegati',d:'Scarica i file dall’assistente e caricali nella conversazione.',done:attachments.length>0,opt:true,b:'Gestisci allegati',f:()=>c0&&manageAttachments(c0.id),off:!c0},
   {t:'Fai il backup',d:'Scarica il file cifrato o collega Google Drive. Ripeti dopo ogni modifica importante.',done:!backupStale(),b:'Vai ai backup',f:()=>{document.querySelector('.tab[data-tab="settings"]').click();window.scrollTo(0,0)}}
  ];
  const cur=S.findIndex(s=>!s.done&&!s.opt),n=S.filter(s=>s.done).length;
  el.innerHTML=`<div class="section-head" style="margin:0 0 12px"><div><p class="eyebrow">PERCORSO GUIDATO</p><h2>Cosa fare, passo dopo passo</h2></div><span class="pill ${cur<0?'good':''}">${n} di ${S.length}</span></div><ol class="steps">${S.map((s,i)=>`<li class="step ${s.done?'done':i===cur?'current':''}"><span class="step-num">${s.done?'✓':i+1}</span><div><strong>${s.t}${s.opt?' <em>(facoltativo)</em>':''}</strong><p>${s.d}</p>${!s.done&&s.b?`<button type="button" class="${i===cur?'primary':'secondary'}" data-step="${i}"${s.off?' disabled':''}>${s.b}</button>`:''}</div></li>`).join('')}</ol>`;
  el.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>S[b.dataset.step].f());
  updateBackupStatus();
}
function addAccount(){showModal(`<h2>Aggiungi profilo AI</h2><div class="form-field"><label>Servizio</label><select id="aService">${services.map(s=>`<option>${s}</option>`).join('')}</select></div><div class="form-field"><label>Etichetta (facoltativa)</label><input id="aLabel" placeholder="Es. personale, lavoro, secondo profilo"></div><div class="form-field"><label>Email o alias (facoltativo)</label><input id="aEmail" placeholder="nome@email.it"></div><p class="help">Non inserire password o codici di accesso.</p><div class="modal-actions"><button class="secondary" onclick="closeModal()">Annulla</button><button class="primary" id="saveAccount">Salva profilo</button></div>`);$('saveAccount').onclick=async()=>{accounts.push({id:crypto.randomUUID(),service:$('aService').value,label:$('aLabel').value.trim(),email:$('aEmail').value.trim()});await saveAll();closeModal();toast('Profilo aggiunto')}}
async function deleteAccount(id){if(confirm('Eliminare questo profilo?')){accounts=accounts.filter(a=>a.id!==id);await saveAll()}}
function snapshot(){return {app:'AiSwitcher',version:3,exportedAt:new Date().toISOString(),projects,accounts,conversations,attachments}}
function download(data,name){const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url)}
async function importBackup(file){try{const data=JSON.parse(await file.text());if(data.app!=='AiSwitcher Vault'||data.version!==2||!data.payload)throw Error('Il file non è un backup cifrato valido.');if(!confirm('Importare il backup cifrato? L’archivio locale verrà sostituito.'))return;await put('vault',data);vault=data;masterKey=null;markBackup();lockScreen('unlock');toast('Backup importato. Sblocca con la tua password principale.')}catch(e){toast('Importazione non riuscita: '+e.message)}}
function clientId(){return localStorage.getItem('ais_google_client_id')||''}
function setDriveMessage(s){$('driveMessage').textContent=s}
function initDrive(){ $('googleClientId').value=clientId();if(clientId()&&window.google?.accounts?.oauth2){tokenClient=google.accounts.oauth2.initTokenClient({client_id:clientId(),scope:'https://www.googleapis.com/auth/drive.file',callback:async(resp)=>{if(resp.error){setDriveMessage('Autorizzazione non riuscita: '+resp.error);return}driveToken=resp.access_token;$('driveBadge').textContent='Collegato';$('driveBadge').classList.add('good');$('driveActions').classList.remove('hidden');setDriveMessage('Google Drive collegato. Scegli Carica backup oppure Ripristina da Drive. Il token resta solo in memoria.')}})}}
function connectDrive(){if(!clientId())return toast('Inserisci prima l’ID client Google');if(!window.google?.accounts?.oauth2)return toast('Servizio Google non ancora caricato: riprova tra qualche secondo');initDrive();tokenClient.requestAccessToken({prompt:'consent'})}
async function driveFetch(url,opts={}){const r=await fetch(url,{...opts,headers:{Authorization:'Bearer '+driveToken,...(opts.headers||{})}});if(!r.ok)throw Error('Google Drive: '+r.status+' '+await r.text());return r.status===204?null:r.json()}
async function findFolder(){if(driveFolderId)return driveFolderId;const q=encodeURIComponent("name='AiSwitcher' and mimeType='application/vnd.google-apps.folder' and trashed=false");const r=await driveFetch('https://www.googleapis.com/drive/v3/files?q='+q+'&fields=files(id,name)');driveFolderId=r.files?.[0]?.id;if(!driveFolderId){const f=await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'AiSwitcher',mimeType:'application/vnd.google-apps.folder'})});driveFolderId=f.id}return driveFolderId}
function b64(bytes){return bytesToB64(new Uint8Array(bytes))}
function unb64(value){return b64ToBytes(value)}
async function deriveKey(pass,salt){const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(pass),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:KDF_ITERATIONS,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
async function aesEncrypt(key,bytes){const iv=crypto.getRandomValues(new Uint8Array(12));const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes);return {iv:b64(iv),data:b64(data)}}
async function aesDecrypt(key,wrapped){return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(wrapped.iv)},key,unb64(wrapped.data)))}
async function makeWrappedKey(masterRaw,secret){const salt=crypto.getRandomValues(new Uint8Array(16)),wrapKey=await deriveKey(secret,salt),wrapped=await aesEncrypt(wrapKey,masterRaw);return {salt:b64(salt),...wrapped}}
async function unwrapMaster(wrap,secret){const key=await deriveKey(secret,unb64(wrap.salt));return await aesDecrypt(key,wrap)}
function randomRecoveryCode(){const bytes=crypto.getRandomValues(new Uint8Array(24));return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('').toUpperCase().match(/.{1,8}/g).join('-')}
async function createVault(password){const masterRaw=crypto.getRandomValues(new Uint8Array(32)),recovery=randomRecoveryCode();vault={app:'AiSwitcher Vault',version:2,passwordWrap:await makeWrappedKey(masterRaw,password),recoveryWrap:await makeWrappedKey(masterRaw,recovery.replaceAll('-','')),payload:null,createdAt:new Date().toISOString()};unlockedMasterRaw=masterRaw;masterKey=await crypto.subtle.importKey('raw',masterRaw,{name:'AES-GCM'},false,['encrypt','decrypt']);if(legacyData){projects=legacyData.projects||[];accounts=legacyData.accounts||[];conversations=legacyData.conversations||[];attachments=legacyData.attachments||[];legacyData=null}else{projects=[];accounts=[];conversations=[];attachments=[]}await persistVault();await Promise.all(['projects','accounts','conversations'].map(k=>del(k)));return recovery}
async function persistVault(){if(!masterKey)throw Error('Archivio bloccato');const bytes=new TextEncoder().encode(JSON.stringify(snapshot()));vault.payload=await aesEncrypt(masterKey,bytes);await put('vault',vault);try{localStorage.setItem('ais_last_change',Date.now())}catch{}}
async function unlockWith(secret,mode='password'){const wrapped=mode==='recovery'?vault.recoveryWrap:vault.passwordWrap;const raw=await unwrapMaster(wrapped,mode==='recovery'?secret.replaceAll('-','').toUpperCase():secret);const candidate=await crypto.subtle.importKey('raw',raw,{name:'AES-GCM'},false,['encrypt','decrypt']);const plain=await aesDecrypt(candidate,vault.payload);const data=JSON.parse(new TextDecoder().decode(plain));if(data.app!=='AiSwitcher')throw Error('Archivio non valido');masterKey=candidate;unlockedMasterRaw=raw;projects=data.projects||[];accounts=data.accounts||[];conversations=data.conversations||[];attachments=data.attachments||[];render();$('lockScreen').classList.add('hidden');$('appShell').classList.remove('hidden');armLockTimer();$('storageStatus').textContent='Archivio cifrato su questo dispositivo'}
function lockScreen(mode='unlock'){clearTimeout(lockTimer);masterKey=null;if(unlockedMasterRaw)unlockedMasterRaw.fill(0);unlockedMasterRaw=null;$('lockPassword').value='';$('lockPassword2').value='';$('pendingPassword').value='';projects=[];accounts=[];conversations=[];attachments=[];closeModal();$('appShell').classList.add('hidden');$('lockScreen').classList.remove('hidden');const hasVault=!!vault; if(mode==='setup'||!hasVault){$('lockPassword2').classList.remove('hidden');$('lockPassword').autocomplete='new-password';$('lockTitle').textContent='Crea il tuo archivio privato';$('lockIntro').textContent='Scegli una password principale. I dati saranno cifrati sul dispositivo.';$('lockPasswordLabel').textContent='Password principale (almeno 12 caratteri)';$('recoveryUnlock').classList.add('hidden');$('lockSubmit').textContent='Crea archivio';$('lockSubmit').dataset.mode='setup';$('lockStep').textContent='Nuovo archivio · passo 1 di 3: scegli la password';$('importLock').classList.remove('hidden')}else{$('lockStep').textContent='';$('importLock').classList.add('hidden');$('lockPassword2').classList.add('hidden');$('lockPassword').autocomplete='current-password';$('lockTitle').textContent='Sblocca AiSwitcher';$('lockIntro').textContent='Inserisci la password principale per accedere al tuo archivio cifrato.';$('lockPasswordLabel').textContent='Password principale';$('recoveryUnlock').classList.remove('hidden');$('lockSubmit').textContent='Sblocca archivio';$('lockSubmit').dataset.mode='unlock'}}
function armLockTimer(){clearTimeout(lockTimer);lockTimer=setTimeout(()=>lockNow(),LOCK_AFTER_MS)}
function lockNow(){if(!masterKey)return;lockScreen('unlock');toast('Archivio bloccato per inattività')}
function attachActivity(){['pointerdown','keydown','touchstart','click'].forEach(ev=>document.addEventListener(ev,()=>{if(masterKey)armLockTimer()},{passive:true}));document.addEventListener('visibilitychange',()=>{if(document.hidden&&masterKey){clearTimeout(lockTimer);lockTimer=setTimeout(()=>lockNow(),Math.min(LOCK_AFTER_MS,60000))}})}
function showRecovery(code){$('lockStep').textContent='Nuovo archivio · passo 2 di 3: salva la chiave di recupero';$('recoveryCode').textContent=code;$('recoveryPanel').classList.remove('hidden');$('lockForm').classList.add('hidden');$('confirmRecovery').checked=false;$('recoveryContinue').disabled=true}
$('confirmRecovery').onchange=()=>{$('recoveryContinue').disabled=!$('confirmRecovery').checked};$('recoveryContinue').onclick=()=>{ $('recoveryPanel').classList.add('hidden');$('lockForm').classList.remove('hidden');$('lockPassword').value='';$('lockPassword2').value='';$('lockPassword2').classList.add('hidden');$('lockPasswordLabel').textContent='Password principale';$('lockSubmit').dataset.mode='unlock';$('lockSubmit').textContent='Entra in AiSwitcher';$('lockTitle').textContent='Archivio creato';$('lockStep').textContent='Nuovo archivio · passo 3 di 3: entra';$('lockIntro').textContent='Conserva la chiave di recupero: non sarà mostrata di nuovo.';unlockWithSetupPending()};
let setupCreated=false;async function unlockWithSetupPending(){setupCreated=true;await unlockWith($('pendingPassword').value,'password');$('pendingPassword').value=''}
$('lockSubmit').onclick=async()=>{const mode=$('lockSubmit').dataset.mode,pass=$('lockPassword').value;try{if(mode==='setup'){if(pass.length<12)throw Error('Scegli una password di almeno 12 caratteri.');if(pass!==$('lockPassword2').value)throw Error('Le password non coincidono.');$('lockSubmit').disabled=true;const code=await createVault(pass);$('pendingPassword').value=pass;showRecovery(code);return}if(!pass)throw Error('Inserisci la password.');$('lockSubmit').disabled=true;await unlockWith(pass,'password');$('lockPassword').value='';toast('Archivio sbloccato')}catch(e){masterKey=null;unlockedMasterRaw=null;toast('Impossibile sbloccare: password errata o archivio danneggiato.');}finally{$('lockSubmit').disabled=false}};
$('importFileLock').onchange=e=>e.target.files[0]&&importBackup(e.target.files[0]);
$('recoveryUnlock').onclick=async()=>{const code=prompt('Inserisci la chiave di recupero di 48 caratteri esadecimali (con o senza trattini):');if(!code)return;try{await unlockWith(code,'recovery');$('lockPassword').value='';toast('Archivio recuperato')}catch{masterKey=null;unlockedMasterRaw=null;toast('Chiave di recupero non valida')}};
async function syncDrive(){if(!driveToken)return toast('Collega prima Google Drive');try{setDriveMessage('Preparazione del backup cifrato…');const folder=await findFolder();if(!vault?.payload)throw Error('Archivio non pronto');const q=encodeURIComponent("name='ai-switcher-backup.json' and '"+folder+"' in parents and trashed=false");const found=await driveFetch('https://www.googleapis.com/drive/v3/files?q='+q+'&fields=files(id)');const existing=found.files?.[0];const meta={name:'ai-switcher-backup.json',mimeType:'application/json',...(existing?{}:{parents:[folder]})};const bytes=new TextEncoder().encode(JSON.stringify(vault));const startUrl=existing?'https://www.googleapis.com/upload/drive/v3/files/'+existing.id+'?uploadType=resumable':'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable';setDriveMessage('Apertura trasferimento sicuro…');const start=await fetch(startUrl,{method:existing?'PATCH':'POST',headers:{Authorization:'Bearer '+driveToken,'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':'application/json','X-Upload-Content-Length':String(bytes.length)},body:JSON.stringify(meta)});if(!start.ok)throw Error('Google Drive: '+start.status+' '+await start.text());const uploadUrl=start.headers.get('Location');if(!uploadUrl)throw Error('Google Drive non ha restituito l’indirizzo di caricamento');setDriveMessage('Caricamento backup cifrato ('+formatBytes(bytes.length)+')…');const uploaded=await fetch(uploadUrl,{method:'PUT',headers:{Authorization:'Bearer '+driveToken,'Content-Type':'application/json'},body:bytes});if(!uploaded.ok)throw Error('Caricamento Drive: '+uploaded.status+' '+await uploaded.text());setDriveMessage('Backup cifrato, comprese le risorse allegate, aggiornato sul tuo Google Drive.');markBackup();toast('Backup sincronizzato')}catch(e){setDriveMessage('Errore di sincronizzazione: '+e.message);toast('Sincronizzazione non riuscita')}}
async function restoreDrive(){if(!driveToken)return toast('Collega prima Google Drive');if(!confirm('Scaricare il backup cifrato? L’archivio locale verrà sostituito.'))return;try{setDriveMessage('Ricerca del backup su Drive…');const folder=await findFolder();const q=encodeURIComponent("name='ai-switcher-backup.json' and '"+folder+"' in parents and trashed=false");const found=await driveFetch('https://www.googleapis.com/drive/v3/files?q='+q+'&fields=files(id)');if(!found.files?.length)throw Error('Backup non trovato nella cartella AiSwitcher');const file=await driveFetch('https://www.googleapis.com/drive/v3/files/'+found.files[0].id+'?alt=media');if(file.app!=='AiSwitcher Vault'||file.version!==2)throw Error('Formato backup non riconosciuto');await put('vault',file);vault=file;masterKey=null;setDriveMessage('Backup scaricato. Sblocca l’archivio con la tua password principale.');markBackup();lockScreen('unlock');toast('Backup ripristinato: inserisci la password')}catch(e){setDriveMessage('Ripristino non riuscito: '+e.message);toast('Ripristino non riuscito')}}
function changePassword(){if(!masterKey||!unlockedMasterRaw)return toast('Sblocca prima l’archivio');showModal(`<h2>Cambia password principale</h2><p class="muted" style="font-size:12px">La chiave di recupero continuerà a funzionare anche dopo il cambio password.</p><div class="form-field"><label>Nuova password (almeno 12 caratteri)</label><input id="newVaultPassword" type="password" autocomplete="new-password"></div><div class="form-field"><label>Ripeti la nuova password</label><input id="repeatVaultPassword" type="password" autocomplete="new-password"></div><div class="modal-actions"><button class="secondary" onclick="closeModal()">Annulla</button><button class="primary" id="saveVaultPassword">Aggiorna password</button></div>`);$('saveVaultPassword').onclick=async()=>{const a=$('newVaultPassword').value,b=$('repeatVaultPassword').value;if(a.length<12)return toast('La password deve contenere almeno 12 caratteri');if(a!==b)return toast('Le password non coincidono');try{vault.passwordWrap=await makeWrappedKey(unlockedMasterRaw,a);await put('vault',vault);closeModal();toast('Password principale aggiornata')}catch(e){toast('Non è stato possibile aggiornare la password')}}}
function disconnectDrive(){driveToken=null;driveFolderId=null;$('driveBadge').textContent='Non collegato';$('driveBadge').classList.remove('good');$('driveActions').classList.add('hidden');setDriveMessage('Google Drive scollegato.');}
async function clearData(){if(confirm('Eliminare definitivamente l’archivio cifrato da questo browser? Assicurati di avere un backup se vuoi conservarlo.')){await del('vault');await Promise.all(['projects','accounts','conversations'].map(k=>del(k)));vault=null;masterKey=null;unlockedMasterRaw=null;projects=[];accounts=[];conversations=[];attachments=[];lockScreen('setup');toast('Archivio locale eliminato')}}
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tab,.view').forEach(x=>x.classList.remove('active'));b.classList.add('active');$(b.dataset.tab).classList.add('active')});
['newProject','newProjectTop','firstProject'].forEach(id=>$(id).onclick=newProject);$('addAccount').onclick=addAccount;$('exportBtn').onclick=()=>{if(vault?.payload){download(vault,'ai-switcher-backup-cifrato.json');markBackup();toast('Backup scaricato: conservalo fuori dal browser')}else toast('Archivio non disponibile')};$('importFile').onchange=e=>e.target.files[0]&&importBackup(e.target.files[0]);$('saveClientId').onclick=()=>{localStorage.setItem('ais_google_client_id',$('googleClientId').value.trim());initDrive();toast('ID client salvato in questo browser')};$('connectDrive').onclick=connectDrive;$('syncDrive').onclick=syncDrive;$('restoreDrive').onclick=restoreDrive;$('disconnectDrive').onclick=disconnectDrive;$('clearData').onclick=clearData;$('lockNowBtn').onclick=()=>lockNow();$('changePasswordBtn').onclick=changePassword;
const copyExtractHomeBtn=$('copyExtractHomeBtn'), viewExtractHomeBtn=$('viewExtractHomeBtn');
if(copyExtractHomeBtn)copyExtractHomeBtn.onclick=()=>copyTextSafe(EXTRACT_PROMPT_TEMPLATE,null,'Prompt di estrazione copiato: incollalo nell’assistente in scadenza');
if(viewExtractHomeBtn)viewExtractHomeBtn.onclick=()=>openExtractPromptModal();
let deferredInstall=null;
const isIOS=/iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const isStandalone=()=>window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;if(!isStandalone())$('installBtn').classList.remove('hidden')});
window.addEventListener('appinstalled',()=>{deferredInstall=null;$('installBtn').classList.add('hidden');toast('App installata')});
if(isIOS&&!isStandalone())$('installBtn').classList.remove('hidden');
$('installBtn').onclick=async()=>{
  if(deferredInstall){deferredInstall.prompt();await deferredInstall.userChoice.catch(()=>{});deferredInstall=null;$('installBtn').classList.add('hidden');return}
  showModal(`<h2>Installa AiSwitcher</h2><p class="muted" style="font-size:13px">${isIOS?'Su iPhone/iPad apri il sito in Safari, tocca il pulsante Condividi, poi “Aggiungi a Home”. L’app si aprirà a schermo intero.':'Usa il menu del browser e scegli “Installa app” o “Aggiungi a schermata Home”.'}</p><div class="modal-actions"><button class="primary" onclick="closeModal()">Ho capito</button></div>`);
};
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
(async()=>{db=await openDB();vault=await get('vault');if(!vault){const oldProjects=await get('projects'),oldAccounts=await get('accounts'),oldConversations=await get('conversations');if(oldProjects||oldAccounts||oldConversations)legacyData={projects:oldProjects||[],accounts:oldAccounts||[],conversations:oldConversations||[]};lockScreen('setup')}else lockScreen('unlock');initDrive();attachActivity();})().catch(e=>{console.error(e);toast('Errore inizializzazione archivio')});
