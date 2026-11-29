// The church's own word for a "class" (Settings → Church: course_label and course_label_plural).
// Defaults are "Course" and "Courses". Routes, tables and code keep the name "class"; only the words
// people read change. Call setCourseLabels() once with GET /settings (hub) or GET /app/config (app).
let one = 'Course';
let many = 'Courses';

const clean = (v, fallback) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 30) || fallback;
// Mid-sentence form: "Course" becomes "course", but a word with its own capitals ("TEAM") is left alone.
const lower = (w) => (/[A-Z]/.test(w.slice(1)) ? w : w.charAt(0).toLowerCase() + w.slice(1));

export function setCourseLabels(s) {
  one = clean(s?.course_label, 'Course');
  many = clean(s?.course_label_plural, 'Courses');
}
export const course = () => one;          // Course
export const courses = () => many;        // Courses
export const courseLc = () => lower(one); // course
export const coursesLc = () => lower(many); // courses
// "a course" / "an event": the right article for whatever word the church chose.
export const aCourse = () => `${/^[aeiou]/i.test(one) ? 'an' : 'a'} ${lower(one)}`;
