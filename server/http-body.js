// Read bounded bytes before decoding, so UTF-8 split across TCP chunks is intact.
export function readBody(req,limit){
 return new Promise((resolve,reject)=>{
  let size=0,chunks=[],finished=false;
  const finish=value=>{if(finished)return;finished=true;resolve(value)};
  req.on('data',chunk=>{
   if(finished)return;
   size+=chunk.length;
   if(size>limit){chunks=[];finish(null);req.resume();return}
   chunks.push(chunk);
  });
  req.on('end',()=>{if(!finished)finish(Buffer.concat(chunks,size))});
  req.on('error',err=>{if(!finished){finished=true;reject(err)}});
  req.on('aborted',()=>{if(!finished){finished=true;reject(new Error('Запрос прерван'))}});
 });
}
