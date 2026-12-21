// Simulate an inspected, labelled runner container for tests focused on other behaviour.
// Ownership-specific tests use unwrapped Docker fakes instead.
export function withOwnedInspect(runCommand){
 let lastName;
 return async (cmd,args,options)=>{
  if(args[0]==='--host'&&args[2]==='inspect'){
   const target=args.at(-1);if(!/^[a-f0-9]{64}$/.test(target))lastName=target;
   const name=lastName;
   return {code:0,output:`${'a'.repeat(64)} go-runner ${name}`};
  }
  return runCommand(cmd,args,options);
 };
}
export const mockRunner=(create)=>(options={})=>create({...options,...(options.runCommand?{runCommand:withOwnedInspect(options.runCommand)}:{})});
