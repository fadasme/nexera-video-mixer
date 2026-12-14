import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import ManualMixer from './ManualMixer';
import ExternalDisplay from './ExternalDisplay';
import './console.css';
import './mobile.css';
import './video-preview.css';
import './layout-fix.css';
import './modes.css';
import './compact-console.css';
import './auth.css';
import YoutubePlayerPreview from './YoutubePlayerPreview';
const LIBRARY_STORAGE_KEY='nexera-youtube-library-v1';
function formatDuration(seconds){
 if(!seconds)return 'Duración desconocida';
 const s=Math.max(0,Math.floor(seconds)),h=Math.floor(s/3600),m=Math.floor((s%3600)/60),sec=s%60;
 return h>0?`${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`:`${m}:${String(sec).padStart(2,'0')}`;
}
function readSavedLibrary(userId){
 try{
   const saved=JSON.parse(localStorage.getItem(`${LIBRARY_STORAGE_KEY}:${userId}`)||'{}');
   return {items:Array.isArray(saved.items)?saved.items:[],sources:Array.isArray(saved.sources)?saved.sources:[]};
 }catch{return {items:[],sources:[]}}
}
function normalizePlaylistUrl(raw){
 let value=raw.trim().replaceAll('\\&','&').replaceAll('\\_','_');
 const markdown=value.match(/^\[[^\]]*\]\((https?:\/\/[^)]+)\)$/);
 if(markdown)value=markdown[1];
 let parsed;
 try{parsed=new URL(value)}catch{throw Error('El enlace no parece válido. Pega la URL completa de YouTube.')}
 const host=parsed.hostname.toLowerCase().replace(/^www\./,'');
 const listId=parsed.searchParams.get('list');
 if(!['youtube.com','m.youtube.com','music.youtube.com','youtube-nocookie.com'].includes(host)||!listId){
   throw Error('Ese enlace no contiene una playlist de YouTube. Usa un enlace con “list=…”.');
 }
 return `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`;
}
async function api(path,body,method){
 const init=method?{method}:{};
 if(body!==undefined){init.method=init.method||'POST';init.headers={'Content-Type':'application/json'};init.body=JSON.stringify(body)}
 const r=await fetch('/api'+path,init);
 let d;try{d=await r.json()}catch{throw Error('API no disponible. Comprueba Uvicorn.')}
 if(!r.ok){const error=Error(typeof d.detail==='string'?d.detail:'Solicitud inválida');error.status=r.status;throw error}return d;
}
function generatePassword(length=16){
 const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*';
 const bytes=new Uint32Array(length);
 crypto.getRandomValues(bytes);
 return Array.from(bytes,n=>alphabet[n%alphabet.length]).join('');
}
function LoginScreen({onLogin}){
 const [username,U]=useState(''),[password,P]=useState(''),[error,E]=useState(''),[busy,B]=useState(false);
 async function submit(event){event.preventDefault();B(true);E('');try{const result=await api('/auth/login',{username,password});onLogin(result.user)}catch(e){E(e.message)}finally{B(false)}}
 return <main className="auth-shell"><form className="auth-card" onSubmit={submit}><div className="brand">✦ NEXERA VIDEO MIXER</div><h1>Iniciar sesión</h1><p>Ingresa con tu usuario de Nexera.</p><label>Usuario<input autoComplete="username" value={username} onChange={e=>U(e.target.value)} required autoFocus/></label><label>Contraseña<input type="password" autoComplete="current-password" value={password} onChange={e=>P(e.target.value)} required/></label>{error&&<p className="auth-error" role="alert">{error}</p>}<button className="auth-submit" disabled={busy}>{busy?'Ingresando…':'Iniciar sesión'}</button></form></main>
}
function AdminUsers({authUser,onBack}){
 const [users,U]=useState([]),[username,N]=useState(''),[password,P]=useState(''),[role,R]=useState('user'),[showPass,SP]=useState(false);
 const [search,SQ]=useState(''),[resetId,RI]=useState(null),[resetPass,RP]=useState(''),[confirmDelete,CD]=useState(null);
 const [error,E]=useState(''),[message,M]=useState(''),[busy,B]=useState(false);
 async function refresh(){try{const result=await api('/admin/users');U(result.users);E('')}catch(e){E(e.message)}}
 useEffect(()=>{refresh()},[]);
 async function create(event){
  event.preventDefault();B(true);E('');M('');
  try{await api('/admin/users',{username,password,role});N('');P('');R('user');M(`Usuario ${username} creado.`);await refresh()}
  catch(e){E(e.message)}finally{B(false)}
 }
 async function toggleActive(item){
  B(true);E('');M('');
  try{await api(`/admin/users/${item.id}`,{active:!item.active},'PATCH');M(item.active?`Cuenta ${item.username} desactivada y sesiones cerradas.`:`Cuenta ${item.username} activada.`);await refresh()}
  catch(e){E(e.message)}finally{B(false)}
 }
 async function toggleRole(item){
  const nextRole=item.role==='admin'?'user':'admin';
  B(true);E('');M('');
  try{await api(`/admin/users/${item.id}`,{role:nextRole},'PATCH');M(`Rol de ${item.username} actualizado a ${nextRole==='admin'?'Administrador':'Usuario'}.`);await refresh()}
  catch(e){E(e.message)}finally{B(false)}
 }
 async function submitReset(event,item){
  event.preventDefault();B(true);E('');M('');
  try{await api(`/admin/users/${item.id}/password`,{password:resetPass},'POST');RI(null);RP('');M(`Contraseña de ${item.username} actualizada y sesiones anteriores cerradas.`);await refresh()}
  catch(e){E(e.message)}finally{B(false)}
 }
 async function removeUser(item){
  B(true);E('');M('');
  try{await api(`/admin/users/${item.id}`,undefined,'DELETE');CD(null);M(`Cuenta ${item.username} eliminada.`);await refresh()}
  catch(e){E(e.message)}finally{B(false)}
 }
 const filtered=users.filter(item=>item.username.toLowerCase().includes(search.trim().toLowerCase()));
 const activeCount=users.filter(u=>u.active).length;
 const adminCount=users.filter(u=>u.role==='admin'&&u.active).length;
 return <section className="admin-panel">
  <div className="admin-heading">
   <div><p className="section-title">ADMINISTRACIÓN DE USUARIOS</p><h1>Cuentas de Nexera</h1></div>
   <div className="admin-stats">
    <span><strong>{users.length}</strong> total</span>
    <span><strong>{activeCount}</strong> activas</span>
    <span><strong>{adminCount}</strong> admins</span>
    <button className="admin-back-btn" onClick={onBack}>← Volver al mixer</button>
   </div>
  </div>
  {error&&<p className="auth-error" role="alert">{error}</p>}
  {message&&<p className="auth-success" role="status">{message}</p>}
  <div className="admin-grid">
   <form className="admin-create" onSubmit={create}>
    <h2>Nueva cuenta</h2>
    <label>Nombre de usuario<input minLength="3" maxLength="40" placeholder="ej. dj.carlos" autoComplete="off" value={username} onChange={e=>N(e.target.value)} required/></label>
    <label>Rol
     <select value={role} onChange={e=>R(e.target.value)}>
      <option value="user">Usuario (solo mixer)</option>
      <option value="admin">Administrador (mixer + usuarios)</option>
     </select>
    </label>
    <label>Contraseña inicial
     <div className="admin-pass-row">
      <input type={showPass?'text':'password'} minLength="12" maxLength="256" autoComplete="new-password" value={password} onChange={e=>P(e.target.value)} required/>
      <button type="button" onClick={()=>SP(v=>!v)}>{showPass?'Ocultar':'Ver'}</button>
      <button type="button" onClick={()=>{P(generatePassword());SP(true)}}>Generar</button>
     </div>
     <small>Mínimo 12 caracteres; compártela con el usuario por un canal seguro.</small>
    </label>
    <button className="auth-submit" disabled={busy}>{busy?'Creando…':'Crear cuenta'}</button>
   </form>
   <div className="admin-list">
    <div className="admin-list-head">
     <h2>Cuentas existentes ({filtered.length})</h2>
     <input className="admin-search" aria-label="Buscar usuario" placeholder="Filtrar por usuario…" value={search} onChange={e=>SQ(e.target.value)}/>
    </div>
    {filtered.length===0&&<p className="admin-empty">No hay usuarios que coincidan con el filtro.</p>}
    {filtered.map(item=>{
     const isSelf=item.id===authUser.id;
     const created=item.created_at?new Date(item.created_at*1000).toLocaleDateString('es-CL'):'—';
     return <article className={'admin-user-card'+(item.active?'':' is-inactive')} key={item.id}>
      <div className="admin-user-main">
       <div className="admin-user-title">
        <strong>{item.username}</strong>
        {isSelf&&<span className="admin-pill pill-self">Tu cuenta</span>}
        <span className={'admin-pill '+(item.role==='admin'?'pill-admin':'pill-user')}>{item.role==='admin'?'Administrador':'Usuario'}</span>
        <span className={'admin-pill '+(item.active?'pill-active':'pill-disabled')}>{item.active?'Activa':'Desactivada'}</span>
       </div>
       <small className="admin-user-meta">Creada: {created} · {item.active_sessions||0} sesión(es) activa(s)</small>
      </div>
      <div className="admin-user-actions">
       <button type="button" disabled={busy} onClick={()=>{RI(resetId===item.id?null:item.id);RP('');CD(null)}}>{resetId===item.id?'Cancelar clave':'Cambiar clave'}</button>
       {!isSelf&&<>
        <button type="button" disabled={busy} onClick={()=>toggleRole(item)}>{item.role==='admin'?'Pasar a usuario':'Hacer admin'}</button>
        <button type="button" disabled={busy} onClick={()=>toggleActive(item)}>{item.active?'Desactivar':'Activar'}</button>
        {confirmDelete===item.id?<>
         <button type="button" className="btn-danger" disabled={busy} onClick={()=>removeUser(item)}>Confirmar</button>
         <button type="button" disabled={busy} onClick={()=>CD(null)}>No</button>
        </>:<button type="button" className="btn-danger-outline" disabled={busy} onClick={()=>{CD(item.id);RI(null)}}>Eliminar</button>}
       </>}
      </div>
      {resetId===item.id&&<form className="admin-reset-form" onSubmit={e=>submitReset(e,item)}>
       <input type="text" minLength="12" maxLength="256" placeholder="Nueva contraseña (mín. 12 caracteres)" value={resetPass} onChange={e=>RP(e.target.value)} required/>
       <button type="button" onClick={()=>RP(generatePassword())}>Generar</button>
       <button type="submit" className="btn-primary" disabled={busy||resetPass.length<12}>Guardar clave</button>
      </form>}
     </article>;
    })}
   </div>
  </div>
 </section>;
}
function MixerApp({authUser,onLogout}){
 const [deckA,setDeckA]=useState(null),[deckB,setDeckB]=useState(null),[queueA,setQueueA]=useState([]),[queueB,setQueueB]=useState([]);
 const [mode,setMode]=useState('manual');
 const [url,U]=useState('https://www.youtube.com/playlist?list=PLeaHQ62DeBe0');
 const [savedLibrary]=useState(()=>readSavedLibrary(authUser.id));
 const [adminMode,setAdminMode]=useState(false);
 const [playlistOpen,setPlaylistOpen]=useState(false);
 const [items,I]=useState(savedLibrary.items),[sources,SetSources]=useState(savedLibrary.sources),[chosen,C]=useState([]),[query,Q]=useState('');
 const [librarySynced,setLibrarySynced]=useState(false);
 const [playedIds,setPlayedIds]=useState(()=>new Set());
 const [status,S]=useState('Carga una playlist'),[busy,B]=useState(false),[job,J]=useState(null),[duration,D]=useState(60),[aspect,A]=useState('16:9');
 const [outputChannel]=useState(()=>typeof BroadcastChannel==='undefined'?null:new BroadcastChannel('nexera-video-output'));
 useEffect(()=>{
   let cancelled=false;
   api('/library').then(remote=>{
     if(cancelled)return;
     if(Array.isArray(remote.items)&&remote.items.length>0){
       I(remote.items);
       SetSources(Array.isArray(remote.sources)?remote.sources:[]);
     }else if(savedLibrary.items.length>0){
       api('/library',{items:savedLibrary.items,sources:savedLibrary.sources},'PUT').catch(()=>{});
     }
     setLibrarySynced(true);
   }).catch(()=>{if(!cancelled)setLibrarySynced(true)});
   return()=>{cancelled=true};
 },[authUser.id]);
 useEffect(()=>{
   try{localStorage.setItem(`${LIBRARY_STORAGE_KEY}:${authUser.id}`,JSON.stringify({items,sources}))}catch{}
   if(!librarySynced)return;
   const timer=setTimeout(()=>{api('/library',{items,sources},'PUT').catch(()=>{})},600);
   return()=>clearTimeout(timer);
 },[items,sources,authUser.id,librarySynced]);
 useEffect(()=>()=>outputChannel?.close(),[outputChannel]);
 useEffect(()=>{
   if(!outputChannel)return;
   const publish=()=>outputChannel.postMessage({type:'render',src:job?.status==='complete'?'/api/renders/'+job.id+'/video':null});
   const reply=event=>{if(event.data?.type==='request-state')publish()};
   outputChannel.addEventListener('message',reply);publish();
   return()=>outputChannel.removeEventListener('message',reply);
 },[outputChannel,job]);
 useEffect(()=>{
 if(!job||!['queued','running'].includes(job.status))return;
 let stopped=false;const timer=setTimeout(async()=>{try{const j=await api('/renders/'+job.id);if(!stopped){J(j);S(j.message);if(['complete','failed'].includes(j.status))B(false)}}catch(e){if(!stopped){S(e.message);B(false)}}},1500);
 return()=>{stopped=true;clearTimeout(timer)};
 },[job]);
 async function load(){
   let playlistUrl;
   try{playlistUrl=normalizePlaylistUrl(url)}catch(e){S(e.message);return}
   B(true);S('Leyendo playlist…');
   try{
     const d=await api('/youtube/playlist',{url:playlistUrl});
     const known=new Set(items.map(item=>item.id));
     const added=d.items.filter(item=>!known.has(item.id));
     I(current=>[...current,...added]);
     SetSources(current=>current.includes(playlistUrl)?current:[...current,playlistUrl]);
     setPlaylistOpen(false);
     S(added.length?`${added.length} canciones nuevas agregadas.`:'No se encontraron canciones nuevas. Puede que ya estuvieran en la biblioteca o que YouTube no muestre videos en esta playlist.');
   }catch(e){S(e.message)}
   finally{B(false)}
 }
 async function generate(){B(true);try{const j=await api('/renders',{ids:chosen.map(x=>x.id),duration:Number(duration),aspect});J(j);S(j.message)}catch(e){S(e.message);B(false)}}
 function markPlayed(id){if(!id)return;setPlayedIds(prev=>prev.has(id)?prev:new Set([...prev,id]))}
 function addToDeck(deck,track){const setQueue=deck==='A'?setQueueA:setQueueB;const current=deck==='A'?deckA:deckB;const youtubeTrack={...track,provider:'youtube'};if(!current){(deck==='A'?setDeckA:setDeckB)(youtubeTrack);markPlayed(track.id);return}setQueue(q=>!q.some(item=>item.id===track.id)?[...q,youtubeTrack]:q)}
 function advanceDeck(deck,index=0){
   const queue=deck==='A'?queueA:queueB;
   const next=queue[index];if(!next)return;
   (deck==='A'?setDeckA:setDeckB)({...next,autoplay:true});
   markPlayed(next.id);
   (deck==='A'?setQueueA:setQueueB)(q=>q.filter(item=>item.id!==next.id));
 }
 function move(i,n){const a=[...chosen];[a[i],a[i+n]]=[a[i+n],a[i]];C(a)}
 function openOutput(){const target=new URL(window.location.href);target.searchParams.set('output','1');const popup=window.open(target,'nexera-external-output','popup,width=1280,height=800');if(!popup)S(`El navegador bloqueó la ventana. Permite ventanas emergentes para ${window.location.host}.`);else popup.focus()}
 const library=<aside className="browser"><div className="section-title library-toolbar"><strong>BIBLIOTECA</strong><span>{items.length} pistas · {sources.length} listas{playedIds.size>0?` · ${playedIds.size} tocadas`:''}</span>{playedIds.size>0&&<button type="button" onClick={()=>setPlayedIds(new Set())}>Limpiar historial</button>}{items.length>0&&<button aria-expanded={playlistOpen} aria-controls="playlist-form" onClick={()=>setPlaylistOpen(v=>!v)}>{playlistOpen?'Cerrar':'＋ Agregar playlist'}</button>}</div>
 {(playlistOpen||!items.length)&&<form id="playlist-form" className="playlist-form" onSubmit={e=>{e.preventDefault();load()}}><input aria-label="Enlace de playlist de YouTube" placeholder="Enlace de playlist pública u oculta…" value={url} onChange={e=>U(e.target.value)}/><button disabled={busy} type="submit">{busy?'Cargando…':'Cargar'}</button>{items.length>0&&<button type="button" disabled={busy} onClick={()=>{I([]);SetSources([]);C([]);setPlayedIds(new Set());S('Biblioteca vaciada. Pega otra playlist para comenzar.')}}>Vaciar biblioteca</button>}</form>}
 <input aria-label="Buscar canciones" placeholder="Buscar canciones…" value={query} onChange={e=>Q(e.target.value)}/>
 {items.filter(x=>x.title.toLowerCase().includes(query.toLowerCase())).map((x,i)=><div className={'track'+(playedIds.has(x.id)?' is-played-track':'')} key={x.id+i}><span>{x.title}<small>{formatDuration(x.duration)}{x.embeddable===false&&<em className="no-embed-tag"> · 🔒 Bloquea embed</em>}{playedIds.has(x.id)&&<em className="played-tag"> · ✓ Tocada</em>}</small></span>{mode==='manual'?<><button onClick={()=>addToDeck('A',{...x})}>{deckA?'Cola A':'Cargar A'}</button><button onClick={()=>addToDeck('B',{...x})}>{deckB?'Cola B':'Cargar B'}</button></>:<button title={chosen.length>=25?'Máximo 25 canciones por mezcla':'Añadir a la mezcla'} disabled={busy||chosen.some(s=>s.id===x.id)||chosen.length>=25} onClick={()=>C([...chosen,x])}>＋</button>}</div>)}
 </aside>;
 const automaticTimeline=<section className="timeline"><div className="section-title">ORDEN DE LAS FUENTES {chosen.length>0&&<span>{chosen.length}/25 seleccionadas</span>}</div><p>Usa ＋ junto a las canciones para agregarlas aquí. Máximo 25 canciones por mezcla; duración final hasta 10 minutos.</p>
 {chosen.map((x,i)=><div className="track" key={x.id}><span>{i+1}. {x.title}</span><button disabled={busy||!i} onClick={()=>move(i,-1)}>↑</button><button disabled={busy||i===chosen.length-1} onClick={()=>move(i,1)}>↓</button><button disabled={busy} onClick={()=>C(chosen.filter(s=>s.id!==x.id))}>Quitar</button></div>)}
 {!chosen.length&&<p className="render-hint">Primero carga una playlist y agrega al menos una canción con ＋.</p>}
 {job&&<p className={'render-message '+(job.status==='failed'?'is-error':'')} role={job.status==='failed'?'alert':'status'}>{job.status==='queued'?'En cola… ':''}{job.status==='running'?'Procesando… ':''}{job.message}</p>}
 <p><label>Duración (segundos) <input type="number" min="1" max="600" value={duration} disabled={busy} onChange={e=>D(e.target.value)}/></label></p><label>Formato <select value={aspect} disabled={busy} onChange={e=>A(e.target.value)}>{['16:9','9:16','1:1'].map(x=><option key={x}>{x}</option>)}</select></label>
 <button className="generate" disabled={busy||!chosen.length||duration<1||duration>600} onClick={generate}>{busy?'PROCESANDO…':!chosen.length?'AGREGA CANCIONES PARA GENERAR':'GENERAR MEZCLA'}</button>
 </section>;
 return <main>
 <header><div className="brand">✦ NEXERA VIDEO MIXER</div><div className="project">{mode==='manual'?'Mixer manual':'Montaje automático'}</div><span className="session-user">{authUser.username} · {authUser.role==='admin'?'Administrador':'Usuario'}</span>{authUser.role==='admin'&&<button onClick={()=>setAdminMode(true)}>Administrar usuarios</button>}<button onClick={onLogout}>Cerrar sesión</button><button className="external-output-button" onClick={openOutput}>ABRIR SALIDA EXTERNA</button>{mode==='automatic'&&job?.status==='complete'&&<a href={'/api/renders/'+job.id+'/video'} download="nexera.mp4">DESCARGAR MP4</a>}</header>
 {adminMode?<AdminUsers authUser={authUser} onBack={()=>setAdminMode(false)}/>:<>
 <nav className="mode-switch" aria-label="Modo de trabajo"><button className={mode==='manual'?'active':''} aria-pressed={mode==='manual'} onClick={()=>setMode('manual')}>MIXER MANUAL</button><button className={mode==='automatic'?'active':''} aria-pressed={mode==='automatic'} onClick={()=>setMode('automatic')}>MEZCLA AUTOMÁTICA</button></nav>
 {mode==='manual'?<div className="performance-layout"><ManualMixer deckA={deckA} deckB={deckB} queueA={queueA} queueB={queueB} onQueueA={setQueueA} onQueueB={setQueueB} onAdvanceA={index=>advanceDeck('A',index)} onAdvanceB={index=>advanceDeck('B',index)} outputChannel={outputChannel}/><div className="workspace manual-library">{library}</div></div>:<div className="workspace automatic-workspace">{library}{automaticTimeline}</div>}
 {mode==='automatic'&&job?.status==='complete'&&<section className="render-preview"><div className="section-title">ÚLTIMO MONTAJE</div><video controls src={'/api/renders/'+job.id+'/video'} style={{width:'100%',maxHeight:260}}/></section>}
 <footer><span role="status">{status}</span></footer></> }</main>
}
function App(){
 const [user,U]=useState(null),[state,S]=useState('loading'),[error,E]=useState('');
 useEffect(()=>{api('/auth/me').then(result=>{U(result.user);S('ready')}).catch(e=>{if(e.status===401){S('ready')}else{E(e.message);S('error')}})},[]);
 async function logout(){try{await api('/auth/logout',{})}finally{U(null)}}
 if(state==='loading')return <main className="auth-shell"><p>Comprobando sesión…</p></main>;
 if(state==='error')return <main className="auth-shell"><section className="auth-card"><h1>No se pudo conectar</h1><p>{error}</p><button onClick={()=>window.location.reload()}>Reintentar</button></section></main>;
 if(!user)return <LoginScreen onLogin={U}/>;
 return new URLSearchParams(window.location.search).has('output')?<ExternalDisplay/>:<MixerApp authUser={user} onLogout={logout}/>;
}
const root=createRoot(document.getElementById('root'));
if(import.meta.env.DEV&&new URLSearchParams(window.location.search).get('youtube-preview')==='1')root.render(<YoutubePlayerPreview/>);
else root.render(<App/>);
