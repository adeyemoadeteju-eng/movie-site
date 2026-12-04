import React,{useCallback,useEffect,useMemo,useState} from 'react';
import {Link,useNavigate,useParams,useSearchParams} from 'react-router-dom';

const SHOWS_KEY='aniorbit-owned-tv-shows-v1';
const SETTINGS_KEY='aniorbit-tv-settings-v1';
const DEFAULT_PLAYER_KEY='DEMO_36dcd57b';
const IMG='https://image.tmdb.org/t/p/';

function readShows(){
 try{
  const saved=JSON.parse(localStorage.getItem(SHOWS_KEY)||'[]');
  return Array.isArray(saved)?saved.filter(show=>show&&/^\\d+$/.test(String(show.tmdbId||''))).map(show=>({...show,tmdbId:String(show.tmdbId)})):[];
 }catch{return [];}
}
function readSettings(){
 try{
  const saved=JSON.parse(localStorage.getItem(SETTINGS_KEY)||'{}');
  return {
   apiKey:String(saved.apiKey||DEFAULT_PLAYER_KEY),
   provider:['nexstream','bingeapi','framextv'].includes(saved.provider)?saved.provider:'nexstream'
  };
 }catch{return {apiKey:DEFAULT_PLAYER_KEY,provider:'nexstream'};}
}
function poster(path,size='w342'){return path?IMG+size+path:'';}
function year(date){return date?String(date).slice(0,4):'—';}
function rating(value){return Number(value)>0?Number(value).toFixed(1):'NR';}
async function tvApi(path){
 const response=await fetch('/api/tv/'+path);
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.error||'TV catalogue request failed.');
 return data;
}

export default function TvShowsPage({Header,Footer}){
 const navigate=useNavigate();
 const {id}=useParams();
 const [searchParams,setSearchParams]=useSearchParams();
 const [shows,setShows]=useState(readShows);
 const [settings,setSettings]=useState(readSettings);
 const [apiKeyDraft,setApiKeyDraft]=useState(()=>readSettings().apiKey);
 const [providerDraft,setProviderDraft]=useState(()=>readSettings().provider);
 const [settingsOpen,setSettingsOpen]=useState(false);
 const [settingsMessage,setSettingsMessage]=useState('');
 const [query,setQuery]=useState('');
 const [searchResults,setSearchResults]=useState([]);
 const [trending,setTrending]=useState([]);
 const [popular,setPopular]=useState([]);
 const [genres,setGenres]=useState([]);
 const [selectedGenre,setSelectedGenre]=useState('');
 const [homeLoading,setHomeLoading]=useState(true);
 const [searchLoading,setSearchLoading]=useState(false);
 const [homeError,setHomeError]=useState('');
 const [detail,setDetail]=useState(null);
 const [detailLoading,setDetailLoading]=useState(false);
 const [detailError,setDetailError]=useState('');
 const [seasonNumber,setSeasonNumber]=useState(1);
 const [seasonData,setSeasonData]=useState(null);
 const [seasonLoading,setSeasonLoading]=useState(false);
 const [episodeNumber,setEpisodeNumber]=useState(1);
 const [playerError,setPlayerError]=useState(false);
 const [progress,setProgress]=useState('');
 const [formMessage,setFormMessage]=useState('');
 const isPlaying=searchParams.get('play')==='1';
 const playerKey=settings.apiKey.trim();
 const playerProvider=['nexstream','bingeapi','framextv'].includes(settings.provider)?settings.provider:'nexstream';
 const playerProviderLabel=playerProvider==='framextv'?'frameXTV':playerProvider==='bingeapi'?'BingeAPI':'NexStream';
 const savedShow=useMemo(()=>shows.find(show=>show.tmdbId===String(id||''))||null,[shows,id]);
 const isDetail=Boolean(id);

 useEffect(()=>{try{localStorage.setItem(SHOWS_KEY,JSON.stringify(shows));}catch{}},[shows]);
 useEffect(()=>{try{localStorage.setItem(SETTINGS_KEY,JSON.stringify(settings));}catch{}},[settings]);

 const loadHome=useCallback(async()=>{
  setHomeLoading(true);setHomeError('');
  try{
   const [trend,pop,genre]=await Promise.all([
    tvApi('trending/tv/week?page=1'),
    tvApi('tv/popular?page=1'),
    tvApi('genre/tv/list')
   ]);
   setTrending(trend.results||[]);setPopular(pop.results||[]);setGenres(genre.genres||[]);
  }catch(error){setHomeError(error.message||'Could not load TV shows.');}
  finally{setHomeLoading(false);}
 },[]);
 useEffect(()=>{if(!isDetail)loadHome();},[isDetail,loadHome]);

 useEffect(()=>{
  let active=true;
  if(!isDetail||!id)return;
  setDetail(null);setSeasonData(null);setDetailError('');setDetailLoading(true);
  tvApi('tv/'+encodeURIComponent(id)).then(data=>{
   if(!active)return;
   setDetail(data);
   const initialSeason=Math.max(0,Number(searchParams.get('season'))||Number(data.seasons?.find(s=>s.season_number>0)?.season_number)||1);
   setSeasonNumber(initialSeason);
  }).catch(error=>{if(active)setDetailError(error.message||'Could not load this show.');})
   .finally(()=>{if(active)setDetailLoading(false);});
  return()=>{active=false;};
 },[id,isDetail]);

 useEffect(()=>{
  let active=true;
  if(!detail||!isDetail)return;
  setSeasonLoading(true);
  tvApi('tv/'+detail.id+'/season/'+seasonNumber).then(data=>{
   if(!active)return;
   setSeasonData(data);
   const requested=Math.max(1,Number(searchParams.get('episode'))||1);
   setEpisodeNumber(data.episodes?.some(ep=>ep.episode_number===requested)?requested:(data.episodes?.[0]?.episode_number||1));
  }).catch(error=>{if(active){setSeasonData(null);setDetailError(error.message||'Could not load this season.');}})
   .finally(()=>{if(active)setSeasonLoading(false);});
  return()=>{active=false;};
 },[detail?.id,seasonNumber,isDetail]);

 useEffect(()=>{
  let active=true;
  const clean=query.trim();
  if(!clean){setSearchResults([]);setSearchLoading(false);return;}
  setSearchLoading(true);
  const timer=setTimeout(()=>{
   tvApi('search/tv?query='+encodeURIComponent(clean)+'&page=1').then(data=>{if(active)setSearchResults(data.results||[]);})
    .catch(error=>{if(active)setHomeError(error.message||'Search is unavailable.');})
    .finally(()=>{if(active)setSearchLoading(false);});
  },320);
  return()=>{active=false;clearTimeout(timer);};
 },[query]);

 const openPlayerSettings=()=>{
  setProviderDraft(playerProvider);
  setApiKeyDraft(settings.apiKey||DEFAULT_PLAYER_KEY);
  setSettingsOpen(true);
 };
 const savePlayerSettings=()=>{
  const provider=providerDraft;
  const key=apiKeyDraft.trim();
  if(provider==='nexstream'&&!key){setSettingsMessage('Enter your NexStream key.');return;}
  setSettings(previous=>({...previous,provider,apiKey:key||previous.apiKey||DEFAULT_PLAYER_KEY}));
  setPlayerError(false);
  setSettingsMessage(playerProviderLabel+' settings saved on this device.');
  setSettingsOpen(false);
 };
 const addToLibrary=show=>{
  const entry={tmdbId:String(show.id),title:show.name||show.original_name||'Untitled show',poster:poster(show.poster_path,'w342'),lastSeason:1,lastEpisode:1,updatedAt:Date.now()};
  setShows(previous=>[entry,...previous.filter(item=>item.tmdbId!==entry.tmdbId)]);
  setFormMessage(entry.title+' was added to your TV library.');
 };
 const removeShow=showId=>setShows(previous=>previous.filter(show=>show.tmdbId!==String(showId)));
 const playEpisode=()=>{
  if(!detail)return;
  const seconds=Math.max(0,Math.floor(Number(progress)||0));
  const params={season:String(seasonNumber),episode:String(episodeNumber),play:'1'};
  if(seconds>0)params.progress=String(seconds);
  const saved={tmdbId:String(detail.id),title:detail.name,poster:poster(detail.poster_path,'w342'),lastSeason:seasonNumber,lastEpisode:episodeNumber,updatedAt:Date.now()};
  setShows(previous=>[saved,...previous.filter(show=>show.tmdbId!==saved.tmdbId)]);
  setPlayerError(false);setSearchParams(params);
 };
 const embedUrl=useMemo(()=>{
  if(!detail||!isPlaying)return '';
  const seconds=Math.max(0,Math.floor(Number(searchParams.get('progress'))||0));
  if(playerProvider==='bingeapi'){
   const params=new URLSearchParams({autoplay:'1'});
   if(seconds>0)params.set('progress',String(seconds));
   return 'https://bingeapi.st/embed/tv/'+detail.id+'/'+seasonNumber+'/'+episodeNumber+'?'+params.toString();
  }
  if(playerProvider==='framextv'){
   const params=new URLSearchParams({autoplay:'1',muted:'0'});
   if(seconds>0)params.set('t',String(seconds));
   return 'https://framextv.fun/embed/'+detail.id+'/'+seasonNumber+'/'+episodeNumber+'?'+params.toString();
  }
  if(!playerKey)return '';
  const params=new URLSearchParams({apikey:playerKey});
  if(seconds>0)params.set('progress',String(seconds));
  return 'https://api.codespecters.com/embed/tv/'+detail.id+'/'+seasonNumber+'/'+episodeNumber+'?'+params.toString();
 },[detail,isPlaying,playerProvider,playerKey,searchParams,seasonNumber,episodeNumber]);
 const ShowCard=({show})=><article className="ao-tv-catalog-card" key={show.id}><Link to={'/tv/'+show.id} className="ao-tv-catalog-link"><div className="ao-tv-catalog-poster">{show.poster_path?<img src={poster(show.poster_path)} alt="" loading="lazy"/>:<span>TV</span>}<span className="ao-tv-score">★ {rating(show.vote_average)}</span></div><div className="ao-tv-catalog-copy"><b>{show.name||show.original_name}</b><small>{year(show.first_air_date)} · {(show.genre_ids||[]).slice(0,2).map(g=>genres.find(item=>item.id===g)?.name).filter(Boolean).join(' · ')||'TV Series'}</small></div></Link></article>;
 const settingsPanel=settingsOpen&&<section className="ao-tv-settings" aria-label="TV player settings"><div><b>TV playback provider</b><p>Choose the player used when you open an episode. NexStream uses its player key; BingeAPI and frameXTV do not need one in their embed URLs.</p></div><label>Playback provider<select aria-label="Playback provider" value={providerDraft} onChange={event=>setProviderDraft(event.target.value)}><option value="nexstream">NexStream</option><option value="bingeapi">BingeAPI</option><option value="framextv">frameXTV</option></select></label>{providerDraft==='nexstream'&&<label>NexStream player API key<input type="password" autoComplete="off" value={apiKeyDraft} onChange={event=>setApiKeyDraft(event.target.value)}/></label>}<div className="ao-tv-settings-actions"><button type="button" onClick={savePlayerSettings}>Save settings</button><button type="button" className="ao-tv-quiet" onClick={()=>setSettingsOpen(false)}>Cancel</button></div>{settingsMessage&&<p className="ao-tv-form-message" role="status">{settingsMessage}</p>}</section>;

 if(isDetail){
  const inLibrary=Boolean(savedShow);
  return <>{Header&&<Header showSearch={false}/>}<main className="ao-main ao-tv-page">
   {settingsPanel}
   {detailLoading?<div className="ao-tv-empty"><span className="ao-tv-kicker">ANIORBIT TV</span><h2>Loading show…</h2></div>:detailError||!detail?<div className="ao-tv-empty"><h1>Couldn't load this show</h1><p>{detailError||'The show may not exist.'}</p><Link className="ao-tv-primary" to="/tv">Back to TV Shows</Link></div>:<>
    <section className="ao-tv-detail-hero" style={detail.backdrop_path?{backgroundImage:'linear-gradient(90deg,rgba(12,14,20,.98) 0%,rgba(12,14,20,.83) 55%,rgba(12,14,20,.5) 100%),url('+poster(detail.backdrop_path,'w1280')+')'}:{}}>
     <div className="ao-tv-detail-poster">{detail.poster_path?<img src={poster(detail.poster_path,'w500')} alt={detail.name+' poster'}/>:<span>TV</span>}</div>
     <div className="ao-tv-detail-info"><span className="ao-tv-kicker">TV SERIES · {year(detail.first_air_date)}</span><h1>{detail.name}</h1>{detail.tagline&&<i>{detail.tagline}</i>}<div className="ao-tv-detail-meta"><span>★ {rating(detail.vote_average)}</span><span>{detail.number_of_seasons} seasons</span><span>{detail.number_of_episodes} episodes</span><span>{detail.status}</span></div><p>{detail.overview||'No description is available for this series yet.'}</p><div className="ao-tv-detail-actions"><button className="ao-tv-primary" type="button" onClick={()=>addToLibrary(detail)}>{inLibrary?'Update my library':'＋ Add to my library'}</button><button className="ao-tv-secondary" type="button" onClick={openPlayerSettings}>Player settings · {playerProviderLabel}</button><Link className="ao-tv-secondary" to="/tv">← All TV Shows</Link></div></div>
    </section>
    <section className="ao-tv-watch">
     <div className="ao-tv-panel-heading"><div><span className="ao-tv-kicker">EPISODE GUIDE</span><h2>Choose an episode</h2></div><span>{detail.number_of_episodes||0} episodes</span></div>
     <div className="ao-tv-episode-controls"><label>Season<select value={seasonNumber} onChange={event=>{setSeasonNumber(Number(event.target.value));setSearchParams({season:event.target.value});}}>{(detail.seasons||[]).map(season=><option key={season.id} value={season.season_number}>{season.name}</option>)}</select></label><label>Episode<select value={episodeNumber} onChange={event=>setEpisodeNumber(Number(event.target.value))} disabled={seasonLoading||!seasonData?.episodes?.length}>{(seasonData?.episodes||[]).map(ep=><option key={ep.id} value={ep.episode_number}>Episode {ep.episode_number} · {ep.name}</option>)}</select></label><label>Start at (seconds)<input type="number" min="0" step="1" placeholder="0" value={progress} onChange={event=>setProgress(event.target.value)}/></label><button type="button" className="ao-tv-primary" onClick={playEpisode} disabled={(playerProvider==='nexstream'&&!playerKey)||seasonLoading||!seasonData?.episodes?.length}>Play episode</button></div>
     {seasonLoading&&<p className="ao-tv-provider-note">Loading season episodes…</p>}
     {seasonData?.episodes?.length>0&&<div className="ao-tv-episode-list">{seasonData.episodes.map(ep=><button type="button" key={ep.id} className={'ao-tv-episode-row'+(episodeNumber===ep.episode_number?' active':'')} onClick={()=>setEpisodeNumber(ep.episode_number)}><span className="ao-tv-episode-thumb">{ep.still_path?<img src={poster(ep.still_path,'w300')} alt="" loading="lazy"/>:<span>▶</span>}</span><span className="ao-tv-episode-copy"><b>{ep.episode_number}. {ep.name}</b><small>{ep.air_date||'Air date unknown'}{ep.runtime?' · '+ep.runtime+' min':''}</small><small>{ep.overview||'No episode description available.'}</small></span><span className="ao-tv-episode-arrow">›</span></button>)}</div>}
     {isPlaying&&<div className="ao-tv-player-wrap"><div className="ao-tv-player-heading"><div><span>NOW PLAYING</span><h2>{detail.name} · S{seasonNumber} E{episodeNumber}</h2></div><button type="button" className="ao-tv-quiet" onClick={()=>setSearchParams({season:String(seasonNumber),episode:String(episodeNumber)})}>Close player</button></div>{playerError&&<p className="ao-tv-provider-note" role="status">The {playerProviderLabel} player reported an error. Check the provider and try another playback option.</p>}<iframe key={embedUrl} className="ao-tv-player" src={embedUrl} title={detail.name+' season '+seasonNumber+' episode '+episodeNumber} allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" onError={()=>setPlayerError(true)}/><p className="ao-tv-provider-note">Playback is provided by {playerProviderLabel}. Availability depends on the provider and your rights to the show.</p></div>}
    </section>
   </>}
  </main>{Footer&&<Footer/>}</>;
 }

 return <>{Header&&<Header showSearch={false}/>}<main className="ao-main ao-tv-page">
  <section className="ao-tv-hero"><div><span className="ao-tv-kicker">ANIORBIT ORIGINAL · TV</span><h1>TV Shows</h1><p>Discover series from around the world. Search, explore seasons and episodes, and keep your favourites in a separate TV library.</p></div><div className="ao-tv-hero-actions"><button className="ao-tv-secondary" type="button" onClick={openPlayerSettings}>Player settings · {playerProviderLabel}</button></div></section>
  {settingsPanel}
  <section className="ao-tv-searchbar"><span>⌕</span><input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search thousands of TV shows…" aria-label="Search TV shows"/>{query&&<button type="button" onClick={()=>setQuery('')}>Clear</button>}</section>
  {query.trim()?<section className="ao-tv-catalog-section"><div className="ao-tv-panel-heading"><div><span className="ao-tv-kicker">SEARCH RESULTS</span><h2>{searchLoading?'Searching…':'Results for “'+query.trim()+'”'}</h2></div><span>{searchResults.length} shown</span></div>{searchLoading?<div className="ao-tv-loading">Searching TV catalogue…</div>:searchResults.length?<div className="ao-tv-catalog-grid">{searchResults.map(show=><ShowCard key={show.id} show={show}/>)}</div>:<div className="ao-tv-empty"><h3>No shows found</h3><p>Try another title.</p></div>}</section>:<>
   {homeError&&<div className="ao-tv-error" role="alert">{homeError} <button type="button" onClick={loadHome}>Retry</button></div>}
   {homeLoading?<div className="ao-tv-loading">Loading the TV catalogue…</div>:<>
    <section className="ao-tv-catalog-section"><div className="ao-tv-panel-heading"><div><span className="ao-tv-kicker">WHAT'S HOT</span><h2>Trending This Week</h2></div></div><div className="ao-tv-catalog-grid">{trending.map(show=><ShowCard key={show.id} show={show}/>)}</div></section>
    <section className="ao-tv-catalog-section"><div className="ao-tv-panel-heading"><div><span className="ao-tv-kicker">FAN FAVOURITES</span><h2>Popular TV Shows</h2></div></div><div className="ao-tv-catalog-grid">{popular.map(show=><ShowCard key={show.id} show={show}/>)}</div></section>
   </>}
  </>}
  <section className="ao-tv-library-section"><div className="ao-tv-panel-heading"><div><span className="ao-tv-kicker">YOUR COLLECTION</span><h2>My TV Shows</h2></div><span>{shows.length} saved</span></div>{formMessage&&<p className="ao-tv-form-message" role="status">{formMessage}</p>}{shows.length?<div className="ao-tv-grid">{shows.map(show=><article className="ao-tv-card" key={show.tmdbId}><Link className="ao-tv-card-link" to={'/tv/'+show.tmdbId}><div className="ao-tv-card-art">{show.poster?<img src={show.poster} alt="" loading="lazy"/>:<span>TV</span>}</div><div className="ao-tv-card-copy"><b>{show.title}</b><small>Last opened · S{show.lastSeason||1} E{show.lastEpisode||1}</small></div></Link><button type="button" className="ao-tv-remove" onClick={()=>removeShow(show.tmdbId)} aria-label={'Remove '+show.title}>×</button></article>)}</div>:<div className="ao-tv-empty"><h3>Your library is ready</h3><p>Open any show and choose “Add to my library” to save it here.</p></div>}</section>
 </main>{Footer&&<Footer/>}</>;
}
