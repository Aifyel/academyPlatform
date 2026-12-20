// Overlapping reads settle against the newest request; stale responses never replace it.
export function createLatestRefresh(load,apply){
 let generation=0,latest;
 return ()=>{
  const current=++generation;
  const request=(async()=>{
   try{const value=await load();if(current!==generation)return latest;apply(value);return value}
   catch(error){if(current!==generation)return latest;throw error}
  })();
  latest=request;return request;
 };
}
