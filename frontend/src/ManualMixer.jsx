import React, {useCallback, useEffect, useRef, useState} from 'react';
import './mixer.css';
import MidiPanel from './MidiPanel';
import YoutubePlayer from './YoutubePlayer';
import {attachDeckAudio, decodeWaveform} from './audioEngine';

const clock = n => {
  const s = Math.max(0, Math.floor(Number(n) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}` : `${m}:${String(sec).padStart(2,'0')}`;
};

function waveformBars(seedText, count = 64) {
  let hash = 2166136261;
  const text = seedText || 'nexera-default';
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return Array.from({length: count}, (_, i) => {
    const x = Math.sin((hash & 0xffff) * 0.013 + i * 0.55) * 0.5 + Math.cos(i * 0.23 + (hash >>> 16) * 0.01) * 0.5;
    const energy = Math.abs(Math.sin(i * 0.14 + (hash % 17))) * 0.45 + Math.abs(x) * 0.55;
    return Math.round(18 + Math.min(1, energy) * 80);
  });
}

function LedMeter({label, level, active, accent}) {
  const segments = 10;
  const lit = active ? Math.max(1, Math.round(level * segments)) : 0;
  return <div className={'led-meter'+(active?' is-live':'')} aria-label={`Nivel ${label} ${Math.round(level*100)}%`}>
    <div className="led-stack">
      {Array.from({length: segments}, (_, idx) => {
        const pos = segments - idx;
        const zone = pos >= 9 ? 'peak' : pos >= 7 ? 'warn' : 'ok';
        return <i key={pos} className={'led-seg '+zone+(pos <= lit ? ' is-lit' : '')} style={pos <= lit && zone === 'ok' ? {background: accent} : undefined}/>;
      })}
    </div>
    <span>{label}</span>
  </div>;
}

function Deck({name, gain, muted, track, command, volume, queue=[], onVolume, onOutputUpdate, onLevelUpdate, onAdvance, onQueueChange}) {
  const player=useRef(null);
  const audioChain=useRef(null);
  const [source,setSource]=useState(null), [playing,setPlaying]=useState(false);
  const [position,setPosition]=useState(0), [duration,setDuration]=useState(0);
  const [showRemaining,setShowRemaining]=useState(false);
  const [eq,setEq]=useState({low:0,mid:0,high:0,filter:0});
  const [eqOpen,setEqOpen]=useState(false);
  const [realBars,setRealBars]=useState(null);
  const [bpm,setBpm]=useState(null);
  const tapTimes=useRef([]);
  const positionRef=useRef(0), durationRef=useRef(0);
  positionRef.current=position; durationRef.current=duration;
  const [error,setError]=useState('');
  const [scratching,setScratching]=useState(false);
  const [rate,setRate]=useState(1);
  const [hotCues,setHotCues]=useState({}),[loop,setLoop]=useState({in:null,out:null,active:false});
  const hotCueRef=useRef({}),loopRef=useRef({in:null,out:null,active:false});
  useEffect(()=>{hotCueRef.current=hotCues},[hotCues]);
  useEffect(()=>{loopRef.current=loop},[loop]);
  const [preparing,setPreparing]=useState('');
  const [forceServer,setForceServer]=useState(false);
  const autoplayNext=useRef(false);
  const request=useRef(0);
  useEffect(()=>{setForceServer(false);},[track]);
  useEffect(()=>{
    if(!track)return;
    const token=++request.current;
    autoplayNext.current=Boolean(track.autoplay);
    hotCueRef.current={};setHotCues({});
    loopRef.current={in:null,out:null,active:false};setLoop(loopRef.current);
    let stopped=false, timer;
    player.current?.pause();setSource(null);setDuration(0);setPosition(0);setPlaying(false);setError('');
    if((track.provider==='youtube'||track.kind==='youtube')&&!forceServer){
      setSource({kind:'youtube',id:track.id,name:track.title});setPreparing('');
      return()=>{if(token===request.current)request.current++};
    }
    setPreparing('Preparando vía servidor: '+track.title+'…');
    async function poll(first=false){
      try {
        const r=await fetch('/api/decks/'+track.id,first?{method:'POST'}:{});
        if(r.status===404)throw Error('La API está desactualizada. Reinicia el servidor de Nexera para habilitar los decks.');
        const d=await r.json();
        if(stopped||token!==request.current)return;
        if(!r.ok)throw Error(typeof d.detail==='string'?d.detail:'No se pudo preparar el video');
        if(d.status==='failed')throw Error(d.message);
        if(d.status==='ready'){
          setSource({url:'/api/decks/'+track.id+'/video',id:track.id,name:track.title});setPreparing('');
        }else{setPreparing(d.message+' · '+track.title);timer=setTimeout(()=>poll(),1500);}
      }catch(e){if(!stopped&&token===request.current){setError('No se pudo preparar en servidor: '+e.message);setPreparing('');}}
    }
    poll(true);
    return()=>{stopped=true;clearTimeout(timer);};
  },[track,forceServer]);
  const effectiveGain = muted ? 0 : volume * gain;
  useEffect(()=>{ if(player.current) player.current.volume=effectiveGain; },[effectiveGain,source]);
  useEffect(()=>{
    if(!audioChain.current)return;
    audioChain.current.setEq(eq.low, eq.mid, eq.high);
    audioChain.current.setFilter(eq.filter);
  },[eq]);
  useEffect(()=>{
    setRealBars(null);
    setBpm(null);
    tapTimes.current=[];
    audioChain.current=null;
    if(!source||source.kind==='youtube'||!source.url)return;
    let cancelled=false;
    decodeWaveform(source.url, 64).then(peaks=>{if(!cancelled&&peaks)setRealBars(peaks)});
    return()=>{cancelled=true};
  },[source]);
  useEffect(()=>{
    if(!playing||!source||source.kind==='youtube'){onLevelUpdate?.(name,null);return}
    const timer=setInterval(()=>{
      if(audioChain.current)onLevelUpdate?.(name, muted?0:audioChain.current.getLevel()*Math.max(0.2,effectiveGain));
    },60);
    return()=>{clearInterval(timer);onLevelUpdate?.(name,null)};
  },[playing,source,muted,effectiveGain,name,onLevelUpdate]);
  function ensureAudioChain(){
    if(!player.current||!source||source.kind==='youtube')return;
    const chain=attachDeckAudio(player.current);
    if(chain){
      audioChain.current=chain;
      chain.setEq(eq.low,eq.mid,eq.high);
      chain.setFilter(eq.filter);
    }
  }
  function tapBpm(){
    const now=performance.now();
    const recent=tapTimes.current.filter(t=>now-t<2500);
    recent.push(now);
    if(recent.length>6)recent.shift();
    tapTimes.current=recent;
    if(recent.length>=2){
      const avgMs=(recent[recent.length-1]-recent[0])/(recent.length-1);
      if(avgMs>180&&avgMs<2000)setBpm(Math.round(60000/avgMs));
    }
  }
  useEffect(()=>()=>{if(source?.url) URL.revokeObjectURL(source.url);},[source]);
  function load(file) {
    if(!file)return;
    request.current++;setPreparing('');
    autoplayNext.current=false;
    player.current?.pause();
    setError('');setPosition(0);setDuration(0);setPlaying(false);
    setSource({url:URL.createObjectURL(file),name:file.name});
  }
  async function toggle() {
    const p=player.current;
    if(!p||!source)return;
    if(!p.paused){p.pause();return;}
    ensureAudioChain();
    try{await p.play();setError('');}catch{setError('No se pudo reproducir. Prueba un archivo MP3, WAV o MP4 compatible.');}
  }
  function seek(value){if(!player.current)return;player.current.currentTime=value;setPosition(value);}
  function jumpBy(delta){if(!source)return;seek(Math.max(0,Math.min(durationRef.current||0,positionRef.current+delta)));}
  function triggerHotCue(index){
    if(!source)return;
    const key=String(index),points=hotCueRef.current;
    if(points[key]===undefined){const next={...points,[key]:positionRef.current};hotCueRef.current=next;setHotCues(next);}
    else seek(points[key]);
  }
  function markLoopIn(){if(!source)return;const next={in:positionRef.current,out:null,active:false};loopRef.current=next;setLoop(next);setError('');}
  function markLoopOut(){
    if(!source)return;
    const old=loopRef.current, now=positionRef.current;
    if(old.in===null||now<=old.in){setError('Pulsa LOOP IN antes de LOOP OUT.');}
    else{const next={...old,out:now,active:true};loopRef.current=next;setLoop(next);setError('');}
  }
  function toggleLoopOff(){const next={in:null,out:null,active:false};loopRef.current=next;setLoop(next);}
  function clearCuesAndLoop(){hotCueRef.current={};setHotCues({});toggleLoopOff();}
  const scratch=useRef({touching:false,resume:false});
  useEffect(()=>{
    if(!command||!player.current||!source)return;
    const p=player.current;
    const now=positionRef.current, total=durationRef.current;
    if(command.type==='play'){if(p.paused)toggle();else p.pause();}
    if(command.type==='autoPlay'){if(p.paused){ensureAudioChain();p.play().catch(()=>{});}}
    if(command.type==='filter'&&source.kind!=='youtube'){setEq(prev=>({...prev,filter:(Number(command.value)-64)/64}));}
    if(command.type==='stop'){p.pause();seek(0);}
    if(command.type==='cue')seek(0);
    if(command.type==='seek')jumpBy(command.delta);
    if(command.type==='volume')onVolume(command.value===undefined?v=>Math.max(0,Math.min(1,v+command.delta)):command.value/127);
    if(command.type==='pitch'){
      if(source.kind==='youtube')setError('Pitch continuo no está disponible para YouTube; usa los botones de velocidad (0.75×–1.5×) o un archivo local.');
      else setRate(command.value===undefined?v=>Math.max(.5,Math.min(1.5,v+command.delta)):.8+command.value/127*.4);
    }
    if(command.type==='jog'){
      if(source.kind==='youtube')return;
      const offset=Number(command.value)-64;
      if(offset!==0){const step=offset*(scratch.current.touching?0.012:0.002);const next=Math.max(0,Math.min(total,p.currentTime+step));p.currentTime=next;setPosition(next);}
    }
    if(command.type==='jogTouch'){
      if(source.kind==='youtube'){setError('Scratch no está disponible para videos incrustados de YouTube. Usa un archivo local.');return;}
      if(command.pressed&&!scratch.current.touching){scratch.current={touching:true,resume:!p.paused};setScratching(true);if(!p.paused)p.pause();}
      else if(!command.pressed&&scratch.current.touching){const resume=scratch.current.resume;scratch.current={touching:false,resume:false};setScratching(false);if(resume)p.play().catch(()=>setError('No se pudo reanudar el audio después del scratch.'));}
    }
    if(command.type==='hotcue')triggerHotCue(command.index);
    if(command.type==='loopIn')markLoopIn();
    if(command.type==='loopOut')markLoopOut();
    if(command.type==='deleteCues')clearCuesAndLoop();
  },[command,source]);
  useEffect(()=>{if(player.current)player.current.playbackRate=rate;},[rate,source]);
  useEffect(()=>{onOutputUpdate(name,{src:source?.url||null,provider:source?.kind||null,videoId:source?.id||null,title:source?.name||'',playing,position,duration})},[onOutputUpdate,name,source,playing,position,duration]);
  const progressPct = duration > 0 ? Math.max(0, Math.min(100, (position / duration) * 100)) : 0;
  const remaining = Math.max(0, duration - position);
  const endingSoon = playing && duration > 45 && remaining > 0 && remaining <= 30;
  const bars = realBars || waveformBars(source?.id || source?.name || name);
  const isLocalMedia = Boolean(source && source.kind !== 'youtube');
  const eqModified = eq.low !== 0 || eq.mid !== 0 || eq.high !== 0 || Math.abs(eq.filter) >= 0.03;
  const pitchPct = Math.round((rate - 1) * 1000) / 10;
  function scrubWaveform(event){
    if(!duration)return;
    const rect=event.currentTarget.getBoundingClientRect();
    const ratio=Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));
    seek(ratio*duration);
  }
  return <section className={'deck manual-deck deck-'+name+(playing?' is-playing':'')+(scratching?' is-scratching':'')+(muted?' is-muted':'')}>
    <h2>
      <span className="deck-title-group"><i className={'deck-disc'+(playing?' is-spinning':'')} aria-hidden="true"/>DECK {name}</span>
      <div className="deck-badges">
        {muted&&<small className="badge-muted">MUTE</small>}
        {endingSoon&&<small className="badge-ending">−{clock(remaining)}</small>}
        <small className={playing?'badge-live':source?'badge-ready':'badge-idle'}>{scratching?'SCRATCH':playing?'● ON AIR':source?'LISTO':'SIN PISTA'}</small>
      </div>
    </h2>
    {preparing&&<p role="status">{preparing}</p>}
    <label className="file-picker"><span>↑ Cargar archivo local (audio / video)</span><input aria-label={'Cargar archivo en '+name} type="file" accept="audio/*,video/*" onChange={e=>{load(e.target.files?.[0]);e.target.value='';}}/></label>
    {source&&<p className="track-name" title={source.name}>{source.name}</p>}
    {source?.kind==='youtube'?<YoutubePlayer key={source.id} ref={player} videoId={source.id} title={source.name} gain={effectiveGain} autoplay={autoplayNext.current}
      onPlay={()=>{ensureAudioChain();setPlaying(true)}} onPause={()=>setPlaying(false)} onEnded={()=>{setPlaying(false);onAdvance?.();}}
      onTimeUpdate={(now,total)=>{if(total>0&&total!==duration)setDuration(total);setPosition(now);const mark=loopRef.current;if(mark.active&&mark.in!==null&&mark.out!==null&&now>=mark.out)seek(mark.in)}}
      onError={code=>setError(typeof code==='number'?(code===101||code===150?'Este video no permite reproducción incrustada. Ábrelo en YouTube.':code===153?'YouTube no recibió el origen del mixer; prueba la dirección HTTPS pública.':`YouTube no pudo reproducir este video (código ${code}).`):code)}/>:source?<video ref={player} src={source.url} playsInline preload="metadata" controls
      onLoadedMetadata={()=>{const d=player.current.duration;setDuration(Number.isFinite(d)?d:0);}}
      onTimeUpdate={()=>{const now=player.current.currentTime;setPosition(now);const mark=loopRef.current;if(mark.active&&mark.in!==null&&mark.out!==null&&now>=mark.out)seek(mark.in)}}
      onPlay={()=>{ensureAudioChain();setPlaying(true)}} onPause={()=>setPlaying(false)} onEnded={()=>{setPlaying(false);onAdvance?.();}}
      onCanPlay={()=>{if(autoplayNext.current){autoplayNext.current=false;player.current?.play().catch(()=>setError('Pulsa Reproducir para iniciar esta pista; el navegador bloqueó el inicio automático.'));}}}
      onError={()=>setError('El navegador no puede leer este archivo. Prueba MP3, WAV o MP4.')}/>:<div className="video-empty">VISTA PREVIA · CARGA UNA PISTA</div>}
    <div className={'waveform-scrubber'+(duration?' is-ready':'')} onClick={scrubWaveform} role="presentation" title={duration?'Haz clic en la forma de onda para saltar a esa posición':'Carga una pista para navegar'}>
      <div className="waveform-track">
        {bars.map((h,i)=><i key={i} className={(i/bars.length)*100<=progressPct?'is-played':''} style={{height:`${h}%`}}/>)}
      </div>
      {duration>0&&loop.in!==null&&loop.out!==null&&<div className={'waveform-loop'+(loop.active?' is-active':'')} style={{left:`${(loop.in/duration)*100}%`,width:`${Math.max(1,((loop.out-loop.in)/duration)*100)}%`}}/>}
      {duration>0&&Object.entries(hotCues).map(([k,t])=><span key={k} className="waveform-cue" style={{left:`${(t/duration)*100}%`}} title={`Cue ${k}: ${clock(t)}`}>{k}</span>)}
      {duration>0&&<div className="waveform-playhead" style={{left:`${progressPct}%`}}/>}
      <input className="waveform-range-a11y" aria-label={'Posición '+name} type="range" min="0" max={duration||1} step="0.1" value={position} disabled={!duration} onChange={e=>seek(Number(e.target.value))}/>
    </div>
    <div className="deck-lcd">
      <button type="button" className={'lcd-time'+(endingSoon?' is-ending':'')} title="Alternar tiempo transcurrido / restante" onClick={()=>setShowRemaining(v=>!v)}>
        {showRemaining&&duration>0?`−${clock(remaining)}`:clock(position)}<span> / {clock(duration)}</span>
      </button>
      <div className="lcd-right">
        <button type="button" className={'lcd-tap'+(bpm?' has-bpm':'')} title="Toca al ritmo para calcular BPM" onClick={tapBpm}>{bpm?`${bpm} BPM`:'TAP BPM'}</button>
        <button type="button" className={'lcd-eq-btn'+(eqOpen?' active':'')+(eqModified?' is-mod':'')} title="Ecualizador 3 bandas y Filtro (archivos locales)" onClick={()=>setEqOpen(v=>!v)}>EQ{eqModified?' ●':''}</button>
        <span className="lcd-pitch">{pitchPct>=0?`+${pitchPct.toFixed(1)}%`:`${pitchPct.toFixed(1)}%`}</span>
      </div>
    </div>
    {eqOpen&&<div className="deck-eq-panel">
      <div className="eq-head">
        <span>{isLocalMedia?'AUDIO PRO · EQ 3 BANDAS + FILTRO':'EQ / FILTRO SOLO DISPONIBLE EN ARCHIVOS LOCALES'}</span>
        {isLocalMedia&&<button type="button" disabled={!eqModified} onClick={()=>setEq({low:0,mid:0,high:0,filter:0})}>Reset 0 dB</button>}
      </div>
      <div className="eq-grid">
        <label><span>LOW <output>{eq.low>0?`+${eq.low}`:eq.low}dB</output></span><input type="range" min="-18" max="12" step="1" disabled={!isLocalMedia} value={eq.low} onChange={e=>setEq(v=>({...v,low:Number(e.target.value)}))}/></label>
        <label><span>MID <output>{eq.mid>0?`+${eq.mid}`:eq.mid}dB</output></span><input type="range" min="-18" max="12" step="1" disabled={!isLocalMedia} value={eq.mid} onChange={e=>setEq(v=>({...v,mid:Number(e.target.value)}))}/></label>
        <label><span>HIGH <output>{eq.high>0?`+${eq.high}`:eq.high}dB</output></span><input type="range" min="-18" max="12" step="1" disabled={!isLocalMedia} value={eq.high} onChange={e=>setEq(v=>({...v,high:Number(e.target.value)}))}/></label>
        <label><span>FILTER <output>{Math.abs(eq.filter)<0.03?'OFF':eq.filter<0?`LPF ${Math.round(Math.abs(eq.filter)*100)}%`:`HPF ${Math.round(eq.filter*100)}%`}</output></span><input type="range" min="-1" max="1" step="0.02" disabled={!isLocalMedia} value={eq.filter} onChange={e=>setEq(v=>({...v,filter:Number(e.target.value)}))}/></label>
      </div>
    </div>}
    <div className="manual-buttons">
      <button className={playing?'is-active':''} disabled={!source} onClick={toggle}>{playing?'⏸ Pausar':'▶ Reproducir'} {name}</button>
      <button disabled={!source} onClick={()=>{player.current?.pause();seek(0);}}>⏮ Inicio</button>
      <button className="btn-jump" disabled={!duration} title="Retroceder 5 segundos" onClick={()=>jumpBy(-5)}>−5s</button>
      <button className="btn-jump" disabled={!duration} title="Avanzar 5 segundos" onClick={()=>jumpBy(5)}>+5s</button>
    </div>
    <div className="deck-pads" aria-label={'Pads CUE y LOOP Deck '+name}>
      <div className="pad-group">
        <span className="pad-label">HOT CUE ({Object.keys(hotCues).length}/8)</span>
        <div className="pad-row">
          {[1,2,3,4].map(n=>{
            const saved=hotCues[String(n)];
            return <button key={n} type="button" disabled={!source} className={'dj-pad'+(saved!==undefined?' is-set':'')} title={saved!==undefined?`Saltar a Cue ${n} (${clock(saved)})`:`Marcar Cue ${n} en posición actual`} onClick={()=>triggerHotCue(n)}>C{n}</button>;
          })}
          <button type="button" disabled={!source||(!Object.keys(hotCues).length&&loop.in===null)} className="dj-pad pad-clear" title="Borrar cues y loop" onClick={clearCuesAndLoop}>×</button>
        </div>
      </div>
      <div className="pad-group">
        <span className="pad-label">LOOP {loop.active?'● ACTIVO':loop.in!==null?'IN':'OFF'}</span>
        <div className="pad-row">
          <button type="button" disabled={!source} className={'dj-pad'+(loop.in!==null?' is-marked':'')} onClick={markLoopIn}>IN</button>
          <button type="button" disabled={!source||loop.in===null} className={'dj-pad'+(loop.active?' is-loop-on':'')} onClick={markLoopOut}>OUT</button>
          <button type="button" disabled={!loop.active&&loop.in===null} className="dj-pad pad-clear" onClick={toggleLoopOff}>OFF</button>
        </div>
      </div>
    </div>
    <div className="deck-sliders-grid">
      <label className="deck-volume-control"><span><strong>VOLUMEN {name}</strong><output>{Math.round(volume*100)}%</output></span><input aria-label={'Fader volumen Deck '+name} type="range" min="0" max="1" step="0.01" value={volume} onChange={e=>onVolume(Number(e.target.value))}/></label>
      <div className="deck-pitch-control">
        <span><strong>VELOCIDAD</strong><button type="button" className="pitch-reset" disabled={rate===1} onClick={()=>setRate(1)}>{Math.round(rate*100)}% ↺</button></span>
        {source?.kind==='youtube'?<div className="pitch-chips">{[0.75,1,1.25,1.5].map(v=><button key={v} type="button" className={rate===v?'active':''} onClick={()=>setRate(v)}>{v}×</button>)}</div>:<input aria-label={'Velocidad / Pitch Deck '+name} type="range" min="0.8" max="1.2" step="0.01" value={Math.max(0.8,Math.min(1.2,rate))} disabled={!source} onChange={e=>setRate(Number(e.target.value))}/>}
      </div>
    </div>
    {error&&<div className="deck-alert" role="alert">
      <p>{error}</p>
      <div className="deck-alert-actions">
        {source?.kind==='youtube'&&<button type="button" className="btn-server-fallback" onClick={()=>setForceServer(true)}>⚡ Preparar vía servidor (MP4)</button>}
        {queue.length>0&&<button type="button" onClick={()=>onAdvance?.(0)}>⏭ Siguiente en cola</button>}
        {(source?.kind==='youtube'||track?.id)&&<a href={`https://www.youtube.com/watch?v=${source?.id||track?.id}`} target="_blank" rel="noreferrer">Abrir en YouTube</a>}
      </div>
    </div>}
    <section className="deck-queue" aria-label={'Lista de reproducción Deck '+name}>
      <strong>LISTA DECK {name} · {queue.length} pendientes</strong>
      <p className="queue-current">Actual: {source?.name||'Sin canción cargada'}</p>
      {queue.length===0?<p className="queue-empty">Agrega canciones desde la biblioteca con «Cola {name}». La primera se carga en el deck; las siguientes aparecen aquí.</p>:<ol className="queue-items">{queue.map((item,index)=><li className="queue-item" key={item.id}>
        <span title={item.title}>{index===0?'SIGUIENTE · ':`${index+1}. `}{item.title}</span>
        <button title="Reemplaza la pista actual y reproduce esta canción" aria-label={'Reproducir ahora '+item.title+' en Deck '+name} onClick={()=>onAdvance?.(index)}>▶ Ahora</button>
        <button aria-label={'Subir '+item.title+' en Deck '+name} disabled={index===0} onClick={()=>{const next=[...queue];[next[index-1],next[index]]=[next[index],next[index-1]];onQueueChange?.(next)}}>↑</button>
        <button aria-label={'Bajar '+item.title+' en Deck '+name} disabled={index===queue.length-1} onClick={()=>{const next=[...queue];[next[index+1],next[index]]=[next[index],next[index+1]];onQueueChange?.(next)}}>↓</button>
        <button aria-label={'Quitar '+item.title+' de Deck '+name} onClick={()=>onQueueChange?.(queue.filter((_,i)=>i!==index))}>×</button>
      </li>)}</ol>}
    </section>
  </section>;
}

export default function ManualMixer({deckA,deckB,queueA=[],queueB=[],outputChannel,onAdvanceA,onAdvanceB,onQueueA,onQueueB}){
  const [mix,setMix]=useState(0.5);
  const fadeRaf=useRef(null);
  const mixRef=useRef(0.5);
  mixRef.current=mix;
  const cancelFade=useCallback(()=>{if(fadeRaf.current){cancelAnimationFrame(fadeRaf.current);fadeRaf.current=null}},[]);
  useEffect(()=>cancelFade,[cancelFade]);
  function autoFade(target, durationMs = 1400){
    cancelFade();
    const start=mixRef.current, startAt=performance.now();
    function step(now){
      const t=Math.min(1,(now-startAt)/durationMs);
      const eased=t<0.5?2*t*t:1-Math.pow(-2*t+2,2)/2;
      setMix(Number((start+(target-start)*eased).toFixed(3)));
      if(t<1)fadeRaf.current=requestAnimationFrame(step);
      else fadeRaf.current=null;
    }
    fadeRaf.current=requestAnimationFrame(step);
  }
  const [masterVolume,setMasterVolume]=useState(0.8);
  const [deckVolumes,setDeckVolumes]=useState({A:1,B:1});
  const [mutedDecks,setMutedDecks]=useState({A:false,B:false});
  const [playingDecks,setPlayingDecks]=useState({A:false,B:false});
  const [realLevels,setRealLevels]=useState({A:null,B:null});
  const [autoDj,setAutoDj]=useState(false);
  const [vjOpen,setVjOpen]=useState(false);
  const [show,setShow]=useState(()=>{
    let savedLogo='';
    try{savedLogo=localStorage.getItem('nexera-vj-logo')||''}catch{}
    return {transition:'dissolve',blackout:false,showTitle:true,fx:'none',bannerText:'',bannerOn:false,logoDataUrl:savedLogo,logoPos:'tr'};
  });
  function uploadVjLogo(file){
    if(!file)return;
    if(file.size>2*1024*1024){setMidiNotice('El logo supera 2 MB. Usa un PNG o WebP más liviano.');return;}
    const reader=new FileReader();
    reader.onload=()=>{
      const dataUrl=typeof reader.result==='string'?reader.result:'';
      if(!dataUrl)return;
      try{localStorage.setItem('nexera-vj-logo',dataUrl)}catch{}
      setShow(s=>({...s,logoDataUrl:dataUrl}));
      setMidiNotice('Logo cargado en salida externa.');
    };
    reader.readAsDataURL(file);
  }
  function removeVjLogo(){
    try{localStorage.removeItem('nexera-vj-logo')}catch{}
    setShow(s=>({...s,logoDataUrl:''}));
  }
  const autoDjLock=useRef(0);
  const visuals=useRef({A:{src:null,title:'',playing:false,position:0,duration:0},B:{src:null,title:'',playing:false,position:0,duration:0}});
  const [midiNotice,setMidiNotice]=useState('');
  const [commands,setCommands]=useState({A:null,B:null});
  const updateLevel=useCallback((deck,level)=>{setRealLevels(prev=>prev[deck]===level?prev:{...prev,[deck]:level})},[]);
  const publishDeck=useCallback((deck,payload)=>{
    visuals.current[deck]=payload;
    setPlayingDecks(prev=>prev[deck]===Boolean(payload.playing)?prev:{...prev,[deck]:Boolean(payload.playing)});
    outputChannel?.postMessage({type:'deck',deck,payload});
    if(autoDj&&payload.playing&&payload.duration>20&&(payload.duration-payload.position)<=9){
      const now=Date.now();
      const other=deck==='A'?'B':'A';
      const otherState=visuals.current[other];
      const otherHasTrack=Boolean(otherState?.src||otherState?.videoId);
      if(otherHasTrack&&!otherState.playing&&now-autoDjLock.current>10000){
        autoDjLock.current=now;
        setCommands(v=>({...v,[other]:{type:'autoPlay',at:now}}));
        autoFade(other==='B'?1:0, 6000);
      }
    }
  },[outputChannel,autoDj]);
  useEffect(()=>{
    if(!outputChannel)return;
    const reply=event=>{if(event.data?.type==='request-state'){outputChannel.postMessage({type:'mix',mix});outputChannel.postMessage({type:'show',payload:show});for(const deck of ['A','B'])outputChannel.postMessage({type:'deck',deck,payload:visuals.current[deck]});}};
    outputChannel.addEventListener('message',reply);
    outputChannel.postMessage({type:'mix',mix});
    outputChannel.postMessage({type:'show',payload:show});
    return()=>outputChannel.removeEventListener('message',reply);
  },[outputChannel,mix,show]);
  useEffect(()=>{
    function onKey(event){
      const tag=event.target?.tagName;
      if(event.metaKey||event.ctrlKey||event.altKey||tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT')return;
      const k=event.key.toLowerCase();
      if(k==='q'){event.preventDefault();setCommands(v=>({...v,A:{type:'play',at:Date.now()}}));}
      else if(k==='p'){event.preventDefault();setCommands(v=>({...v,B:{type:'play',at:Date.now()}}));}
      else if(k==='a'){event.preventDefault();autoFade(0);}
      else if(k==='s'){event.preventDefault();autoFade(1);}
      else if(k==='c'){event.preventDefault();cancelFade();setMix(0.5);}
      else if(k==='b'){event.preventDefault();setShow(s=>({...s,blackout:!s.blackout}));}
    }
    window.addEventListener('keydown',onKey);
    return()=>window.removeEventListener('keydown',onKey);
  },[cancelFade]);
  function action(id,value){if(id==='filter'){const deck=mixRef.current>=0.5?'B':'A';setCommands(v=>({...v,[deck]:{type:'filter',value,at:Date.now()}}));return;}const deck=(id==='pitchBfader'||id.endsWith('B'))?'B':'A';let type='play',delta=0,index;if(id.startsWith('cue'))type='cue';else if(id.startsWith('hotcue')){type='hotcue';index=Number(id.match(/hotcue(\d+)/)?.[1]);}else if(id.startsWith('loopIn'))type='loopIn';else if(id.startsWith('loopOut'))type='loopOut';else if(id.startsWith('deleteCue'))type='deleteCues';else if(id.startsWith('stop'))type='stop';else if(id.startsWith('back')||id.startsWith('beatBack')){type='seek';delta=-5;}else if(id.startsWith('forward')||id.startsWith('beatForward')){type='seek';delta=5;}else if(id.startsWith('volumeUp')){type='volume';delta=.05;}else if(id.startsWith('volumeDown')){type='volume';delta=-.05;}else if(id==='pitchA'||id==='pitchBfader'){type='pitch';}else if(id.startsWith('pitchBend')){type='pitch';delta=value>63?.02:-.02;}else if(id.startsWith('jogTouch')){type='jogTouch';}else if(id.startsWith('jog'))type='jog';setCommands(v=>({...v,[deck]:{type,delta,value,pressed:value,index,at:Date.now()}}));}
  const levelA=mutedDecks.A?0:(realLevels.A!==null?realLevels.A:deckVolumes.A*(1-mix)*masterVolume);
  const levelB=mutedDecks.B?0:(realLevels.B!==null?realLevels.B:deckVolumes.B*mix*masterVolume);
  const levelMaster=Math.max(playingDecks.A?levelA:0,playingDecks.B?levelB:0);
  return <section aria-label="Mixer manual">
    <MidiPanel onAction={action} onCrossfader={v=>{cancelFade();setMix(v)}} onDeckVolume={(deck,delta)=>setDeckVolumes(v=>({...v,[deck]:Math.max(0,Math.min(1,v[deck]+delta))}))} onUnsupported={id=>setMidiNotice(`${id}: asignación guardada; función aún pendiente en Nexera.`)}/>
    {midiNotice&&<p className="manual-note" role="status">{midiNotice}</p>}
    <div className="decks manual-mixer">
      <Deck name="A" gain={(1-mix)*masterVolume} muted={mutedDecks.A} track={deckA} queue={queueA} onQueueChange={onQueueA} onAdvance={onAdvanceA} command={commands.A} volume={deckVolumes.A} onVolume={v=>setDeckVolumes(current=>({...current,A:typeof v==='function'?v(current.A):v}))} onOutputUpdate={publishDeck} onLevelUpdate={updateLevel}/>
      <aside className="crossfader">
        <div className="mixer-head">
          <h3>MEZCLA</h3>
          <span className={'onair-pill'+(show.blackout?' is-blackout':playingDecks.A||playingDecks.B?' is-live':'')}>{show.blackout?'BLACKOUT':playingDecks.A||playingDecks.B?'● ON AIR':'STANDBY'}</span>
        </div>
        <div className="vu-bridge" aria-label="Medidores de nivel de canales">
          <LedMeter label="CH A" level={levelA} active={playingDecks.A&&!mutedDecks.A} accent="#28c7fa"/>
          <LedMeter label="MST" level={levelMaster} active={(playingDecks.A&&!mutedDecks.A)||(playingDecks.B&&!mutedDecks.B)} accent="#2ee68b"/>
          <LedMeter label="CH B" level={levelB} active={playingDecks.B&&!mutedDecks.B} accent="#ff5668"/>
        </div>
        <div className="mute-row">
          <button type="button" className={'mute-btn mute-a'+(mutedDecks.A?' is-muted':'')} onClick={()=>setMutedDecks(m=>({...m,A:!m.A}))}>{mutedDecks.A?'🔇 A':'MUTE A'}</button>
          <button type="button" className={'mute-btn mute-b'+(mutedDecks.B?' is-muted':'')} onClick={()=>setMutedDecks(m=>({...m,B:!m.B}))}>{mutedDecks.B?'🔇 B':'MUTE B'}</button>
        </div>
        <div className="crossfader-block">
          <label htmlFor="manual-crossfade">CROSSFADER</label>
          <div className="xfade-scale" aria-hidden="true"><span>A</span><i/><i/><i className="center"/><i/><i/><span>B</span></div>
          <input id="manual-crossfade" className="dj-fader dj-crossfader" type="range" min="0" max="1" step="0.01" value={mix} onChange={e=>{cancelFade();setMix(Number(e.target.value))}}/>
          <div className="xfade-meter" aria-hidden="true"><i className="xfade-a" style={{width:`${(1-mix)*100}%`}}/><i className="xfade-b" style={{width:`${mix*100}%`}}/></div>
          <span className="xfade-readout"><strong>A {Math.round((1-mix)*100)}%</strong><span>·</span><strong>B {Math.round(mix*100)}%</strong></span>
          <div className="xfade-actions"><button type="button" title="Atajo: A" onClick={()=>autoFade(0)}>◀ Fade A</button><button type="button" title="Atajo: S" onClick={()=>autoFade(1)}>Fade B ▶</button></div>
          <button type="button" title="Atajo: C" onClick={()=>{cancelFade();setMix(0.5)}}>Centrar 50/50</button>
        </div>
        <div className="crossfader-block master-block">
          <label htmlFor="manual-master-volume">MASTER OUT</label>
          <input id="manual-master-volume" className="dj-fader dj-master" aria-label="Volumen master" type="range" min="0" max="1" step="0.01" value={masterVolume} onChange={e=>setMasterVolume(Number(e.target.value))}/>
          <output className="master-readout">{Math.round(masterVolume*100)}%</output>
        </div>
        <div className="crossfader-block show-block">
          <label>SHOW EN VIVO</label>
          <div className="show-mode-row" role="group" aria-label="Transición de video">
            {[['dissolve','Disolver'],['cut','Corte'],['dip','Negro']].map(([id,lbl])=><button key={id} type="button" className={show.transition===id?'active':''} onClick={()=>setShow(s=>({...s,transition:id}))}>{lbl}</button>)}
          </div>
          <div className="show-toggles">
            <button type="button" className={autoDj?'is-autodj':''} title="Mezcla automática cuando quedan 9 s en el deck activo" onClick={()=>setAutoDj(v=>!v)}>AUTO-DJ {autoDj?'ON':'OFF'}</button>
            <button type="button" className={show.blackout?'is-blackout-btn':''} title="Atajo: B — Pantalla externa a negro" onClick={()=>setShow(s=>({...s,blackout:!s.blackout}))}>BLACKOUT</button>
            <button type="button" className={show.showTitle?'is-title-on':''} title="Mostrar/ocultar título en pantalla externa" onClick={()=>setShow(s=>({...s,showTitle:!s.showTitle}))}>TÍTULO {show.showTitle?'ON':'OFF'}</button>
            <button type="button" className={'vj-toggle-btn'+(vjOpen||show.fx!=='none'||show.bannerOn||show.logoDataUrl?' is-vj-active':'')} aria-expanded={vjOpen} onClick={()=>setVjOpen(v=>!v)}>✨ VJ FX {vjOpen?'▲':'▾'}</button>
          </div>
          <small className="shortcuts-hint" title="Atajos de teclado">Teclas: Q/P Play · A/S Fade · C 50/50 · B Blackout</small>
        </div>
      </aside>
      <Deck name="B" gain={mix*masterVolume} muted={mutedDecks.B} track={deckB} queue={queueB} onQueueChange={onQueueB} onAdvance={onAdvanceB} command={commands.B} volume={deckVolumes.B} onVolume={v=>setDeckVolumes(current=>({...current,B:typeof v==='function'?v(current.B):v}))} onOutputUpdate={publishDeck} onLevelUpdate={updateLevel}/>
    </div>
    {vjOpen&&<section className="vj-studio" aria-label="Estudio VJ para salida externa">
      <div className="vj-zone">
        <span className="vj-label">EFECTOS EN PANTALLA EXTERNA</span>
        <div className="vj-fx-pills">
          {[['none','Normal'],['neon','Club Neon'],['bw','B&N'],['retro','Retro'],['mirror','Espejo'],['strobe','Estrobo']].map(([id,lbl])=><button key={id} type="button" className={show.fx===id?'active':''} onClick={()=>setShow(s=>({...s,fx:id}))}>{lbl}</button>)}
        </div>
      </div>
      <form className="vj-zone vj-banner-zone" onSubmit={e=>{e.preventDefault();if(show.bannerText.trim())setShow(s=>({...s,bannerOn:!s.bannerOn}))}}>
        <span className="vj-label">MENSAJE EN PANTALLA GIGANTE</span>
        <div className="vj-banner-row">
          <input maxLength="140" placeholder="Ej: ¡Feliz cumpleaños! / Barra libre 2x1…" value={show.bannerText} onChange={e=>setShow(s=>({...s,bannerText:e.target.value}))}/>
          <button type="submit" className={show.bannerOn?'is-live':''} disabled={!show.bannerText.trim()}>{show.bannerOn?'● Ocultar mensaje':'Mostrar en vivo'}</button>
        </div>
      </form>
      <div className="vj-zone vj-logo-zone">
        <span className="vj-label">LOGO SUPERPUESTO (PNG / WEBP)</span>
        <div className="vj-logo-row">
          <label className="vj-logo-upload"><span>{show.logoDataUrl?'↻ Cambiar logo':'↑ Subir logo'}</span><input type="file" accept="image/png,image/webp,image/svg+xml,image/jpeg" onChange={e=>{uploadVjLogo(e.target.files?.[0]);e.target.value=''}}/></label>
          {show.logoDataUrl&&<>
            <div className="vj-pos-group" role="group" aria-label="Posición del logo">
              {[['tl','↖'],['tr','↗'],['bl','↙'],['br','↘']].map(([pos,icon])=><button key={pos} type="button" className={show.logoPos===pos?'active':''} title="Cambiar esquina del logo" onClick={()=>setShow(s=>({...s,logoPos:pos}))}>{icon}</button>)}
            </div>
            <button type="button" className="vj-logo-remove" onClick={removeVjLogo}>Quitar</button>
          </>}
        </div>
      </div>
    </section>}
    <p className="manual-note">YouTube se reproduce en su reproductor oficial: conserva su marca y posibles anuncios, y algunos videos no permiten inserción. Pitch y scratch están disponibles solo para archivos locales. La mezcla automática aún usa preparación de video en el servidor.</p>
  </section>;
}
