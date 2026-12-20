// The queue serializes versioned writes. An uncertain failure is never treated as saved.
export function createExamAutosave({initial,write,onChange}){
 let session=initial,current=[...initial.answers],saved=[...initial.answers];
 let saving=false,finishing=false,blocked=false,error='',disposed=false,scheduled=false;
 const same=(a,b)=>a.length===b.length&&a.every((value,i)=>value===b[i]);
 const snapshot=()=>({session,answers:[...current],dirty:!same(current,saved),saving:saving||scheduled,finishing,blocked,error});
 const emit=()=>{if(!disposed)onChange(snapshot())};
 async function pump(){
  scheduled=false;if(disposed||blocked||saving||finishing||same(current,saved)){emit();return;}
  saving=true;emit();
  try{
   while(!disposed&&!blocked&&!same(current,saved)){
    const answers=[...current];const result=await write({version:session.version,answers,finish:false});
    if(disposed)return;session=result;saved=answers;emit();
   }
  }catch(e){if(!disposed){blocked=true;error=e.message||'Не удалось сохранить ответы'}}
  finally{saving=false;emit()}
 }
 const schedule=()=>{if(!scheduled&&!disposed&&!blocked&&!saving&&!finishing&&!same(current,saved)){scheduled=true;queueMicrotask(pump)}};
 return {
  state:snapshot,
  edit(index,value){if(disposed||finishing||session.status!=='active'||!Number.isInteger(index)||index<0||index>=current.length)return;current[index]=value;schedule();emit()},
  retry(){if(disposed||saving||finishing)return;blocked=false;error='';schedule();emit()},
  async finish(){
   if(disposed||blocked||saving||finishing||scheduled||session.status!=='active'||!same(current,saved)||current.some(a=>a===null))return;
   finishing=true;error='';emit();
   try{const result=await write({version:session.version,answers:[...current],finish:true});if(!disposed)session=result}
   catch(e){if(!disposed){blocked=true;error=e.message||'Не удалось завершить попытку'}}
   finally{finishing=false;emit()}
  },
  dispose(){disposed=true}
 };
}
