export const defaultInputs={requests:864000,peak:3,readPercent:80,hitPercent:60,records:1000000,recordSize:1024,arrival:500,processing:450,duration:60,unit:'MiB'};
export function calculate(input){
 const n=key=>Number(input[key]);
 if(['requests','peak','readPercent','hitPercent','records','recordSize','arrival','processing','duration'].some(k=>typeof input[k]!=='number'||!Number.isFinite(n(k))||n(k)<0)||n('readPercent')>100||n('hitPercent')>100||!['MB','MiB','GB','GiB'].includes(input.unit))return null;
 const avg=n('requests')/86400,peak=avg*n('peak'),read=peak*n('readPercent')/100,write=peak-read,bytes=n('records')*n('recordSize'),db=write+read*(1-n('hitPercent')/100),queue=Math.max(0,(n('arrival')-n('processing'))*n('duration'));
 const divisor={MB:1e6,MiB:1024**2,GB:1e9,GiB:1024**3}[input.unit];
 if([avg,peak,read,write,bytes,db,queue].some(x=>!Number.isFinite(x)))return null;
 return {avg,peak,read,write,bytes,storage:bytes/divisor,db,queue};
}
