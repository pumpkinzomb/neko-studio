import {Heart,MessageCircle,Send,Music2,Ellipsis,EllipsisVertical,Bookmark,ThumbsUp,ThumbsDown,Search,Repeat2,Forward,ArrowLeft,Tv,Disc3} from 'lucide-react';
import './platformGuide.css';

// Organic player, collapsed caption. Phone navigation outside the video is not part of the asset.
export function PlatformGuide({platform,ko}:{platform:'shorts'|'reels'|'tiktok';ko:boolean}){
 const short=platform==='shorts', reel=platform==='reels', tik=platform==='tiktok';
 const icons=short?[ThumbsUp,ThumbsDown,MessageCircle,Forward,Repeat2]:reel?[Heart,MessageCircle,Repeat2,Send,Ellipsis]:[Heart,MessageCircle,Bookmark,Forward];
 const labels=short?['1.2K',ko?'싫어요':'Dislike','38',ko?'공유':'Share',ko?'리믹스':'Remix']:reel?['1.2K','38','24','125','']:['1.2K','38','125',ko?'공유':'Share'];
 return <div className={'stage-guide '+platform} aria-hidden="true">
   <div className="stage-app">{short?<><ArrowLeft/><Search/><EllipsisVertical/></>:reel?<><span>{ko?'릴스':'Reels'}</span><span>{ko?'친구':'Friends'}</span><div className="pg-friends">●●●</div></>:<><Tv/><span>{ko?'팔로잉':'Following'}</span><span>{ko?'추천':'For You'}</span><Search/></>}</div>
   <div className="stage-rail">
     {tik&&<div className="pg-avatar">+</div>}
     {icons.map((Icon,i)=><div className="pg-action" key={i}><Icon/><span>{labels[i]}</span></div>)}
     <div className="pg-sound">{tik?<Disc3/>:<Music2/>}</div>
   </div>
   <div className="stage-info">
     <div className="pg-account">{!tik&&<div className="pg-avatar"/>}{tik?'Channel':'@channel'}{!tik&&<span>{short?(ko?'구독':'Subscribe'):(ko?'팔로우':'Follow')}</span>}</div>
     <div className="pg-description">{ko?'영상 설명':'Video caption'}　#video …</div>
     {!reel&&<div className="pg-audio"><Music2/>{ko?'오리지널 사운드':'Original sound'}</div>}
   </div>
 </div>
}
