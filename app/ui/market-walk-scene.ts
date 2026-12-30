// Smooth, GPU-friendly garden promenade with cached background layer and crisp sprite walkers.
type Vec2=[number,number];
type PathPoint={x:number;y:number;left:Vec2;right:Vec2;d:number;trend:number;angle:number;slope:number};
type PathData={width:number;height:number;modelUnitHeight:number;path:PathPoint[]};
type SpriteData={frameWidth:number;frameHeight:number;styles:number;frames:number;anchor:Vec2;bodyHeight:number};
type Reaction={start:number;positive:boolean;percent:string;dissolve:boolean};
type Person={id:number;distance:number;speed:number;variant:number;lane:number;size:number;cycle:number;reaction:Reaction|null;fadeAt:number|null;respawnAt:number|null;appearAt:number;lastReaction:number};
type DrawPerson={person:Person;point:PathPoint;footX:number;footY:number;height:number;alpha:number;dissolving:number};

const loadImage=(url:string)=>new Promise<HTMLImageElement>((resolve,reject)=>{const img=new Image();img.decoding='async';img.onload=()=>resolve(img);img.onerror=reject;img.src=url});
function rand(a:number,b:number){return a+Math.random()*(b-a)}
const lerp=(a:number,b:number,t:number)=>a+(b-a)*t;
const ease=(n:number)=>{const x=Math.max(0,Math.min(1,n));return x*x*(3-2*x)};
const mix=(a:Vec2,b:Vec2,t:number):Vec2=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t)];
const REACTION_DURATION=4.8;

export function createMarketWalkScene(area:HTMLDivElement,onReady:()=>void){
  const canvas=document.createElement('canvas');
  canvas.className='market-walk-canvas orbit-canvas';
  canvas.setAttribute('aria-hidden','true');
  const found=canvas.getContext('2d',{alpha:true});
  if(!found)return ()=>{};
  const ctx:CanvasRenderingContext2D=found;

  // Offscreen cache for background + glow (rendered only on resize/load, not every frame).
  const bgCanvas=document.createElement('canvas');
  const bgCtx=bgCanvas.getContext('2d',{alpha:true});

  // Reusable radial shadow sprite (avoids allocating createRadialGradient every frame).
  const shadowCanvas=document.createElement('canvas');
  shadowCanvas.width=64;shadowCanvas.height=64;
  const sCtx=shadowCanvas.getContext('2d');
  if(sCtx){
    const sg=sCtx.createRadialGradient(32,32,0,32,32,32);
    sg.addColorStop(0,'rgba(45,48,37,0.78)');
    sg.addColorStop(1,'rgba(45,48,37,0)');
    sCtx.fillStyle=sg;
    sCtx.fillRect(0,0,64,64);
  }

  area.appendChild(canvas);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let width=0,height=0,ratio=1,dw=0,dh=0,dx=0,dy=0,layoutScale=1;
  let disposed=false,ready=false,visible=true,dirty=true,raf=0,last=performance.now(),time=0;
  let image:HTMLImageElement,atlas:HTMLImageElement,data:PathData,sprites:SpriteData,people:Person[]=[],total=0,nextReaction=2.8;
  let nextId=0;

  function renderBackgroundCache(){
    if(!bgCtx||!image||!data||!width||!height)return;
    bgCanvas.width=Math.round(width*ratio);
    bgCanvas.height=Math.round(height*ratio);
    bgCtx.setTransform(ratio,0,0,ratio,0,0);
    bgCtx.clearRect(0,0,width,height);
    const glow=bgCtx.createRadialGradient(width*.52,height*.59,0,width*.52,height*.59,width*.49);
    glow.addColorStop(0,'rgba(100,166,96,.12)');
    glow.addColorStop(1,'rgba(0,0,0,0)');
    bgCtx.fillStyle=glow;
    bgCtx.fillRect(0,0,width,height);
    bgCtx.imageSmoothingEnabled=true;
    bgCtx.imageSmoothingQuality='medium';
    bgCtx.drawImage(image,dx,dy,dw,dh);
  }

  function updateLayout(){
    if(!data)return;
    layoutScale=Math.min(width/data.width,height/data.height)*1.015;
    dw=data.width*layoutScale;dh=data.height*layoutScale;
    dx=(width-dw)*.5;dy=(height-dh)*.5+height*.025;
    renderBackgroundCache();
  }

  const resize=()=>{
    width=area.clientWidth||640;height=area.clientHeight||560;
    // Cap DPR at 1.25 to keep retina crispness with ~2x fewer pixels per frame.
    ratio=Math.min(devicePixelRatio||1,1.25);
    canvas.width=Math.round(width*ratio);
    canvas.height=Math.round(height*ratio);
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality='medium';
    updateLayout();
    dirty=true;
  };
  const resizeObserver=new ResizeObserver(resize);
  resizeObserver.observe(area);
  resize();

  const view=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting});
  view.observe(area);

  function newPerson(distance:number,index:number):Person{
    return {id:nextId++,distance,speed:rand(.30,.39),variant:index%4,lane:index%2===0?rand(.24,.43):rand(.57,.76),size:rand(.86,.99),cycle:rand(0,10),reaction:null,fadeAt:null,respawnAt:null,appearAt:-5,lastReaction:-20};
  }

  function sample(d:number):PathPoint{
    const p=data.path,n=p.length;
    d=Math.max(0,Math.min(total,d));
    let lo=0,hi=n-1;
    while(lo+1<hi){const m=(lo+hi)>>1;if(p[m].d<=d)lo=m;else hi=m}
    const a=p[lo],b=p[hi],k=(d-a.d)/Math.max(.000001,b.d-a.d);
    return {x:lerp(a.x,b.x,k),y:lerp(a.y,b.y,k),left:mix(a.left,b.left,k),right:mix(a.right,b.right,k),d,trend:k<.5?a.trend:b.trend,angle:lerp(a.angle,b.angle,k),slope:lerp(a.slope,b.slope,k)};
  }

  function react(person:Person,positive:boolean,at:number,dissolve=false){
    const pct=rand(1.2,8.9).toFixed(1);
    person.reaction={start:at,positive,percent:(positive?'+':'−')+pct+'%',dissolve};
    person.lastReaction=at;
    if(!positive&&dissolve)person.fadeAt=at+3.0;
  }

  function initialCrowd(){
    const cnt=width<480?5:7;
    people=Array.from({length:cnt},(_,i)=>newPerson(total*(.08+i*.81/(cnt-1)),i));
    const loss=people[1],gain=people[Math.min(cnt-1,3)];
    react(loss,false,-.25,true);
    react(gain,true,-.1);
    nextReaction=3.65;
  }

  const getJSON=<T,>(url:string)=>fetch(url).then(r=>{if(!r.ok)throw Error('Scene asset unavailable');return r.json() as Promise<T>});
  Promise.all([
    loadImage('/market-walk/garden-path.webp'),
    loadImage('/market-walk/garden-walkers.webp'),
    getJSON<PathData>('/market-walk/garden-path-data.json'),
    getJSON<SpriteData>('/market-walk/garden-walker-data.json')
  ]).then(([stage,walkers,pd,sd])=>{
    if(disposed)return;
    image=stage;atlas=walkers;data=pd;sprites=sd;
    total=data.path[data.path.length-1].d;
    updateLayout();
    initialCrowd();
    ready=true;
    dirty=true;
    onReady();
  }).catch(()=>{ /* Poster remains visible if an asset fails. */ });

  function respawn(p:Person){
    p.distance=rand(.05,.45);p.speed=rand(.30,.39);
    p.variant=(p.variant+1+Math.floor(Math.random()*2))%4;
    p.size=rand(.86,.99);p.cycle=rand(0,10);
    p.lane=Math.random()<.5?rand(.24,.43):rand(.57,.76);
    p.reaction=null;p.fadeAt=null;p.respawnAt=null;p.appearAt=time;p.lastReaction=time;
  }

  function step(dt:number){
    time+=dt;
    for(const p of people){
      if(p.respawnAt!==null){if(time>=p.respawnAt)respawn(p);else continue}
      p.distance+=p.speed*dt;
      p.cycle+=dt*(p.speed/.35)*8.8;
      if(p.fadeAt!==null&&time-p.fadeAt>=1.85){p.respawnAt=time+rand(3.2,5.6);p.reaction=null;continue}
      if(p.distance>total+.09){p.respawnAt=time+rand(1.2,2.3);continue}
      if(p.reaction&&time-p.reaction.start>REACTION_DURATION)p.reaction=null;
    }
    if(time>=nextReaction){
      const active=people.filter(p=>p.reaction&&time-p.reaction.start<REACTION_DURATION);
      const eligible=people.filter(p=>p.fadeAt===null&&p.respawnAt===null&&p.distance>total*.15&&p.distance<total*.86&&!p.reaction&&time-p.lastReaction>6);
      if(eligible.length&&active.length<2){
        const p=eligible[Math.floor(Math.random()*eligible.length)],trend=sample(p.distance).trend;
        const positive=Math.random()<(trend>0?.76:.28);
        react(p,positive,time,!positive&&Math.random()<.58);
      }
      nextReaction=time+rand(3.6,5.6);
    }
  }

  function project(p:Vec2):Vec2{return [dx+p[0]*dw,dy+p[1]*dh]}

  function peopleForFrame():DrawPerson[]{
    return people
      .filter(p=>p.respawnAt===null&&p.distance<=total+.1)
      .map(person=>{
        const point=sample(person.distance);
        const [footX,footY]=project(mix(point.left,point.right,person.lane));
        const h=data.modelUnitHeight*dh*1.75*person.size*(1-.09*person.distance/total);
        const dissolving=person.fadeAt===null?0:Math.max(0,(time-person.fadeAt)/1.85);
        const alpha=ease((time-person.appearAt)/.9)*(1-ease(dissolving))*Math.min(1,Math.max(0,(total+.10-person.distance)/.38));
        return {person,point,footX,footY,height:h,alpha,dissolving};
      })
      .sort((a,b)=>a.footY-b.footY);
  }

  function driftLeaves(){
    if(width<360)return;
    const leaves=width<540?3:6;
    for(let i=0;i<leaves;i++){
      const phase=((time*.035+i*.17)%1);
      const px=dx+dw*(.08+i*.13+phase*.045+Math.sin(phase*6+i)*.012);
      const py=dy+dh*(.13+(i%3)*.10+phase*.13+Math.sin(phase*8+i*2)*.025);
      const fade=Math.sin(Math.PI*phase)*.34,sz=Math.max(1.2,dw*.004)*(i%2?.8:1);
      ctx.save();
      ctx.translate(px,py);ctx.rotate(phase*5+i);ctx.globalAlpha=fade;
      ctx.fillStyle=i%3?'#a6c76b':'#e5e5a0';
      ctx.beginPath();ctx.ellipse(0,0,sz,sz*.39,0,0,Math.PI*2);ctx.fill();
      ctx.restore();
    }
  }

  function drawWalker(d:DrawPerson){
    const {person:p,footX:x,footY:y,height:h,alpha,dissolving}=d;
    if(alpha>0){
      // Cached shadow sprite blit (zero gradient allocation per frame).
      const rx=Math.max(4,h*.28),ry=Math.max(1.8,h*.046);
      ctx.save();
      ctx.globalAlpha=alpha*.52;
      ctx.translate(x+h*.11,y+h*.016);
      ctx.rotate(d.point.slope*.40+.16);
      ctx.drawImage(shadowCanvas,-rx*1.3,-ry*1.3,rx*2.6,ry*2.6);
      ctx.restore();

      // Direct atlas blit (no intermediate offscreen canvas or additive blend pass).
      const frame=Math.floor(((p.cycle%sprites.frames)+sprites.frames)%sprites.frames);
      const fw=sprites.frameWidth,fh=sprites.frameHeight;
      const spriteH=h/sprites.bodyHeight,spriteW=spriteH*fw/fh;
      ctx.save();
      ctx.globalAlpha=alpha;
      ctx.translate(x,y);
      ctx.rotate(d.point.slope*.105);
      ctx.drawImage(
        atlas,
        frame*fw,p.variant*fh,fw,fh,
        -spriteW*sprites.anchor[0],-spriteH*sprites.anchor[1],spriteW,spriteH
      );
      ctx.restore();
    }
    if(dissolving>0&&dissolving<1.04){
      const f=Math.min(1,dissolving);
      const op=((1-f)*.48*Math.sin(Math.PI*Math.min(.99,f+.16)));
      ctx.fillStyle=`rgba(235,219,179,${op.toFixed(3)})`;
      for(let j=0;j<12;j++){
        const r1=(Math.sin(p.id*7+j*81.7)+1)/2,r2=(Math.cos(p.id*3.3+j*42.1)+1)/2;
        const px=x+(r1-.5)*h*.4+(r1-.55)*h*f*.65,py=y-r2*h-h*.65*f-(j%3)*f*2;
        ctx.beginPath();ctx.arc(px,py,.7+1.6*r2*(1-f),0,Math.PI*2);ctx.fill();
      }
    }
  }

  function drawReaction(d:DrawPerson,used:{x:number;y:number;w:number;h:number}[]){
    const r=d.person.reaction;if(!r)return;
    const age=time-r.start;if(age<0||age>=REACTION_DURATION)return;
    const alpha=ease(age/.36)*ease((REACTION_DURATION-age)/.55);
    const mobile=width<480,fs=mobile?11:13,sub=mobile?11:13;
    const line=r.positive?'Profit! Yay!':'I took a loss';
    const color=r.positive?'#a7f6bf':'#ffb3a5';
    ctx.font='600 '+fs+'px system-ui, sans-serif';
    const bw=Math.max(mobile?90:119,ctx.measureText(line).width+28),bh=mobile?41:48;
    let x=Math.max(7,Math.min(width-bw-8,d.footX-bw*.5)),y=Math.max(8,d.footY-d.height-bh-10+5*(1-ease(age/.45)));
    if(!mobile&&x>width*.64&&y<height*.22)x=Math.max(8,d.footX-bw-24);
    for(const b of used){if(x<b.x+b.w+6&&x+bw>b.x-6&&y<b.y+b.h+6&&y+bh>b.y-6){y=Math.max(9,b.y-bh-9)}}
    used.push({x,y,w:bw,h:bh});

    ctx.save();
    ctx.globalAlpha=alpha;
    const tail=Math.max(x+13,Math.min(x+bw-13,d.footX));
    ctx.beginPath();
    ctx.moveTo(tail-5,y+bh-1);ctx.lineTo(tail,y+bh+7);ctx.lineTo(tail+5,y+bh-1);
    ctx.fillStyle=r.positive?'#102b25':'#2c1d22';ctx.fill();

    // No shadowBlur (avoids expensive CPU blur pass per bubble every frame).
    ctx.beginPath();ctx.roundRect(x,y,bw,bh,8);
    ctx.fillStyle=r.positive?'rgba(17,45,39,0.93)':'rgba(48,29,34,0.93)';
    ctx.fill();
    ctx.strokeStyle=r.positive?'rgba(106,234,185,0.55)':'rgba(255,152,136,0.53)';
    ctx.lineWidth=1;ctx.stroke();

    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle='#f1fff8';ctx.fillText(line,x+bw/2,y+bh*.30);
    ctx.fillStyle=color;ctx.font='700 '+sub+'px system-ui, sans-serif';
    ctx.fillText(r.percent,x+bw/2,y+bh*.72);
    ctx.restore();
  }

  function render(now:number){
    raf=requestAnimationFrame(render);
    const dt=Math.min(.05,(now-last)/1000);
    last=now;
    if(!ready||!visible||document.hidden)return;
    const moving=!reduced.matches;
    if(moving){step(dt);dirty=true}else if(!dirty)return;
    dirty=false;

    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,canvas.width,canvas.height);
    if(bgCanvas.width>0)ctx.drawImage(bgCanvas,0,0);

    ctx.setTransform(ratio,0,0,ratio,0,0);
    driftLeaves();
    const ordered=peopleForFrame();
    for(const d of ordered)drawWalker(d);
    const used:{x:number;y:number;w:number;h:number}[]=[];
    for(const d of ordered)drawReaction(d,used);
  }

  raf=requestAnimationFrame(render);
  return ()=>{disposed=true;cancelAnimationFrame(raf);resizeObserver.disconnect();view.disconnect();canvas.remove()};
}
