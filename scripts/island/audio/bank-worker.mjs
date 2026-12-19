import {buildBank} from './bank.mjs';

try{
  const bank=buildBank();
  self.postMessage(bank,bank.sources.flatMap(({left,right})=>[left.buffer,right.buffer]));
}catch(error){
  self.postMessage({error:String(error)});
}
