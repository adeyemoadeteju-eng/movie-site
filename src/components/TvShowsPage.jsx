import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Link,useParams,useSearchParams} from 'react-router-dom';

const SHOWS_KEY='aniorbit-owned-tv-shows-v1';
const MOVIES_KEY='aniorbit-owned-tv-movies-v1';
const SETTINGS_KEY='aniorbit-tv-settings-v1';
const IMAGE_ROOT='https://image.tmdb.org/t/p/';

function readShows(){
 try{
  const saved=JSON.parse(localStorage.getItem(SHOWS_KEY)||'[]');
  return Array.isArray(saved)?saved.filter(show=>show&&Number.isSafeInteger(Number(show.tmdbId))&&Number(show.tmdbId)>0).map(show=>({...show,tmdbId:String(show.tmdbId)})):[];
 }catch{return [];}
}
function readMovies(){
 try{
  const saved=JSON.parse(localStorage.getItem(MOVIES_KEY)||'[]');
  return Array.isArray(saved)?saved.filter(movie=>movie&&Number.isSafeInteger(Number(movie.tmdbId))&&Number(movie.tmdbId)>0).map(movie=>({...movie,tmdbId:String(movie.tmdbId)})):[];
 }catch{return [];}
}
function readSettings(){
 try{
  const saved=JSON.parse(localStorage.getItem(SETTINGS_KEY)||'{}');
  const provider=['embedwave','framextv','bingeapi'].includes(saved.provider)?saved.provider:'embedwave';
  return {provider,bingeApiTemplate:typeof saved.bingeApiTemplate==='string'?saved.bingeApiTemplate:''};
 }catch{return {provider:'embedwave',bingeApiTemplate:''};}
}
function image(path,size='w342'){return path?IMAGE_ROOT+size+path:'';}
function year(date){return date?String(date).slice(0,4):'—';}
function rating(value){return Number(value)>0?Number(value).toFixed(1):'NR';}
function showName(show){return show?.name||show?.original_name||show?.title||'Untitled show';}
function movieName(movie){return movie?.title||movie?.original_title||'Untitled movie';}
async function tvApi(path,signal){
 const response=await fetch('/api/tv/'+path,{headers:{Accept:'application/json'},signal});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.error||data.detail||'TV catalogue request failed ('+response.status+').');
 return data;
}
function reducedMotion(){return typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;}
function validBingeTemplate(template){
 const value=String(template||'').trim();
 if(!['{tmdbId}','{season}','{episode}'].every(token=>value.includes(token)))return false;
 try{
  const test=value.replaceAll('{tmdbId}','1').replaceAll('{season}','1').replaceAll('{episode}','1').replaceAll('{progress}','0');
  return new URL(test).protocol==='https:';
 }catch{return false;}
}
function buildPlayerUrl(settings,detail,season,episode,seconds){
 if(!detail)return '';
 if(settings.provider==='framextv'){
  const params=new URLSearchParams({autoplay:'1',muted:'0'});
  if(seconds>0)params.set('t',String(seconds));
  return 'https://framextv.fun/embed/'+encodeURIComponent(detail.id)+'/'+encodeURIComponent(season)+'/'+encodeURIComponent(episode)+'?'+params.toString();
 }
 if(settings.provider==='embedwave'){
  return 'https://embedwave.cc/embed/tv/'+encodeURIComponent(detail.id)+'/'+encodeURIComponent(season)+'/'+encodeURIComponent(episode);
 }
 const template=String(settings.bingeApiTemplate||'').trim();
 if(!validBingeTemplate(template))return '';
 const rendered=template.replaceAll('{tmdbId}',encodeURIComponent(String(detail.id))).replaceAll('{season}',encodeURIComponent(String(season))).replaceAll('{episode}',encodeURIComponent(String(episode))).replaceAll('{progress}',encodeURIComponent(String(seconds)));
 try{const url=new URL(rendered);return url.protocol==='https:'?url.href:'';}catch{return '';}
}
function TvRail({items,label,renderItem}){
 const railRef=useRef(null);
 const move=direction=>{const rail=railRef.current;if(rail)rail.scrollBy({left:direction*Math.max(250,Math.round(rail.clientWidth*.78)),behavior:reducedMotion()?'auto':'smooth'});};
 if(!items.length)return null;
 return <div className="ao-tv-rail-wrap"><div ref={railRef} className="ao-tv-rail" role="region" aria-label={label} tabIndex={0}>{items.map((item,index)=>renderItem(item,index))}</div><div className="ao-tv-rail-controls" aria-label={label+' controls'}><button type="button" onClick={()=>move(-1)} aria-label={'Scroll '+label+' left'}>‹</button><button type="button" onClick={()=>move(1)} aria-label={'Scroll '+label+' right'}>›</button></div></div>;
}
function TvCard({show,to,genres=[],subtitle}){
 const title=showName(show);
 const meta=subtitle||[year(show.first_air_date),...(show.genre_ids||[]).slice(0,2).map(id=>genres.find(genre=>genre.id===id)?.name).filter(Boolean)].filter(value=>value&&value!=='—').join(' · ')||'TV Series';
 const posterPath=show.poster_path?image(show.poster_path):show.poster||'';
 return <Link className="ao-tv-card-v2" to={to||('/tv/'+show.id)} aria-label={'Open '+title}><div className="ao-tv-card-poster">{posterPath?<img src={posterPath} alt="" loading="lazy" decoding="async"/>:<span>TV</span>}</div><div className="ao-tv-card-copy"><b>{title}</b><small>{meta}</small></div></Link>;
}
function MovieCard({movie}){
 const title=movieName(movie);
 const posterPath=movie.poster_path?image(movie.poster_path):'';
 return <Link className="ao-tv-card-v2" to={'/tv/movie/'+movie.id} aria-label={'Open movie '+title}><div className="ao-tv-card-poster">{posterPath?<img src={posterPath} alt="" loading="lazy" decoding="async"/>:<span>FILM</span>}</div><div className="ao-tv-card-copy"><b>{title}</b><small>{year(movie.release_date)} · Movie</small></div></Link>;
}

export default function TvShowsPage({Header,Footer}){
 const {id,movieId}=useParams();
 const [searchParams,setSearchParams]=useSearchParams();
 const [shows,setShows]=useState(readShows);
 const [movies,setMovies]=useState(readMovies);
 const [settings,setSettings]=useState(readSettings);
 const [settingsDraft,setSettingsDraft]=useState(readSettings);
 const [settingsOpen,setSettingsOpen]=useState(false);
 const [settingsMessage,setSettingsMessage]=useState('');
 const [query,setQuery]=useState('');
 const [searchResults,setSearchResults]=useState([]);
 const [movieSearchResults,setMovieSearchResults]=useState([]);
 const [searchLoading,setSearchLoading]=useState(false);
 const [trending,setTrending]=useState([]);
 const [popular,setPopular]=useState([]);
 const [movieTrending,setMovieTrending]=useState([]);
 const [moviePopular,setMoviePopular]=useState([]);
 const [genres,setGenres]=useState([]);
 const [featuredIndex,setFeaturedIndex]=useState(0);
 const [selectedGenre,setSelectedGenre]=useState('');
 const [genreResults,setGenreResults]=useState([]);
 const [genreLoading,setGenreLoading]=useState(false);
 const [homeLoading,setHomeLoading]=useState(true);
 const [homeError,setHomeError]=useState('');
 const [detail,setDetail]=useState(null);
 const [detailLoading,setDetailLoading]=useState(false);
 const [movieDetail,setMovieDetail]=useState(null);
 const [movieDetailLoading,setMovieDetailLoading]=useState(false);
 const [movieDetailError,setMovieDetailError]=useState('');
 const [moviePlayerError,setMoviePlayerError]=useState(false);
 const [detailError,setDetailError]=useState('');
 const [seasonNumber,setSeasonNumber]=useState(1);
 const [seasonData,setSeasonData]=useState(null);
 const [seasonLoading,setSeasonLoading]=useState(false);
 const [episodeNumber,setEpisodeNumber]=useState(1);
 const [playerError,setPlayerError]=useState(false);
 const [progress,setProgress]=useState('0');
 const [formMessage,setFormMessage]=useState('');
 const catalogueRef=useRef(null);
 const playerRef=useRef(null);
 const moviePlayerRef=useRef(null);
 const lastProgressRef=useRef(0);
 const isDetail=Boolean(id);
 const isMovieDetail=Boolean(movieId);
 const isPlaying=searchParams.get('play')==='1';
 const isMoviePlaying=searchParams.get('play')==='1';
 const savedShow=useMemo(()=>shows.find(show=>show.tmdbId===String(id||''))||null,[shows,id]);
 const savedMovie=useMemo(()=>movies.find(movie=>movie.tmdbId===String(movieId||''))||null,[movies,movieId]);
 const movieEmbedUrl=movieDetail?'https://embedwave.cc/embed/movie/'+encodeURIComponent(movieDetail.id):'';
 const featuredPool=trending.length?trending:popular;
 const featured=featuredPool.length?featuredPool[featuredIndex%featuredPool.length]:null;
 const providerReady=settings.provider==='framextv'||settings.provider==='embedwave'||validBingeTemplate(settings.bingeApiTemplate);
 const providerLabel=settings.provider==='bingeapi'?'BingeAPI':settings.provider==='embedwave'?'EmbedWave':'frameXTV';
 const currentProgress=Math.max(0,Math.floor(Number(searchParams.get('progress'))||0));
 const embedUrl=useMemo(()=>buildPlayerUrl(settings,detail,seasonNumber,episodeNumber,currentProgress),[settings,detail,seasonNumber,episodeNumber,currentProgress]);

 useEffect(()=>{try{localStorage.setItem(SHOWS_KEY,JSON.stringify(shows));}catch{}},[shows]);
 useEffect(()=>{try{localStorage.setItem(MOVIES_KEY,JSON.stringify(movies));}catch{}},[movies]);
 useEffect(()=>{try{localStorage.setItem(SETTINGS_KEY,JSON.stringify(settings));}catch{}},[settings]);
 useEffect(()=>{window.scrollTo({top:0,behavior:reducedMotion()?'auto':'smooth'});},[id,movieId]);
 useEffect(()=>{
  if(!isDetail||!isPlaying)return;
  const timer=window.setTimeout(()=>playerRef.current?.scrollIntoView({behavior:reducedMotion()?'auto':'smooth',block:'center'}),80);
  return()=>window.clearTimeout(timer);
 },[isDetail,isPlaying,embedUrl]);
 useEffect(()=>{
  if(!isMovieDetail||!isMoviePlaying||!movieDetail)return;
  const timer=window.setTimeout(()=>moviePlayerRef.current?.scrollIntoView({behavior:reducedMotion()?'auto':'smooth',block:'center'}),80);
  return()=>window.clearTimeout(timer);
 },[isMovieDetail,isMoviePlaying,movieDetail?.id]);

 const loadHome=useCallback(async()=>{
  setHomeLoading(true);setHomeError('');
  const results=await Promise.allSettled([
   tvApi('trending/tv/week?page=1'),tvApi('tv/popular?page=1'),tvApi('genre/tv/list'),
   tvApi('trending/movie/week?page=1'),tvApi('movie/popular?page=1')
  ]);
  const trend=results[0].status==='fulfilled'?results[0].value.results||[]:[];
  const pop=results[1].status==='fulfilled'?results[1].value.results||[]:[];
  const genre=results[2].status==='fulfilled'?results[2].value.genres||[]:[];
  const movieTrend=results[3].status==='fulfilled'?results[3].value.results||[]:[];
  const moviePop=results[4].status==='fulfilled'?results[4].value.results||[]:[];
  setTrending(trend);setPopular(pop);setGenres(genre);setMovieTrending(movieTrend);setMoviePopular(moviePop);
  if(!trend.length&&!pop.length&&!movieTrend.length&&!moviePop.length)setHomeError(results.find(result=>result.status==='rejected')?.reason?.message||'The TV and movie catalogue is temporarily unavailable.');
  setHomeLoading(false);
 },[]);
 useEffect(()=>{if(!isDetail&&!isMovieDetail)loadHome();},[isDetail,isMovieDetail,loadHome]);

 useEffect(()=>{
  if(!isDetail||!id)return;
  let active=true;
  setDetail(null);setSeasonData(null);setDetailError('');setDetailLoading(true);
  tvApi('tv/'+encodeURIComponent(id)).then(data=>{
   if(!active)return;
   setDetail(data);
   const firstSeason=data.seasons?.find(season=>season.season_number>0)?.season_number||1;
   const requestedSeason=Math.max(1,Number(searchParams.get('season'))||Number(savedShow?.lastSeason)||firstSeason);
   const requestedEpisode=Math.max(1,Number(searchParams.get('episode'))||Number(savedShow?.lastEpisode)||1);
   const requestedProgress=Math.max(0,Math.floor(Number(searchParams.get('progress'))||(savedShow?.lastSeason===requestedSeason&&savedShow?.lastEpisode===requestedEpisode?savedShow?.progressSeconds:0)||0));
   setSeasonNumber(requestedSeason);
   setEpisodeNumber(requestedEpisode);
   setProgress(String(requestedProgress));
   lastProgressRef.current=requestedProgress;
  }).catch(error=>{if(active)setDetailError(error.message||'Could not load this show.');})
   .finally(()=>{if(active)setDetailLoading(false);});
  return()=>{active=false;};
 },[id,isDetail]);
 useEffect(()=>{
  if(!isMovieDetail||!movieId)return;
  let active=true;
  setMovieDetail(null);setMovieDetailError('');setMovieDetailLoading(true);setMoviePlayerError(false);
  tvApi('movie/'+encodeURIComponent(movieId)).then(data=>{if(active)setMovieDetail(data);})
   .catch(error=>{if(active)setMovieDetailError(error.message||'Could not load this movie.');})
   .finally(()=>{if(active)setMovieDetailLoading(false);});
  return()=>{active=false;};
 },[movieId,isMovieDetail]);

 useEffect(()=>{
  if(!detail||!isDetail)return;
  let active=true;
  setSeasonLoading(true);setSeasonData(null);
  tvApi('tv/'+detail.id+'/season/'+seasonNumber).then(data=>{
   if(!active)return;
   setSeasonData(data);
   const requested=Math.max(1,Number(searchParams.get('episode'))||(savedShow?.lastSeason===seasonNumber?Number(savedShow.lastEpisode):1));
   const available=(data.episodes||[]).some(episode=>Number(episode.episode_number)===requested);
   const chosenEpisode=available?requested:(data.episodes?.[0]?.episode_number||1);
   const restoredProgress=Math.max(0,Math.floor(Number(searchParams.get('progress'))||(savedShow?.lastSeason===seasonNumber&&savedShow?.lastEpisode===chosenEpisode?savedShow?.progressSeconds:0)||0));
   setEpisodeNumber(chosenEpisode);
   setProgress(String(restoredProgress));
   lastProgressRef.current=restoredProgress;
  }).catch(error=>{if(active){setSeasonData(null);setDetailError(error.message||'Could not load this season.');}})
   .finally(()=>{if(active)setSeasonLoading(false);});
  return()=>{active=false;};
 },[detail?.id,seasonNumber,isDetail]);

 useEffect(()=>{
  if(!isDetail||!isPlaying||!detail||settings.provider!=='framextv')return;
  const onPlayerMessage=event=>{
   if(event.origin!=='https://framextv.fun')return;
   let payload=event.data;
   if(typeof payload==='string'){try{payload=JSON.parse(payload);}catch{payload={type:payload};}}
   if(!payload||typeof payload!=='object')return;
   const kind=String(payload.type||payload.event||payload.name||'');
   if(kind!=='frameXTV:timeupdate'&&kind!=='timeupdate')return;
   const seconds=Math.max(0,Math.floor(Number(payload.currentTime??payload.current_time??payload.time??payload.seconds??payload.data?.currentTime)||0));
   if(!Number.isFinite(seconds)||seconds<=0)return;
   setProgress(String(seconds));
   if(Math.abs(seconds-lastProgressRef.current)<10)return;
   lastProgressRef.current=seconds;
   setShows(previous=>{
    const saved={tmdbId:String(detail.id),title:detail.name||detail.original_name||'Untitled show',poster:image(detail.poster_path,'w342'),lastSeason:seasonNumber,lastEpisode:episodeNumber,progressSeconds:seconds,updatedAt:Date.now()};
    return [saved,...previous.filter(show=>show.tmdbId!==saved.tmdbId)];
   });
  };
  window.addEventListener('message',onPlayerMessage);
  return()=>window.removeEventListener('message',onPlayerMessage);
 },[isDetail,isPlaying,detail?.id,settings.provider,seasonNumber,episodeNumber]);

 useEffect(()=>{
  const term=query.trim();
  if(!term){setSearchResults([]);setMovieSearchResults([]);setSearchLoading(false);return;}
  let active=true;const controller=new AbortController();setSearchLoading(true);
  const timer=setTimeout(()=>{
   Promise.allSettled([
    tvApi('search/tv?query='+encodeURIComponent(term)+'&page=1',controller.signal),
    tvApi('search/movie?query='+encodeURIComponent(term)+'&page=1',controller.signal)
   ]).then(results=>{
    if(!active)return;
    setSearchResults(results[0].status==='fulfilled'?results[0].value.results||[]:[]);
    setMovieSearchResults(results[1].status==='fulfilled'?results[1].value.results||[]:[]);
    const failed=results.find(result=>result.status==='rejected'&&result.reason?.name!=='AbortError');
    if(failed)setHomeError(failed.reason?.message||'Catalogue search is unavailable.');
   }).finally(()=>{if(active)setSearchLoading(false);});
  },260);
  return()=>{active=false;clearTimeout(timer);controller.abort();};
 },[query]);

 useEffect(()=>{
  if(!selectedGenre){setGenreResults([]);setGenreLoading(false);return;}
  let active=true;const controller=new AbortController();setGenreLoading(true);
  tvApi('discover/tv?with_genres='+encodeURIComponent(selectedGenre)+'&sort_by=popularity.desc&page=1',controller.signal).then(data=>{if(active)setGenreResults(data.results||[]);}).catch(error=>{if(active&&error.name!=='AbortError')setHomeError(error.message||'Could not load this genre.');}).finally(()=>{if(active)setGenreLoading(false);});
  return()=>{active=false;controller.abort();};
 },[selectedGenre]);

 const scrollToCatalogue=()=>{if(catalogueRef.current)catalogueRef.current.scrollIntoView({behavior:reducedMotion()?'auto':'smooth',block:'start'});};
 const openSettings=()=>{setSettingsDraft(settings);setSettingsMessage('');setSettingsOpen(value=>!value);};
 const saveSettings=()=>{
  const next={provider:['embedwave','bingeapi','framextv'].includes(settingsDraft.provider)?settingsDraft.provider:'embedwave',bingeApiTemplate:String(settingsDraft.bingeApiTemplate||'').trim()};
  if(next.provider==='bingeapi'&&!validBingeTemplate(next.bingeApiTemplate)){setSettingsMessage('Enter a valid HTTPS BingeAPI episode URL template with {tmdbId}, {season}, and {episode} placeholders.');return;}
  setSettings(next);setSettingsMessage(next.provider+' settings saved on this device.');setSettingsOpen(false);
 };
 const addToLibrary=show=>{
  const entry={tmdbId:String(show.id),title:showName(show),poster:image(show.poster_path,'w342'),lastSeason:1,lastEpisode:0,progressSeconds:0,updatedAt:Date.now()};
  setShows(previous=>[entry,...previous.filter(item=>item.tmdbId!==entry.tmdbId)]);
  setFormMessage(entry.title+' was added to your TV library.');
 };
 const removeShow=showId=>setShows(previous=>previous.filter(show=>show.tmdbId!==String(showId)));
 const addMovieToLibrary=movie=>{
  const entry={tmdbId:String(movie.id),title:movieName(movie),poster_path:movie.poster_path||null,release_date:movie.release_date||'',updatedAt:Date.now()};
  setMovies(previous=>[entry,...previous.filter(item=>item.tmdbId!==entry.tmdbId)]);
  setFormMessage(entry.title+' was added to My Movies.');
 };
 const removeMovie=movieIdToRemove=>setMovies(previous=>previous.filter(movie=>movie.tmdbId!==String(movieIdToRemove)));
 const playMovie=()=>{if(!movieDetail||!movieEmbedUrl)return;setMoviePlayerError(false);setSearchParams({play:'1'});};
 const saveEpisodePosition=()=>{
  if(!detail)return;
  const entry={tmdbId:String(detail.id),title:detail.name||detail.original_name||'Untitled show',poster:image(detail.poster_path,'w342'),lastSeason:seasonNumber,lastEpisode:episodeNumber,progressSeconds:Math.max(0,Math.floor(Number(progress)||0)),updatedAt:Date.now()};
  setShows(previous=>[entry,...previous.filter(show=>show.tmdbId!==entry.tmdbId)]);
 };
 const chooseEpisode=number=>{setEpisodeNumber(number);setProgress('0');lastProgressRef.current=0;setPlayerError(false);setSearchParams({season:String(seasonNumber),episode:String(number)});};
 const chooseSeason=number=>{setSeasonNumber(Number(number));setProgress('0');lastProgressRef.current=0;setPlayerError(false);setSearchParams({season:String(number),episode:'1'});};
 const playEpisode=()=>{
  if(!detail||!providerReady||!embedUrl)return;
  saveEpisodePosition();setPlayerError(false);
  const params={season:String(seasonNumber),episode:String(episodeNumber),play:'1'};
  const seconds=Math.max(0,Math.floor(Number(progress)||0));if(seconds>0)params.progress=String(seconds);
  setSearchParams(params);
 };
 const stepEpisode=direction=>{
  const episodes=seasonData?.episodes||[];
  const current=episodes.findIndex(episode=>Number(episode.episode_number)===episodeNumber);
  const next=episodes[current+direction];if(next)chooseEpisode(Number(next.episode_number));
 };

 const settingsPanel=settingsOpen&&<section className="ao-tv-settings-v2" aria-label="TV player settings">
  <div className="ao-tv-settings-intro"><b>Playback settings</b><p>Choose the player used for TV episodes. Movies use EmbedWave automatically. Your choice is saved on this device and does not change Anime playback.</p></div>
  <label>Provider<select aria-label="TV playback provider" value={settingsDraft.provider} onChange={event=>setSettingsDraft(value=>({...value,provider:event.target.value}))}><option value="embedwave">EmbedWave · Recommended</option><option value="framextv">frameXTV</option><option value="bingeapi">BingeAPI</option></select></label>
  {settingsDraft.provider==='embedwave'&&<p className="ao-tv-inline-note">EmbedWave uses TMDB episode URLs. Playback resumes from the selected episode, but its documented embed URL does not include a timestamp parameter.</p>}
  {settingsDraft.provider==='bingeapi'&&<label className="ao-tv-template-field">BingeAPI episode URL template<input type="url" autoComplete="url" spellCheck="false" placeholder="https://your-api.example/embed/{tmdbId}/{season}/{episode}" value={settingsDraft.bingeApiTemplate} onChange={event=>setSettingsDraft(value=>({...value,bingeApiTemplate:event.target.value}))}/><small>Use {'{tmdbId}'} for the show ID, {'{season}'} for the season, {'{episode}'} for the episode, and optionally {'{progress}'} for the start time. HTTPS is required.</small></label>}
  <div className="ao-tv-settings-actions"><button type="button" className="ao-tv-action-primary" onClick={saveSettings}>Save settings</button><button type="button" className="ao-tv-action-quiet" onClick={()=>setSettingsOpen(false)}>Cancel</button></div>
  {settingsMessage&&<p className="ao-tv-form-message" role="status">{settingsMessage}</p>}
 </section>;

 if(isMovieDetail){
  const inMovieLibrary=Boolean(savedMovie);
  const movieGenreText=(movieDetail?.genres||[]).slice(0,3).map(genre=>genre.name).join(' · ');
  return <>{Header&&<Header showSearch={false}/>}<main className="ao-main ao-tv-page ao-tv-detail-page ao-tv-movie-detail-page">
   {movieDetailLoading?<div className="ao-tv-state"><span className="ao-tv-eyebrow">ANIORBIT MOVIES</span><h2>Loading movie…</h2></div>:movieDetailError||!movieDetail?<div className="ao-tv-state"><h1>Couldn't load this movie</h1><p>{movieDetailError||'The movie may not exist.'}</p><Link className="ao-tv-action-primary" to="/tv">Back to TV Shows & Movies</Link></div>:<>
    <section className="ao-tv-detail-banner" style={movieDetail.backdrop_path?{backgroundImage:'linear-gradient(90deg,rgba(10,11,13,.97) 0%,rgba(10,11,13,.83) 48%,rgba(10,11,13,.38) 100%),url("'+image(movieDetail.backdrop_path,'w1280')+'")'}:{}}>
     <div className="ao-tv-detail-poster">{movieDetail.poster_path?<img src={image(movieDetail.poster_path,'w500')} alt={movieName(movieDetail)+' poster'} fetchPriority="high"/>:<span>FILM</span>}</div>
     <div className="ao-tv-detail-copy"><span className="ao-tv-eyebrow">MOVIE · {year(movieDetail.release_date)}</span><h1>{movieName(movieDetail)}</h1>{movieDetail.tagline&&<p className="ao-tv-tagline">{movieDetail.tagline}</p>}<div className="ao-tv-meta"><span>★ {rating(movieDetail.vote_average)}</span>{movieDetail.runtime>0&&<span>{movieDetail.runtime} min</span>}{movieGenreText&&<span>{movieGenreText}</span>}<span>{movieDetail.status||'Movie'}</span></div><p className="ao-tv-overview">{movieDetail.overview||'No description is available for this movie yet.'}</p><div className="ao-tv-detail-actions"><button type="button" className="ao-tv-action-primary" onClick={()=>inMovieLibrary?removeMovie(movieDetail.id):addMovieToLibrary(movieDetail)}>{inMovieLibrary?'Remove from My Movies':'+ Add to My Movies'}</button><span className="ao-tv-action-quiet" aria-label="Movie player">EmbedWave · Movie player</span><Link className="ao-tv-action-link" to="/tv">Back to TV Shows & Movies</Link></div></div>
    </section>
    <section className="ao-tv-watch-section" aria-labelledby="ao-tv-movie-heading">
     <div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">MOVIE PLAYER</span><h2 id="ao-tv-movie-heading">Ready to watch?</h2></div><span>EmbedWave</span></div>
     <div className="ao-tv-episode-toolbar"><button type="button" className="ao-tv-action-primary" onClick={playMovie}>Play movie</button><span className="ao-tv-inline-note">Opens the EmbedWave movie player for this exact TMDB movie ID.</span></div>
     {isMoviePlaying&&movieEmbedUrl&&<div ref={moviePlayerRef} className="ao-tv-player-wrap"><div className="ao-tv-player-heading"><div><span className="ao-tv-eyebrow">NOW PLAYING · EMBEDWAVE</span><h2>{movieName(movieDetail)}</h2></div><button type="button" className="ao-tv-action-quiet" onClick={()=>setSearchParams({})}>Close player</button></div>{moviePlayerError&&<p className="ao-tv-inline-note" role="alert">The movie player could not be loaded. Try again or return to the catalogue.</p>}<iframe key={movieEmbedUrl} className="ao-tv-player-v2" src={movieEmbedUrl} title={movieName(movieDetail)+' movie player'} allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="no-referrer" onError={()=>setMoviePlayerError(true)}/><p className="ao-tv-inline-note">Movie playback is provided by EmbedWave. Provider availability may vary by title.</p></div>}
    </section>
   </>}
  </main>{Footer&&<Footer/>}</>;
 }
 if(isDetail){
  const inLibrary=Boolean(savedShow);
  const canPlay=providerReady&&Boolean(embedUrl);
  const selectedEpisode=(seasonData?.episodes||[]).find(episode=>Number(episode.episode_number)===episodeNumber);
  return <>{Header&&<Header showSearch={false}/>}<main className="ao-main ao-tv-page ao-tv-detail-page">
   {settingsPanel}
   {detailLoading?<div className="ao-tv-state"><span className="ao-tv-eyebrow">ANIORBIT TV</span><h2>Loading show…</h2></div>:detailError||!detail?<div className="ao-tv-state"><h1>Couldn't load this show</h1><p>{detailError||'The show may not exist.'}</p><Link className="ao-tv-action-primary" to="/tv">Back to TV Shows</Link></div>:<>
    <section className="ao-tv-detail-banner" style={detail.backdrop_path?{backgroundImage:'linear-gradient(90deg,rgba(10,11,13,.97) 0%,rgba(10,11,13,.83) 48%,rgba(10,11,13,.38) 100%),url("'+image(detail.backdrop_path,'w1280')+'")'}:{}}>
     <div className="ao-tv-detail-poster">{detail.poster_path?<img src={image(detail.poster_path,'w500')} alt={detail.name+' poster'} fetchPriority="high"/>:<span>TV</span>}</div>
     <div className="ao-tv-detail-copy"><span className="ao-tv-eyebrow">TV SERIES · {year(detail.first_air_date)}</span><h1>{detail.name}</h1>{detail.tagline&&<p className="ao-tv-tagline">{detail.tagline}</p>}<div className="ao-tv-meta"><span>★ {rating(detail.vote_average)}</span><span>{detail.number_of_seasons||0} seasons</span><span>{detail.number_of_episodes||0} episodes</span><span>{detail.status||'Series'}</span></div><p className="ao-tv-overview">{detail.overview||'No description is available for this show yet.'}</p><div className="ao-tv-detail-actions"><button type="button" className="ao-tv-action-primary" onClick={()=>inLibrary?removeShow(detail.id):addToLibrary(detail)}>{inLibrary?'Remove from My TV Shows':'+ Add to My TV Shows'}</button><button type="button" className="ao-tv-action-quiet" onClick={openSettings}>Player · {providerLabel}</button><Link className="ao-tv-action-link" to="/tv">Back to TV Shows</Link></div></div>
    </section>
    <section className="ao-tv-watch-section" aria-labelledby="ao-tv-episode-heading">
     <div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">EPISODE GUIDE</span><h2 id="ao-tv-episode-heading">Choose an episode</h2></div><span>{detail.number_of_episodes||0} episodes</span></div>
     <div className="ao-tv-episode-toolbar">
      <label>Season<select value={seasonNumber} onChange={event=>chooseSeason(event.target.value)}>{(detail.seasons||[]).map(season=><option key={season.id} value={season.season_number}>{season.name}</option>)}</select></label>
      <label>Episode<select value={episodeNumber} onChange={event=>chooseEpisode(Number(event.target.value))} disabled={seasonLoading||!seasonData?.episodes?.length}>{(seasonData?.episodes||[]).map(episode=><option key={episode.id} value={episode.episode_number}>Episode {episode.episode_number} · {episode.name}</option>)}</select></label>
      <label>Start at (seconds)<input type="number" min="0" step="1" inputMode="numeric" value={progress} onChange={event=>setProgress(event.target.value)} disabled={settings.provider==='embedwave'}/></label>
      <div className="ao-tv-episode-actions"><button type="button" className="ao-tv-action-quiet" onClick={()=>stepEpisode(-1)} disabled={!seasonData?.episodes?.length||episodeNumber<=1}>Previous</button><button type="button" className="ao-tv-action-quiet" onClick={()=>stepEpisode(1)} disabled={!seasonData?.episodes?.length||episodeNumber>=(seasonData?.episodes?.length||0)}>Next</button><button type="button" className="ao-tv-action-primary" onClick={playEpisode} disabled={!canPlay||seasonLoading||!seasonData?.episodes?.length}>Play episode</button></div>
     </div>
     {settings.provider==='bingeapi'&&!providerReady&&<p className="ao-tv-inline-note">Add your BingeAPI episode URL template in Player settings to enable playback.</p>}
     {settings.provider==='embedwave'&&<p className="ao-tv-inline-note">EmbedWave selected · TMDB TV episode link format</p>}
     {seasonLoading&&<p className="ao-tv-inline-note" role="status">Loading episodes…</p>}
     {selectedEpisode&&<p className="ao-tv-selected-episode"><b>Selected:</b> Episode {selectedEpisode.episode_number} · {selectedEpisode.name||'Untitled episode'}{selectedEpisode.runtime?' · '+selectedEpisode.runtime+' min':''}</p>}
     {seasonData?.episodes?.length>0&&<div className="ao-tv-episode-list">{seasonData.episodes.map(episode=><button type="button" key={episode.id} className={'ao-tv-episode-row-v2'+(episodeNumber===episode.episode_number?' is-selected':'')} onClick={()=>chooseEpisode(Number(episode.episode_number))}><span className="ao-tv-episode-art">{episode.still_path?<img src={image(episode.still_path,'w300')} alt="" loading="lazy" decoding="async"/>:<span>▶</span>}</span><span className="ao-tv-episode-copy"><b>{episode.episode_number}. {episode.name||'Episode '+episode.episode_number}</b><small>{episode.air_date||'Air date unknown'}{episode.runtime?' · '+episode.runtime+' min':''}</small><small>{episode.overview||'No episode description available.'}</small></span><span className="ao-tv-episode-arrow">›</span></button>)}</div>}
     {isPlaying&&embedUrl&&<div ref={playerRef} className="ao-tv-player-wrap"><div className="ao-tv-player-heading"><div><span className="ao-tv-eyebrow">NOW PLAYING · {providerLabel}</span><h2>{detail.name} · S{seasonNumber} E{episodeNumber}</h2></div><button type="button" className="ao-tv-action-quiet" onClick={()=>setSearchParams({season:String(seasonNumber),episode:String(episodeNumber)})}>Close player</button></div>{playerError&&<p className="ao-tv-inline-note" role="alert">The player could not be loaded. Check the selected provider or switch providers in Player settings.</p>}<iframe key={embedUrl} className="ao-tv-player-v2" src={embedUrl} title={detail.name+' season '+seasonNumber+' episode '+episodeNumber} allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy={settings.provider==='embedwave'?'no-referrer':'strict-origin-when-cross-origin'} onError={()=>setPlayerError(true)}/><p className="ao-tv-inline-note">Playback is provided by {providerLabel}. Provider availability may vary by title.</p></div>}
    </section>
   </>}
  </main>{Footer&&<Footer/>}</>;
 }

 const recentShows=[...shows].sort((a,b)=>(Number(b.updatedAt)||0)-(Number(a.updatedAt)||0));
 const recentMovies=[...movies].sort((a,b)=>(Number(b.updatedAt)||0)-(Number(a.updatedAt)||0));
 const continueShows=recentShows.filter(show=>Number(show.lastEpisode)>0);
 const showingSearch=Boolean(query.trim());
 const showingGenre=Boolean(selectedGenre);
 return <>{Header&&<Header showSearch={false}/>}<main className="ao-main ao-tv-page ao-tv-home-page">
  {featured&&<section className="ao-tv-featured" style={featured.backdrop_path?{backgroundImage:'linear-gradient(90deg,rgba(10,11,13,.96) 0%,rgba(10,11,13,.78) 49%,rgba(10,11,13,.28) 100%),url("'+image(featured.backdrop_path,'w1280')+'")'}:{}}>
   <div className="ao-tv-featured-copy"><span className="ao-tv-eyebrow">ANIORBIT · FEATURED SERIES</span><h1>{showName(featured)}</h1><div className="ao-tv-meta"><span>{year(featured.first_air_date)}</span><span>★ {rating(featured.vote_average)}</span><span>TV Series</span></div><p>{featured.overview||'Find a new series to settle into. Browse popular shows, explore genres, and keep your favourites together.'}</p><div className="ao-tv-featured-actions"><Link className="ao-tv-action-primary" to={'/tv/'+featured.id}>View show</Link><button type="button" className="ao-tv-action-link" onClick={scrollToCatalogue}>Browse shows ↓</button><button type="button" className="ao-tv-action-link" onClick={()=>setFeaturedIndex(index=>(index+1)%Math.max(featuredPool.length,1))}>Next pick</button></div></div>
   <div className="ao-tv-featured-index"><span>{String((featuredIndex%Math.max(featuredPool.length,1))+1).padStart(2,'0')}</span><i/> {String(Math.max(featuredPool.length,1)).padStart(2,'0')}</div>
  </section>}
  <div className="ao-tv-tools-row"><label className="ao-tv-searchbox"><span aria-hidden="true">⌕</span><input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search TV shows and movies…" aria-label="Search TV shows and movies"/>{query&&<button type="button" onClick={()=>setQuery('')} aria-label="Clear TV search">×</button>}</label><button type="button" className="ao-tv-tool-button" onClick={openSettings}>Player settings · {providerLabel}</button></div>
  {settingsPanel}
  {homeError&&<div className="ao-tv-error-v2" role="alert"><span>{homeError}</span><button type="button" onClick={loadHome} disabled={homeLoading}>{homeLoading?'Loading…':'Retry'}</button></div>}
  {showingSearch?<><section className="ao-tv-content-section" ref={catalogueRef}><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">SEARCH · TV SHOWS</span><h2>{searchLoading?'Searching…':'Results for “'+query.trim()+'”'}</h2></div><span>{searchResults.length} found</span></div>{searchLoading?<p className="ao-tv-inline-note">Searching TV shows…</p>:searchResults.length?<TvRail items={searchResults} label="TV search results" renderItem={(show,index)=><TvCard key={show.id||index} show={show} genres={genres}/>} />:<div className="ao-tv-state"><h3>No TV shows found</h3><p>Try a different title.</p></div>}</section><section className="ao-tv-content-section"><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">SEARCH · MOVIES</span><h2>Movie results</h2></div><span>{movieSearchResults.length} found</span></div>{searchLoading?<p className="ao-tv-inline-note">Searching movies…</p>:movieSearchResults.length?<TvRail items={movieSearchResults} label="Movie search results" renderItem={(movie,index)=><MovieCard key={movie.id||index} movie={movie}/>} />:<div className="ao-tv-state"><h3>No movies found</h3><p>Try another title.</p></div>}</section></>:showingGenre?<section className="ao-tv-content-section" ref={catalogueRef}><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">GENRE</span><h2>{genres.find(genre=>String(genre.id)===String(selectedGenre))?.name||'TV Shows'}</h2></div><button type="button" className="ao-tv-action-link" onClick={()=>setSelectedGenre('')}>Clear genre ×</button></div>{genreLoading?<p className="ao-tv-inline-note">Loading shows…</p>:genreResults.length?<TvRail items={genreResults} label="Filtered TV shows" renderItem={(show,index)=><TvCard key={show.id||index} show={show} genres={genres}/>} />:<div className="ao-tv-state"><h3>No shows in this list</h3><p>Try another genre.</p></div>}</section>:<>
   {continueShows.length>0&&<section className="ao-tv-content-section"><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">PICK UP WHERE YOU LEFT OFF</span><h2>Continue Watching</h2></div><span>{continueShows.length} saved</span></div>{continueShows.length?<TvRail items={continueShows} label="Continue watching" renderItem={(show,index)=><TvCard key={show.tmdbId||index} show={show} to={'/tv/'+show.tmdbId+'?season='+(show.lastSeason||1)+'&episode='+(show.lastEpisode||1)+'&progress='+(show.progressSeconds||0)} subtitle={'Continue · S'+(show.lastSeason||1)+' E'+(show.lastEpisode||1)}/>} />:<p className="ao-tv-inline-note">Choose a show and play an episode to have it appear here.</p>}</section>}
   <section className="ao-tv-content-section ao-tv-genre-section"><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">FIND YOUR NEXT SERIES</span><h2>Browse by genre</h2></div></div><div className="ao-tv-genre-list">{genres.map(genre=><button type="button" key={genre.id} onClick={()=>{setQuery('');setSelectedGenre(String(genre.id));scrollToCatalogue();}}>{genre.name}</button>)}</div></section>
   <section className="ao-tv-content-section" id="tv-catalogue" ref={catalogueRef}><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">WHAT'S HOT</span><h2>Trending This Week</h2></div><span>{trending.length} titles</span></div>{homeLoading?<p className="ao-tv-inline-note">Loading TV shows…</p>:trending.length?<TvRail items={trending} label="Trending this week" renderItem={(show,index)=><TvCard key={show.id||index} show={show} genres={genres}/>} />:<div className="ao-tv-state"><p>Trending titles are not available right now.</p></div>}</section>
   <section className="ao-tv-content-section"><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">FAN FAVOURITES</span><h2>Popular TV Shows</h2></div><span>{popular.length} titles</span></div>{homeLoading?<p className="ao-tv-inline-note">Loading popular shows…</p>:popular.length?<TvRail items={popular} label="Popular TV shows" renderItem={(show,index)=><TvCard key={show.id||index} show={show} genres={genres}/>} />:<div className="ao-tv-state"><p>Popular shows are not available right now.</p></div>}</section>
   <section className="ao-tv-content-section"><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">ON THE BIG SCREEN</span><h2>Trending Movies</h2></div><span>{movieTrending.length} titles</span></div>{homeLoading?<p className="ao-tv-inline-note">Loading trending movies…</p>:movieTrending.length?<TvRail items={movieTrending} label="Trending movies" renderItem={(movie,index)=><MovieCard key={movie.id||index} movie={movie}/>} />:<div className="ao-tv-state"><p>Trending movies are not available right now.</p></div>}</section>
   <section className="ao-tv-content-section"><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">MOVIE NIGHT</span><h2>Popular Movies</h2></div><span>{moviePopular.length} titles</span></div>{homeLoading?<p className="ao-tv-inline-note">Loading popular movies…</p>:moviePopular.length?<TvRail items={moviePopular} label="Popular movies" renderItem={(movie,index)=><MovieCard key={movie.id||index} movie={movie}/>} />:<div className="ao-tv-state"><p>Popular movies are not available right now.</p></div>}</section>
   <section className="ao-tv-content-section"><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">YOUR COLLECTION</span><h2>My Movies</h2></div><span>{movies.length} saved</span></div>{formMessage&&<p className="ao-tv-inline-note" role="status">{formMessage}</p>}{movies.length?<TvRail items={recentMovies} label="My movies" renderItem={(movie,index)=><div className="ao-tv-library-card" key={movie.tmdbId||index}><MovieCard movie={{id:movie.tmdbId,title:movie.title,poster_path:movie.poster_path||null,release_date:movie.release_date||''}}/><button type="button" className="ao-tv-remove-button" onClick={()=>removeMovie(movie.tmdbId)} aria-label={'Remove '+movie.title+' from My Movies'}>Remove</button></div>} />:<div className="ao-tv-state"><h3>Your movie library is ready</h3><p>Open a movie and choose “Add to My Movies” to keep it here.</p></div>}</section>
   <section className="ao-tv-content-section"><div className="ao-tv-section-heading"><div><span className="ao-tv-eyebrow">YOUR COLLECTION</span><h2>My TV Shows</h2></div><span>{shows.length} saved</span></div>{formMessage&&<p className="ao-tv-inline-note" role="status">{formMessage}</p>}{shows.length?<TvRail items={recentShows} label="My TV shows" renderItem={(show,index)=><div className="ao-tv-library-card" key={show.tmdbId||index}><TvCard show={show} to={'/tv/'+show.tmdbId} subtitle={'Last opened · S'+(show.lastSeason||1)+' E'+(show.lastEpisode||1)}/><button type="button" className="ao-tv-remove-button" onClick={()=>removeShow(show.tmdbId)} aria-label={'Remove '+show.title+' from My TV Shows'}>Remove</button></div>} />:<div className="ao-tv-state"><h3>Your TV library is ready</h3><p>Open a show and choose “Add to My TV Shows” to keep it here.</p></div>}</section>
  </>}
  <div className="ao-tv-bottom-note">AniOrbit TV & Movies · Your shows and films, all in one place.</div>
 </main>{Footer&&<Footer/>}</>;
}
