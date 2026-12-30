// Original garden artwork's measured walkable surface. Map screen-space stone edges into a
// smooth arc-length track; lanes stay inward from the curb even at the steepest slopes.
import {writeFileSync} from 'node:fs';
const w=1686,h=933;
const anchors=[
 // x, center y, usable half-width measured vertically within the white path
 [105,610,13],[140,581,26],[180,557,30],[230,545,30],[270,545,31],[310,554,30],
 [350,558,29],[395,548,30],[438,518,33],[480,484,35],[520,455,35],[565,443,31],
 [605,452,31],[650,476,34],[690,490,30],[725,495,28],[765,480,31],[810,450,35],
 [850,411,34],[885,394,30],[925,390,31],[970,405,31],[1010,426,29],[1055,444,29],
 [1095,442,33],[1140,413,37],[1180,370,38],[1215,341,36],[1250,319,35],[1290,313,28],
 [1330,325,27],[1370,340,26],[1405,340,27],[1440,324,32],[1480,293,33],[1520,248,34],
 [1560,212,31],[1590,185,24],[1610,176,12],
];
const get=(i)=>anchors[Math.min(anchors.length-1,Math.max(0,i))];
const cat=(a,b,c,d,t)=>0.5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t*t*t);
const pts=[];
for(let i=0;i<anchors.length-1;i++){
 const a=get(i-1),b=get(i),c=get(i+1),d=get(i+2),steps=Math.ceil((c[0]-b[0])/5);
 for(let j=0;j<steps;j++){
  const t=j/steps,x=b[0]+(c[0]-b[0])*t,y=cat(a[1],b[1],c[1],d[1],t);
  const half=Math.max(9,Math.min(38,cat(a[2],b[2],c[2],d[2],t)));
  pts.push([x,y,half]);
 }
}
pts.push(anchors.at(-1));let distance=0;
const f=n=>Math.round(n*1e6)/1e6;
const track=pts.map(([x,y,half],i)=>{
 const a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)];if(i)distance+=Math.hypot(x-a[0],y-a[1])/128;
 const slope=Math.atan2(b[1]-a[1],b[0]-a[0]);
 return {x:f(x/w),y:f(y/h),left:[f(x/w),f((y-half)/h)],right:[f(x/w),f((y+half)/h)],d:f(distance),trend:b[1]<a[1]?1:-1,angle:f(slope),slope:f(slope)};
});
writeFileSync('public/market-walk/garden-path-data.json',JSON.stringify({width:w,height:h,modelUnitHeight:0.077,path:track}));
console.log('Mapped',track.length,'walkway points, total arc length',distance.toFixed(2));
