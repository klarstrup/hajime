import { TZDate } from "@date-fns/tz";
import type { CheerioAPI } from "cheerio";
import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import Fuse from "fuse.js";
import type { Weekday, WeekdayStr } from "rrule";
import { RRule } from "rrule";
export const normalizeString = (str: string) =>
  str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replaceAll(/[^a-z0-9]/gi, " ")
    .split(" ")
    .sort((a, b) => a.localeCompare(b))
    .join(" ");

export const stringsOverlap = (aRaw: string, bRaw: string) => {
  const a = normalizeString(aRaw);
  const b = normalizeString(bRaw);

  return a.includes(b) || b.includes(a);
};

export const fuseCompare = (aRaw: string, bRaw: string) => {
  const a = normalizeString(aRaw);
  const b = normalizeString(bRaw);
  return Math.min(
    new Fuse([a], {
      includeScore: true,
      isCaseSensitive: false,
      ignoreFieldNorm: true,
      ignoreLocation: true,
      findAllMatches: true,
    }).search(b)[0]?.score || 1,
    new Fuse([b], {
      includeScore: true,
      isCaseSensitive: false,
      ignoreFieldNorm: true,
      ignoreLocation: true,
      findAllMatches: true,
    }).search(a)[0]?.score || 1,
    a === b ? 0 : 1,
  );
};

export const fuzzyOverlap = (aRaw: string, bRaw: string, threshold = 0.25) =>
  stringsOverlap(aRaw, bRaw) || fuseCompare(aRaw, bRaw) <= threshold;

const rruleWeekdaysByFullDanishName: Record<string, Weekday> = {
  mandag: RRule.MO,
  tirsdag: RRule.TU,
  onsdag: RRule.WE,
  torsdag: RRule.TH,
  fredag: RRule.FR,
  lørdag: RRule.SA,
  søndag: RRule.SU,
  monday: RRule.MO,
  tuesday: RRule.TU,
  wednesday: RRule.WE,
  thursday: RRule.TH,
  friday: RRule.FR,
  saturday: RRule.SA,
  sunday: RRule.SU,
};
// Danish and English, singular and plural ("mandage", "Tuesdays"). Without a
// capture group, so split() leaves the weekdays out
export const danishWeekDayRE =
  /\b(?:mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:e|s)?\b/i;
const danishWeekDayREG = new RegExp(
  danishWeekDayRE.source,
  danishWeekDayRE.flags + "g",
);
export const getRRuleWeekdaysByFullDanishName = (
  line: string,
): [Weekday, ...Weekday[]] | null => {
  const weekdays = Array.from(
    new Set<string>(line.match(danishWeekDayREG) || []),
  ).map(
    (match) =>
      rruleWeekdaysByFullDanishName[
        match.toLowerCase().replace(/(?<=dag)e$|(?<=day)s$/, "")
      ],
  );
  if (weekdays.length === 0) return null;
  return weekdays as [Weekday, ...Weekday[]];
};

const inlineElements = new Set(
  `a,abbr,acronym,audio,b,bdi,bdo,big,br,button,canvas,cite,code,data,
  datalist,del,dfn,em,embed,i,iframe,img,input,ins,kbd,label,map,mark,
  meter,noscript,object,output,picture,progress,q,ruby,s,samp,script,
  select,slot,small,span,strong,sub,sup,svg,template,textarea,time,
  tt,u,var,video,wbr`
    .split(",")
    .map((s) => s.trim()),
);
const isBlockTag = (tagName: string) => !inlineElements.has(tagName);

type TextTree = string | [string, ...string[]] | [TextTree, ...TextTree[]];

// Selectors of a stylesheet's display:none rules, but not those in @media
// and other at-rule blocks, which only apply some of the time
function hidingSelectors(css: string) {
  const selectors: string[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  let start = 0;
  let selector = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{" && depth++ === 0) {
      selector = text.slice(start, i).trim();
      start = i + 1;
    } else if (text[i] === "}" && --depth === 0) {
      const hides = /display\s*:\s*none/i.test(text.slice(start, i));
      if (hides && !selector.startsWith("@")) {
        selectors.push(...selector.split(","));
      }
      start = i + 1;
    } else if (text[i] === ";" && depth === 0) {
      // @import, @charset
      start = i + 1;
    }
  }
  return selectors;
}

// Elements the page hides from visitors: the hidden attribute, inline
// display:none, or a display:none rule in the page's own stylesheets. Pages
// keep outdated content around this way.
function getHiddenNodes(node: AnyNode) {
  let documentRoot = node;
  while (documentRoot.parent) documentRoot = documentRoot.parent;
  const $ = cheerio.load(documentRoot);

  const hidden = new Set<AnyNode>(
    $(
      '[hidden], [style*="display:none" i], [style*="display: none" i]',
    ).toArray(),
  );
  const styles = $("style").toArray();
  for (const selector of styles.flatMap((s) => hidingSelectors($(s).text()))) {
    try {
      for (const el of $(selector.trim()).toArray()) hidden.add(el);
    } catch {
      // Selectors cheerio can't match, like :hover
    }
  }
  return hidden;
}

// A timetable grid with weekdays across the top, as one line per class:
// - with times down the side and a class in each filled cell: "Tirsdag
//   16.00-17:00 Børn, begynder"
// - with teams down the side and each cell a time: "Mandag 16.30–17.30 Hold
//   10, Begyndere 6–7 år", then the cell's other lines, its instructors
// - or with each cell giving a class and its time: "Mandag kl. 17:00 - 18:00
//   Børn (fra ca. 5 år), åben for alle grader"
// Not with cells merged across columns, which can't be lined up
function weekdayGrid(node: AnyNode): TextTree | null {
  if (node.type !== "tag" || node.tagName !== "table") return null;
  const $ = cheerio.load(node);
  if ($("[colspan]").length) return null;
  // A cell's lines, split on <br>
  const cellLines = (cell: AnyNode) =>
    cheerio
      .load(($(cell).html() ?? "").replace(/<br\s*\/?>/gi, "\n"))
      .text()
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  // A cell spanning rows is in each of them: Sunday's "Se kalenderen og
  // Facebook for aktuelle søndags aktiviteter." beside three teams
  const spanning: { lines: string[]; rows: number }[] = [];
  const [header = [], ...rows] = $("tr")
    .toArray()
    .map((row) => {
      const cells = $(row).children("td, th").toArray();
      const lines: string[][] = [];
      for (let column = 0; cells.length || spanning[column]?.rows; column++) {
        const spanned = spanning[column];
        if (spanned?.rows) {
          spanned.rows--;
          lines.push(spanned.lines);
          continue;
        }
        const cell = cells.shift()!;
        lines.push(cellLines(cell));
        const span = Number($(cell).attr("rowspan") ?? 1);
        if (span > 1) {
          spanning[column] = { lines: lines.at(-1)!, rows: span - 1 };
        }
      }
      return lines;
    });
  const days = header.map(([day, ...more]) =>
    !more.length && danishWeekDayRE.test(day ?? "") ? day : undefined,
  );
  const isTime = (line: string) => timeRangeRE.test(line);
  const without = (cell: string[], time: string) =>
    cell.filter((line) => line !== time);

  let lines: TextTree[] = [];
  if (header.length > 2 && days.slice(1).every(Boolean)) {
    if (rows.every(([time]) => time?.length === 1 && isTime(time[0]))) {
      lines = rows.flatMap(([[time], ...cells]) =>
        cells.flatMap((cell, i) =>
          cell.length ? `${days[i + 1]} ${time} ${cell.join(" ")}` : [],
        ),
      );
    } else if (
      rows.every(
        ([team, ...cells]) =>
          team?.length &&
          // A time on some day, and any others notes: "Se kalenderen og
          // Facebook for aktuelle søndags aktiviteter."
          cells.some((cell) => cell.some(isTime)),
      )
    ) {
      // Each cell a time and maybe its instructors
      lines = rows.flatMap(([team, ...cells]) =>
        cells
          .map((cell, i): TextTree | undefined => {
            const time = cell.find(isTime);
            if (!time) return undefined;
            const line = `${days[i + 1]} ${time} ${team.join(", ")}`;
            const rest = without(cell, time);
            return rest.length ? [line, ...rest] : line;
          })
          .filter((line) => line !== undefined),
      );
    }
  }
  if (
    !lines.length &&
    header.length > 1 &&
    days.every(Boolean) &&
    rows.every((row) => row.every((cell) => !cell.length || cell.some(isTime)))
  ) {
    lines = rows.flatMap((row) =>
      row
        .map((cell, i): TextTree | undefined => {
          const time = cell.find(isTime);
          if (!time) return undefined;
          // Its trainers go on a line of their own: "Træner:", "Laura og Emma"
          const rest = without(cell, time);
          const at = rest.findIndex((line) => /^trænere?:/i.test(line));
          const name = (at < 0 ? rest : rest.slice(0, at))
            .join(", ")
            // "Hvid m. snip 1-4", "+", "Nybegyndere"
            .replace(/, \+, /g, " + ");
          const line = `${days[i]} ${time} ${name}`;
          return at < 0 ? line : [line, rest.slice(at).join(" ")];
        })
        .filter((line) => line !== undefined),
    );
  }
  return lines.length ? (lines as TextTree) : null;
}

// Renders HTML, or a selection of it, to nested lines: inline content joins
// into lines, split on <br>, and block elements nest. Empty blocks are
// dropped, and a block of one item is that item
export function renderTextTree(node: string | ArrayLike<AnyNode>): TextTree[] {
  const roots =
    typeof node === "string"
      ? [cheerio.load(node)("body")[0]]
      : Array.from(node);
  if (!roots.length) return [];
  const hidden = getHiddenNodes(roots[0]);

  function toTree(block: AnyNode): TextTree | null {
    const items: TextTree[] = [];
    let line = "";
    // Whether an inline element started or ended since the last text
    let atElementBoundary = false;

    const flush = () => {
      const text = line
        .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (text) items.push(text);
      line = "";
    };

    const visit = (node: AnyNode) => {
      if (hidden.has(node)) return;
      if (node.type === "text") {
        // Elements laid out side by side without whitespace between them:
        // <span>Onsdag</span><span>18.00—20.00</span>
        if (
          atElementBoundary &&
          ((/\p{L}$/u.test(line) && /^\d/.test(node.data)) ||
            (/\d$/.test(line) && /^\p{L}/u.test(node.data)))
        ) {
          line += " ";
        }
        atElementBoundary = false;
        line += node.data;
      } else if (node.type === "tag") {
        if (node.tagName === "br") {
          flush();
        } else if (isBlockTag(node.tagName)) {
          flush();
          const child = weekdayGrid(node) ?? toTree(node);
          if (child !== null) items.push(child);
        } else {
          atElementBoundary = true;
          for (const c of node.children) visit(c);
          atElementBoundary = true;
        }
      }
    };

    if (block.type === "text") visit(block);
    else if ("children" in block) for (const c of block.children) visit(c);
    flush();

    return items.length > 1 ? (items as TextTree) : (items[0] ?? null);
  }

  const trees = roots.map(toTree).filter((tree) => tree !== null);
  if (trees.length !== 1) return trees;
  return typeof trees[0] === "string" ? [trees[0]] : trees[0];
}

interface Range {
  min: number | null;
  max: number | null;
}
const isBounded = (range: Range) => range.min !== null || range.max !== null;

export interface ParsedClass {
  ageRange: Range;
  rankRange: Range;
  nextStart: Date;
  nextEnd: Date;
  weekday: WeekdayStr;
  className: string;
  instructors?: string[];
  type: "kata" | "kamp" | null;
}

export interface ParseClassesOptions {
  // Use this name for every class, for pages that don't name their classes:
  // "mandag fra 18.00 til 19.30 i lokale 1.1"
  className?: string;
  // A name for times the page leaves unnamed: "Søndag træner vi i
  // Præstøhallen" > "Kl 12:30-14:00,"
  unnamed?: string;
  // Whether kids grade in mon. Genseiryu clubs don't: their kids' "kyu" is
  // kyu
  monGrades?: boolean;
  // The federation whose belts the club wears, for classes named by their
  // colours: "Voksen (brun/sort bælter)", "KATA (grøn+)"
  federation?: keyof typeof ranksByFederation;
  // The club's age groups, for classes named by them without the ages their
  // page gives elsewhere: "Børnehold" for the club's "Børn 7-14 år"
  ages?: AgeGroups;
}
type BeltScale = readonly { index: number; colors: readonly string[] }[];

// Headings that introduce a schedule rather than name a class, and the
// navigation that ends up above everything
const genericHeadings = new Set(
  `træningstider, trænings tider, træningstid, træningsskema, tider, hold,
  vores hold, holdoversigt, holdplan, skema, priser, sted, tid og sted,
  hold og tider, hold og træningstider, hold og kontingent, hold og priser, træning og tider,
  trænings- og holdplan, pris, tilmelding, prøvetime og tilmelding,
  tider og priser, schedule, timetable, training times, location,
  åbningstider, skip to content, spring til indhold, gå til indhold,
  videre til indhold`.split(/\s*,\s*/),
);
// Also with a date: "Træningstider gældende fra 2/9-2019", "Trænings- og
// holdplan for sæsonen 26/27", and the season alone: "SÆSON 26/27"
const isGenericHeading = (text: string) =>
  /^sæson(?:en)?\s+\d/i.test(text) ||
  // …or with a year: "EFTERÅR 2026"
  /^(?:forår|efterår|sommer|vinter)\s+\d{4}\b/i.test(text) ||
  genericHeadings.has(
    text
      .toLowerCase()
      // New ones, from a date: "Nye træningstider gældende fra 12. august
      // 2024:"
      .replace(/^nye\s+/, "")
      .replace(/:$/, "")
      .replace(
        /\s+(?:(?:gældende\s+)?(?:fra|pr\.?|per)|for\s+sæsonen)\s+\d[\d/.\-\s]*(?:\p{L}+\s+\d{4})?$/u,
        "",
      ),
  );

const titles = "sensei|senpai|senpei|sempai|shihan|hanshi|kyoshi|renshi";
// "Sensei A og Senpai B", "Instruktør: A, B", "Forskellige instruktører"
const parseInstructors = (line: string): string[] | null => {
  // Names before a shared title: "Henrik Sensei", "Phu & Flemming Senpai"
  const titledAfter = new RegExp(
    `^(\\p{Lu}[\\p{L}-]*(?:\\s*(?:&|,|og)\\s*\\p{Lu}[\\p{L}-]*)*)\\s+(${titles})$`,
    "iu",
  ).exec(line);
  if (titledAfter) {
    return titledAfter[1]
      .split(/\s*(?:&|,|\bog\b)\s*/)
      .map((name) => `${name} ${titledAfter[2]}`);
  }
  // …also after the room: "Dojo 2 Instruktører: Amanda Hesselberg / Vera
  // Hansen", "Dojo: 2 Instruktører: …", "Dojo 1 + 3 Instruktører: …"
  const labeled =
    /^(?:(?:dojo|sal|lokale)\b:?\s*\d+(?:\s*\+\s*\d+)*\s+)?(?:instruktø(?:r|rer)|undervisere?|trænere?)\s*:\s*(.+)$/i.exec(
      line,
    )?.[1];
  // A title before a capitalised name ("Senpai hold" is a class), or
  // "Forskellige instruktører", but not a heading: "Vores andre instruktører"
  const initial = new RegExp(`^(?:${titles})\\s+(\\S)`, "i").exec(line)?.[1];
  return labeled ||
    (initial && initial !== initial.toLowerCase()) ||
    /^(?:forskellige|skiftende)\s+instruktører$/i.test(line)
    ? splitInstructors(labeled ?? line)
    : null;
};
const splitInstructors = (names: string) =>
  names
    // A full stop ends the sentence, unless it's an initial: "Senpai Per A."
    .replace(/(?<!\b\p{L})\.$/u, "")
    .split(/\s*[,/]\s*|\s+(?:og|eller|and|or)\s+/)
    .map((name) => name.trim())
    .filter(Boolean);

// Labels never naming a class: "Tid:", "Tid: Mandag kl. 17-18"
const knownLabelRE =
  /^(?:tid|tider|tidspunkt|alder|sted|pris|dag|dage|hvornår|hvor|niveau|grad|grader|instruktør|instruktører|underviser|undervisere|træner|trænere|træning|adresse|kontakt)$/i;
// Several sentences, or very long: a note, not schedule data. A full stop
// after a number or an initial doesn't end a sentence: "Hold 1. Lille
// børnehold", "Tonny N. Sensei". A note in brackets doesn't make a class's
// line long: "kl.: 10.00 - 12.00 Fællestræning - For alle - (Undervisning på
// skift alle instruktører - åbnes op til TKD arena – 410 m2)"
const isProse = (line: string) =>
  line.replace(/\s*\([^)]*\)/g, "").length > 120 ||
  /(?<!\b(?:\d+|\p{Lu}))[.!?]\s+[A-ZÆØÅ]/u.test(line);
// Only something in brackets: "(opvarming fra 19:00)"
const isNote = (text: string) => /^\(.*\)$/.test(text);

// What's left of a line once its weekdays and times are removed names a
// class, unless it's one of these
const notNames: ((rest: string, line: string, timed: boolean) => boolean)[] = [
  // Labels: "Alder: 10-13 år", "Pris: …", "Alder fra 6 -10 år". Beside a
  // time only a known one is: "Nybegyndere: kl. 18.00-19.00 Onsdag" names
  // its class, and on its own, "Voksentræning:" introduces one
  (_, line, timed) => {
    const [, label, value] = /^([a-zæøå][^\s:]*):\s*(\S?)/i.exec(line) ?? [];
    return (
      /^alder\b/i.test(line) ||
      (!!label && (knownLabelRE.test(label) || (!timed && !!value)))
    );
  },
  // Descriptive sentences: "Vi fokuserer særligt på kata.", "Forældre skal
  // træne sammen med deres børn.", "Der er tre separate hold som træner:",
  // and long ones: "På vores voksenhold er der plads til alle, også selvom
  // man har et par skavanker.", but not a name with a full stop: "Træning
  // for 9. kyu.", "CROSSGYM & Cardio.", "Begynderhold for børn (Nybegynder –
  // 9. mon kyu II), fra 8 år."
  (_, line, timed) =>
    !timed &&
    (/^(?:vi|der|det|du|man|her|hvis|når)\b.*[a-zæøå][.:]$|\b(?:skal|kan|må)\b.*[a-zæøå]\.$/i.test(
      line,
    ) ||
      /^(?:[^\s\d()]+\s+){7}[^\d()]*[a-zæøå]\.$/.test(line)),
  // Notes: "(opvarming fra 19:00)"
  (rest) => isNote(rest),
  // Venues: "Faxehallen Hallen", "VUC Hallen", "Faxehallerne (Den lille
  // gymnastiksal)", "— sal 1"
  (rest) =>
    /hall(?:en|erne)\b|gymnastiksal|skolen\b|salen\b|huset\b|\b(?:sal|dojo)\s*\d/i.test(
      rest,
    ),
  // What's left of a sentence: "mødes Junior holdet". Names start with a
  // capital or a digit
  (rest, line) => /^[a-zæøå]/.test(rest) && rest !== line,
  // A sentence running on to the next line: "I nogle perioder kan der være
  // træning på"
  // (not inside a note: "Kata træning (kom 15 min før til"), and only a
  // lowercase "i": "Karate Kids I" is a team
  (_, line) => {
    const text = line.replace(/\s*\([^)]*$/, "");
    return /\s(?:på|ved|hos|til|med)$/i.test(text) || /\si$/.test(text);
  },
  // An address: "Lindehøjskolen, Borgerdiget 105, 2730 Herlev"
  (rest) => /\b\d{4}\s+\p{Lu}\p{Ll}/u.test(rest),
  // Contact details: "john.lindevang@live.dk"
  (rest) => /\S@\S/.test(rest),
  // Opening hours closed that day: "Lukket"
  (rest) => /^lukket$/i.test(rest),
  // Offers and welcomes: "Gratis ekstra træning for medlemmer", "Medlemmer fra
  // andre Shotokan klubber er velkomne" (but not a class's "forældre
  // velkomne")
  (rest) => /^gratis\b|\ber velkomn/i.test(rest),
  // Notes on joining: "Efter aftale med instruktør", "Kampudstyr
  // obligatorisk (tandbeskytter og kamphandsker)"
  (rest) => /^(?:efter aftale|\p{L}+ obligatorisk)\b/iu.test(rest),
];

// The line's time: its first time range that isn't an age or grade range
// ("4 – 10 år", "2-3. kyu"), or else a start time beside a weekday, "onsdag
// kl 19:00 i VUC Hallen", which ends as it starts until the page's usual
// length is known
function findTime(line: string, now: Date) {
  const range = [...line.matchAll(timeRangesRE)].find(
    (m) =>
      // …or ages: "5-8/10 år"
      !/^(?:\/\d+)?[.-]?\s*(?:år|(?:years?|yrs?|kyu|mon|dan)\b)/i.test(
        line.slice(m.index + m[0].length),
      ),
  );
  const startOnly =
    range || !danishWeekDayRE.test(line)
      ? null
      : /\bkl\.?\s*(\d{1,2}[:.]\d{2})\b/i.exec(line);
  const match = range ?? startOnly;
  const timeRange =
    match &&
    safeParseTimeRange(range ? range[0] : `${match[1]}-${match[1]}`, now);
  if (!match || !timeRange || (range && timeRange.end <= timeRange.start)) {
    return undefined;
  }
  return { timeRange, start: match.index, end: match.index + match[0].length };
}

// Weekdays in a row, with what joins them: "Tirsdag:", "– Mandag og Onsdag",
// "mandag+onsdag" (but not the "+" of "+35 HOLDET")
const daysRun = `(?:[\\s,/&–-]|\\+(?=[a-zæøå])|\\b(?:og|samt|hver|kl)\\b\\.?|${danishWeekDayRE.source}:?)*`;
const leadingDaysRE = new RegExp(`^${daysRun}`, "i");
const trailingDaysRE = new RegExp(`${daysRun}$`, "i");

const capitalise = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

// What one line of a schedule says on its own. How lines combine, with the
// headings above them and the classes around them, is up to visit
function readLine(entry: string, now: Date) {
  // "fra 18.00 til 19.30" -> "18.00-19.30"
  const withRanges = entry.replace(
    /\b(?:fra\s+)?(\d{1,2}[:.]\d{2})(?:\s+till?\s+(?:kl\.?\s*)?|\s*[-–]\s*kl\.?\s*)(\d{1,2}[:.]\d{2})\b/gi,
    "$1-$2",
  );
  // What a team does for now is a note, not its name or schedule: "Børn
  // (8-17 år) øvede Pt. fællestræning med voksne øvede". Who it trains with
  // is kept, to give it that team's times
  const trainsWith = /\s+pt\.\s+fællestræning med\s+(.+?)\.?$/i.exec(
    withRanges,
  )?.[1];
  // So is a notice: "Begyndere (10. kyu/hvidt bælte) OBS! Kræver ikke
  // tilmelding", "OBS! Lukket for flere tilmeldinger!"
  const item = withRanges.replace(/\s+pt\.\s.*$|\s*\bOBS!.*$/i, "");

  // "Børn 1 - 5+6år" (where "1 - 5" isn't a time)
  const keyMatch = /^(\p{L}[^:]*?)\s+[-–]\s+(\S.*)$/u.exec(item);
  const team = keyMatch
    ? { name: keyMatch[1], description: keyMatch[2] }
    : undefined;

  const onlyInstructors = parseInstructors(item);
  if (onlyInstructors) return { team, onlyInstructors };

  const time = findTime(item, now);
  // Text after the time as its own sentence names the instructors:
  // "kl. 18.30 - 20.00. Senpai Leif / Ulrik", unless it's what the class is:
  // "Kl. 16.45 – 17.45. Begynder 10-8 kyu (Dojo 2)"
  const afterStop = time && /^\.\s+(\S.*)$/.exec(item.slice(time.end))?.[1];
  const trailing =
    afterStop &&
    (parseInstructors(afterStop) ||
      !/\d|\(|begynd|øve|\bnye\b|\balle\b|\bkyu\b|\bdan\b/i.test(afterStop))
      ? afterStop
      : undefined;
  let line = time && trailing ? item.slice(0, time.end) : item;
  if (time && !isProse(line)) {
    line =
      line.slice(0, time.end) +
      line
        .slice(time.end)
        // A sentence after the time is a note: "Mandag 16:30–17:30 Optagelse
        // foregår onsdage 17.15 - 18.00", "… Voksen – alle grader Der er et
        // voksenhold …."
        .replace(
          /\s+\p{Lu}\p{Ll}+\s+(?:foregår|er|kan|skal|bliver|holdes)\b.*$/u,
          "",
        )
        // …and one saying who the time is for names the class: "Kl 18.00 –
        // kl 19.00 er for alle grader."
        .replace(/^\s*er\s+for\s+(.+?)\.?$/i, " $1");
  }
  // A venue ("… @Bokselokalet, Nørrebrohallen", or "@Rört" on its own)
  // isn't part of the class
  line = line.replace(/(?:^|\s)@\S.*$/, "").trim();
  // A class that isn't running: "Mandag kl. 17:00 til 18:00 – midlertidigt
  // lukket", a note: "(mandage og onsdage fra 16.30 - 18.30)", opening
  // hours: "hverdage 17.00-18.00", or a sentence, by its word order:
  // "Henvendelse i klubben er det på tirsdage kl. 18:15"
  if (
    !line ||
    /\bmidlertidigt lukket\b|\baflyst\b|\bhverdage\b|\b(?:er|kan|skal|må|vil)\s+(?:det|der|du|man|vi|de)\b/i.test(
      line,
    ) ||
    isNote(line)
  ) {
    return { team, ignored: true };
  }

  // "Fight class with Senpai Kristoffer"
  const withMatch = /\s+(?:with|med)\s+(.+)$/i.exec(line);
  const withInstructors = withMatch && parseInstructors(withMatch[1]);
  if (withMatch && withInstructors) line = line.slice(0, withMatch.index);
  const instructors = trailing
    ? (parseInstructors(trailing) ?? splitInstructors(trailing))
    : (withInstructors ?? undefined);

  if (isProse(line)) return { team, ignored: true };

  // Whatever is left after removing the schedule names the class: "Børn kl.
  // 17–18" -> "Børn". Its weekdays lead the line or the time, "Voksne træner
  // mandag og torsdag kl. 18-19", or follow right after the time, unless
  // they came before it: "Friday 16:15-18:45 – Friday Fight". Other weekdays
  // are the name's, "Kamphold torsdag", "sidste tirsdag i måneden", for the
  // page to leave out where they repeat the day
  const [beforeTime, afterTime] = time
    ? [line.slice(0, time.start), line.slice(time.end)]
    : [line, ""];
  // A level in brackets right after the time: "Mandag kl. 17.00-19.00
  // (øvet)", "Mandag 18.30- 20.00 (Voksen farvet bælter)", of the team named
  // before it, if any: "Juniorer træner Onsdag kl. 17.30-19.00 (begynder)".
  // Not a room, "17.00 - 18.00 (dojo A)", or a pointer: "(se
  // træningsplanen)"
  const bracketed = /^\s*\(([^()\d]+)\)$/
    .exec(afterTime)?.[1]
    .trim()
    .replace(/^(?:se\s.*|.*\b(?:dojo|sal|hal(?:len)?)\b.*)$/i, "");
  const before = beforeTime.replace(leadingDaysRE, "");
  const nameWith = (after: string) =>
    ((time ? before.replace(trailingDaysRE, "") : before) + " " + after)
      .replace(/\bkl\.?(?=\s|$)/gi, "")
      .replace(/\s+/g, " ")
      // Connectors left dangling once weekdays and times are removed:
      // "Voksne træner mandag og torsdag kl. 18-19" -> "Voksne træner og"
      // Brackets emptied by it: "Kamptræning (lørdag 10:00 - 11:30)"
      .replace(/\(\s*[,/&]?\s*\)/g, "")
      // A note after the name: "Voksne/Børn Alle grader: børn vurderes
      // individuelt for modenhed", but not a name after the schedule:
      // "Mandag kl. 17.30-18.30: nye og let øvede – 8-7 kyu"
      .replace(/(\p{L}|\))\s*:\s+[a-zæøå].*$/u, "$1")
      // …or after a bar or an asterisk: "Kamphold | Træning med henblik på
      // deltagelse i kumite", "Avanceret Kata *Deltagelse efter aftale", but
      // not a bar between the time and the name: "16.30 - 17.30 | Børn, 10.
      // kyu"
      .replace(/(?<=\S)\s+(?:\|\s|\*).*$/, "")
      .replace(/^(?:[\s:,.–/&|-]|(?:og|samt|hver|træner)\b)+/i, "")
      // "Børn fra 17.15 -18.15" -> "Børn fra", but not "Karate Kids I"
      .replace(/\s+i$/, "")
      .replace(
        /(?:[\s:,.–/&-]|\b(?:og|samt|hver|træner|foregår|på|om|fra)\b)+$/i,
        "",
      )
      // A note running on to the next line: "Kata træning (kom 15 min før til"
      .replace(/\s*\([^)]*$/, "")
      // The room: "Begynder (Dojo 2)", "Børnehold (lille sal i stueetagen)",
      // "VOKSEN 10. kyu-Dan, Dojo 1+2", "Multisal 2 - Miniputter (6-7 år)",
      // "Kata B (for 9-15-årige) Dojo B"
      .replace(
        /\s*\([^)]*\b(?:dojo|sal|hal(?:len)?)\b[^)]*\)|,?\s*\bdojo\s+(?:[a-z]|\d+(?:\+\d+)?)\b|^(?:multi)?(?:sal|dojo)\s*\d+\s*[-–]\s*/gi,
        "",
      )
      .trim();
  // The team is a name, not a sentence: "Herefter er der instruktørmøde kl.
  // 19.30 - 21.00 (senest)"
  const leveled = bracketed ? nameWith("") : "";
  const levelOf =
    leveled && leveled.split(" ").length <= 3 ? leveled : undefined;
  const level = bracketed && (!leveled || levelOf) ? bracketed : undefined;
  // On its own, one word names its class: "Lørdag: 10:00 - 11:00
  // (kamptræning)". Longer, it's a level only beside its team (see visit):
  // "Onsdag 16.15-17.15 (hold I)" under "Mini (5-7 år)" is a note
  let rest = !level
    ? nameWith(
        danishWeekDayRE.test(beforeTime)
          ? afterTime
          : afterTime.replace(leadingDaysRE, ""),
      )
    : levelOf
      ? `${levelOf}, ${capitalise(level)}`
      : /^\p{L}+$/u.test(level)
        ? level
        : "";
  // A name right after the schedule is a name, not what's left of a
  // sentence: "Mandag kl. 17.30-18.30: nye og let øvede", "Fredag 18:00 til
  // 18:45 våbentræning"
  const afterSchedule =
    time &&
    !beforeTime.replace(danishWeekDayREG, "").replace(/\bkl\.?|[\s:,&-]/gi, "");
  if (afterSchedule) rest = capitalise(rest);
  const heading = isGenericHeading(rest);
  // A line without a time can give its class's age: "Alder: Fra 13 år"
  const age = time ? undefined : getAgeAndRankFromClassName(item).ageRange;

  return {
    team,
    // …but not a note's without a time: "Stævnetræning (fredag & søndag)"
    weekdays:
      getRRuleWeekdaysByFullDanishName(
        line.replace(/\([^()]*\)/g, (note) =>
          timeRangeRE.test(note) ? note : "",
        ),
      ) ?? undefined,
    timeRange: time?.timeRange,
    instructors,
    heading,
    trainsWith,
    name:
      !heading && rest && !notNames.some((test) => test(rest, line, !!time))
        ? // A table cell's name is the whole cell: "børnehold (fra 7 år)"
          capitalise(rest)
        : undefined,
    introduces: item.endsWith(":"),
    age: age && isBounded(age) ? age : undefined,
    labeledAge: /^alder\b/i.test(item),
    // The grades of the class above, labelled: "Grad: Begyndere - 4. kyu"
    grades: /^grad(?:er)?:\s*(.+)$/i.exec(item)?.[1],
    // The name came after the time and a full stop, giving the level of the
    // team named above: "Kl. 16.00 – 16.45. Begynder (Dojo 2)"
    levelAfterTime: !!afterStop && !trailing,
    level,
    levelOf,
  };
}

// Between schedules on one line: "Mandag 18-19, onsdag 17-18", "Mandag
// 18.45—20.30 Onsdag 18.00—20.00", "mandage 17:00 - 18:00 og torsdag 17.00
// - 17.50"
const scheduleSeparatorRE = new RegExp(
  `\\s*[,;/]\\s*(?=${danishWeekDayRE.source})|(?<=\\d)\\s+(?:og\\s+)?(?=${danishWeekDayRE.source})`,
  "i",
);

// A line's schedules, one per weekday and time: "Mandag 17:00 - 18:30,
// onsdag 17:00 - 18:00". A name before the first weekday goes on each:
// "Unge 8-12 år: Tirsdag kl 17-18, Torsdag kl 18-19"
const splitSchedules = (line: string): string[] => {
  // A second class straight after, the same day: "Tirsdag 19:00 till 20:30
  // og herefter cardio/styrke og kamp kl 20.30 til 21:00"
  const after =
    /^(\D*)(\d.*?\d)\s+og\s+(?:herefter|derefter|bagefter)\s+(\S)(.*\d[:.]\d{2}.*)$/i.exec(
      line,
    );
  if (after) {
    const [, day, first, initial, second] = after;
    return [day + first, day + initial.toUpperCase() + second];
  }
  const parts = line.split(scheduleSeparatorRE);
  if (!parts.every((part) => timeRangeRE.test(part))) return [line];
  const name = parts[0].slice(0, parts[0].search(danishWeekDayRE));
  return [parts[0], ...parts.slice(1).map((part) => name + part)];
};

const instructorsHeadingRE = /^(?:instruktør(?:er)?|trænere?|undervisere?)$/i;
const weekdayCellRE = new RegExp(`^${danishWeekDayRE.source}$`, "i");
const isAll = (
  item: TextTree | undefined,
  re: RegExp,
): item is [string, ...string[]] =>
  Array.isArray(item) && item.every((s) => typeof s === "string" && re.test(s));

// A node's items, one schedule a line
// A weekday ending a group of blocks names nothing in it, but heads the
// blocks after: [["Mandag", [["Karate Fitness", …], "Tirsdag"]], [["ABERNE",
// …], …]]. Not in a column of them: ["Tirsdag", "Torsdag"]
function hoistWeekdays(node: TextTree[]): TextTree[] {
  return node.flatMap((item) => {
    if (!Array.isArray(item)) return [item];
    const children = hoistWeekdays(item);
    const last = children.at(-1);
    return typeof last === "string" &&
      weekdayCellRE.test(last) &&
      Array.isArray(children.at(-2))
      ? [children.slice(0, -1) as TextTree, last]
      : [children as TextTree];
  });
}

// Labels a card's rows start with, but not names: "Træning", "Hold"
const rowLabelRE =
  /^(?:tid|tider|tidspunkt|grad|grader|niveau|alder|instruktør(?:er)?|undervisere?|trænere?|sted|dage?)$/i;

function normalize(node: TextTree[]): TextTree[] {
  const items: TextTree[] = [];
  // A table's header: ["Tid", "Hold", "Dojo", "Instruktør"]
  let header: string[] = [];
  for (let i = 0; i < node.length; i++) {
    let item = node[i];
    const [next, previous] = [node[i + 1], items.at(-1)];
    // A card's row: a label and what it says, ["Tid", "17:00 - 17:30"],
    // ["Instruktør", "Klaus Sørensen", "Pia Koustrup"]
    if (
      Array.isArray(item) &&
      item.length > 1 &&
      item.every((cell) => typeof cell === "string") &&
      rowLabelRE.test(String(item[0])) &&
      // …not a table's header: ["Tid", "Hold", "Dojo", "Instruktør"]
      !item
        .slice(1)
        .some((cell) =>
          /^(?:tid|hold|dojo|sal|sted|grad|niveau|alder|instruktør(?:er)?|trænere?)$/i.test(
            String(cell),
          ),
        )
    ) {
      item = `${item[0]}: ${item.slice(1).join(", ")}`;
    }
    if (Array.isArray(item)) {
      if (item.some((cell) => instructorsHeadingRE.test(String(cell)))) {
        header = item.map(String);
      } else if (header.length && item.length > 2) {
        // Its rows: the room isn't the class, and the instructors are
        // labelled, also in the last column when a cell before is blank
        const instructorsAt = header.findIndex((cell) =>
          instructorsHeadingRE.test(cell),
        );
        const roomAt = header.findIndex((cell) =>
          /^(?:dojo|sal|sted|lokale)$/i.test(cell),
        );
        const aligned = item.length === header.length;
        const at = aligned
          ? instructorsAt
          : instructorsAt === header.length - 1
            ? item.length - 1
            : -1;
        item = item
          .map((cell, j) =>
            j === at && typeof cell === "string" ? `Instruktør: ${cell}` : cell,
          )
          .filter((_, j) => !aligned || j !== roomAt) as TextTree;
      }
    }
    if (typeof item === "string") {
      // An age under its label: "Alder:" > "7-10 år"
      if (
        /^alder:$/i.test(item) &&
        typeof next === "string" &&
        /\d\s*år/i.test(next)
      ) {
        items.push(`${item} ${node[++i]}`);
      } else {
        items.push(...splitSchedules(item));
      }
    } else if (
      isAll(item, danishWeekDayRE) &&
      isAll(next, timeRangeRE) &&
      item.length === next.length
    ) {
      // Table columns: ["Tirsdag", "Torsdag"], ["17:00-18:30", "18:30-20:00"]
      items.push(...item.map((day, j) => [day, next[j]] as TextTree));
      i++;
    } else if (
      typeof item[0] === "string" &&
      timeRangeRE.test(item[0]) &&
      !item.some((s) => typeof s === "string" && danishWeekDayRE.test(s)) &&
      Array.isArray(previous) &&
      typeof previous[0] === "string" &&
      weekdayCellRE.test(previous[0])
    ) {
      // A table row leaving its weekday blank has the one above's:
      // ["Onsdag", "16:15-16:45", …], ["17:00-18:00", "børnehold (fra 7 år)"]
      items.push([previous[0], ...item] as TextTree);
    } else {
      items.push(item);
    }
  }
  return items;
}

interface Context {
  weekdays?: Weekday[];
  timeRange?: TimeRange;
  className?: string;
  ageRange?: Range;
  // The weekdays in effect when className was set, to tell whether a
  // weekday came between a heading and a nested name
  classNameWeekdays?: Weekday[];
  // Whether classes have used className already
  classNameUsed?: boolean;
  instructors?: string[];
  // Inside a card of labelled rows: ["Tid", "17:30 - 18:45"], ["Karate
  // Tweens II", "Børn (11 – 15 år.)"], ["Instruktør", "Cliff Bak"]
  card?: boolean;
  // The name of the block before, for times with none of their own
  blockName?: string;
}

// Details a node gives for the classes beside it, not just inside it,
// like a team named in a block of its own: [["Børneholdet", […]],
// ["Tirsdag 17:45 till 19:00"]]
type Beside = Pick<Context, "ageRange" | "instructors" | "className"> & {
  // A name the node left unused, for times right after it: [["brun-sort",
  // "(fra 8/10 år)"], "mandag+onsdag 19:30-21:00"]
  unusedName?: string;
};

// A line that only names a class, with no time or weekday of its own
const isPlainName = (item: TextTree | undefined, now: Date) => {
  if (typeof item !== "string") return false;
  const next = readLine(item, now);
  return !!next.name && !next.timeRange && !next.weekdays;
};

const keyName = (name: string) => name.toLowerCase().replace(/\s+/g, "");

const length = (parsed: ParsedClass) =>
  parsed.nextEnd.getTime() - parsed.nextStart.getTime();

const union = (ranges: Range[]) => ({
  min: ranges.some((r) => r.min === null)
    ? null
    : Math.min(...ranges.map((r) => r.min!)),
  max: ranges.some((r) => r.max === null)
    ? null
    : Math.max(...ranges.map((r) => r.max!)),
});

const classType = (className: string) =>
  /kata/i.test(className)
    ? "kata"
    : /kamp|kumite|fight class/i.test(className)
      ? "kamp"
      : null;

export function parseClassesSchedulesTree(
  tree: TextTree[],
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const classes: ParsedClass[] = [];
  // A key describing teams the schedule names: "Børn 4 - 11-15år",
  // "Voksen/unge 1 - Nye-5kyu"
  const teamKey = new Map<string, { name: string; description: string }>();
  // Teams that train with another for now
  const sharing: { team: string; partner: string; weekdays?: Weekday[] }[] = [];

  // Context flows from a node down into its nested arrays; within a node,
  // lines are read in order, and a class is added as soon as a line
  // completes weekdays + timeRange + className.
  function visit(node: TextTree[], inherited: Context): Beside {
    const data: Context = { ...inherited };
    // Classes added by the previous line, for instructors listed right after
    let justAdded: ParsedClass[] = [];
    // Whether this node has named a class itself, or only inherited one
    let namedHere = false;
    // A team named on its own line, which times naming their level qualify:
    // "Mini karate 5 – 7 år" > "Kl. 16.00 – 16.45. Begynder (Dojo 2)"
    // Also a team introducing its times: "Børnehold (lille sal i
    // stueetagen):" > "Mandag: 17:30 – 19:00 Fællestræning begge hold"
    let team: { name: string; introduces?: boolean } | undefined;
    // A name set in this node that no class has used yet
    let nameUnused = false;
    // Classes a card's name made with the card's time, which the lines after
    // it describe: ["Karate Tweens II", "Børn (11 – 15 år.)"]
    let described: ParsedClass[] = [];
    // The unused name of the block just before, for blockNamed
    let blockName: string | undefined;
    // The last name this node gave, as it gave it, not as qualified
    let ownName: string | undefined;
    // "Alder: …" and instructor lines in this node also apply beside it
    const beside: Beside = {};

    const items = normalize(node);
    // A card's time is labelled: "Tid: 17:30 - 18:45"
    const card = items.some(
      (item) => typeof item === "string" && /^tid(?:spunkt)?:\s/i.test(item),
    );
    for (const [index, entry] of items.entries()) {
      const previous = justAdded;
      justAdded = [];

      if (Array.isArray(entry)) {
        const classCount = classes.length;
        // A block's unused name is the next block's too: [["Minikarate",
        // ["Børn 6-8 år"]], [["Tirsdag", "Kl. 17:30 - 18:30"], …]]
        // …when that block starts with its times, maybe after notes:
        // [["Gratis ekstra træning for medlemmer", "Fredag Kl. 16:30 - 17:30"]]
        const hasTimes = (block: TextTree): boolean =>
          typeof block === "string"
            ? timeRangeRE.test(block) || danishWeekDayRE.test(block)
            : block.some(hasTimes);
        const opensWithTimes = (block: TextTree): boolean =>
          typeof block === "string"
            ? hasTimes(block)
            : block.length > 0 &&
              (typeof block[0] !== "string"
                ? hasTimes(block[0])
                : // A group of lines, its times after any notes
                  block.every((item) => typeof item === "string")
                  ? hasTimes(block)
                  : opensWithTimes(block[0]));
        // …and on into that block's first, where its times are: [["Tirsdag",
        // "Kl. 17:30 - 18:30"], …]
        const fromBlock = opensWithTimes(entry)
          ? (blockName ?? (index === 0 ? data.blockName : undefined))
          : undefined;
        blockName = undefined;
        const childBeside = visit(entry, {
          ...data,
          blockName: fromBlock,
          // A name its own times have used doesn't qualify names after it:
          // "Voksne øvede" > ["Mandag 17:30-18:30"], ["Fællestræning", …]
          classNameUsed: namedHere ? !nameUnused : data.classNameUsed,
          card,
        });
        // Details given beside the times rather than above them:
        // [["Alder: 6-15 år", "Underviser: Senpai Jesper"], ["MANDAG", "…"]]
        if (classes.length === classCount) {
          // Instructors right after a class are its own: ["18.30 - 19.45 |
          // Voksen, 1.-2. dan", ["Dojo 2", "Instruktører: Sensei Casper"]],
          // not a row of times of its own
          const { instructors, ...rest } = childBeside;
          if (
            instructors &&
            previous.length &&
            !timeRangeRE.test(JSON.stringify(entry))
          ) {
            for (const parsed of previous) parsed.instructors = instructors;
            Object.assign(data, rest);
          } else {
            Object.assign(data, childBeside);
          }
          if (childBeside.className) data.classNameUsed = true;
          blockName = childBeside.unusedName;
        }
        // Times nested under a name use it: "Mini (5-7 år)" > ["Onsdag …"]
        else nameUnused = false;
        // …and instructors right after are theirs: ["17.00 - 18.00",
        // ["Karate kids (6-7 år)"], "Instruktør: Kassander/Mellisa"]
        justAdded = classes.slice(classCount);
        continue;
      }

      const line = readLine(entry, now);
      // A block's unused name names the times right after it, unnamed
      const blockNamed =
        line.timeRange && !line.name && !line.level ? blockName : undefined;
      blockName = undefined;
      if (line.team) teamKey.set(keyName(line.team.name), line.team);

      // A card's labelled grades are its class's, and its instructors are
      // still to come: ["Grad", "2. dan - 5. dan"], ["Instruktør", …]
      if (line.grades && previous.length) {
        const { rankRange } = getAgeAndRankFromClassName(line.grades, options);
        if (isBounded(rankRange)) {
          for (const parsed of previous) parsed.rankRange = rankRange;
        }
        justAdded = previous;
        continue;
      }
      // …as is a room on its own: "Dojo 2" > "Instruktører: Sensei Casper"
      if (previous.length && /^(?:dojo|sal|lokale)\b:?[\s\d+]*$/i.test(entry)) {
        justAdded = previous;
        continue;
      }

      if (line.onlyInstructors) {
        // After a class it's that class's; before one, it's for what follows
        if (previous.length) {
          for (const parsed of previous) {
            parsed.instructors = line.onlyInstructors;
          }
        } else {
          data.instructors = beside.instructors = line.onlyInstructors;
        }
        continue;
      }
      if (line.ignored) continue;
      // A level in brackets with its team named above: "Voksen træner" >
      // "Onsdag kl. 17.30-19.00 (begynder + øvet)", or with nothing else
      // naming the class: "Træningstider" > "Mandag 18.30- 20.00 (Voksen
      // farvet bælter)"
      const lineName =
        line.name ??
        (line.level && (team || (!data.className && !options.unnamed))
          ? capitalise(line.level)
          : undefined);

      // A team training with another for now: "Børn (8-17 år) øvede Pt.
      // fællestræning med voksne øvede", or under "Voksne begyndere":
      // "Onsdag pt. fællestræning med voksne øvede"
      const sharer = lineName ?? data.className;
      if (line.trainsWith && sharer) {
        sharing.push({
          team: sharer,
          partner: line.trainsWith,
          weekdays: line.weekdays,
        });
      }

      if (line.weekdays) data.weekdays = line.weekdays;
      if (line.timeRange) data.timeRange = line.timeRange;
      if (line.heading) {
        // A new section starts: nothing named above it applies
        data.className = undefined;
        nameUnused = false;
        continue;
      }

      // A name line right after an unused name is a subtitle, venue or the
      // like: ["Nybegynder", "Idrætslokale 1", "Mandag kl. 18-19.30"], unless
      // it introduces what follows: "Holdplan – Børn og Junior" >
      // "Karate 6–9 år:" > "Mandag & onsdag kl. 16:30–17:30"
      // …or names a team of its own: "Børn (8-17 år) øvede" > "Voksne
      // begyndere"
      const isSubtitle =
        (nameUnused || described.length > 0) &&
        !line.timeRange &&
        !line.introduces &&
        (described.length > 0 ||
          !/^(?:voksne?|børn|junior|senior|unge)\b/i.test(lineName ?? ""));
      // A description gives its class the ages its name doesn't
      if (isSubtitle && lineName) {
        const { ageRange } = getAgeAndRankFromClassName(lineName, options);
        for (const parsed of described) {
          if (!isBounded(parsed.ageRange) && isBounded(ageRange)) {
            parsed.ageRange = ageRange;
          }
        }
      }
      const named = !!lineName && !options.className && !isSubtitle;
      // The team a level names: "Kl. 16.00 – 16.45. Begynder (Dojo 2)"
      // …or in brackets: "Voksen træner" > "Mandag kl. 17.00-18.30 (øvet)"
      const teamOf =
        line.timeRange &&
        !line.levelOf &&
        (team?.introduces || line.levelAfterTime || line.level)
          ? team
          : undefined;
      if (named) {
        // Nested names qualify the heading above them: "Kidzz" > "3-5 år",
        // unless a weekday came in between: "Træningstider" > "Tirsdag" > "Børn"
        const qualified =
          inherited.className &&
          !inherited.classNameUsed &&
          inherited.classNameWeekdays === data.weekdays
            ? inherited.className
            : undefined;
        // …unless the heading already says it: "Voksenhold" > "Voksen træner"
        const above = teamOf?.name ?? qualified;
        data.className =
          above && !keyName(above).startsWith(keyName(lineName!))
            ? `${above}, ${lineName}`
            : (above ?? lineName);
        if (!line.timeRange) {
          team = {
            name: data.className!,
            introduces: line.introduces && !line.weekdays,
          };
        }
        // The team named before a level has the levels after it: "Juniorer
        // træner Onsdag kl. 17.30-19.00 (begynder)" > "Mandag kl.
        // 17.00-19.00 (øvet)"
        if (line.levelOf) team = { name: line.levelOf };
        ownName = lineName;
        data.classNameWeekdays = data.weekdays;
        namedHere = true;
        nameUnused = true;
      } else if (line.age) {
        // A standalone age line ("Alder: Fra 13 år") applies to its class
        data.ageRange = line.age;
        if (line.labeledAge) beside.ageRange = line.age;
      }

      // A time before its name: ["18:00 – 19:00:", "Mon hold"]
      const nameFollows =
        !!line.timeRange && !named && isPlainName(items[index + 1], now);
      if (nameFollows && !namedHere && !options.className) continue;
      const { weekdays: days, timeRange: range } = data;
      const className =
        options.className ??
        blockNamed ??
        data.className ??
        (line.timeRange && !lineName ? data.blockName : undefined) ??
        (line.timeRange && !nameFollows ? options.unnamed : undefined);
      if ((!line.timeRange && !named) || !days || !range || !className) {
        continue;
      }

      const { ageRange, rankRange } = getAgeAndRankFromClassName(
        className,
        options,
      );
      const instructors = line.instructors ?? data.instructors;
      justAdded = days.map((weekday) => ({
        className,
        weekday: weekday.toString() as WeekdayStr,
        ...getNextStartAndEnd(range, weekday, now),
        ageRange: isBounded(ageRange) ? ageRange : (data.ageRange ?? ageRange),
        type: classType(className),
        rankRange,
        ...(instructors && { instructors }),
      }));
      classes.push(...justAdded);
      described = inherited.card && !line.timeRange && named ? justAdded : [];

      if (line.timeRange) data.timeRange = undefined;
      // The team stays for its next times
      if (named) data.className = teamOf?.name ?? inherited.className;
      nameUnused = false;
    }

    if (nameUnused && /hold(?:et)?$/i.test(data.className ?? "")) {
      beside.className = data.className;
    }
    // …a team's name, not a sentence: "Barnet kan starte i det kalenderår,
    // det bliver 6 år gammelt"
    if (nameUnused && ownName && ownName.split(/\s+/).length <= 5) {
      beside.unusedName = ownName;
    }
    return beside;
  }

  visit(hoistWeekdays(tree), {});

  // Classes given only a start time last as long as most others on the page
  const durations = classes.map(length).filter(Boolean);
  const count = (duration: number) =>
    durations.filter((d) => d === duration).length;
  const usual = durations.reduce(
    (best, duration) => (count(duration) > count(best) ? duration : best),
    60 * 60 * 1000,
  );
  for (const parsed of classes) {
    if (!length(parsed)) {
      parsed.nextEnd = new Date(parsed.nextStart.getTime() + usual);
    }
  }

  for (const parsed of classes) {
    // "Børn 5+6" is Børn 5 and Børn 6 together
    const combined = /^(.*?)(\d+)\s*\+\s*(\d+)$/.exec(parsed.className);
    const keys = (
      teamKey.has(keyName(parsed.className)) || !combined
        ? [parsed.className]
        : [combined[1] + combined[2], combined[1] + combined[3]]
    ).map((name) => teamKey.get(keyName(name)));
    if (!keys.every((key) => key !== undefined)) continue;

    // The team's number isn't a grade: "Voksen/unge 1 - Nye-5kyu"
    const described = keys.map((key) =>
      getAgeAndRankFromClassName(
        `${key!.name.replace(/\d+/g, "")} ${key!.description}`,
        options,
      ),
    );
    parsed.rankRange = union(described.map((d) => d.rankRange));
    const ages = described.map((d) => d.ageRange);
    if (ages.every(isBounded)) {
      parsed.ageRange = union(ages);
    }
  }

  // Teams training with another for now get its times, on the days given
  for (const { team, partner, weekdays } of sharing) {
    const days = weekdays?.map(String);
    const onDay = (parsed: ParsedClass) =>
      (!days || days.includes(parsed.weekday)) &&
      keyName(parsed.className) !== keyName(team);
    // "voksne øvede" is "Voksne øvede"; "begyndere" is any begyndere team
    const partners = classes.filter(
      (parsed) =>
        onDay(parsed) && keyName(parsed.className).includes(keyName(partner)),
    );
    const { ageRange, rankRange } = getAgeAndRankFromClassName(team, options);
    for (const parsed of partners) {
      const shared: ParsedClass = {
        ...parsed,
        className: team,
        ageRange,
        rankRange,
        type: classType(team),
      };
      // The partner's instructors may not be this team's
      delete shared.instructors;
      classes.push(shared);
    }
  }

  // The same schedule shown twice, as in a footer repeated for mobile
  const keys = classes.map((parsed) => JSON.stringify(parsed));
  return classes
    .filter((_, i) => keys.indexOf(keys[i]) === i)
    .map(withAgeGroups(options));
}
export const renderClasses = (
  node: Parameters<typeof renderTextTree>[0],
  now: Date,
  options?: ParseClassesOptions,
) => parseClassesSchedulesTree(renderTextTree(node), now, options);

export type AgeGroups = Partial<
  Record<
    "mini" | "kids" | "børn" | "junior" | "ungdom" | "voksne" | "master",
    Range
  >
>;
const ageGroupREs: Record<keyof AgeGroups, RegExp> = {
  mini: /\bmini/i,
  // A club's "Kids" team, named apart from its children: "TOKON Kids"
  kids: /\bkids\b/i,
  // "Minibørn" are the minis. …and Klubmodul's team codes: "Fri træning VOK"
  børn: /(?<!mini[- ]?)børn|\bbør\b|\bbarn\b/i,
  junior: /junior/i,
  ungdom: /\bung(?:e|dom)\b|ungdoms/i,
  voksne: /voks(?:e)?n|\bvok\b|senior/i,
  master: /master|veteran/i,
};
// The ages a class's name and page leave out, from the club's groups it
// names: "Voksentræning" is the club's adults, "Børn og voksne" its children
// and adults together, "Børn 11+ år" a child still. A class naming a group
// the club's ages leave out, or families, stays as it is
export function ageFromAgeGroups(
  className: string,
  ageRange: Range,
  ageGroups: AgeGroups,
): Range {
  // Who a class is shared with isn't who it's for: "Kata træning fælles med
  // voksenholdet" is the children's too
  const name = className.replace(/\s*\bfælles(?:træning)? med\b.*$/i, "");
  if (/famili|forældre/i.test(name)) return ageRange;
  const ranges = (Object.keys(ageGroupREs) as (keyof AgeGroups)[])
    .filter((group) => ageGroupREs[group].test(name))
    .map((group) => ageGroups[group]);
  if (
    !ranges.length ||
    !ranges.every((range): range is Range => range !== undefined)
  ) {
    return ageRange;
  }
  const group = union(ranges);
  // The group's bound where the class's own ages don't give one, and it fits
  // them: "Børn 15+ år" isn't capped at a børn group of 7-14
  const fits = (min: number | null, max: number | null) =>
    min === null || max === null || min <= max;
  return {
    min: ageRange.min ?? (fits(group.min, ageRange.max) ? group.min : null),
    max: ageRange.max ?? (fits(ageRange.min, group.max) ? group.max : null),
  };
}
// …for each of a parse's classes
const withAgeGroups =
  ({ ages }: ParseClassesOptions) =>
  (parsed: ParsedClass): ParsedClass =>
    ages
      ? {
          ...parsed,
          ageRange: ageFromAgeGroups(parsed.className, parsed.ageRange, ages),
        }
      : parsed;

// Fitplan, a WordPress timetable: each class an item with its title, hours
// and coach, and a pop-up giving its weekday: "tirsdag"
export function parseFitplan(
  page: string | CheerioAPI,
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const $ = typeof page === "string" ? cheerio.load(page) : page;
  return $(".fitplan-planning-item")
    .toArray()
    .map((item): ParsedClass | null => {
      const text = (selector: string) =>
        $(item).find(selector).first().text().replace(/\s+/g, " ").trim();
      const className = text(".fitplan-planning-item-title");
      const weekday =
        rruleWeekdaysByFullDanishName[
          text(".fitplan-planning-modal-hour span").toLowerCase()
        ];
      const timeRange = safeParseTimeRange(
        `${text(".fitplan-planning-item-hour-start")}-${text(".fitplan-planning-item-hour-finish")}`,
        now,
      );
      if (!className || !weekday || !timeRange) return null;
      const { ageRange, rankRange } = getAgeAndRankFromClassName(
        className,
        options,
      );
      // "Kristian og Emilie", "Annie & Kristian"
      const instructors = splitInstructors(
        text(".fitplan-planning-item-coach-name").replace(/\s*&\s*/g, " og "),
      );
      return {
        className,
        weekday: weekday.toString() as WeekdayStr,
        ...getNextStartAndEnd(timeRange, weekday, now),
        ageRange,
        type: classType(className),
        rankRange,
        ...(instructors.length && { instructors }),
      };
    })
    .filter((parsed) => parsed !== null)
    .map(withAgeGroups(options));
}

// Klubmodul's team plan (/cms/teamoverviewplan.aspx): a column per weekday
// (id="monday" …) of team cards, each with a name, a time, an age range and
// a description
export function parseKlubmodulTeamPlan(
  page: string | CheerioAPI,
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const $ = typeof page === "string" ? cheerio.load(page) : page;
  const classes = $(".weekday[id]")
    .toArray()
    .flatMap((day) => {
      const weekday = rruleWeekdaysByFullDanishName[$(day).attr("id")!];
      if (!weekday) return [];
      return $(day)
        .find(".team-item-wrapper")
        .toArray()
        .flatMap((card): ParsedClass | [] => {
          const text = (selector: string) =>
            $(card).find(selector).first().text().replace(/\s+/g, " ").trim();
          // "Tiger | TIG": the team code isn't part of the name
          const team = text(".team-header > span.bold");
          const time = timeRangeRE.exec(text(".team-time"));
          const timeRange = time && safeParseTimeRange(time[0], now);
          // Memberships and prices set up as teams aren't classes:
          // "Studierabat", "Passive Børn"
          if (
            !team ||
            !timeRange ||
            timeRange.end <= timeRange.start ||
            /rabat|kontingent|medlemskab|^passiv/i.test(team)
          ) {
            return [];
          }

          const description = text(".team-text");
          // A description that spells out the team's name is its name:
          // "Børn" > "Børn, 9. ho - 8.kyu"
          const className =
            description.length > team.length &&
            description.length <= 60 &&
            description.toLowerCase().startsWith(team.toLowerCase()) &&
            // …not a sentence about it: "SIHRU holdet er for 40+...."
            !/\ber\b|\.{3}|…/i.test(description) &&
            !isProse(description)
              ? description
              : team;
          const named = getAgeAndRankFromClassName(className, options);
          // Listed even when the club hides them, once each: "Per Hansen / Lars
          // Nielsen"
          const instructors = [
            ...new Set(splitInstructors(text(".team-instruk"))),
          ];
          const ageFrom = Number($(card).attr("agefrom"));
          const ageTo = Number($(card).attr("ageto"));
          // The description can give them before the card does: "Børn 8-13
          // årTræning mandag og onsdag …" on a card for 7 - 60 år
          const leadingAge = /^\p{L}+\s+\d+\s*-\s*\d+\s*år/u.exec(description);
          const cardAge = getAgeAndRankFromClassName(
            leadingAge ? leadingAge[0] : `${ageFrom} - ${ageTo} år`,
          ).ageRange;
          // The description can give the grades: "RIKAI +13 år 3-2-1kyu",
          // unless the name does
          const nameHasGrades =
            named.rankRange.min !== -10.5 || named.rankRange.max !== null;
          // (as words: not the "dan" of "Sådan")
          const descriptionGrades =
            !nameHasGrades &&
            /(?:\d|(?<!\p{L}))(?:kyu|mon|dan)(?!\p{L})|(?<!\p{L})nye(?!\p{L})|øvede/iu.test(
              description,
            )
              ? getAgeAndRankFromClassName(description, options).rankRange
              : null;

          return {
            className,
            weekday: weekday.toString() as WeekdayStr,
            ...getNextStartAndEnd(timeRange, weekday, now),
            ageRange: isBounded(named.ageRange) ? named.ageRange : cardAge,
            type: classType(className),
            rankRange: descriptionGrades ?? named.rankRange,
            ...(instructors.length && { instructors }),
          };
        });
    });

  // One and the same instructor on every class is a club that hasn't set
  // its instructors up, not who teaches
  const [first] = classes;
  if (
    classes.length > 1 &&
    classes.every(
      (c) =>
        c.instructors?.length === 1 &&
        c.instructors[0] === first.instructors?.[0],
    )
  ) {
    for (const c of classes) delete c.instructors;
  }
  return classes.map(withAgeGroups(options));
}

// A training session in a club's calendar, for the teams it names
interface Session {
  className: string;
  teams: string[];
  start: Date;
  end: Date;
  instructors?: string[];
}

// Weekly classes from a club's calendar: a class's sessions recurring on a
// weekday at the same times make a class. A session that doesn't recur is a
// one-off, not a class
function parseRecurringSessions(
  sessions: Session[],
  now: Date,
  options: ParseClassesOptions,
): ParsedClass[] {
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Copenhagen",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
  const recurring = new Map<
    string,
    {
      className: string;
      teams: string[];
      weekday: Weekday;
      start: Date;
      end: Date;
      instructors?: string[];
      count: number;
    }
  >();
  for (const { className, teams, start, end, instructors } of sessions) {
    if (start < now) continue;
    const [day, startTime] = local.format(start).split(" ");
    // "Kobudo ALLE" and "Kobudo Alle" are one class
    const key = [
      className.toLowerCase(),
      day,
      startTime,
      local.format(end),
    ].join("|");
    const known = recurring.get(key);
    if (known) {
      known.count++;
      // The next session's instructors, who may stand in for once
      if (start < known.start)
        Object.assign(known, { start, end, instructors });
    } else {
      recurring.set(key, {
        className,
        teams,
        weekday: rruleWeekdaysByFullDanishName[day.toLowerCase()],
        start,
        end,
        instructors,
        count: 1,
      });
    }
  }
  return [...recurring.values()]
    .filter((session) => session.count > 1 && session.weekday)
    .map(({ className, teams, weekday, start, end, instructors }) => {
      // Each team's ages and grades, its ages by the club's groups too:
      // "Basis børn" is the club's children
      const byTeam = teams.map((team) => {
        const named = getAgeAndRankFromClassName(team, options);
        return options.ages
          ? {
              ...named,
              ageRange: ageFromAgeGroups(team, named.ageRange, options.ages),
            }
          : named;
      });
      // Each team's ages: "9-15 år" with "15+ år" is 9 and up
      const ageRange = union(byTeam.map((team) => team.ageRange));
      // Open to all its teams' grades, or if that's every grade, to what the
      // session is: "Øvede" for "GKK Voksenhold 15+ år"
      const teamGrades = union(byTeam.map((team) => team.rankRange));
      const rankRange =
        teamGrades.min === -10.5 && teamGrades.max === null
          ? getAgeAndRankFromClassName(className, options).rankRange
          : teamGrades;
      return {
        className,
        weekday: weekday.toString() as WeekdayStr,
        nextStart: start,
        nextEnd: end,
        ageRange,
        type: classType(className),
        rankRange,
        ...(instructors?.length && { instructors }),
      };
    });
}

// Weekly classes from Holdsport's activities (/activities?club_id=…): each
// training session is an activity naming its teams
export function parseHoldsportActivities(
  activities: {
    start: string | Date;
    end: string | Date | null;
    title: string;
    event_type: number;
  }[],
  now: Date,
  {
    // Holdsport's training type is 2, but clubs can define their own
    trainingTypes = [2],
    ...options
  }: ParseClassesOptions & { trainingTypes?: number[] } = {},
): ParsedClass[] {
  const sessions = activities
    // Training, not events
    .filter(
      (activity) => trainingTypes.includes(activity.event_type) && activity.end,
    )
    .map((activity): Session => {
      const $ = cheerio.load(activity.title);
      const text = (selector: string) =>
        $(selector).first().text().replace(/\s+/g, " ").trim();
      // A session can be for several teams, in any order: "GKK Børnehold
      // 9-15 år, GKK Voksenhold 15+ år"
      const teams = text(".team_names")
        .split(/\s*,\s*/)
        .filter(Boolean)
        .sort();
      // What the session is, besides training: "Øvede - Træning"
      const label = text(".inner_event_wrapper > div")
        .replace(text(".event_time"), "")
        .trim()
        // A reminder after it: "Fri træning - tilmelding pårkævet!"
        .replace(/\s+-\s+[^-]*!$/, "")
        // …but not from a name: "Fri træning", "Kobudo - Selvforsvar -
        // kamptræning"
        .replace(/(?:^|\s*-\s*)træning\s*$/i, "")
        .trim();
      return {
        // Named by what the session is, or else by its teams
        className: label || teams.join(" + "),
        teams,
        start: new Date(activity.start),
        end: new Date(activity.end!),
      };
    })
    .filter((session) => session.teams.length);
  return parseRecurringSessions(sessions, now, options);
}

// The names under a tooltip's instructor and coach labels, one a line:
// "Instruktør:" > "Mathias", "Hjælpetræner:" > "Nicklas", but not a team
// without any: "Ukendt"
const mentoclubInstructors = (tip: string) => {
  const $ = cheerio.load(tip);
  return $(".font-weight-600")
    .toArray()
    .filter((label) => /instrukt|træner/i.test($(label).text()))
    .map((label) =>
      $(label)
        .nextUntil(".font-weight-600")
        .toArray()
        .map((name) => $(name).text().trim()),
    )
    .flat()
    .flatMap(splitInstructors)
    .filter(
      (name, i, names) => names.indexOf(name) === i && !/^ukendt$/i.test(name),
    );
};

// Weekly classes from mento.club's trainings (/cms/gettrainings): each team's
// sessions, named by the team, in local time: "2026-12-02 17:00:00". Events
// have no team (-1), and cancelled sessions are marked as holidays
// ("fc-vacation"), struck out in the calendar. The tooltip names the
// instructors under labels: "Instruktør:" > "Mathias", "Hjælpetræner:" >
// "Nicklas"
// A time in Danish time, as calendars give it: "2026-12-02 17:00:00",
// "2026-12-01T18:30"
const danishTime = (time: string) => {
  const [y, mo, d, h, mi] = time.split(/\D+/).map(Number);
  return new Date(+new TZDate(y, mo - 1, d, h, mi, "Europe/Copenhagen"));
};

// Weekly classes from a Klubmodul site's calendar (/cms/include/api/
// calendarj.aspx), for clubs that keep their trainings there rather than in
// a team plan: "Børnetræning - Øvede" Thursdays 17-18. Not all-day events or
// days the club is closed
export function parseKlubmodulCalendar(
  events: {
    title: string;
    start: string;
    end: string;
    allDay?: boolean;
    isClosingDay?: boolean;
  }[],
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const sessions = events
    .filter((event) => !event.allDay && !event.isClosingDay)
    .map((event) => ({
      className: event.title.trim(),
      teams: [event.title.trim()],
      start: danishTime(event.start),
      end: danishTime(event.end),
    }));
  return parseRecurringSessions(sessions, now, options);
}

export function parseMentoclubTrainings(
  trainings: {
    title: string;
    start: string;
    end: string;
    teamid: number;
    classNames?: string;
    tip?: string;
  }[],
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const sessions = trainings
    .filter(
      (training) =>
        training.teamid !== -1 &&
        !training.classNames?.split(" ").includes("fc-vacation"),
    )
    .map((training) => ({
      className: training.title.trim(),
      teams: [training.title.trim()],
      start: danishTime(training.start),
      end: danishTime(training.end),
      instructors: mentoclubInstructors(training.tip ?? ""),
    }));
  return parseRecurringSessions(sessions, now, options);
}

// A grade's tier, as a word of its own: "1kyu", "Kyu/Dan", not
// "Dangradueringstræning"
const tierRE = /(?<![a-zæøå])(?:kyu|mon|dan)(?![a-zæøå])/;

// Kids' classes: "Børnehold", "Mini-budo (5 - 7 år)", "Minibudo"
const kidsRE = /børn|\bmini-?budo\b|\bminibudo\b/i;

export function getAgeAndRankFromClassName(
  className: string,
  options: {
    monGrades?: boolean;
    federation?: keyof typeof ranksByFederation;
  } = {},
): { ageRange: Range; rankRange: Range } {
  const named = getAgeAndRankFromGrades(className, options);
  // Belt colours give the grades in the club's belts, unless the name gives
  // them in kyu or dan: "Øvede – sortbælter", but "Begyndere (10. kyu/hvidt
  // bælte)"
  const belts =
    options.federation &&
    !/\b(?:kyu|dan)\b/i.test(className) &&
    getRankRangeFromBeltColors(
      className,
      ranksByFederation[options.federation],
    );
  if (belts) return upToDan({ ...named, rankRange: belts });
  // Dan candidates are the kyu grades preparing for it: those with the last
  // kyu's belt in the club's belts, or else 1. kyu. "Dan kandidater",
  // "Dan-gradueringsforberedelse"
  if (/\bdan[- ]?(?:kandidat|graduerings?forberedelse)/i.test(className)) {
    // The kyu grades, not children's (mon, IOGKF's ho kyu) or "ho dan"
    const kyus = options.federation
      ? ranksByFederation[options.federation].filter(
          (rank) => rank.index >= -10.5 && rank.index <= -1,
        )
      : [];
    const last = kyus.find((rank) => rank.index === -1);
    const candidates = kyus.filter(
      (rank) => rank.colors.join() === last?.colors.join(),
    );
    return {
      ...named,
      rankRange: {
        min: Math.min(-1, ...candidates.map((rank) => rank.index)),
        max: -1,
      },
    };
  }
  return upToDan(named);
}
// Grades up to black belt are open above: "Brun/Sort bælter", "1. kyu - 1.
// dan", "Sortbæltehold"
const upToDan = (grades: { ageRange: Range; rankRange: Range }) =>
  grades.rankRange.max === 0
    ? { ...grades, rankRange: { ...grades.rankRange, max: null } }
    : grades;
function getAgeAndRankFromGrades(
  className: string,
  {
    monGrades = true,
    federation,
  }: { monGrades?: boolean; federation?: keyof typeof ranksByFederation } = {},
): { ageRange: Range; rankRange: Range } {
  // A ho kyu is where the club's belts put it: half a grade below its kyu in
  // Jundokan's, a child's grade like mon in IOGKF's. Without them, half a
  // grade: "9. ho kyu" is -9.5
  const hoKyu = (n: number) =>
    (federation &&
      ranksByFederation[federation].find((rank) => rank.name === `${n}. ho kyu`)
        ?.index) ??
    -n - 0.5;
  let lClassName = className
    .trim()
    .toLowerCase()
    .replace("kyu junior", "mon")
    // "1. kyu. og Dan"
    .replace(/\b(kyu|mon|dan)\./g, "$1")
    // Mon grades: "9.monkyu-1.kyu", "9. mon/kyu", "9. mon-kyu"
    .replace(/mon\s*[/-]?\s*kyu/g, "mon")
    // Beginners carrying on aren't beginners: "videregående begyndere (9.-7.
    // kyu)"
    .replace(/videregående begyndere/g, "videregående")
    // "6-16 year old", "16+ years old"
    .replace(/\b(?:years?|yrs?)(?: old)?\b/g, "år")
    // A team's number isn't an age or a grade: "Hold 10, Begyndere 6–7 år"
    .replace(/\bhold\s*\d+\b/g, "hold")
    // Who a class is shared with isn't who it's for: "Kata træning fælles
    // med børneholdet"
    .replace(/\s*\bfælles med\b.*$/, "");
  // Kids' kyu grades are mon grades: "Børn 5 - 4kyu-2kyu"
  if (
    monGrades &&
    kidsRE.test(lClassName) &&
    !/\bung(?:e|dom)\b/.test(lClassName)
  ) {
    lClassName = lClassName.replace(/kyu/g, "mon");
  }

  // Ages: the numbers right before "år", "7-13år", "3 & 4 årige", "7- ca. 10
  // år", but not the stripes in "Hvid m. snip 1-4 + Nybegyndere 7-13år"
  const ages = [
    ...lClassName.matchAll(
      /\d+(?:(?:\s*(?:[-–,&+]|til|og|ca\.))+\s*\d+)*[\s-]*(?=år)/g,
    ),
  ].flatMap(([run]) => run.match(/\d+/g)!.map(Number));
  // Grades: the numbers before each "kyu", "mon" or "dan", back to the
  // mention before: "8-14 år, 10.-9. mon". They're in the first tier named,
  // "Børn 9. monkyu - 1.kyu" being mon grades, except dan grades: "3. kyu -
  // 4. dan". 1. dan is the first grade above 1. kyu (-1): 0, then 1, 2, …
  const tier = tierRE.exec(lClassName)?.[0];
  const gradeSet = new Set<number>();
  let from = 0;
  for (const { 0: mention, index } of lClassName.matchAll(
    new RegExp(`år|${tierRE.source}`, "g"),
  )) {
    if (mention !== "år") {
      const inTier = mention === "dan" ? "dan" : tier;
      for (const [, n, ho] of lClassName
        .slice(from, index)
        .matchAll(/(\d+)(\.?\s*ho\b)?/g)) {
        gradeSet.add(
          inTier === "mon"
            ? -Number(n) - 10
            : inTier === "dan"
              ? Number(n) - 1
              : ho
                ? hoKyu(Number(n))
                : -Number(n),
        );
      }
    }
    from = index + mention.length;
  }
  const grades = [...gradeSet];

  // Named programmes' ages, unless the name gives them
  const ageRange: Range = lClassName.includes("forældre/børn")
    ? { min: 5, max: 9 }
    : lClassName.includes("mini bushi")
      ? { min: 3, max: 5 }
      : { min: null, max: null };

  // An age and up: "Voksne (14-)", "15 år og opefter", "+13 år", "fra 15
  // år", "over 15 år", "40+", "9 år+"
  const minAge =
    /\b([1-9][0-9]?)\s*-\s*(?:\)|$)/.exec(lClassName)?.[1] ??
    /([1-9][0-9]?) år og op/.exec(lClassName)?.[1] ??
    /(?:\+|minimum|fra|over) ?(?:ca\. ?)?([1-9][0-9]?) ?år/.exec(
      lClassName,
    )?.[1] ??
    /([1-9][0-9]?) ?år ?\+|([1-9][0-9])\+/
      .exec(lClassName)
      ?.slice(1)
      .find(Boolean);
  if (minAge) ageRange.min = Number(minAge);
  const maxAge = /til og med ([1-9][0-9]) år/.exec(lClassName)?.[1];
  if (maxAge) ageRange.max = Number(maxAge);
  if (ages.length > 1) {
    ageRange.min = Math.min(...ages);
    ageRange.max = Math.max(...ages);
  }

  if (lClassName.includes("alle aldre")) {
    Object.assign(ageRange, { min: null, max: null });
  }
  if (!isBounded(ageRange) && /\bkidzz?\b/.test(lClassName)) {
    Object.assign(ageRange, { min: 5, max: 9 });
  } else if (!isBounded(ageRange) && lClassName.includes("karate kids")) {
    Object.assign(ageRange, { min: 6, max: 8 });
  }

  const rankRange: Range = { min: -10.5, max: null };

  // Kids' grades: "Børnehold", but not "Voksne/Børn" (adults and kids
  // together) or "Børn 6 - 1kyu-Dan" (up to junior dan); "Mon hold" without
  // naming one
  if (
    monGrades &&
    ((kidsRE.test(lClassName) &&
      !/\bung(?:e|dom)\b|voks(?:e)?n|dan/.test(lClassName)) ||
      (/\bmon\b/.test(lClassName) && !grades.length))
  ) {
    Object.assign(rankRange, { min: null, max: -11 });
  }
  // Too young for grades: "Mini bushi", "Kidzz", "Karate Kids", "Kids Hold 1",
  // "Minikarate (4-5 år)", "Mini-karate", "Minibørn"
  if (
    /mini bushi|mini[- ]?(?:karate|børn)|\bkidzz?\b|\bkids\b/.test(lClassName)
  ) {
    Object.assign(rankRange, { min: null, max: -21 });
  }
  // Parents with their kids, but not "børn og evt. forældre", or a class for
  // adults too: "Begynderhold for voksne, forældre og børn"
  if (
    /forældre/.test(lClassName) &&
    !/\bevt\.? forældre|voksne/.test(lClassName)
  ) {
    rankRange.max = -21;
  }

  // A kyu grade and up: "4. kyu +", "1 kyu-Dan", "(+ 7 KYU)", "Min. 6. kyu",
  // "over 5 kyu", "2. kyu/sort", "(3.- kyu)"
  const minKyu =
    /(\d+)\.-\s*kyu/.exec(lClassName)?.[1] ??
    /(\d+)\.? ?kyu ?[-+|og op]/.exec(lClassName)?.[1] ??
    /\+\s*(10|[1-9])\.? ?kyu/.exec(lClassName)?.[1] ??
    /(?:minimum|min\.|fra|over).*(10|[1-9])\.? ?kyu/.exec(lClassName)?.[1] ??
    /^(\d+)\. kyu/.exec(lClassName)?.[1];
  if (minKyu) rankRange.min = -Number(minKyu);
  // Up to one: "Begynder – 9. kyu", "Nye-5kyu" (but not "Øvede – 6. kyu og
  // op" or "Øvede – 2. kyu - sortbælter"), "til og med graduerede 4. kyu"
  const maxKyu =
    /[-–] ?(\d+)\.? ?kyu(?! ?(?:og op|\+|[-–]))/.exec(lClassName)?.[1] ??
    /til og med (?:\p{L}+ )?(\d+)\. kyu/u.exec(lClassName)?.[1];
  if (maxKyu) rankRange.max = -Number(maxKyu);
  if (grades.length > 1) {
    rankRange.min = Math.min(...grades);
    rankRange.max = Math.max(...grades);
  }
  // Up through the dan grades: "4.-1. kyu og Dan"
  if (/kyu\s*(?:og|-)\s*dan/.test(lClassName)) rankRange.max = null;
  // One grade: "Træning for 9. kyu"
  const onlyKyu = /\bfor (10|[1-9])\.? ?kyu$/.exec(lClassName)?.[1];
  if (onlyKyu) rankRange.min = rankRange.max = -Number(onlyKyu);

  const monMax = /til.*(10|[1-9])\. mon/i.exec(lClassName)?.[1];
  if (monMax) rankRange.max = -Number(monMax) - 10;
  const monMin =
    /(10|[1-9])\. mon(.+)(og op|\+)/i.exec(lClassName)?.[1] ??
    // "1mon-dan"
    /(10|[1-9])\.? ?mon ?[-+]\s*dan/i.exec(lClassName)?.[1] ??
    // "Børn, over 5 kyu" (kids' kyu grades are mon grades)
    /(?:minimum|min\.|fra|over) (10|[1-9])\.? ?mon/i.exec(lClassName)?.[1] ??
    // "Katahold for børn (+ 7 KYU)"
    /\+\s*(10|[1-9])\.? ?mon/i.exec(lClassName)?.[1];
  if (monMin) rankRange.min = -Number(monMin) - 10;
  // Dan grades only: "Dan-hold", "2. dan og op". Not "1 kyu-Dan", which
  // starts at 1. kyu, or "1.-3. dan", a range above
  if (
    /(?:\d|\b)dan\b/.test(lClassName) &&
    !/kyu|mon/.test(lClassName) &&
    grades.length < 2
  ) {
    rankRange.min = grades[0] ?? 0;
  }

  if (lClassName.includes("voksne") && lClassName.includes("begyndere")) {
    rankRange.min = -10.5;
  }
  if (
    monGrades &&
    kidsRE.test(lClassName) &&
    lClassName.includes("begyndere")
  ) {
    rankRange.min = -20.5;
  }

  if (ageRange.max !== null && ageRange.max < 13) {
    rankRange.min = null;
  }

  // Beginners, which includes white belts: "begyndere", "Nybegynder", "Nye"
  const mentionsBeginners = /begynd|\bnye\b/.test(lClassName);
  // "Nye og let øvede – 8-7 kyu", "Nye børn/ungdom + 10. kyu - 9. ho kyu":
  // new students start in white
  if (mentionsBeginners && rankRange.min !== null && rankRange.min > -10.5) {
    rankRange.min = -10.5;
  }
  // "Brun/sortbælter": brown belts are 3. to 1. kyu, unless brown is the top
  // of a range of colours: "GRØN- BLÅ – BRUN"
  if (
    /\bbrun/.test(lClassName) &&
    !/\b(?:hvid|gul|orange|rød|grøn|blå|lilla)/.test(lClassName) &&
    rankRange.min === -10.5
  ) {
    rankRange.min = -3;
  }
  // "Øvede", "let øvet": not white belts ("Prøvetræning" isn't one)
  if (
    /øve(?:de|t)\b/.test(lClassName) &&
    !mentionsBeginners &&
    (rankRange.min === null || rankRange.min === -10.5)
  ) {
    if (rankRange.max === null) {
      rankRange.min = -10;
    } else if (
      rankRange.max !== null &&
      rankRange.max <= -11 &&
      rankRange.max > -21
    ) {
      // Kids' grades: "Børn - øvede" starts at 10. mon
      rankRange.min = -20;
    }
  }
  // "Kyu-grader": a class for kyu grades excludes white belts, unless
  // beginners are mentioned too ("Nye og Kyu grader"), or it's open to
  // everyone up to a grade ("til og med 7. kyu")
  if (
    /\bkyu\b/.test(lClassName) &&
    !mentionsBeginners &&
    rankRange.min === -10.5 &&
    rankRange.max === null
  ) {
    rankRange.min = -10;
  }
  // Beginners up to a mon grade start as kids: "Begynder til og med 9. mon"
  if (
    rankRange.min === -10.5 &&
    rankRange.max !== null &&
    rankRange.max < -10
  ) {
    rankRange.min = -20.5;
  }
  // "15 - 109 år": booking systems' way of saying no upper limit
  if (ageRange.max !== null && ageRange.max >= 99) ageRange.max = null;
  return { rankRange, ageRange };
}

// Hyphens, en dashes and em dashes: "18-19", "18.00 – 20.00", "18.00—20.00"
export const timeRangeRE =
  /(\d{1,2})([:\.]\d{2})? ?[–—-] ?(\d{1,2})([:\.]\d{2})?/;
// Every time range in a line, not running into another digit: "15 - 109 år"
// isn't 15-10
const timeRangesRE = new RegExp(`${timeRangeRE.source}(?!\\d)`, "g");

export interface TimeRange {
  start: Date;
  end: Date;
}
export const safeParseTimeRange = (text: string, now: Date) => {
  const match = !/år/i.test(text) && timeRangeRE.exec(text);
  if (!match) return null;
  const [startHour, startMinute = "0", endHour, endMinute = "0"] = match
    .slice(1)
    .map((part) => part?.replace(/^[:.]/, ""));
  // Clubs give their times in Danish time, whatever the server's time zone
  const at = (hour: string, minute: string) => {
    const date = new TZDate(now, "Europe/Copenhagen");
    date.setHours(Number(hour), Number(minute), 0, 0);
    return new Date(+date);
  };
  return { start: at(startHour, startMinute), end: at(endHour, endMinute) };
};

// The next time a class starts after now, at its time of day in Danish time,
// also across a change to or from summer time
export function getNextStartAndEnd(
  timeRange: { start: Date; end: Date },
  weekday: Weekday,
  now: Date,
) {
  const start = new TZDate(timeRange.start, "Europe/Copenhagen");
  const next = new TZDate(now, "Europe/Copenhagen");
  next.setHours(start.getHours(), start.getMinutes(), 0, 0);
  // RRule's weekdays start on Monday (0), Date's on Sunday (0)
  while (next.getDay() !== (weekday.weekday + 1) % 7 || next <= now) {
    next.setDate(next.getDate() + 1);
  }
  const duration = timeRange.end.getTime() - timeRange.start.getTime();
  return {
    nextStart: new Date(+next),
    nextEnd: new Date(+next + duration),
  };
}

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

// Danish belt colour names, as drawn in the rank scales
const beltColors: Record<string, string> = {
  hvid: "#fff",
  gul: "#ff0",
  orange: "#f60",
  rød: "#d00",
  grøn: "#217821",
  blå: "#04a",
  lilla: "purple",
  violet: "purple",
  brun: "#784421",
  sort: "#333",
};

// A colour word: "gult", "brune", "sortbælter", "Hvidbæltehold", but not
// "Rødovre"
const beltColorWordRE = new RegExp(
  `^(${Object.keys(beltColors).join("|")})(?:t|e|ne)?(?:bælter?|bæltet)?(?:hold)?$`,
);

/**
 * Grades for a class named by belt colours, using a federation's scale:
 * "Gul" -> 9.-8. kyu, "GRØN- BLÅ – BRUN" -> 7.-1. kyu
 */
export function getRankRangeFromBeltColors(
  className: string,
  ranks: BeltScale,
): { min: number; max: number } | null {
  const words = className.toLowerCase().match(/\p{L}+/gu) ?? [];
  const indices = words
    .map((word) => beltColors[beltColorWordRE.exec(word)?.[1] ?? ""])
    .filter(Boolean)
    .flatMap((color) =>
      ranks.filter((rank) => rank.colors[0] === color).map((r) => r.index),
    );
  // "Farvede bælter": every grade but the white belts, and with them too when
  // beginners come along: "Farvede bælter unge og begynder voksne"
  if (words.some((word) => /^farve(?:de|t)$/.test(word))) {
    const withBeginners = words.some((word) => /^(?:begynd|nye$)/.test(word));
    indices.push(
      ...ranks
        .filter((rank) => withBeginners || rank.colors[0] !== beltColors.hvid)
        .map((rank) => rank.index),
    );
  }
  // Beginners up to a colour start in white: "Nybegyndere-gul"
  if (
    indices.length &&
    words.some((word) => /^(?:ny)?begynd/.test(word)) &&
    !words.some((word) => /^farve(?:de|t)$/.test(word))
  ) {
    indices.push(
      ...ranks
        .filter((rank) => rank.colors[0] === beltColors.hvid)
        .map((rank) => rank.index),
    );
  }
  if (!indices.length) return null;
  // A colour is the kyu grades', not also children's in it: IOGKF's yellow
  // 7. ho kyu, a track of its own like mon
  const kyus = indices.filter((index) => index >= -10.5);
  const grades = kyus.length ? kyus : indices;
  // "Fra gult bælte og opefter", "KATA (grøn+)": and every grade above
  const andUp = /\bog\s+op(?:efter)?\b|\p{L}\+/iu.test(className);
  return {
    min: Math.min(...grades),
    max: andUp
      ? Math.max(...ranks.map((rank) => rank.index))
      : Math.max(...grades),
  };
}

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
