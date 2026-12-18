// What the browser needs too, without the parsers' dependencies: those are in
// utils.server.tsx

// The year and month (0-11) a time is in, in Denmark, whatever the server's
// time zone: midnight on the 1st there is the evening before in UTC
const danishYearMonth = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Copenhagen",
  year: "numeric",
  month: "numeric",
});
export const danishYearAndMonth = (date: Date) => {
  const parts = danishYearMonth.formatToParts(date);
  const part = (type: string) =>
    Number(parts.find((p) => p.type === type)!.value);
  return { year: part("year"), month: part("month") - 1 };
};

// Danish and English, singular and plural ("mandage", "Tuesdays"). Without a
// capture group, so split() leaves the weekdays out
export const danishWeekDayRE =
  /\b(?:mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:e|s)?\b/i;

// Federations' grades, from lowest to highest
export const dkuRanks = [
  {
    index: -20.5,
    name: "white belt",
    slug: "white-belt-mon",
    colors: ["#fff"],
  },
  {
    index: -20,
    name: "10. mon",
    slug: "10-mon",
    colors: ["#fff", "#f60", "#fff"],
  },
  {
    index: -19,
    name: "9. mon",
    slug: "9-mon",
    colors: ["#fff", "#f60", "#fff"],
    stripes: ["#333"],
  },
  {
    index: -18,
    name: "8. mon",
    slug: "8-mon",
    colors: ["#fff", "#04a", "#fff"],
  },
  {
    index: -17,
    name: "7. mon",
    slug: "7-mon",
    colors: ["#fff", "#04a", "#fff"],
    stripes: ["#333"],
  },
  {
    index: -16,
    name: "6. mon",
    slug: "6-mon",
    colors: ["#fff", "#fc0", "#fff"],
  },
  {
    index: -15,
    name: "5. mon",
    slug: "5-mon",
    colors: ["#fff", "#fc0", "#fff"],
    stripes: ["#333"],
  },
  {
    index: -14,
    name: "4. mon",
    slug: "4-mon",
    colors: ["#fff", "#217821", "#fff"],
  },
  {
    index: -13,
    name: "3. mon",
    slug: "3-mon",
    colors: ["#fff", "#217821", "#fff"],
    stripes: ["#333"],
  },
  {
    index: -12,
    name: "2. mon",
    slug: "2-mon",
    colors: ["#fff", "#784421", "#fff"],
  },
  {
    index: -11,
    name: "1. mon",
    slug: "1-mon",
    colors: ["#fff", "#784421", "#fff"],
    stripes: ["#333"],
  },
  {
    index: -10.5,
    name: "white belt",
    slug: "white-belt-kyu",
    colors: ["#fff"],
  },
  {
    index: -10,
    name: "10. kyu",
    slug: "10-kyu",
    colors: ["#f60"],
  },
  {
    index: -9,
    name: "9. kyu",
    slug: "9-kyu",
    colors: ["#f60"],
    stripes: ["#333"],
  },
  {
    index: -8,
    name: "8. kyu",
    slug: "8-kyu",
    colors: ["#04a"],
  },
  {
    index: -7,
    name: "7. kyu",
    slug: "7-kyu",
    colors: ["#04a"],
    stripes: ["#333"],
  },
  {
    index: -6,
    name: "6. kyu",
    slug: "6-kyu",
    colors: ["#fc0"],
  },
  {
    index: -5,
    name: "5. kyu",
    slug: "5-kyu",
    colors: ["#fc0"],
    stripes: ["#333"],
  },
  {
    index: -4,
    name: "4. kyu",
    slug: "4-kyu",
    colors: ["#217821"],
  },
  {
    index: -3,
    name: "3. kyu",
    slug: "3-kyu",
    colors: ["#217821"],
    stripes: ["#333"],
  },
  {
    index: -2,
    name: "2. kyu",
    slug: "2-kyu",
    colors: ["#784421"],
  },
  {
    index: -1,
    name: "1. kyu",
    slug: "1-kyu",
    colors: ["#784421"],
    stripes: ["#333"],
  },
  {
    index: 0,
    name: "dan",
    slug: "dan",
    colors: ["#333"],
    stripes: ["gold"],
  },
] as const;

export const daoRanks = [
  {
    index: -10.5,
    name: "white belt",
    slug: "white-belt-kyu",
    colors: ["#fff"],
  },
  {
    index: -10,
    name: "10. kyu",
    slug: "10-kyu",
    colors: ["#f00"],
  },
  {
    index: -9,
    name: "9. kyu",
    slug: "9-kyu",
    colors: ["#f00"],
    stripes: ["#04a"],
  },
  {
    index: -8,
    name: "8. kyu",
    slug: "8-kyu",
    colors: ["#04a"],
  },
  {
    index: -7,
    name: "7. kyu",
    slug: "7-kyu",
    colors: ["#04a"],
    stripes: ["#fc0"],
  },
  {
    index: -6,
    name: "6. kyu",
    slug: "6-kyu",
    colors: ["#fc0"],
  },
  {
    index: -5,
    name: "5. kyu",
    slug: "5-kyu",
    colors: ["#fc0"],
    stripes: ["#217821"],
  },
  {
    index: -4,
    name: "4. kyu",
    slug: "4-kyu",
    colors: ["#217821"],
  },
  {
    index: -3,
    name: "3. kyu",
    slug: "3-kyu",
    colors: ["#217821"],
    stripes: ["#784421"],
  },
  {
    index: -2,
    name: "2. kyu",
    slug: "2-kyu",
    colors: ["#784421"],
  },
  {
    index: -1,
    name: "1. kyu",
    slug: "1-kyu",
    colors: ["#784421"],
    stripes: ["#333"],
  },
  {
    index: 0,
    name: "dan",
    slug: "dan",
    colors: ["#333"],
    stripes: ["gold"],
  },
] as const;

export const jkaRanks = [
  {
    index: -10.5,
    name: "white belt",
    slug: "white-belt-kyu",
    colors: ["#fff"],
  },
  {
    index: -10,
    name: "10. kyu",
    slug: "10-kyu",
    colors: ["#fff"],
  },
  {
    index: -9,
    name: "9. kyu",
    slug: "9-kyu",
    colors: ["#ff0"],
  },
  {
    index: -8,
    name: "8. kyu",
    slug: "8-kyu",
    colors: ["#f60"],
  },
  {
    index: -7,
    name: "7. kyu",
    slug: "7-kyu",
    colors: ["#217821"],
  },
  {
    index: -6,
    name: "6. kyu",
    slug: "6-kyu",
    colors: ["#217821"],
    stripes: ["#333"],
  },
  {
    index: -5,
    name: "5. kyu",
    slug: "5-kyu",
    colors: ["purple"],
  },
  {
    index: -4,
    name: "4. kyu",
    slug: "4-kyu",
    colors: ["purple"],
    stripes: ["#333"],
  },
  {
    index: -3,
    name: "3. kyu",
    slug: "3-kyu",
    colors: ["#784421"],
  },
  {
    index: -2,
    name: "2. kyu",
    slug: "2-kyu",
    colors: ["#784421"],
    stripes: ["#333"],
  },
  {
    index: -1,
    name: "1. kyu",
    slug: "1-kyu",
    colors: ["#784421"],
    stripes: ["#333", "#333"],
  },
  {
    index: 0,
    name: "dan",
    slug: "dan",
    colors: ["#333"],
  },
] as const;

// SKIF Denmark uses the same belts as JKA: white 10. kyu, yellow, orange,
// green ×2, violet ×2, brown ×3 and black, per
// https://skanderborgkarate.dk/tr%C3%A6ning/graduering/ (Bælteforklaring). Its
// repeated belts are numbered ("Grøn Bælte 1 og 2", "Brun Bælte 2 og 3" at
// https://www.juelsmindekarate.dk/), drawn as stripes like JKA's
export const skifRanks = jkaRanks;

export const gkifRanks = [
  {
    index: -10.5,
    name: "white belt",
    slug: "white-belt-kyu",
    colors: ["#fff"],
  },
  {
    index: -10,
    name: "10. kyu",
    slug: "10-kyu",
    colors: ["#04a"],
  },
  {
    index: -9,
    name: "9. kyu",
    slug: "9-kyu",
    colors: ["#04a"],
    stripes: ["#333"],
  },
  {
    index: -8,
    name: "8. kyu",
    slug: "8-kyu",
    colors: ["purple"],
  },
  {
    index: -7,
    name: "7. kyu",
    slug: "7-kyu",
    colors: ["purple"],
    stripes: ["#333"],
  },
  {
    index: -6,
    name: "6. kyu",
    slug: "6-kyu",
    colors: ["#217821"],
  },
  {
    index: -5,
    name: "5. kyu",
    slug: "5-kyu",
    colors: ["#217821"],
    stripes: ["#333"],
  },
  {
    index: -4,
    name: "4. kyu",
    slug: "4-kyu",
    colors: ["#217821"],
    stripes: ["#333", "#333"],
  },
  {
    index: -3,
    name: "3. kyu",
    slug: "3-kyu",
    colors: ["#784421"],
  },
  {
    index: -2,
    name: "2. kyu",
    slug: "2-kyu",
    colors: ["#784421"],
    stripes: ["#333"],
  },
  {
    index: -1,
    name: "1. kyu",
    slug: "1-kyu",
    colors: ["#784421"],
    stripes: ["#333", "#333"],
  },
  {
    index: 0,
    name: "dan",
    slug: "dan",
    colors: ["#333"],
  },
] as const;

// From Odder Shotokan Karate Do-kai's syllabus, where each heading names the
// belt gained at the second grade: "10th kyu – 9th Kyu gul bælte"
// https://odder-karate.dk/graduering-pensum/
// Minitigers (6-8 years) start at 12. kyu and get a white-yellow-white belt;
// adults start at 10. kyu in a white belt
export const hdkiRanks = [
  {
    index: -12,
    name: "12. kyu",
    slug: "12-kyu",
    colors: ["#fff"],
  },
  {
    index: -11,
    name: "11. kyu",
    slug: "11-kyu",
    colors: ["#fff", "#ff0", "#fff"],
  },
  {
    index: -10,
    name: "10. kyu",
    slug: "10-kyu",
    colors: ["#fff"],
  },
  {
    index: -9,
    name: "9. kyu",
    slug: "9-kyu",
    colors: ["#ff0"],
  },
  {
    index: -8,
    name: "8. kyu",
    slug: "8-kyu",
    colors: ["#f60"],
  },
  {
    index: -7,
    name: "7. kyu",
    slug: "7-kyu",
    colors: ["#d00"],
  },
  {
    index: -6,
    name: "6. kyu",
    slug: "6-kyu",
    colors: ["#217821"],
  },
  {
    index: -5,
    name: "5. kyu",
    slug: "5-kyu",
    colors: ["#04a"],
  },
  {
    index: -4,
    name: "4. kyu",
    slug: "4-kyu",
    colors: ["purple"],
  },
  {
    index: -3,
    name: "3. kyu",
    slug: "3-kyu",
    colors: ["#784421"],
  },
  {
    index: -2,
    name: "2. kyu",
    slug: "2-kyu",
    colors: ["#784421"],
    stripes: ["#333"],
  },
  {
    index: -1,
    name: "1. kyu",
    slug: "1-kyu",
    colors: ["#784421"],
    stripes: ["#333", "#333"],
  },
  {
    index: 0,
    name: "dan",
    slug: "dan",
    colors: ["#333"],
  },
] as const;

// IOGKF Danmark's belts, from its chart (Bælte Farver, 2020). Children
// also grade in "ho kyu", each a belt between two kyu with red tabs, a track
// of their own like mon: n. ho kyu is -n - 10. Adults go 10. - 6. kyu, and
// children 10. - 5. ho, then 5. - 1. kyu (Stilartsmesterskaber 2020)
export const iogkfRanks = [
  {
    index: -19,
    name: "9. ho kyu",
    slug: "9-ho-kyu",
    colors: ["#fff", "#d00", "#fff"],
    stripes: ["#d00", "#d00"],
  },
  {
    index: -18,
    name: "8. ho kyu",
    slug: "8-ho-kyu",
    colors: ["#fff", "#ff0", "#fff"],
    stripes: ["#d00", "#d00"],
  },
  {
    index: -17,
    name: "7. ho kyu",
    slug: "7-ho-kyu",
    colors: ["#ff0"],
    stripes: ["#d00", "#d00"],
  },
  {
    index: -16,
    name: "6. ho kyu",
    slug: "6-ho-kyu",
    colors: ["#ff0", "#f60", "#ff0"],
    stripes: ["#d00", "#d00"],
  },
  {
    index: -15,
    name: "5. ho kyu",
    slug: "5-ho-kyu",
    colors: ["#f60"],
    stripes: ["#d00", "#d00"],
  },
  {
    index: -14,
    name: "4. ho kyu",
    slug: "4-ho-kyu",
    colors: ["#04a"],
    stripes: ["#d00", "#d00"],
  },
  {
    index: -13,
    name: "3. ho kyu",
    slug: "3-ho-kyu",
    colors: ["#217821"],
    stripes: ["#d00", "#d00"],
  },
  {
    index: -12,
    name: "2. ho kyu",
    slug: "2-ho-kyu",
    colors: ["purple"],
    stripes: ["#d00", "#d00"],
  },
  {
    index: -11,
    name: "1. ho kyu",
    slug: "1-ho-kyu",
    colors: ["#784421"],
    stripes: ["#d00", "#d00"],
  },
  {
    index: -10.5,
    name: "white belt",
    slug: "white-belt-kyu",
    colors: ["#fff"],
  },
  {
    index: -10,
    name: "10. kyu",
    slug: "10-kyu",
    colors: ["#fff", "#d00", "#fff"],
  },
  {
    index: -9,
    name: "9. kyu",
    slug: "9-kyu",
    colors: ["#fff", "#ff0", "#fff"],
  },
  {
    index: -8,
    name: "8. kyu",
    slug: "8-kyu",
    colors: ["#ff0"],
  },
  {
    index: -7,
    name: "7. kyu",
    slug: "7-kyu",
    colors: ["#ff0", "#f60", "#ff0"],
  },
  {
    index: -6,
    name: "6. kyu",
    slug: "6-kyu",
    colors: ["#f60"],
  },
  {
    index: -5,
    name: "5. kyu",
    slug: "5-kyu",
    colors: ["#04a"],
  },
  {
    index: -4,
    name: "4. kyu",
    slug: "4-kyu",
    colors: ["#217821"],
  },
  {
    index: -3,
    name: "3. kyu",
    slug: "3-kyu",
    colors: ["purple"],
  },
  {
    index: -2,
    name: "2. kyu",
    slug: "2-kyu",
    colors: ["#784421"],
  },
  {
    index: -1,
    name: "1. kyu",
    slug: "1-kyu",
    colors: ["#784421"],
    stripes: ["#d00", "#d00", "#d00"],
  },
  {
    index: 0,
    name: "dan",
    slug: "dan",
    colors: ["#333"],
  },
];

// Jundokan Danmark's belts: https://karatekbh.dk/en/baeltegrader/ and, for
// the ho (provisional) grades between them,
// https://sites.google.com/view/jdkno/artikler/b%C3%A6ltegrader
export const ogkkRanks = [
  {
    index: -10,
    name: "10. kyu",
    slug: "10-kyu",
    colors: ["#fff"],
  },
  {
    index: -9.5,
    name: "9. ho kyu",
    slug: "9-ho-kyu",
    colors: ["#fff"],
    stripes: ["#333"],
  },
  {
    index: -9,
    name: "9. kyu",
    slug: "9-kyu",
    colors: ["#ff0"],
  },
  {
    index: -8,
    name: "8. kyu",
    slug: "8-kyu",
    colors: ["#ff0"],
    stripes: ["#333"],
  },
  {
    index: -7,
    name: "7. kyu",
    slug: "7-kyu",
    colors: ["#217821"],
  },
  {
    index: -6,
    name: "6. kyu",
    slug: "6-kyu",
    colors: ["#217821"],
    stripes: ["#333"],
  },
  {
    index: -5,
    name: "5. kyu",
    slug: "5-kyu",
    colors: ["#04a"],
  },
  {
    index: -4,
    name: "4. kyu",
    slug: "4-kyu",
    colors: ["#04a"],
    stripes: ["#333"],
  },
  {
    index: -3,
    name: "3. kyu",
    slug: "3-kyu",
    colors: ["#784421"],
  },
  {
    index: -2,
    name: "2. kyu",
    slug: "2-kyu",
    colors: ["#784421"],
    stripes: ["#ff0"],
  },
  {
    index: -1,
    name: "1. kyu",
    slug: "1-kyu",
    colors: ["#784421"],
    stripes: ["#ff0", "#ff0"],
  },
  {
    index: -0.5,
    name: "ho dan",
    slug: "ho-dan",
    colors: ["#333"],
  },
  {
    index: 0,
    name: "dan",
    slug: "dan",
    colors: ["#333"],
    stripes: ["#ff0"],
  },
];

// JKS Danmark's adult belts, from its grading syllabus (2024): beginners
// start in white, then 9. kyu yellow
export const jksRanks = [
  {
    index: -10.5,
    name: "white belt",
    slug: "white-belt-kyu",
    colors: ["#fff"],
  },
  {
    index: -9,
    name: "9. kyu",
    slug: "9-kyu",
    colors: ["#ff0"],
  },
  {
    index: -8,
    name: "8. kyu",
    slug: "8-kyu",
    colors: ["#f60"],
  },
  {
    index: -7,
    name: "7. kyu",
    slug: "7-kyu",
    colors: ["#d00"],
  },
  {
    index: -6,
    name: "6. kyu",
    slug: "6-kyu",
    colors: ["#217821"],
  },
  {
    index: -5,
    name: "5. kyu",
    slug: "5-kyu",
    colors: ["#04a"],
  },
  {
    index: -4,
    name: "4. kyu",
    slug: "4-kyu",
    colors: ["purple"],
  },
  {
    index: -3,
    name: "3. kyu",
    slug: "3-kyu",
    colors: ["#784421"],
  },
  {
    index: -2,
    name: "2. kyu",
    slug: "2-kyu",
    colors: ["#784421"],
    stripes: ["#333"],
  },
  {
    index: -1,
    name: "1. kyu",
    slug: "1-kyu",
    colors: ["#784421"],
    stripes: ["#333", "#333"],
  },
  {
    index: 0,
    name: "dan",
    slug: "dan",
    colors: ["#333"],
  },
];

// Dansk Wado Karate's belts, from Rødovre Karateskole's syllabus:
// https://www.roedovrekarateskole.dk/aktiviteter/pensum/ 9. and 8. kyu are
// white with one and two yellow tips
export const dwkRanks = [
  {
    index: -10.5,
    name: "white belt",
    slug: "white-belt-kyu",
    colors: ["#fff"],
  },
  {
    index: -9,
    name: "9. kyu",
    slug: "9-kyu",
    colors: ["#fff"],
    stripes: ["#ff0"],
  },
  {
    index: -8,
    name: "8. kyu",
    slug: "8-kyu",
    colors: ["#fff"],
    stripes: ["#ff0", "#ff0"],
  },
  {
    index: -7,
    name: "7. kyu",
    slug: "7-kyu",
    colors: ["#ff0"],
  },
  {
    index: -6,
    name: "6. kyu",
    slug: "6-kyu",
    colors: ["#f60"],
  },
  {
    index: -5,
    name: "5. kyu",
    slug: "5-kyu",
    colors: ["#217821"],
  },
  {
    index: -4,
    name: "4. kyu",
    slug: "4-kyu",
    colors: ["#04a"],
  },
  {
    index: -3,
    name: "3. kyu",
    slug: "3-kyu",
    colors: ["#784421"],
  },
  {
    index: -2,
    name: "2. kyu",
    slug: "2-kyu",
    colors: ["#784421"],
    stripes: ["#333"],
  },
  {
    index: -1,
    name: "1. kyu",
    slug: "1-kyu",
    colors: ["#784421"],
    stripes: ["#333", "#333"],
  },
  {
    index: 0,
    name: "dan",
    slug: "dan",
    colors: ["#333"],
  },
];

export const ranksByFederation = {
  dku: dkuRanks,
  wkb: dkuRanks,
  dao: daoRanks,
  jka: jkaRanks,
  gkif: gkifRanks,
  hdki: hdkiRanks,
  ogkk: ogkkRanks,
  iogkf: iogkfRanks,
  jks: jksRanks,
  dwk: dwkRanks,
  skif: skifRanks,
} as const;
