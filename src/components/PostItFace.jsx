// Bruma's face.
// · mood="closed": the usual smile (mini mode).
// · mood="open": with the notebook open, mouth open with joy (a "D" with a little tongue),
//   never a round hole: it must still look happy, not like a monster.
// · mood="wide": while spitting (or swallowing) a post-it, the mouth opens a bit more and
//   the eyes close with delight.
export default function PostItFace({ className = '', mood = 'closed' }) {
  const wide = mood === 'wide';
  const mouth = wide
    ? 'M21.5 28.5Q32 30.5 42.5 28.5Q41.5 43.5 32 43.5Q22.5 43.5 21.5 28.5Z'
    : 'M23 29.5Q32 31.2 41 29.5Q40 40.5 32 40.5Q24 40.5 23 29.5Z';
  const tongue = wide
    ? 'M26 38.6Q32 34.2 38 38.6Q36 43 32 43Q28 43 26 38.6Z'
    : 'M27 36.6Q32 33.4 37 36.6Q35.4 40 32 40Q28.6 40 27 36.6Z';
  return <svg className={`${className} face-${mood}`} viewBox="0 0 64 48" fill="none" aria-hidden="true">
    <path d={mood === 'closed' ? 'm15 10 7-2m20 0 7 2' : 'm15 9 7-2.5m20 0 7 2.5'} stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    {wide
      ? <path d="M16.5 21.5q3.5-5 7 0m17 0q3.5-5 7 0" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
      : <>
        <ellipse cx="20" cy="20" rx="3.2" ry="4.5" fill="currentColor" />
        <ellipse cx="44" cy="20" rx="3.2" ry="4.5" fill="currentColor" />
        {mood === 'open' && <><circle cx="21" cy="18.4" r="1.1" fill="#fff" /><circle cx="45" cy="18.4" r="1.1" fill="#fff" /></>}
      </>}
    {mood === 'closed'
      ? <path d="M23 31c4 7 14 7 18-1" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      : <>
        <path d={mouth} fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d={tongue} fill="#ff8fa6" />
      </>}
    {mood !== 'closed' && <><ellipse cx="11.5" cy="31" rx="3.6" ry="2.2" fill="#ff9fb3" opacity="0.6" /><ellipse cx="52.5" cy="31" rx="3.6" ry="2.2" fill="#ff9fb3" opacity="0.6" /></>}
    <path d="m10 28 3 2m38 0 3-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>;
}
