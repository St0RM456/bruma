import { Star, CircleCheck, CalendarDays, BookOpen } from 'lucide-react';

export const categories = [
  { id: 'important', icon: Star, color: 'yellow' },
  { id: 'todo', icon: CircleCheck, color: 'yellow' },
  { id: 'daily', icon: CalendarDays, color: 'yellow' },
  { id: 'study', icon: BookOpen, color: 'yellow' },
];

// The labels for each category and color live in src/i18n.js.
// The four classic post-it colors, ordered by importance: from low to high.
export const colors = [{ id: 'green' }, { id: 'yellow' }, { id: 'orange' }, { id: 'red' }];
