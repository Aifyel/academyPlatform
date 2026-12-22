// Simulate an installed local Go toolchain for tests focused on other
// behaviour: the `go version` probe always succeeds; everything else is
// delegated to the test's own fake command handler.
const VERSION_OUTPUT='go version go1.26.2 linux/amd64';
export function withLocalGo(runCommand){
 return async (cmd,args,options)=>{
  if(cmd==='go'&&args[0]==='version')return {code:0,output:VERSION_OUTPUT};
  return runCommand(cmd,args,options);
 };
}
export const mockRunner=(create)=>(options={})=>create({...options,runCommand:withLocalGo(options.runCommand||(async()=>({code:0,output:''})))});
