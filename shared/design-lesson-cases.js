// Only worked examples have a single corresponding case. IDs are stable catalog keys.
const casesByLesson=Object.freeze({
 'sd-worked-example':'short-links',
 'sd-worked-notifications':'notification-worker',
 'sd-worked-inventory':'inventory-orders',
 'sd-worked-media':'media-upload',
 'sd-worked-tasks':'tenant-task-api',
 'sd-worked-rate-limit':'rate-limits',
 'sd-worked-search':'catalog-search',
 'sd-worked-chat':'private-chat'
});
export function designCaseForLesson(lessonId){return Object.hasOwn(casesByLesson,lessonId)?casesByLesson[lessonId]:null}
