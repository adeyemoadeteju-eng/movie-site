import React,{useCallback,useEffect,useRef,useState} from 'react';
import WebTorrent from 'webtorrent';

const STORAGE_KEY='aniorbit-webtorrent-queue-v1';
const PREVIOUS_LINKS=[
 {id:'previous-sintel',name:'Sintel',source:'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel'},
 {id:'previous-bunny',name:'Big Buck Bunny',source:'https://webtorrent.io/torrents/big-buck-bunny.torrent'},
 {id:'previous-tears',name:'Tears of Steel',source:'https://webtorrent.io/torrents/tears-of-steel.torrent'}
];
const readSaved=()=>{try{const raw=localStorage.getItem(STORAGE_KEY);if(raw===null)return PREVIOUS_LINKS;const value=JSON.parse(raw);return Array.isArray(value)?value.filter(x=>x&&typeof x.source==='string'&&!x.source.startsWith('upload:')):PREVIOUS_LINKS}catch{return PREVIOUS_LINKS}};
const saveQueue=items=>{try{localStorage.setItem(STORAGE_KEY,JSON.stringify(items.filter(x=>!x.source.startsWith('upload:')).map(({id,name,source})=>({id,name,source}))))}catch{}};
const bytes=value=>{const n=Number(value)||0;if(n<1)return '0 B';const units=['B','KB','MB','GB','TB'];const i=Math.min(4,Math.floor(Math.log(n)/Math.log(1024)));return (n/1024**i).toFixed(i?1:0)+' '+units[i]};
const speed=value=>bytes(value)+'/s';
const makeId=()=>Math.random().toString(36).slice(2)+Date.now().toString(36);
const parseLinks=value=>String(value||'').split(/[\n\r]+/).map(v=>v.trim()).filter(v=>/^(magnet:\?|https?:\/\/)/i.test(v));

export default function WebTorrentPage({Header,Footer}){
 const clientRef=useRef(null),torrentsRef=useRef(new Map()),videoRef=useRef(null),uploadRef=useRef(null),timerRef=useRef(null);
 const [items,setItems]=useState(()=>readSaved().map(x=>({...x,status:'Queued',progress:0,downloadSpeed:0,uploadSpeed:0,peers:0,files:[],error:''})));
 const [input,setInput]=useState(''),[engineReady,setEngineReady]=useState(false),[message,setMessage]=useState('Starting browser torrent engine…'),[active,setActive]=useState(null);
 const patch=(id,values)=>setItems(current=>current.map(item=>item.id===id?{...item,...values}:item));
 const persist=next=>saveQueue(next);
 const attachTorrent=(id,torrent,label)=>{
  torrentsRef.current.set(id,torrent);
  torrent.on('warning',error=>patch(id,{error:String(error.message||error)}));
  torrent.on('error',error=>patch(id,{status:'Error',error:String(error.message||error)}));
  torrent.on('done',()=>patch(id,{status:'Complete',progress:100}));
  torrent.on('wire',()=>patch(id,{peers:torrent.numPeers||0}));
  const updateFiles=()=>patch(id,{name:torrent.name||label,files:(torrent.files||[]).map((file,index)=>({name:file.name,length:file.length,index})),status:torrent.done?'Complete':torrent.numPeers?'Downloading':'Searching for peers'});
  if(torrent.ready)updateFiles();else torrent.once('ready',updateFiles);
 };
 useEffect(()=>{
  let alive=true;
  try{
   const client=new WebTorrent();clientRef.current=client;setEngineReady(true);
   const saved=readSaved();
   saved.forEach(item=>{
    try{const torrent=client.add(item.source,{},t=>attachTorrent(item.id,t,item.name));torrentsRef.current.set(item.id,torrent);}catch(error){patch(item.id,{status:'Error',error:String(error.message||error)});}
   });
   setMessage(saved.length?'Restoring '+saved.length+' saved torrent'+(saved.length===1?'':'s')+'…':'Ready · WebRTC browser peers');
   timerRef.current=window.setInterval(()=>{if(!alive)return;setItems(current=>current.map(item=>{const t=torrentsRef.current.get(item.id);return t?{...item,progress:Math.round((t.progress||0)*1000)/10,downloadSpeed:t.downloadSpeed||0,uploadSpeed:t.uploadSpeed||0,peers:t.numPeers||0,status:t.done?'Complete':t.paused?'Paused':t.numPeers?'Downloading':'Searching for peers'}:item;}));},1000);
  }catch(error){setMessage('WebTorrent could not start: '+error.message);}
  return()=>{alive=false;if(timerRef.current)window.clearInterval(timerRef.current);try{clientRef.current?.destroy(()=>{});}catch{}clientRef.current=null;torrentsRef.current.clear();};
 },[]);
 const addSource=useCallback((source,name)=>{
  const client=clientRef.current;if(!client)return false;
  const id=makeId(),label=name||source.split(/[?&]/)[0].split('/').pop()||'Torrent';
  const entry={id,name:label,source,status:'Connecting',progress:0,downloadSpeed:0,uploadSpeed:0,peers:0,files:[],error:''};
  setItems(current=>{const next=[entry,...current];persist(next);return next;});
  try{const torrent=client.add(source,{},t=>attachTorrent(id,t,label));torrentsRef.current.set(id,torrent);return true;}
  catch(error){patch(id,{status:'Error',error:String(error.message||error)});return false;}
 },[]);
 const addMany=()=>{
  const links=parseLinks(input);if(!links.length){setMessage('Paste one or more magnet links or direct .torrent URLs, one per line.');return;}
  let count=0;for(const link of links){if(items.some(item=>item.source===link))continue;if(addSource(link))count++;}
  setInput('');setMessage(count?'Added '+count+' torrent'+(count===1?'':'s')+' to the queue.':'Those links are already queued or could not be added.');
 };
 const addFiles=async event=>{
  const files=Array.from(event.target.files||[]);let count=0;
  for(const file of files){try{const buffer=await file.arrayBuffer(),id=makeId(),label=file.name.replace(/\.torrent$/i,'')||'Torrent';const entry={id,name:label,source:'upload:'+file.name,status:'Connecting',progress:0,downloadSpeed:0,uploadSpeed:0,peers:0,files:[],error:''};setItems(current=>[entry,...current]);const torrent=clientRef.current.add(new Uint8Array(buffer),{},t=>attachTorrent(id,t,label));torrentsRef.current.set(id,torrent);count++;}catch(error){setMessage('Could not add '+file.name+': '+error.message);}}
  if(count)setMessage('Added '+count+' uploaded torrent file'+(count===1?'':'s')+'. Uploaded .torrent files need to be selected again after a refresh.');
  event.target.value='';
 };
 const togglePause=id=>{const torrent=torrentsRef.current.get(id);if(!torrent)return;if(torrent.paused){torrent.resume();patch(id,{status:'Searching for peers'});}else{torrent.pause();patch(id,{status:'Paused'});}};
 const remove=id=>{const torrent=torrentsRef.current.get(id);try{torrent?.destroy();}catch{}torrentsRef.current.delete(id);setItems(current=>{const next=current.filter(item=>item.id!==id);persist(next);return next;});if(active?.id===id)stop();};
 function stop(){if(videoRef.current){videoRef.current.pause();videoRef.current.removeAttribute('src');videoRef.current.load();}setActive(null);}
 const play=(item,file)=>{const torrent=torrentsRef.current.get(item.id),target=torrent?.files?.[file.index];if(!target){setMessage('Torrent is still loading its file list.');return;}setActive({id:item.id,name:file.name,torrentName:item.name});try{target.renderTo(videoRef.current,{autoplay:true});}catch(error){setMessage('Could not play this file: '+error.message);}};
 const totalDown=items.reduce((sum,x)=>sum+(x.downloadSpeed||0),0),totalUp=items.reduce((sum,x)=>sum+(x.uploadSpeed||0),0);
 const completed=items.filter(x=>x.status==='Complete').length;
 const removeCompleted=()=>items.filter(x=>x.status==='Complete').forEach(x=>remove(x.id));
 return <><Header showSearch={false}/><main className="ao-webtorrent-page">
  <header className="ao-webtorrent-heading"><div><span className="ao-webtorrent-kicker">PERSONAL MEDIA · BROWSER TORRENT CLIENT</span><h1>WebTorrent</h1><p>Import your collection in batches, manage the queue, and play compatible videos inside AniOrbit.</p></div><span className={'ao-webtorrent-engine '+(engineReady?'is-ready':'')}><i/>{engineReady?'ENGINE READY':'ENGINE STARTING'}</span></header>
  <section className="ao-webtorrent-stats"><div><span>QUEUE</span><b>{items.length}</b></div><div><span>ACTIVE PEERS</span><b>{items.reduce((sum,x)=>sum+(x.peers||0),0)}</b></div><div><span>DOWNLOAD</span><b>{speed(totalDown)}</b></div><div><span>UPLOAD</span><b>{speed(totalUp)}</b></div><div><span>COMPLETE</span><b>{completed}</b></div></section>
  <section className="ao-webtorrent-panel"><div className="ao-webtorrent-panel-head"><div><span className="ao-webtorrent-eyebrow">BULK IMPORT</span><h2>Add torrents</h2></div><button type="button" className="ao-webtorrent-secondary" onClick={()=>uploadRef.current?.click()}>Upload .torrent files</button><input ref={uploadRef} type="file" accept=".torrent,application/x-bittorrent" multiple hidden onChange={addFiles}/></div><textarea value={input} onChange={e=>setInput(e.target.value)} placeholder={'Paste as many magnet links or direct .torrent URLs as you want — one per line'} aria-label="Torrent links"/><div className="ao-webtorrent-add-row"><span>Paste a whole list at once, or select multiple .torrent files.</span><button type="button" disabled={!engineReady} onClick={addMany}>Add all to queue</button></div><p className="ao-webtorrent-status" role="status">{message}</p></section>
  <section className="ao-webtorrent-panel"><div className="ao-webtorrent-panel-head"><div><span className="ao-webtorrent-eyebrow">YOUR COLLECTION</span><h2>Queue <small>{items.length} torrents</small></h2></div><button type="button" className="ao-webtorrent-text-button" onClick={removeCompleted} disabled={!completed}>Remove completed</button></div>
   {!items.length?<div className="ao-webtorrent-empty"><span>◈</span><b>Your queue is empty</b><p>Paste multiple links or upload torrent files to begin.</p></div>:<div className="ao-webtorrent-list">{items.map(item=><article className="ao-webtorrent-item" key={item.id}><div className="ao-webtorrent-item-main"><div className="ao-webtorrent-torrent-icon">◈</div><div className="ao-webtorrent-item-copy"><b>{item.name}</b><span>{item.status}{item.peers?' · '+item.peers+' peers':''}{item.error?' · '+item.error:''}</span><div className="ao-webtorrent-progress"><i style={{width:item.progress+'%'}}/></div><small>{item.progress.toFixed(1)}% · ↓ {speed(item.downloadSpeed)} · ↑ {speed(item.uploadSpeed)}</small></div><div className="ao-webtorrent-item-actions"><button type="button" className="ao-webtorrent-remove" onClick={()=>togglePause(item.id)} disabled={!torrentsRef.current.has(item.id)}>{item.status==='Paused'?'Resume':'Pause'}</button><button type="button" className="ao-webtorrent-remove" onClick={()=>remove(item.id)}>Remove</button></div></div>{item.files.length>0&&<div className="ao-webtorrent-files"><span>FILES ({item.files.length})</span>{item.files.map(file=><button type="button" key={file.index} onClick={()=>play(item,file)}><span>{file.name}</span><small>{bytes(file.length)} · Play</small></button>)}</div>}</article>)}</div>}
  </section>
  <section className="ao-webtorrent-panel"><div className="ao-webtorrent-panel-head"><div><span className="ao-webtorrent-eyebrow">IN-APP PLAYER</span><h2>{active?.name||'Now playing'}</h2></div>{active&&<button type="button" className="ao-webtorrent-secondary" onClick={stop}>Stop playback</button>}</div><video ref={videoRef} controls playsInline className="ao-webtorrent-video"/><p className="ao-webtorrent-player-note">{active?'Playing from '+active.torrentName:'Select a video file from the queue to play it here.'}</p></section>
  <p className="ao-webtorrent-footnote">The queue is saved in this browser. Uploaded .torrent files must be reselected after a refresh. WebTorrent connects to WebRTC-capable peers; standard BitTorrent-only peers may not connect.</p>
 </main><Footer/></>;
}
