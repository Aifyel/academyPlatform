export function canonical(value,depth=0){
 if(depth>12)throw Error('Слишком сложный результат');
 if(value===null)return ['null'];if(typeof value==='boolean')return ['boolean',value];
 if(typeof value==='number')return ['number',Number.isNaN(value)?'NaN':String(value)];
 if(typeof value==='bigint')return ['bigint',String(value)];
 if(typeof value==='string'){if(value.length>4096)throw Error('Слишком большое значение');return ['string',value]}
 if(value instanceof Date)return ['date',value.toISOString()];
 if(value instanceof Uint8Array){if(value.length>4096)throw Error('Слишком большое значение');return ['bytes',Buffer.from(value).toString('base64')]}
 if(Array.isArray(value)){if(value.length>200)throw Error('Слишком большой массив');return ['array',value.map(x=>canonical(x,depth+1))]}
 if(value&&typeof value==='object'){const keys=Object.keys(value).sort();if(keys.length>100)throw Error('Слишком много ключей');return ['object',keys.map(k=>[k,canonical(value[k],depth+1)])]}
 throw Error('Неподдерживаемое значение');
}
