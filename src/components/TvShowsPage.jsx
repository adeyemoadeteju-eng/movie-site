import React,{useEffect,useMemo,useState} from 'react';
import {Link,useNavigate,useParams,useSearchParams} from 'react-router-dom';

const SHOWS_KEY='aniorbit-owned-tv-shows-v1';
const SETTINGS_KEY='aniorbit-tv-settings-v1';
const DEFAULT_API_KEY='DEMO_36dcd57b';

function readShows(){
 try{
  const saved=JSON.parse(localStorage.getItem(SHOWS_KEY)||'[]');
  if(!Array.isArray(saved))return [];
  return saved.filter(show=>show&&/^\\d+$/.test(String(show.tmdbId||''))&&String(show.title||'').trim()).map(show=>({
   tmdbId:String(show.tmdbId),
   title:String(show.title).trim(),
   poster:String(show.poster||'').trim(),
   lastSeason:Math.max(1,Number(show.lastSeason)||1),
   lastEpisode:Math.max(1,Number(show.lastEpisode)||1),
   updatedAt:Number(show.updatedAt)||0
  }));
 }catch{return [];}
}
function writeShows(shows){
 try{localStorage.setItem(SHOWS_KEY,JSON.stringify(shows));}catch{}
}
function readSettings(){
 try{
  const saved=JSON.parse(localStorage.getItem(SETTINGS_KEY)||'{}');
  return {apiKey:String(saved.apiKey||DEFAULT_API_KEY)};
 }catch{return {apiKey:DEFAULT_API_KEY};}
}
function isValidImage(value){
 if(!value)return false;
 try{const url=new URL(value);return url.protocol==='https:'||url.protocol==='http:';}catch{return false;}
}

export default function TvShowsPage({Header,Footer}){
 const navigate=useNavigate();
 const {id}=useParams();
 const [searchParams,setSearchParams]=useSearchParams();
 const [shows,setShows]=useState(readShows);
 const [settings,setSettings]=useState(readSettings);
 const [apiKeyDraft,setApiKeyDraft]=useState(()=>readSettings().apiKey);
 const [settingsOpen,setSettingsOpen]=useState(false);
 const [settingsMessage,setSettingsMessage]=useState('');
 const [title,setTitle]=useState('');
 const [tmdbId,setTmdbId]=useState('');
 const [poster,setPoster]=useState('');
 const [formMessage,setFormMessage]=useState('');
 const [season,setSeason]=useState(()=>Math.max(1,Number(searchParams.get('season'))||1));
 const [episode,setEpisode]=useState(()=>Math.max(1,Number(searchParams.get('episode'))||1));
 const [progress,setProgress]=useState('');
 const [playerError,setPlayerError]=useState(false);
 const currentShow=useMemo(()=>shows.find(show=>show.tmdbId===String(id||''))||null,[shows,id]);
 const isDetail=Boolean(id);
 const isPlaying=searchParams.get('play')==='1';
 const apiKey=settings.apiKey.trim();

 useEffect(()=>{
  writeShows(shows);
 },[shows]);
 useEffect(()=>{
  try{localStorage.setItem(SETTINGS_KEY,JSON.stringify(settings));}catch{}
 },[settings]);
 useEffect(()=>{
  setSeason(Math.max(1,Number(searchParams.get('season'))||currentShow?.lastSeason||1));
  setEpisode(Math.max(1,Number(searchParams.get('episode'))||currentShow?.lastEpisode||1));
  setProgress('');
  setPlayerError(false);
 },[id,currentShow?.lastSeason,currentShow?.lastEpisode]);
 useEffect(()=>{
  const refresh=()=>setShows(readShows());
  window.addEventListener('storage',refresh);
  return()=>window.removeEventListener('storage',refresh);
 },[]);

 const saveShow=e=>{
  e.preventDefault();
  const cleanTitle=title.trim();
  const cleanId=tmdbId.trim();
  if(!cleanTitle||!/^\\d+$/.test(cleanId)){
   setFormMessage('Enter a show title and a numeric TMDB ID.');
   return;
  }
  const entry={tmdbId:cleanId,title:cleanTitle,poster:isValidImage(poster.trim())?poster.trim():'',lastSeason:1,lastEpisode:1,updatedAt:Date.now()};
  setShows(previous=>[entry,...previous.filter(show=>show.tmdbId!==cleanId)]);
  setTitle('');setTmdbId('');setPoster('');
  setFormMessage(cleanTitle+' was added to your TV library.');
 };
 const removeShow=showId=>{
  setShows(previous=>previous.filter(show=>show.tmdbId!==showId));
  if(String(id)===showId)navigate('/tv');
 };
 const saveApiKey=()=>{
  const cleanKey=apiKeyDraft.trim();
  if(!cleanKey){setSettingsMessage('Enter an API key before saving.');return;}
  setSettings({apiKey:cleanKey});
  setSettingsMessage('TV player key saved on this device.');
  setSettingsOpen(false);
 };
 const openEpisode=()=>{
  if(!currentShow)return;
  const safeSeason=Math.max(1,Math.floor(Number(season)||1));
  const safeEpisode=Math.max(1,Math.floor(Number(episode)||1));
  const seconds=Math.max(0,Math.floor(Number(progress)||0));
  setSeason(safeSeason);setEpisode(safeEpisode);setPlayerError(false);
  setShows(previous=>previous.map(show=>show.tmdbId===currentShow.tmdbId?{...show,lastSeason:safeSeason,lastEpisode:safeEpisode,updatedAt:Date.now()}:show));
  const next={season:String(safeSeason),episode:String(safeEpisode),play:'1'};
  if(seconds>0)next.progress=String(seconds);
  setSearchParams(next);
 };
 const embedUrl=useMemo(()=>{
  if(!currentShow||!isPlaying||!apiKey)return '';
  const params=new URLSearchParams({apikey:apiKey});
  const seconds=Math.max(0,Math.floor(Number(searchParams.get('progress'))||0));
  if(seconds>0)params.set('progress',String(seconds));
  return 'https://api.codespecters.com/embed/tv/'+encodeURIComponent(currentShow.tmdbId)+'/'+Math.max(1,season)+'/'+Math.max(1,episode)+'?'+params.toString();
 },[currentShow,isPlaying,apiKey,season,episode,searchParams]);

 if(isDetail&&!currentShow){
  return <>{Header&&<Header showSearch={false}/>}<main className="ao-main ao-tv-page"><section className="ao-tv-empty"><span className="ao-tv-kicker">ANIORBIT TV</span><h1>Show not in your library</h1><p>Add this show to your TV library first, using its TMDB ID.</p><Link className="ao-tv-primary" to="/tv">Go to TV Shows</Link></section></main>{Footer&&<Footer/>}</>;
 }

 return <>{Header&&<Header showSearch={false}/>}<main className="ao-main ao-tv-page">
  <section className="ao-tv-hero">
   <div><span className="ao-tv-kicker">A SEPARATE SPACE FOR YOUR SERIES</span><h1>{currentShow?currentShow.title:'TV Shows'}</h1><p>{currentShow?'Choose a season and episode, then open the embedded player.':'Keep your TV series separate from anime. Add a show with its TMDB ID to build your personal library.'}</p></div>
   <div className="ao-tv-hero-actions">{currentShow&&<Link className="ao-tv-secondary" to="/tv">← Back to TV library</Link>}<button className="ao-tv-secondary" type="button" onClick={()=>setSettingsOpen(value=>!value)}>Player settings</button></div>
  </section>

  {settingsOpen&&<section className="ao-tv-settings" aria-label="TV player settings"><div><b>NexStream player key</b><p>The demo key is prefilled. Replace it with a key authorized for your site if the provider rejects the embed. The key is stored in this browser and appears in the iframe URL.</p></div><label>API key<input type="password" autoComplete="off" value={apiKeyDraft} onChange={event=>setApiKeyDraft(event.target.value)}/></label><div className="ao-tv-settings-actions"><button type="button" onClick={saveApiKey}>Save key</button><button type="button" className="ao-tv-quiet" onClick={()=>setSettingsOpen(false)}>Cancel</button></div>{settingsMessage&&<p className="ao-tv-form-message" role="status">{settingsMessage}</p>}</section>}

  {currentShow?<section className="ao-tv-watch">
   <div className="ao-tv-episode-controls">
    <label>Season<input type="number" min="1" step="1" value={season} onChange={event=>setSeason(Math.max(1,Number(event.target.value)||1))}/></label>
    <label>Episode<input type="number" min="1" step="1" value={episode} onChange={event=>setEpisode(Math.max(1,Number(event.target.value)||1))}/></label>
    <label>Start at (seconds)<input type="number" min="0" step="1" placeholder="0" value={progress} onChange={event=>setProgress(event.target.value)}/></label>
    <button type="button" className="ao-tv-primary" onClick={openEpisode} disabled={!apiKey}>Play episode</button>
   </div>
   {isPlaying?<div className="ao-tv-player-wrap"><div className="ao-tv-player-heading"><div><span>NOW PLAYING</span><h2>{currentShow.title} · S{season} E{episode}</h2></div><button type="button" className="ao-tv-quiet" onClick={()=>setSearchParams({season:String(season),episode:String(episode)})}>Close player</button></div>{playerError&&<p className="ao-tv-provider-note" role="status">The player reported an error. Check your API key and provider access, then try again.</p>}<iframe key={embedUrl} className="ao-tv-player" src={embedUrl} title={currentShow.title+' season '+season+' episode '+episode} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" onError={()=>setPlayerError(true)}/><p className="ao-tv-provider-note">Playback is provided by the external NexStream embed. Availability and playback permissions depend on the provider and your rights to the show.</p></div>:<div className="ao-tv-player-placeholder"><span className="ao-tv-play-icon">▶</span><b>Ready when you are</b><p>Select a season and episode, then press Play episode.</p></div>}
  </section>:<>
   <section className="ao-tv-add-panel"><div className="ao-tv-panel-heading"><div><span className="ao-tv-kicker">YOUR COLLECTION</span><h2>Add a TV show</h2></div><span>Saved on this device</span></div><form className="ao-tv-add-form" onSubmit={saveShow}>
    <label>Show title<input value={title} onChange={event=>setTitle(event.target.value)} placeholder="e.g. Your show title" required maxLength="100"/></label>
    <label>TMDB ID<input inputMode="numeric" pattern="[0-9]*" value={tmdbId} onChange={event=>setTmdbId(event.target.value.replace(/[^0-9]/g,''))} placeholder="e.g. 1399" required/></label>
    <label className="ao-tv-poster-field">Poster image URL <span>(optional)</span><input type="url" value={poster} onChange={event=>setPoster(event.target.value)} placeholder="https://…"/></label>
    <button type="submit" className="ao-tv-primary">Add show</button>
   </form>{formMessage&&<p className="ao-tv-form-message" role="status">{formMessage}</p>}<p className="ao-tv-help">Use the numeric TV-series ID from TMDB. The supplied embed format is <code>/embed/tv/{'{tmdbId}'}/{'{season}'}/{'{episode}'}</code>.</p></section>

   <section className="ao-tv-library-section"><div className="ao-tv-panel-heading"><div><span className="ao-tv-kicker">YOUR SAVED SERIES</span><h2>My TV Shows</h2></div><span>{shows.length} {shows.length===1?'show':'shows'}</span></div>{shows.length?<div className="ao-tv-grid">{shows.map(show=><article className="ao-tv-card" key={show.tmdbId}><Link className="ao-tv-card-link" to={'/tv/'+show.tmdbId}><div className="ao-tv-card-art">{show.poster?<img src={show.poster} alt="" loading="lazy"/>:<span>TV</span>}</div><div className="ao-tv-card-copy"><b>{show.title}</b><small>TMDB {show.tmdbId}</small><small>Last opened · S{show.lastSeason} E{show.lastEpisode}</small></div></Link><button type="button" className="ao-tv-remove" onClick={()=>removeShow(show.tmdbId)} aria-label={'Remove '+show.title}>×</button></article>)}</div>:<div className="ao-tv-empty"><span className="ao-tv-empty-icon">▣</span><h3>Your TV library is empty</h3><p>Add a show above with its TMDB ID. Your series will appear here, separate from anime.</p></div>}</section>
  </>}
 </main>{Footer&&<Footer/>}</>;
}
