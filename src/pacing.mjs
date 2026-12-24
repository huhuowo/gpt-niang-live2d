// Frame-time distribution in ms. 1% low = inverse mean of the slowest 1%.
export function pacing(samples){
  const n=samples.length;
  if(!n)return {samples:0,low:null,p95:null,p99:null,maxMs:null,slow:0};
  const sorted=Array.from(samples).sort((a,b)=>a-b);
  const ms=x=>+x.toFixed(2);
  const tail=sorted.slice(-Math.ceil(n*.01));
  const elapsed=tail.reduce((a,b)=>a+b,0);
  return {samples:n,low:elapsed>0?ms(1000*tail.length/elapsed):null,
    p95:ms(sorted[Math.ceil(n*.95)-1]),p99:ms(sorted[Math.ceil(n*.99)-1]),
    maxMs:ms(sorted.at(-1)),slow:sorted.filter(d=>d>50).length};
}
