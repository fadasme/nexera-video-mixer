import React,{useEffect,useRef,useState} from 'react';
import './external-display.css';
import YoutubePlayer from './YoutubePlayer';

function OutputDeck({deck,label,active,opacity,zIndex,showTitle,transitioning}){
  const video=useRef(null),youtube=useRef(null);
  const audibleVisual = active || opacity > 0.02;
  function syncYoutube(player=youtube.current){
    if(!player)return;
    if(!audibleVisual){if(!player.paused)player.pause();return}
    if(Number.isFinite(deck.position)&&Math.abs(player.currentTime-deck.position)>1.2){try{player.currentTime=deck.position}catch{}}
    if(deck.playing&&player.paused)player.play().catch(()=>{});else if(!deck.playing&&!player.paused)player.pause();
  }
  useEffect(()=>{
    if(deck.provider==='youtube'){syncYoutube();return}
    const node=video.current;
    if(!node||!deck.src||!node.readyState)return;
    if(!audibleVisual){node.pause();return}
    if(Number.isFinite(deck.position)&&Math.abs(node.currentTime-deck.position)>0.8){
      try{node.currentTime=deck.position}catch{}
    }
    if(deck.playing)node.play().catch(()=>{});else node.pause();
  },[deck.src,deck.provider,deck.position,deck.playing,audibleVisual]);
  const isYoutube=deck.provider==='youtube'&&Boolean(deck.videoId);
  return <div aria-hidden={!audibleVisual} style={{opacity,zIndex}} className={'output-deck '+(audibleVisual?'is-active ':'is-hidden ')+(isYoutube?'output-deck-youtube ':'')+(transitioning?'is-transitioning':'')}>
    {isYoutube?<><YoutubePlayer key={deck.videoId} ref={youtube} videoId={deck.videoId} title={deck.title} muted autoplay={audibleVisual&&deck.playing} onReady={()=>syncYoutube()} className="output-youtube-player"/>{showTitle&&<span className="output-label-youtube">{label} · {deck.title}</span>}</>:deck.src?<video ref={video} src={deck.src} muted playsInline autoPlay={audibleVisual} onLoadedMetadata={()=>{if(video.current&&Number.isFinite(deck.position))video.current.currentTime=deck.position;if(audibleVisual&&deck.playing)video.current?.play().catch(()=>{});}}/>:<div className="output-empty">{label}<small>Sin pista cargada</small></div>}
    {!isYoutube&&showTitle&&<span className="output-label">{label}{deck.title&&` · ${deck.title}`}</span>}
  </div>
}

export default function ExternalDisplay(){
  const [decks,setDecks]=useState({A:{},B:{}}),[mix,setMix]=useState(0.5),[renderSrc,setRenderSrc]=useState(null),[transitioning,setTransitioning]=useState(false);
  const [show,setShow]=useState({transition:'dissolve',blackout:false,showTitle:true,fx:'none',bannerText:'',bannerOn:false,logoDataUrl:'',logoPos:'tr'});
  const activeRef=useRef(null);
  const channel=useRef(null);
  useEffect(()=>{
    const bus=new BroadcastChannel('nexera-video-output');channel.current=bus;
    bus.onmessage=({data})=>{
      if(data.type==='deck')setDecks(v=>({...v,[data.deck]:data.payload}));
      if(data.type==='mix')setMix(data.mix);
      if(data.type==='render')setRenderSrc(data.src||null);
      if(data.type==='show')setShow(s=>({...s,...data.payload}));
    };
    bus.postMessage({type:'request-state'});
    return()=>{bus.close();channel.current=null};
  },[]);
  const preferred=mix>=0.5?'B':'A';
  const playingDeck=decks.A?.playing&&!decks.B?.playing?'A':decks.B?.playing&&!decks.A?.playing?'B':preferred;
  const hasSource=deck=>Boolean(deck?.src||deck?.videoId);
  const bothLoaded=hasSource(decks.A)&&hasSource(decks.B);
  const bothPlaying=Boolean(decks.A?.playing&&decks.B?.playing);
  const activeId=hasSource(decks[playingDeck])?playingDeck:(playingDeck==='A'?'B':'A');
  const activeDeck=decks[activeId]||{};
  const activeLabel=activeId==='B'?'DECK B':'DECK A';
  useEffect(()=>{
    if(renderSrc||show.transition!=='cut'||!(activeDeck?.src||activeDeck?.videoId))return;
    const identity=`${activeLabel}:${activeDeck.videoId||activeDeck.src}`;
    if(activeRef.current===identity)return;
    activeRef.current=identity;setTransitioning(true);
    const timer=setTimeout(()=>setTransitioning(false),320);
    return()=>clearTimeout(timer);
  },[activeLabel,activeDeck?.src,activeDeck?.videoId,renderSrc,show.transition]);
  function deckOpacity(id){
    if(!hasSource(decks[id]))return 0;
    if(!bothLoaded||!bothPlaying)return activeId===id?1:0;
    if(show.transition==='dissolve')return id==='A'?Math.max(0,1-mix):Math.max(0,mix);
    if(show.transition==='dip'){
      if(id==='A')return mix<0.5?1-mix*2:0;
      return mix>=0.5?(mix-0.5)*2:0;
    }
    return activeId===id?1:0;
  }
  async function fullscreen(){try{if(!document.fullscreenElement)await document.documentElement.requestFullscreen();else await document.exitFullscreen()}catch{}}
  const fxClass = show.fx && show.fx !== 'none' ? ` fx-${show.fx}` : '';
  return <main className="external-display">
    <header><div className="brand">✦ NEXERA · SALIDA EXTERNA</div><span>{show.blackout?'BLACKOUT':renderSrc?'MEZCLA GENERADA':`PROGRAMA EN VIVO · ${show.transition.toUpperCase()}${show.fx&&show.fx!=='none'?` · FX ${show.fx.toUpperCase()}`:''}`}</span><button onClick={fullscreen}>PANTALLA COMPLETA</button></header>
    <section className="external-stage">
      <div className={'external-stage-fx'+fxClass}>
        {renderSrc?<video key={renderSrc} className="render-output" src={renderSrc} controls autoPlay playsInline/>:<>
          {['A','B'].map(id=>hasSource(decks[id])&&<OutputDeck key={id} deck={decks[id]} label={`DECK ${id}`} active={activeId===id} opacity={deckOpacity(id)} zIndex={activeId===id?2:1} showTitle={show.showTitle} transitioning={show.transition==='cut'&&activeId===id&&transitioning}/>)}
          {!hasSource(decks.A)&&!hasSource(decks.B)&&<div className="output-help">Carga una pista en Deck A o B para verla aquí.<small>Arrastra esta ventana a la pantalla externa y pulsa Pantalla completa.</small></div>}
        </>}
      </div>
      {show.fx==='strobe'&&!show.blackout&&<div className="output-strobe-overlay" aria-hidden="true"/>}
      {show.logoDataUrl&&<img className={'output-vj-logo pos-'+(show.logoPos||'tr')} src={show.logoDataUrl} alt="Logo en pantalla"/>}
      {show.bannerOn&&show.bannerText?.trim()&&<div className="output-vj-banner" role="status"><span>{show.bannerText.trim()}</span></div>}
      <div className={'output-blackout'+(show.blackout?' is-on':'')} aria-hidden={!show.blackout}/>
    </section>
    {!renderSrc&&<footer><span>A {Math.round((1-mix)*100)}%</span><div><i style={{width:`${mix*100}%`}}/></div><span>B {Math.round(mix*100)}%</span></footer>}
  </main>
}
