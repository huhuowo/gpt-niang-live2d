import {readFileSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {normalizeQuotes} from '../lib/src/core/quote-values.mjs';
import {reviewedLayout} from './quote-layout.mjs';
import {moods} from './expressions.mjs';

// Exact local edition only. A different order or a new line must never inherit someone else's expression.
const edition='0e9378de99f50084a4788234fb99a15d5fcaa283da400aa69494006c7369a4c3';
const cues={
  warm:[3,8,9,12,38,39],proud:[1,7,13],curious:[6,25,33],
  tease:[16,24,26,27],deadpan:[17,19,20,22,28,29,30,31],
  shy:[34,35],sulk:[15,18,21,23,32,36,37]
};
const fallback=[
  {text:'写完这一段，记得让眼睛看看远处。',emotion:'warm'},
  {text:'今天也有一小段代码跑通了。',emotion:'proud'},
  {text:'要不要伸个懒腰？我替你看着进度。',emotion:'curious'}
];
export function readLines(file){
  try{
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.size>1048576)return null;
    return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  }catch{return null;}
}
export function layouts(data){
  const profiles=data?.quotes;
  if(!Array.isArray(profiles))return new Map();
  const hash=createHash('sha256').update(JSON.stringify(profiles.map(r=>r?.text))).digest('hex');
  return reviewedLayout(profiles,hash===edition);
}
export function quoteBook(sources=[],random=Math.random){
  let rows,raw;
  for(const input of [...sources,fallback]){
    const list=normalizeQuotes(input);
    if(list.length&&list.length<=5000){rows=list;raw=input;break;}
  }
  const reactions=new Map();
  const signature=createHash('sha256').update(JSON.stringify(rows.map(row=>row.text))).digest('hex');
  if(signature===edition){
    for(const [emotion,ids] of Object.entries(cues))for(const id of ids)reactions.set(rows[id-1].text,emotion);
  }
  const entries=raw.quotes??raw;
  for(const entry of Array.isArray(entries)?entries:[entries]){
    if(typeof entry?.text==='string'&&moods.includes(entry.emotion))reactions.set(entry.text.trim(),entry.emotion);
  }
  let last;
  return {
    size:rows.length,tagged:reactions.size,
    mood:text=>reactions.get(text),
    next(){
      const options=rows.length===1?rows:rows.filter(row=>row.text!==last);
      let n=random()*options.reduce((total,row)=>total+row.weight,0);
      last=(options.find(row=>(n-=row.weight)<0)??options.at(-1)).text;
      return last;
    }
  };
}
