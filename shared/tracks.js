// Top-level learning tracks. The catalog is a single stream of modules, but
// the learner-facing navigation splits it into separate tabs: Go, SQL,
// System Design, interview preparation and algorithms. Each module declares
// its track in catalog.json; the fallback map keeps older/minimal catalogs
// (and test fixtures) working without the field.
export const TRACKS=[
 {id:'go',label:'Go',description:'Язык, конкурентность, HTTP-сервисы, тестирование и эксплуатация backend на Go.'},
 {id:'sql',label:'SQL',description:'PostgreSQL и язык SQL: запросы, индексы, транзакции и вежливая работа с данными.'},
 {id:'system-design',label:'System Design',description:'Проектирование систем: нагрузки, топология, согласованность, отказы и наблюдаемость.'},
 {id:'interviews',label:'Подготовка к собеседованиям',description:'Этапы интервью, рассказ о себе, поведенческие вопросы и чек-листы перед встречей.'},
 {id:'algorithms',label:'Алгоритмы и задачи',description:'Классические задачи с собеседований на Go: массивы, хэш-таблицы, указатели, поиск, деревья, графы и DP.'}
];
export const TRACK_IDS=new Set(TRACKS.map(track=>track.id));
const FALLBACK_TRACKS={
 basics:'go',collections:'go',interfaces:'go',concurrency:'go',http:'go',
 'go-database':'go','go-testing':'go','go-service':'go','go-integrations':'go','go-access-control':'go',
 postgresql:'sql','system-design':'system-design',interviews:'interviews',algorithms:'algorithms'
};
export function trackOfModule(moduleItem){
 if(moduleItem&&TRACK_IDS.has(moduleItem.track))return moduleItem.track;
 return FALLBACK_TRACKS[moduleItem?.id]||'go';
}
export function trackLabel(trackId){
 return TRACKS.find(track=>track.id===trackId)?.label||trackId;
}
