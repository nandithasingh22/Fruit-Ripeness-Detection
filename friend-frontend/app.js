const $=id=>document.getElementById(id);
let batches=[], reviews=[], reviewStats={count:0,average:null};
let currentQrId=null, uploadedImage=null, scanner=null, charts={}, selectedRole=null, currentUser=null, pendingBatchId=null;
const MAX_UPLOAD_BYTES=8*1024*1024, MAX_IMAGE_SIDE=800, JPEG_QUALITY=0.9, PREDICT_TIMEOUT_MS=60000;
// All data lives on the server. Same-origin calls; the login session is an httpOnly cookie.
async function api(path,{method='GET',body,form,timeoutMs=20000}={}){
 const opt={method,credentials:'same-origin',headers:{}};
 if(form)opt.body=form;else if(body!==undefined){opt.headers['Content-Type']='application/json';opt.body=JSON.stringify(body)}
 const ctrl=new AbortController();opt.signal=ctrl.signal;const timer=setTimeout(()=>ctrl.abort(),timeoutMs);
 let res,data=null;
 try{res=await fetch('/api'+path,opt);try{data=await res.json()}catch{}}
 catch(e){const timedOut=e.name==='AbortError';const err=new Error(timedOut?'The request took too long. Please try again.':'Cannot reach the server. Please check that it is running.');err.code=timedOut?'timeout':'network';throw err}
 finally{clearTimeout(timer)}
 if(!res.ok){
  if(res.status===401&&currentUser&&!path.startsWith('/auth/')){showLogin();toast('Your session has expired. Please sign in again.')}
  const err=new Error((data&&data.error)||'Request failed ('+res.status+').');err.status=res.status;err.code=data&&data.code;throw err;
 }
 return data;
}
let publicBase='';
api('/config').then(c=>{publicBase=c.publicBaseUrl||''}).catch(()=>{});
async function loadBatches(){batches=(await api('/batches')).batches}
async function loadReviews(){const d=await api('/reviews');reviews=d.reviews;reviewStats={count:d.count,average:d.average}}
function toast(msg){const t=$('toast');t.textContent=msg;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600)}
let authMode='signin';
function setAuthMode(mode){authMode=mode;const signup=mode==='signup';$('showSignIn').classList.toggle('active',!signup);$('showSignUp').classList.toggle('active',signup);$('signupNameField').classList.toggle('hidden',!signup);$('loginName').required=signup;$('loginName').placeholder=selectedRole==='farmer'?'Your registered farm name':'Enter your full name';$('userId').placeholder=signup?'Create a login ID':'Enter your login ID';$('password').placeholder=signup?'Create a password (min. 8 characters)':'Enter your password';$('password').autocomplete=signup?'new-password':'current-password';$('authSubmit').innerHTML=signup?'Create account <span>→</span>':'Sign in to workspace <span>→</span>';$('authHint').textContent=signup?(selectedRole==='farmer'?'Use your farm name as your full name. Retailers link batches to you by this exact name.':'Create an account for the selected role.'):'Sign in with your registered account for this role.';$('loginForm').reset();$('password').type='password';$('togglePassword').textContent='Show'}
$('showSignIn').onclick=()=>setAuthMode('signin');$('showSignUp').onclick=()=>setAuthMode('signup');
function selectLoginRole(role){selectedRole=role;$('rolePicker').classList.add('hidden');$('roleLogin').classList.remove('hidden');const labels={farmer:['FARMER ACCESS','Farmer login','Sign in or create an account to view batch-wise retailer prices and profit.'],retailer:['RETAILER ACCESS','Retailer login','Sign in or create an account to manage fruit batches and quality records.'],customer:['CUSTOMER ACCESS','Customer login','Sign in or create an account to scan batch reports and share your review.']};$('loginRoleEyebrow').textContent=labels[role][0];$('loginTitle').textContent=labels[role][1];$('loginSubtitle').textContent=labels[role][2];setAuthMode('signin')}
$('backToRoles').onclick=()=>{$('roleLogin').classList.add('hidden');$('rolePicker').classList.remove('hidden');selectedRole=null};
function enterWorkspace(user){selectedRole=user.role;currentUser={role:user.role,loginId:user.loginId,fullName:user.fullName};$('loginPage').classList.add('hidden');$('workspace').classList.remove('hidden');$('userAvatar').textContent=(user.fullName||user.loginId)[0].toUpperCase();document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('hidden',b.dataset.page!==user.role));$('sideNav').classList.remove('hidden');showPage(user.role);if(user.role==='customer'){$('reviewName').value=user.fullName;if(pendingBatchId){showReport(pendingBatchId);pendingBatchId=null}}}
function showLogin(){$('workspace').classList.add('hidden');$('loginPage').classList.remove('hidden');$('roleLogin').classList.add('hidden');$('rolePicker').classList.remove('hidden');$('loginForm').reset();selectedRole=null;currentUser=null;batches=[];resetAiCard();stopScanner();}
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();const loginId=$('userId').value.trim(),password=$('password').value,fullName=$('loginName').value.trim(),signup=authMode==='signup';if(!selectedRole||!loginId||!password)return toast('Please enter your login details.');if(signup&&!fullName)return toast('Please enter your full name.');const btn=$('authSubmit');btn.disabled=true;try{if(signup){await api('/auth/register',{method:'POST',body:{role:selectedRole,loginId,password,fullName}});await api('/auth/logout',{method:'POST'}).catch(()=>{});setAuthMode('signin');$('userId').value=loginId;$('password').focus();toast('Account successfully created! Please sign in to continue.')}else{const {user}=await api('/auth/login',{method:'POST',body:{role:selectedRole,loginId,password}});enterWorkspace(user)}}catch(err){toast(err.message)}finally{btn.disabled=false}});
$('togglePassword').onclick=()=>{$('password').type=$('password').type==='password'?'text':'password';$('togglePassword').textContent=$('password').type==='password'?'Show':'Hide'};
document.querySelectorAll('.logout').forEach(btn=>btn.onclick=async()=>{try{await api('/auth/logout',{method:'POST'})}catch{}showLogin()});
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>{if(currentUser&&b.dataset.page===currentUser.role)showPage(b.dataset.page)}));
function showPage(page){if(currentUser&&page!==currentUser.role)return toast('This workspace is not available for the selected login.');stopScanner();document.querySelectorAll('.page-content').forEach(p=>p.classList.add('hidden'));$(page+'Page').classList.remove('hidden');document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===page));const names={roles:'Overview',retailer:'Retailer workspace',farmer:'Farmer insights',customer:'Customer portal'};$('crumbCurrent').textContent=names[page];$('topHeading').textContent=page==='roles'?'Good afternoon':names[page];if(page==='retailer')loadBatches().then(renderRetailer).catch(e=>toast(e.message));if(page==='farmer')loadBatches().then(renderFarmer).catch(e=>toast(e.message));if(page==='customer'){if(currentUser)$('reviewName').value=currentUser.fullName;loadReviews().then(renderReviews).catch(e=>toast(e.message));checkRipenessService()}window.scrollTo(0,0)}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function fruitEmoji(f){return ({banana:'🍌',mango:'🥭'}[String(f).toLowerCase()]||'🍌')}
function stat(label,value,foot,icon){return `<div class="stat-card"><div class="stat-top">${label}<span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`}
function renderRetailer(){let total=batches.reduce((a,b)=>a+Number(b.quantity||0),0);$('retailerStats').innerHTML=stat('Active fruit batches',batches.length,'Traceable batch records','▦')+stat('Total available stock',total.toLocaleString()+' kg','Across all listed batches','◫')+stat('Grade A batches',batches.filter(b=>b.grade==='A').length,'Premium quality grade','✳')+stat('Fruit varieties',new Set(batches.map(b=>b.fruit)).size,'Currently in inventory','♧');let fruits=[...new Set(batches.map(b=>b.fruit))];$('fruitFilter').innerHTML='<option value="">All fruits</option>'+fruits.map(f=>`<option>${esc(f)}</option>`).join('');renderBatchRows()}
function renderBatchRows(){let q=($('batchSearch').value||'').toLowerCase(),f=$('fruitFilter').value;let rows=batches.filter(b=>(String(b.id||'').toLowerCase().includes(q)||String(b.fruit||'').toLowerCase().includes(q))&&(!f||b.fruit===f));$('batchTable').innerHTML=rows.map(b=>`<tr><td><div class="fruit-cell"><span class="fruit-thumb">${fruitEmoji(b.fruit)}</span><div><strong>${esc(b.fruit)}</strong><small>${esc(b.variety)}</small></div></div></td><td><strong class="id-pill">${esc(b.id||'Not assigned')}</strong></td><td>${esc(b.batch||'—')}</td><td>${Number(b.quantity).toLocaleString()} kg</td><td>${esc(b.freshness)}</td><td><span class="grade grade-${b.grade}">Grade ${b.grade}</span></td><td><button class="action-btn" onclick="openQr('${b.id}')">QR</button><button class="action-btn" onclick="viewBatch('${b.id}')">View</button><button class="action-btn" onclick="editBatch('${b.id}')">Edit</button><button class="action-btn" onclick="deleteBatch('${b.id}')">×</button></td></tr>`).join('');$('emptyBatches').classList.toggle('hidden',rows.length>0)}
$('batchSearch').addEventListener('input',renderBatchRows);$('fruitFilter').addEventListener('change',renderBatchRows);
async function loadFarmers(){try{$('farmerList').innerHTML=(await api('/farmers')).farmers.map(n=>`<option value="${esc(n)}">`).join('')}catch{}}
function openBatchForm(batch=null){$('batchModal').classList.remove('hidden');$('batchForm').reset();$('editingId').value=batch?.id||'';$('batchModalTitle').textContent=batch?'Edit batch details':'Add a new batch';$('fruitId').value=batch?.id||'Assigned when saved';$('fruitName').value=batch?.fruit||'';$('fruitVariety').value=batch?.variety||'';$('supplier').value=batch?.supplier||'';$('batchNumber').value=batch?.batch||'';$('quantity').value=batch?.quantity??'';$('shelfLife').value=batch?.shelfLife||'';$('storageTemp').value=batch?.storageTemp??'';$('packagingDate').value=batch?.packagingDate||new Date().toISOString().slice(0,10);$('freshness').value=batch?.freshness||'Very fresh';$('qualityGrade').value=batch?.grade||'A';$('brixRows').innerHTML='';(batch?.readings||['','','']).forEach(v=>addBrixRow(v));$('sweetness').value=batch?.sweetness??'';$('farmerPrice').value=batch?.farmerPrice??'';$('retailPrice').value=batch?.retailPrice??'';$('retailerName').value=batch?.retailer||currentUser?.fullName||'';calcBrix();loadFarmers()}
function closeBatch(){ $('batchModal').classList.add('hidden') }
$('closeBatchModal').onclick=closeBatch;$('cancelBatch').onclick=closeBatch;$('batchModal').addEventListener('click',e=>{if(e.target===$('batchModal'))closeBatch()});
function addBrixRow(value=''){let n=$('brixRows').children.length+1;let row=document.createElement('div');row.className='brix-row';row.innerHTML=`<span>Sample ${n}</span><input type="number" min="0" max="100" step="0.1" placeholder="e.g. 12.5" value="${value}" class="brix-input"><span>°Bx</span><button type="button" class="remove-reading">×</button>`;row.querySelector('input').addEventListener('input',calcBrix);row.querySelector('button').onclick=()=>{row.remove();renumberRows();calcBrix()};$('brixRows').appendChild(row)}
function renumberRows(){[...$('brixRows').children].forEach((r,i)=>r.querySelector('span').textContent='Sample '+(i+1))}
$('addReading').onclick=()=>addBrixRow();
function calcBrix(){let vals=[...document.querySelectorAll('.brix-input')].map(i=>Number(i.value)).filter(v=>Number.isFinite(v)&&v>0);let avg=vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;$('brixAverage').textContent=avg===null?'— °Bx':avg.toFixed(1)+' °Bx';$('sweetness').value=avg===null?'':avg.toFixed(1)}
$('batchForm').onsubmit=async e=>{e.preventDefault();const readings=[...document.querySelectorAll('.brix-input')].map(i=>Number(i.value)).filter(v=>Number.isFinite(v)&&v>0);if(!readings.length)return toast('Enter at least one valid Brix sample.');const editing=$('editingId').value;const data={fruit:$('fruitName').value.trim(),variety:$('fruitVariety').value.trim(),supplier:$('supplier').value.trim(),batch:$('batchNumber').value.trim(),quantity:Number($('quantity').value),shelfLife:$('shelfLife').value.trim(),packagingDate:$('packagingDate').value,storageTemp:Number($('storageTemp').value),freshness:$('freshness').value,grade:$('qualityGrade').value,readings,farmerPrice:Number($('farmerPrice').value),retailPrice:Number($('retailPrice').value),retailer:$('retailerName').value.trim()};try{const r=await api(editing?'/batches/'+encodeURIComponent(editing):'/batches',{method:editing?'PUT':'POST',body:data});closeBatch();await loadBatches();renderRetailer();openQr(r.batch.id);toast(editing?'Batch updated successfully.':'Batch saved successfully.')}catch(err){toast(err.message)}};
function qrPayload(id){const base=publicBase||(location.origin+location.pathname.replace(/[^/]*$/,''));return base.replace(/\/+$/,'')+'/#batch='+encodeURIComponent(id)}
function openQr(id){currentQrId=id;$('qrModal').classList.remove('hidden');$('qrCode').innerHTML='';$('qrBatchLabel').textContent=id;const payload=qrPayload(id);$('qrLink').textContent=payload;const local=!publicBase&&/^(localhost|127\.|\[?::1)/.test(location.hostname);$('qrHint').textContent='This QR code points to "'+location.hostname+'", so it only opens on this computer. To scan it with a phone, set PUBLIC_BASE_URL in backend/.env (see the README), restart, and generate the QR again.';$('qrHint').classList.toggle('hidden',!local);if(window.QRCode)new QRCode($('qrCode'),{text:payload,width:240,height:240,colorDark:'#16372a',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M});else $('qrCode').textContent='QR library unavailable. Batch ID: '+id}
$('closeQr').onclick=()=>$('qrModal').classList.add('hidden');$('qrModal').onclick=e=>{if(e.target===$('qrModal'))$('qrModal').classList.add('hidden')};
// PNG with a white margin ("quiet zone") around the code: phone and file scanners read it far more reliably.
function qrPngDataUrl(){const el=$('qrCode').querySelector('canvas')||$('qrCode').querySelector('img');if(!el)return null;const size=el.width||el.naturalWidth||240,pad=28,c=document.createElement('canvas');c.width=c.height=size+pad*2;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.imageSmoothingEnabled=false;x.drawImage(el,pad,pad,size,size);return c.toDataURL('image/png')}
$('downloadQr').onclick=()=>{const url=qrPngDataUrl();if(!url)return toast('QR code is not ready.');const a=document.createElement('a');a.href=url;a.download=currentQrId+'-QR.png';document.body.appendChild(a);a.click();a.remove()};
$('printQr').onclick=()=>{const src=qrPngDataUrl();if(!src)return;let w=window.open('');if(!w)return toast('Please allow pop-ups to print the label.');w.document.write(`<html><body style="font-family:Arial;text-align:center;padding:35px"><h2>Verdant · Fruit Quality</h2><img src="${src}" width="260"><h3>${esc(currentQrId)}</h3><p>Scan to view this batch's quality report</p></body></html>`);w.document.close();w.focus();setTimeout(()=>w.print(),400)};

function editBatch(id){let b=batches.find(x=>x.id===id);if(b)openBatchForm(b)}
async function deleteBatch(id){if(!confirm('Delete batch '+id+'? This cannot be undone.'))return;try{await api('/batches/'+encodeURIComponent(id),{method:'DELETE'});await loadBatches();renderRetailer();toast('Batch deleted.')}catch(err){toast(err.message)}}
function viewBatch(id){let b=batches.find(x=>x.id===id);if(!b)return;$('detailContent').innerHTML=`<span class="eyebrow">BATCH DETAILS</span><h2 style="font:700 23px Manrope">${fruitEmoji(b.fruit)} ${esc(b.fruit)} <span class="grade grade-${b.grade}">Grade ${b.grade}</span></h2><p class="muted">${esc(b.id)} · ${esc(b.batch)} · ${esc(b.variety)}</p><div class="report-grid">${reportItems(b)}</div><div class="report-brix"><b>Brix information</b><p>Samples: ${b.readings.map(x=>x.toFixed(1)+'°Bx').join(' · ')}<br>Average: ${b.sweetness}°Bx</p></div><div class="detail-actions"><button class="btn btn-outline" onclick="openQr('${b.id}')">Download QR</button><button class="btn btn-primary" onclick="editBatch('${b.id}');$('detailModal').classList.add('hidden')">Edit batch</button></div>`;$('detailModal').classList.remove('hidden')}
$('closeDetail').onclick=()=>$('detailModal').classList.add('hidden');$('detailModal').onclick=e=>{if(e.target===$('detailModal'))$('detailModal').classList.add('hidden')};
function reportItems(b){return [['Shelf life',b.shelfLife],['Packaging date',b.packagingDate],['Storage temperature',b.storageTemp+' °C'],['Freshness',b.freshness],['Sweetness',b.sweetness+' °Bx'],['Quality grade','Grade '+b.grade],['Fruit variety',b.variety],['Fruit ID',b.id],['Batch ID',b.batch],['Supplier / Farmer',b.supplier]] .map(([k,v])=>`<div class="report-item"><small>${k}</small><strong>${esc(v)}</strong></div>`).join('')}
function renderFarmer(){
 const body=$('farmerTable');
 const fruitIdQuery=($('farmerFruitIdSearch')?.value||'').trim().toLowerCase();
 const varietyQuery=($('farmerVarietySearch')?.value||'').trim().toLowerCase();
 const batchQuery=($('farmerBatchSearch')?.value||'').trim().toLowerCase();
 const rows=batches.filter(b=>
  String(b.id||'').toLowerCase().includes(fruitIdQuery)&&
  String(b.variety||'').toLowerCase().includes(varietyQuery)&&
  String(b.batch||'').toLowerCase().includes(batchQuery)
 );
 if(!rows.length){
  body.innerHTML='';
  $('farmerEmpty').classList.remove('hidden');
  const hasSearch=fruitIdQuery||varietyQuery||batchQuery;
  $('farmerEmpty').textContent=hasSearch?'No batches match the search details.':'No batches are linked to your farm name yet. Retailers link a batch to you by entering your registered name as the supplier.';
  return;
 }
 $('farmerEmpty').classList.add('hidden');
 body.innerHTML=rows.map(b=>{
  const farmerPrice=Number(b.farmerPrice)||0,retailPrice=Number(b.retailPrice)||0,qty=Number(b.quantity)||0;
  const profitPerKg=retailPrice-farmerPrice,margin=farmerPrice>0?profitPerKg/farmerPrice*100:0,totalBatchProfit=profitPerKg*qty;
  return `<tr><td><div class="fruit-cell"><span class="fruit-thumb">${fruitEmoji(b.fruit)}</span><strong>${esc(b.fruit)}</strong></div></td><td><strong>${esc(b.id||'—')}</strong></td><td>${esc(b.variety||'—')}</td><td>${esc(b.batch||'—')}</td><td>${esc(b.retailer||'—')}</td><td>${qty.toLocaleString('en-IN')} kg</td><td><span class="grade grade-${esc(b.grade)}">Grade ${esc(b.grade)}</span></td><td>${Number(b.sweetness||0).toFixed(1)} °Bx</td><td>₹${farmerPrice.toFixed(2)}</td><td><strong>₹${retailPrice.toFixed(2)}</strong></td><td><b>₹${profitPerKg.toFixed(2)}</b></td><td><b>${margin.toFixed(1)}%</b></td><td><b>₹${totalBatchProfit.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}</b></td></tr>`;
 }).join('');
}
$('farmerFruitIdSearch').addEventListener('input',renderFarmer);
$('farmerVarietySearch').addEventListener('input',renderFarmer);
$('farmerBatchSearch').addEventListener('input',renderFarmer);
$('lookupBatch').onclick=()=>{let id=$('manualBatchId').value.trim();if(!id)return toast('Enter a batch ID first.');showReport(id)};
function reportHtml(b,rv){
 const cells=[['Shelf life',b.shelfLife],['Packaging date',b.packagingDate],['Storage temperature',b.storageTemp+' °C'],['Freshness',b.freshness],['Average sweetness (Brix)',b.sweetness+' °Bx'],['Quality grade','Grade '+b.grade],['Farmer / supplier',b.supplier],['Retailer',b.retailer||'—']];
 const reviews=rv&&rv.count?`<div class="report-brix"><b>Customer reviews for this batch · ${'★'.repeat(Math.round(rv.average))} ${Number(rv.average).toFixed(1)} (${rv.count})</b>${rv.items.slice(0,3).map(r=>`<p><b>${esc(r.name)}</b> <span class="stars">${'★'.repeat(r.rating)}${'☆'.repeat(5-r.rating)}</span><br>${esc(r.comment)}</p>`).join('')}</div>`:'<p class="muted" style="font-size:11px;margin-top:12px">No customer reviews for this batch yet.</p>';
 return `<div class="report-header"><div><span class="eyebrow">VERDANT QUALITY PASSPORT</span><h2>${fruitEmoji(b.fruit)} ${esc(b.fruit)} · ${esc(b.variety)}</h2><div class="report-meta">Fruit ID: ${esc(b.id)} &nbsp; / &nbsp; Batch: ${esc(b.batch)}</div></div><span class="grade grade-${esc(b.grade)}">Grade ${esc(b.grade)}</span></div><div class="report-grid">${cells.map(([k,v])=>`<div class="report-item"><small>${esc(k)}</small><strong>${esc(v)}</strong></div>`).join('')}</div><details class="report-brix"><summary>Inspection information · ${b.readings.length} Brix sample${b.readings.length===1?'':'s'}</summary><p>Refractometer readings recorded by the retailer: ${b.readings.map(x=>Number(x).toFixed(1)+' °Bx').join(' · ')}<br><b>Average Brix: ${esc(b.sweetness)} °Bx</b></p></details>${reviews}<p class="muted" style="font-size:10px;margin-top:15px">This report shows the information recorded for this specific batch. Photo-based ripeness estimates are available separately in the customer portal and are not part of a batch record.</p>`}
async function loadReport(id,box){box.classList.remove('hidden');box.innerHTML='<div class="ai-loading"><span class="ai-spinner"></span> Loading report…</div>';try{const d=await api('/public/batches/'+encodeURIComponent(id));box.innerHTML=reportHtml(d.batch,d.reviews);return true}catch(err){box.innerHTML='<div class="empty-state">'+esc([404,409].includes(err.status)?err.message:'Could not load the report: '+err.message)+'</div>';return false}}
async function showReport(id){const box=$('qualityReport');await loadReport(id,box);box.scrollIntoView({behavior:'smooth',block:'start'})}
async function openPublicReport(id){$('publicModal').classList.remove('hidden');$('publicSignIn').classList.toggle('hidden',!!currentUser);await loadReport(id,$('publicReportBody'))}
function closePublicReport(){$('publicModal').classList.add('hidden')}
$('closePublic').onclick=closePublicReport;$('publicClose').onclick=closePublicReport;$('publicModal').addEventListener('click',e=>{if(e.target===$('publicModal'))closePublicReport()});$('publicSignIn').onclick=closePublicReport;
// ---------- QR scanning: live camera, or an uploaded QR image ----------
// Accepts a Verdant label ("<address>/#batch=FR-1003") or a bare Fruit ID. Anything else is not ours.
function parseBatchRef(text){const t=String(text||'').trim();if(/^FR-\d{1,9}$/i.test(t))return t.toUpperCase();try{const u=new URL(t);if(!/^https?:$/.test(u.protocol))return null;const m=u.hash.match(/^#batch=([^&]+)/);if(!m)return null;const id=decodeURIComponent(m[1]).trim();return /^[A-Za-z0-9._-]{1,40}$/.test(id)?id:null}catch{return null}}
function cameraErrorMessage(err){const t=String((err&&(err.name||err.message))||err);
 if(/NotAllowed|Permission|denied/i.test(t))return 'Camera permission was denied. Allow camera access for this site (lock icon in the address bar) and try again, or use "Scan from a QR image" or type the batch ID.';
 if(/NotFound|DevicesNotFound|device not found|no camera/i.test(t))return 'No camera was found on this device. Use "Scan from a QR image" or type the batch ID.';
 if(/NotReadable|TrackStart|in use/i.test(t))return 'The camera is being used by another app. Close that app and try again.';
 return 'The camera could not be started. Use "Scan from a QR image" or type the batch ID.'}
async function stopScanner(){const sc=scanner;scanner=null;$('reader').classList.add('hidden');$('stopScan').classList.add('hidden');if(sc){try{await sc.stop()}catch{}try{sc.clear()}catch{}}}
let lastBadQr=0;
$('startScan').onclick=async()=>{
 if(!window.Html5Qrcode)return toast('The scanner library could not load. Use "Scan from a QR image" or type the batch ID.');
 if(!window.isSecureContext)return toast('Camera scanning needs HTTPS or http://localhost. Open the app at http://localhost:3000, or use "Scan from a QR image".');
 if(scanner)return;
 const sc=new Html5Qrcode('reader');scanner=sc;$('reader').classList.remove('hidden');$('stopScan').classList.remove('hidden');
 try{await sc.start({facingMode:'environment'},{fps:10,qrbox:{width:220,height:220}},async decoded=>{
   if(scanner!==sc)return;const ref=parseBatchRef(decoded);
   if(!ref){if(Date.now()-lastBadQr>3000){lastBadQr=Date.now();toast('This QR code is not a Verdant batch label.')}return}
   await stopScanner();$('manualBatchId').value=ref;showReport(ref)},()=>{})}
 catch(err){await stopScanner();toast(cameraErrorMessage(err))}};
$('stopScan').onclick=()=>stopScanner();
$('scanImageInput').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;
 if(!window.Html5Qrcode)return toast('The scanner library could not load. Type the batch ID instead.');
 if(!/^image\//.test(f.type))return toast('Please choose an image file (PNG or JPG) that shows a QR code.');
 if(f.size>8*1024*1024)return toast('That image is too large. The maximum size is 8 MB.');
 await stopScanner();const sc=new Html5Qrcode('qrFileReader');
 try{const text=await sc.scanFile(f,false);const ref=parseBatchRef(text);if(!ref)toast('This QR code is not a Verdant batch label.');else{$('manualBatchId').value=ref;showReport(ref)}}
 catch{toast('No QR code could be found in that image. Try a sharper, well-lit picture of the whole code.')}
 finally{try{sc.clear()}catch{}}};
// ---------- Image upload, preparation and analysis ----------
let analysing=false;
function validateImageFile(file){
 const okType=['image/jpeg','image/png'].includes(file.type)||(!file.type&&/\.(jpe?g|png)$/i.test(file.name));
 if(!file.size)return 'That file is empty. Please choose another image.';
 if(!okType)return 'Please choose a JPG or PNG image.';
 if(file.size>MAX_UPLOAD_BYTES)return 'That image is too large. The maximum size is 8 MB.';
 return null;
}
async function decodeImage(file){
 if(window.createImageBitmap){try{const bmp=await createImageBitmap(file,{imageOrientation:'from-image'});return{source:bmp,width:bmp.width,height:bmp.height,close:()=>bmp.close&&bmp.close()}}catch{}}
 return await new Promise((resolve,reject)=>{const url=URL.createObjectURL(file),im=new Image();im.onload=()=>resolve({source:im,width:im.naturalWidth,height:im.naturalHeight,close:()=>URL.revokeObjectURL(url)});im.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('decode'))};im.src=url});
}
// Resize so the longest side is at most ~800 px (never enlarged), then re-encode as JPEG at 0.9 quality.
async function prepareImage(file){
 let img;try{img=await decodeImage(file)}catch{throw new Error('That image could not be read. Please choose another JPG or PNG.')}
 try{
  if(!img.width||!img.height)throw new Error('empty');
  const scale=Math.min(1,MAX_IMAGE_SIDE/Math.max(img.width,img.height));
  const w=Math.max(1,Math.round(img.width*scale)),h=Math.max(1,Math.round(img.height*scale));
  const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.drawImage(img.source,0,0,w,h);
  const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',JPEG_QUALITY));
  if(!blob)throw new Error('encode');
  return blob;
 }catch{throw new Error('The image could not be processed. Please try a different photo.')}
 finally{img.close()}
}
function resetImage(){uploadedImage=null;const prev=$('imagePreview');if(prev.dataset.url){URL.revokeObjectURL(prev.dataset.url);delete prev.dataset.url}prev.removeAttribute('src');prev.classList.add('hidden');$('fruitImage').value='';$('analyseImage').disabled=true;$('aiResults').classList.add('hidden');$('aiResults').innerHTML=''}
function resetAiCard(){resetImage();$('aiFruit').value='';$('aiBatch').value='';analysing=false;$('analyseImage').textContent='Analyse image'}
$('fruitImage').onchange=async e=>{const file=e.target.files[0];if(!file)return;const problem=validateImageFile(file);if(problem){resetImage();return toast(problem)}
 try{(await decodeImage(file)).close()}catch{resetImage();return toast('That image could not be read. Please choose another JPG or PNG.')}
 resetImage();uploadedImage=file;const prev=$('imagePreview'),url=URL.createObjectURL(file);prev.dataset.url=url;prev.src=url;prev.classList.remove('hidden');$('analyseImage').disabled=false};

// Is the prediction service reachable? Asked once each time the customer page opens.
async function checkRipenessService(){const el=$('aiServiceStatus');el.className='ai-service';el.textContent='Checking prediction service…';try{const r=await api('/ripeness/health',{timeoutMs:12000});el.className='ai-service '+(r.available?'up':'down');el.textContent=r.available?'Prediction service: online':(r.configured?'Prediction service is offline right now. You can still try; it may be starting up.':'Prediction service is not set up yet.')}catch{el.className='ai-service down';el.textContent='Prediction service status unknown.'}}

const cap=s=>String(s||'').charAt(0).toUpperCase()+String(s||'').slice(1);
const prettyStage=s=>String(s||'').replace(/_/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2');
const msgBox=m=>`<div class="ai-message">${esc(m)}</div>`;
function ripenessHtml(p,fruit){
 const head=`<div class="ai-block-title">Ripeness &amp; sweetness <small>image-based estimate</small></div>`;
 if(p.status==='ok')return `<div class="ai-card-result ok">${head}<div class="ai-facts"><div><small>Fruit</small><b>${fruitEmoji(fruit)} ${esc(cap(fruit))}</b></div><div><small>Ripeness stage</small><b>${esc(prettyStage(p.stage))}</b></div><div><small>Estimated sweetness</small><b>About ${esc(Number(p.brix).toFixed(1))} °Brix</b></div><div><small>Sweetness</small><b>${esc(p.sweetness_label)}</b></div></div>${msgBox(p.message)}<p class="ai-note">This is an estimate made from the photo, not a laboratory measurement.</p></div>`;
 if(p.status==='possibly_spoiled')return `<div class="ai-card-result warn">${head}<div class="ai-status">⚠ Possibly spoiled</div>${msgBox(p.message)}</div>`;
 if(p.status==='not_sure')return `<div class="ai-card-result info">${head}<div class="ai-status">The model is not sure about this photo</div>${msgBox(p.message)}<button type="button" class="btn btn-outline btn-small" data-ai="another">Try another image</button></div>`;
 return `<div class="ai-card-result err">${head}<div class="ai-status">The photo could not be analysed</div>${msgBox(p.message)}<button type="button" class="btn btn-outline btn-small" data-ai="another">Choose another image</button></div>`;
}
function serviceErrorHtml(err){
 const retry=err.status===400?'':'<button type="button" class="btn btn-outline btn-small" data-ai="retry">Try again</button>';
 return `<div class="ai-card-result err"><div class="ai-block-title">Ripeness &amp; sweetness</div><div class="ai-status">${err.code==='timeout'?'The prediction took too long':err.code==='unavailable'||err.code==='network'?'Prediction service unavailable':'Prediction could not be completed'}</div>${msgBox(err.message)}${retry}</div>`;
}
function spoiledBannerHtml(rip){
 const spoiled=rip.status==='fulfilled'&&rip.value.prediction&&rip.value.prediction.status==='possibly_spoiled';
 return spoiled?'<div class="ai-banner err"><b>⚠ The AI model reported possible spoilage.</b> See the message below.</div>':'';
}

async function runAnalysis(){
 if(analysing)return;
 if(!uploadedImage)return toast('Please choose a fruit image first.');
 const fruit=$('aiFruit').value;
 if(!['mango','banana'].includes(fruit))return toast('Please select Mango or Banana first.');
 analysing=true;const btn=$('analyseImage');btn.disabled=true;btn.textContent='Analysing…';
 const box=$('aiResults');box.classList.remove('hidden');box.innerHTML='<div class="ai-loading"><span class="ai-spinner"></span> Analysing your fruit...</div>';
 try{
  let blob;try{blob=await prepareImage(uploadedImage)}catch(err){box.innerHTML=serviceErrorHtml(Object.assign(err,{status:400}));return}
  const mk=()=>{const fd=new FormData();fd.append('image',blob,'photo.jpg');return fd};
  const fdR=mk();fdR.append('fruit',fruit);const ref=$('aiBatch').value.trim();if(ref)fdR.append('batch',ref);
  const [rip]=await Promise.allSettled([api('/ripeness',{method:'POST',form:fdR,timeoutMs:PREDICT_TIMEOUT_MS})]);
  const html=spoiledBannerHtml(rip)+'<div class="ai-section-title">AI ripeness &amp; sweetness prediction <small>model from your friend\'s API</small></div>'+(rip.status==='fulfilled'?ripenessHtml(rip.value.prediction,fruit):serviceErrorHtml(rip.reason));
  box.innerHTML=html;
 }finally{analysing=false;btn.textContent='Analyse image';btn.disabled=!uploadedImage}
}
$('analyseImage').onclick=runAnalysis;
$('aiResults').addEventListener('click',e=>{const b=e.target.closest('[data-ai]');if(!b)return;if(b.dataset.ai==='retry')return runAnalysis();resetImage();$('fruitImage').click()});
$('reviewForm').onsubmit=async e=>{e.preventDefault();if(!currentUser||currentUser.role!=='customer')return toast('Please sign in as a customer before submitting a review.');try{await api('/reviews',{method:'POST',body:{fruit:$('reviewFruit').value,batch:$('reviewBatch').value,rating:Number($('reviewRating').value),comment:$('reviewComment').value}});$('reviewForm').reset();$('reviewName').value=currentUser.fullName;await loadReviews();renderReviews();toast('Thank you for sharing your review!')}catch(err){toast(err.message)}};
function renderReviews(){const n=reviewStats.count;$('ratingSummary').innerHTML=(n?reviewStats.average.toFixed(1):'—')+' <small>Average · '+n+' reviews</small>';$('reviewsList').innerHTML=reviews.length?reviews.map(r=>`<div class="review-item"><div style="display:flex;justify-content:space-between"><strong>${esc(r.name)} <span class="muted">· ${esc(r.fruit)}</span></strong><span class="stars">${'★'.repeat(r.rating)}${'☆'.repeat(5-r.rating)}</span></div><p>${esc(r.comment)}</p><small class="muted">${esc(r.batch||'Batch not specified')} · ${esc(new Date(r.createdAt).toLocaleDateString())}</small></div>`).join(''):'<p class="muted" style="font-size:11px">No reviews yet. Be the first to share your experience.</p>'}
function handleBatchLink(){const m=location.hash.match(/batch=([^&]+)/);if(!m)return;let id;try{id=decodeURIComponent(m[1])}catch{return}
 if(currentUser&&currentUser.role==='customer'){showPage('customer');showReport(id);return}
 // Everyone else sees the public report straight away; a visitor can then sign in as a customer to review it.
 if(!currentUser){pendingBatchId=id;$('loginPage').classList.remove('hidden');$('workspace').classList.add('hidden');$('rolePicker').classList.remove('hidden');$('roleLogin').classList.add('hidden')}
 openPublicReport(id)}
window.addEventListener('hashchange',handleBatchLink);
// On load: restore an existing session (httpOnly cookie), then honour a scanned QR link if present.
(async()=>{let user=null;try{user=(await api('/auth/me')).user}catch{}const hasLink=location.hash.includes('batch=');if(user){if(hasLink&&user.role==='customer'){pendingBatchId=decodeURIComponent(location.hash.match(/batch=([^&]+)/)[1])}enterWorkspace(user);if(hasLink&&user.role!=='customer')handleBatchLink()}else if(hasLink)handleBatchLink()})();
