// Lesson IDs appear in URLs, content links and persisted snapshots.
export const validLessonId = id => typeof id === 'string' && /^[a-z0-9-]{1,80}$/.test(id);
