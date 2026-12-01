import type { CheerioAPI } from "cheerio";
import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import Fuse from "fuse.js";
import type { Weekday } from "rrule";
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
// Danish and English, singular and plural ("mandage", "Tuesdays")
export const danishWeekDayRE =
  /\b(mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:e|s)?\b/i;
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

// Renders a node to nested lines, putting text from childdren into nested arrays
// without empty arrays and with arrays that contain a single array or string flattened
// Top-level CSS rules, skipping @media and other at-rule blocks, which only
// apply some of the time
function topLevelCssRules(css: string) {
  const rules: { selectors: string; declarations: string }[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  let start = 0;
  let selectors = "";
  let inAtRule = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "{") {
      if (depth === 0) {
        selectors = text.slice(start, i).trim();
        inAtRule = selectors.startsWith("@");
        start = i + 1;
      }
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) {
        if (!inAtRule) {
          rules.push({ selectors, declarations: text.slice(start, i) });
        }
        start = i + 1;
      }
    } else if (char === ";" && depth === 0) {
      // @import, @charset
      start = i + 1;
    }
  }
  return rules;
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
  for (const style of $("style").toArray()) {
    for (const rule of topLevelCssRules($(style).text())) {
      if (!/display\s*:\s*none/i.test(rule.declarations)) continue;
      for (const selector of rule.selectors.split(",")) {
        try {
          for (const el of $(selector.trim()).toArray()) hidden.add(el);
        } catch {
          // Selectors cheerio can't match, like :hover
        }
      }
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
// Not with merged cells, which can't be lined up
function weekdayGrid(node: AnyNode): TextTree | null {
  if (node.type !== "tag" || node.tagName !== "table") return null;
  const $ = cheerio.load(node);
  if ($("[rowspan], [colspan]").length) return null;
  // A cell's lines, split on <br>
  const cellLines = (cell: AnyNode) =>
    cheerio
      .load(($(cell).html() ?? "").replace(/<br\s*\/?>/gi, "\n"))
      .text()
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  const [header, ...rows] = $("tr")
    .toArray()
    .map((row) => $(row).children("td, th").toArray().map(cellLines));
  const isDay = (cell: string[] | undefined) =>
    cell?.length === 1 && danishWeekDayRE.test(cell[0]);
  const isTime = (line: string) => timeRangeRE.test(line);

  let lines: string[] = [];
  if (
    (header?.length ?? 0) > 2 &&
    header!.slice(1).every(isDay) &&
    rows.every(([time]) => time?.length === 1 && isTime(time[0]))
  ) {
    const days = header!.slice(1).map(([day]) => day);
    lines = rows.flatMap(([[time], ...cells]) =>
      cells.flatMap((cell, i) =>
        cell.length ? [`${days[i]} ${time} ${cell.join(" ")}`] : [],
      ),
    );
  } else if (
    (header?.length ?? 0) > 2 &&
    header!.slice(1).every(isDay) &&
    rows.every(
      ([team, ...cells]) =>
        team?.length &&
        cells.every(
          (cell) =>
            !cell.length || cell.some(isTime) || /^[—–-]$/.test(cell.join("")),
        ),
    )
  ) {
    // Teams down the side, each cell a time and maybe its instructors:
    // "Hold 10, Begyndere 6–7 år" on "Mandag" at "16.30–17.30"
    const days = header!.slice(1).map(([day]) => day);
    return rows.flatMap(([team, ...cells]) =>
      cells.flatMap((cell, i): TextTree[] => {
        const time = cell.find(isTime);
        if (!time) return [];
        const rest = cell.filter((line) => line !== time);
        const line = `${days[i]} ${time} ${team.join(", ")}`;
        return [rest.length ? ([line, ...rest] as TextTree) : line];
      }),
    ) as TextTree;
  } else if (
    (header?.length ?? 0) > 1 &&
    header!.every(isDay) &&
    rows.every((row) => row.every((cell) => !cell.length || cell.some(isTime)))
  ) {
    const days = header!.map(([day]) => day);
    lines = rows.flatMap((row) =>
      row.flatMap((cell, i) => {
        const time = cell.find(isTime);
        if (!time) return [];
        // A cell is a class, not a sentence, even if it starts lowercase
        const name = cell.filter((line) => line !== time).join(", ");
        return [
          `${days[i]} ${time} ${name.charAt(0).toUpperCase()}${name.slice(1)}`,
        ];
      }),
    );
  }
  return lines.length ? (lines as [string, ...string[]]) : null;
}

export function renderTextTree(
  node:
    | CheerioAPI
    | Document
    | string
    | Element
    | AnyNode
    | cheerio.Cheerio<AnyNode>,
): TextTree[] {
  let root:
    | AnyNode
    | Document
    | Element
    | null
    | ReturnType<ReturnType<typeof cheerio.load>>[number] = null;
  let roots: AnyNode[] | null = null;
  if (typeof node === "string") {
    root = cheerio.load(node)("body")[0];
  } else if (typeof node === "object" && "0" in node) {
    root = node[0] as AnyNode;
    roots = Array.from(node as ArrayLike<AnyNode>);
  } else if (typeof node === "object" && "children" in node && "type" in node) {
    root = node;
    // might be a cheerio.load returned callable CheerioAPI instance
  } else if (node instanceof cheerio.load("").constructor) {
    // @ts-expect-error - TypeScript cannot infer the type of node as a callable Cheerio instance
    root = node("body")[0];
  }

  if (!root) {
    throw new Error(
      "node was not a string, cheerio loaded document, or a cheerio node",
    );
  }

  const hidden = getHiddenNodes(root as AnyNode);

  // Inline content is joined into lines (split on <br>); block elements nest.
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

    if (items.length === 0) return null;
    if (items.length === 1) return items[0];
    return items as TextTree;
  }

  let tree: TextTree | null;
  if (roots && roots.length > 1) {
    const trees = roots.map(toTree).filter((t): t is TextTree => t !== null);
    tree =
      trees.length === 0
        ? null
        : trees.length === 1
          ? trees[0]
          : (trees as TextTree);
  } else {
    tree = toTree(root as AnyNode);
  }
  if (tree === null) return [];
  return typeof tree === "string" ? [tree] : tree;
}

interface ParsedClass {
  ageRange: { min: number | null; max: number | null };
  rankRange: { min: number | null; max: number | null };
  nextStart: Date;
  nextEnd: Date;
  weekday: string;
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
}

// Headings that introduce a schedule rather than name a class
const genericHeadings = new Set([
  "træningstider",
  "trænings tider",
  "træningstid",
  "træningsskema",
  "tider",
  "hold",
  "vores hold",
  "holdoversigt",
  "holdplan",
  "skema",
  "priser",
  "sted",
  "tid og sted",
  "hold og tider",
  "hold og kontingent",
  "hold og priser",
  "træning og tider",
  "tider og priser",
  "schedule",
  "timetable",
  "training times",
  "location",
  "åbningstider",
  // Navigation that ends up above everything
  "skip to content",
  "spring til indhold",
  "gå til indhold",
  "videre til indhold",
]);
// Also with a date: "Træningstider gældende fra 2/9-2019"
const isGenericHeading = (text: string) =>
  genericHeadings.has(
    text
      .toLowerCase()
      .replace(/\s+(?:gældende\s+)?(?:fra|pr\.?|per)\s+\d[\d/.\-\s]*$/, ""),
  );

// "Sensei A og Senpai B", "Instruktør: A, B", "Forskellige instruktører"
const parseInstructors = (line: string): string[] | null => {
  const labeled = /^(?:instruktø(?:r|rer)|undervisere?)\s*:\s*(.+)$/i.exec(
    line,
  )?.[1];
  // A title followed by a capitalised name; "Senpai hold" is a class
  const initial =
    /^(?:sensei|senpai|senpei|sempai|shihan|hanshi|kyoshi|renshi)\s+(\S)/i.exec(
      line,
    )?.[1];
  const isTitled = !!initial && initial !== initial.toLowerCase();
  // "Forskellige instruktører", but not a heading like "Vores andre
  // instruktører"
  const isVarious = /^(?:forskellige|skiftende)\s+instruktører$/i.test(line);
  // Names before a shared title: "Henrik Sensei", "Phu & Flemming Senpai"
  const titledAfter =
    /^(\p{Lu}[\p{L}-]*(?:\s*(?:&|,|og)\s*\p{Lu}[\p{L}-]*)*)\s+(sensei|senpai|senpei|sempai|shihan|hanshi|kyoshi|renshi)$/iu.exec(
      line,
    );
  if (titledAfter) {
    return titledAfter[1]
      .split(/\s*(?:&|,|\bog\b)\s*/)
      .map((name) => `${name} ${titledAfter[2]}`);
  }
  if (!labeled && !isTitled && !isVarious) {
    return null;
  }
  return splitInstructors(labeled ?? line);
};
const splitInstructors = (names: string) =>
  names
    // A full stop ends the sentence, unless it's an initial: "Senpai Per A."
    .replace(/(?<!\b\p{L})\.$/u, "")
    .split(/\s*[,/]\s*|\s+(?:og|eller|and|or)\s+/)
    .map((name) => name.trim())
    .filter(Boolean);

// "Alder: 10-13 år", "Tid: Mandag kl. 17-18", "Pris: …": the label itself is
// never a class name. On its own, only a known label is one: "Tid:", but
// "Voksentræning:" introduces a class
const knownLabelRE =
  /^(?:tid|tider|tidspunkt|alder|sted|pris|dag|dage|hvornår|hvor|niveau|instruktør|instruktører|underviser|undervisere|træner|trænere)$/i;
// With a time, only a known label is one: "Nybegyndere: kl. 18.00-19.00
// Onsdag" names the class
const isLabel = (line: string, timed = false) => {
  const label = (/^([a-zæøå][^\s:]*):\s*\S/i.exec(line) ??
    /^([^\s:]+):$/i.exec(line))?.[1];
  return (
    (!!label &&
      !danishWeekDayRE.test(label) &&
      ((!timed && /\S\s*$/.test(line.slice(label.length + 1))) ||
        knownLabelRE.test(label))) ||
    // "Alder fra 6 -10 år", without the colon
    /^alder\b/i.test(line)
  );
};
// Several sentences, or very long: a note, not schedule data
// (a full stop after a number numbers something: "Hold 1. Lille børnehold")
const isProse = (line: string) =>
  line.length > 120 || /(?<!\b\d+)[.!?]\s+[A-ZÆØÅ]/.test(line);
// A single descriptive sentence: "Vi fokuserer særligt på kata."
const isSentence = (line: string) =>
  /[a-zæøå]\.$/i.test(line) &&
  line.includes(" ") &&
  !/\b(?:etc|inkl|osv|mm|ca|evt)\.$/i.test(line);
// Only something in brackets: "(opvarming fra 19:00)"
const isNote = (text: string) => /^\(.*\)$/.test(text);

// What's left of a line once its weekdays and times are removed names a
// class, unless it's one of these
const notNames: ((rest: string, line: string, timed: boolean) => boolean)[] = [
  // Labels: "Alder: 10-13 år", "Pris: …"
  (_, line, timed) => isLabel(line, timed),
  // Descriptive sentences: "Vi fokuserer særligt på kata."
  (_, line) => isSentence(line),
  // Notes: "(opvarming fra 19:00)"
  (rest) => isNote(rest),
  // Venues: "Faxehallen Hallen", "VUC Hallen", "Faxehallerne (Den lille
  // gymnastiksal)"
  (rest) =>
    /hall(?:en|erne)\b|gymnastiksal|skolen\b|salen\b|huset\b/i.test(rest),
  // Training on the days not listed: "Andre dage – fri træning i Dojo"
  (rest) => /^(?:andre|øvrige) dage\b/i.test(rest),
  // What's left of a sentence: "mødes Junior holdet". Names start with a
  // capital or a digit
  (rest, line) => /^[a-zæøå]/.test(rest) && rest !== line,
  // A sentence running on to the next line: "I nogle perioder kan der være
  // træning på"
  // (not inside a note: "Kata træning (kom 15 min før til")
  (_, line) =>
    /\s(?:på|i|ved|hos|til|med)$/i.test(line.replace(/\s*\([^)]*$/, "")),
  // The end of a note from the line before: "selv opvarmning)"
  (rest) => /^[^(]*\)/.test(rest),
  // An address: "4H Gården – Rosagervej 34, DK 4720 Præstø"
  (rest) => /\b\d{4}\s+\p{Lu}\p{Ll}/u.test(rest),
  // Contact details: "john.lindevang@live.dk"
  (rest) => /\S@\S/.test(rest),
];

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
  const item = withRanges.replace(/\s+pt\.\s.*$/i, "");

  // "Børn 1 - 5+6år" (where "1 - 5" isn't a time)
  const keyMatch = /^(\p{L}[^:]*?)\s+[-–]\s+(\S.*)$/u.exec(item);
  const team = keyMatch
    ? { name: keyMatch[1], description: keyMatch[2] }
    : undefined;

  const onlyInstructors = parseInstructors(item);
  if (onlyInstructors) return { team, onlyInstructors };

  // First time range in the line that isn't an age range ("4 – 10 år")
  const rangeMatch = Array.from(item.matchAll(timeRangesRE)).find(
    (m) => !/^\s*(?:år|years?|yrs?)\b/i.test(item.slice(m.index + m[0].length)),
  );
  // Only a start time, beside a weekday: "onsdag kl 19:00 i VUC Hallen". It
  // ends as it starts until the page's usual length is known
  const startOnlyMatch =
    !rangeMatch && danishWeekDayRE.test(item)
      ? /\bkl\.?\s*(\d{1,2}[:.]\d{2})\b/i.exec(item)
      : null;
  const timeMatch = rangeMatch ?? startOnlyMatch ?? undefined;
  const parsedTime = rangeMatch
    ? safeParseTimeRange(rangeMatch[0], now)
    : startOnlyMatch &&
      safeParseTimeRange(`${startOnlyMatch[1]}-${startOnlyMatch[1]}`, now);
  const timeRange =
    parsedTime && (parsedTime.end > parsedTime.start || startOnlyMatch)
      ? parsedTime
      : undefined;

  // Text after the time as its own sentence names the instructors:
  // "kl. 18.30 - 20.00. Senpai Leif / Ulrik"
  const timeEnd = timeMatch ? timeMatch.index + timeMatch[0].length : -1;
  const afterStop = timeRange
    ? /^\.\s+(\S.*)$/.exec(item.slice(timeEnd))?.[1]
    : undefined;
  // …unless it's what the class is: "Kl. 16.45 – 17.45. Begynder 10-8 kyu
  // (Dojo 2)"
  const trailing =
    afterStop &&
    (parseInstructors(afterStop) ||
      !/\d|\(|begynd|øve|\bnye\b|\balle\b|\bkyu\b|\bdan\b/i.test(afterStop))
      ? afterStop
      : undefined;
  let line = trailing ? item.slice(0, timeEnd) : item;

  // An address after the time isn't part of the class: "Tirsdage 17.00 –
  // 18.00, Lindehøjskolen, Borgerdiget 105, 2730 Herlev."
  if (timeRange) {
    line =
      line.slice(0, timeEnd) +
      line.slice(timeEnd).replace(/,.*\b\d{4}\s+\p{Lu}.*$/u, "");
  }
  // A sentence after the time is a note: "Mandag 16:30–17:30 Optagelse
  // foregår onsdage 17.15 - 18.00"
  if (timeRange && !isProse(line)) {
    line =
      line.slice(0, timeEnd) +
      line
        .slice(timeEnd)
        .replace(
          /\s+\p{Lu}\p{Ll}+\s+(?:foregår|er|kan|skal|bliver|holdes)\b.*$/u,
          "",
        );
  }
  // Who the time is for names the class: "Kl 18.00 – kl 19.00 er for alle
  // grader."
  const forWhom =
    timeRange && /^\s*er\s+for\s+(.+?)\.?$/i.exec(line.slice(timeEnd));
  if (forWhom) {
    const [first, ...others] = forWhom[1];
    line = `${line.slice(0, timeEnd)} ${first.toUpperCase()}${others.join("")}`;
  }

  // A venue ("… @Bokselokalet, Nørrebrohallen", or "@Rört" on its own)
  // isn't part of the class
  line = line.replace(/(?:^|\s)@\S.*$/, "").trim();
  // A class that isn't running: "Mandag kl. 17:00 til 18:00 – midlertidigt
  // lukket"
  // …or a note: "(mandage og onsdage fra 16.30 - 18.30)", the phone's
  // opening hours
  if (
    !line ||
    /\bmidlertidigt lukket\b|\baflyst\b/i.test(line) ||
    isNote(line)
  ) {
    return { team, ignored: true };
  }

  // A sentence after a class's time and name is a note about it:
  // "11:00 – 12.00 Karate, Voksen – alle grader Der er et voksenhold …."
  if (timeRange) {
    line =
      line.slice(0, timeEnd) +
      line.slice(timeEnd).replace(/([a-zæøå0-9)])\s+[A-ZÆØÅ][^.]*\.$/, "$1");
  }

  // "Fight class with Senpai Kristoffer"
  const withMatch = /\s+(?:with|med)\s+(.+)$/i.exec(line);
  const withInstructors = withMatch && parseInstructors(withMatch[1]);
  if (withMatch && withInstructors) line = line.slice(0, withMatch.index);

  const instructors = trailing
    ? (parseInstructors(trailing) ?? splitInstructors(trailing))
    : (withInstructors ?? undefined);

  if (isProse(line)) return { team, prose: true };

  const weekdays = getRRuleWeekdaysByFullDanishName(line) ?? undefined;

  // Whatever is left after removing weekdays and times names the class,
  // e.g. "Børn kl. 17–18" -> "Børn"
  // When a weekday comes before the time, that's the schedule, and a
  // weekday after it is part of the name: "Friday 16:15-18:45 – Friday Fight"
  const [beforeTime, afterTime] =
    timeRange && timeMatch
      ? [line.slice(0, timeMatch.index), line.slice(timeEnd)]
      : [line, ""];
  const scheduleFirst = danishWeekDayRE.test(beforeTime);
  let rest = (
    beforeTime.replace(danishWeekDayREG, "") +
    " " +
    (scheduleFirst ? afterTime : afterTime.replace(danishWeekDayREG, ""))
  )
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
    .replace(/^(?:[\s:,.–/&-]|(?:og|samt|hver)\b)+/i, "")
    // "Børn fra 17.15 -18.15" -> "Børn fra"
    .replace(/(?:[\s:,.–/&-]|\b(?:og|samt|hver|træner|på|om|i|fra)\b)+$/i, "")
    .trim()
    // A note running on to the next line: "Kata træning (kom 15 min før til"
    .replace(/\s*\([^)]*$/, "")
    // The room: "Begynder (Dojo 2)"
    // …or "Børnehold (lille sal i stueetagen)"
    .replace(/\s*\([^)]*\b(?:dojo|sal|hal(?:len)?)\b[^)]*\)/gi, "")
    .trim()
    // A name in brackets after a time: "Lørdag: 10:00 - 11:00 (kamptræning)"
    .replace(/^\((\p{L}+)\)$/u, "$1");
  // A name right after the schedule is a name, not what's left of a
  // sentence: "Mandag kl. 17.30-18.30: nye og let øvede", "Fredag 18:00 til
  // 18:45 våbentræning"
  const afterSchedule =
    !!timeRange &&
    !beforeTime.replace(danishWeekDayREG, "").replace(/\bkl\.?|[\s:,&-]/gi, "");
  if (afterSchedule || /^\(\p{L}+\)$/u.test(line.slice(timeEnd).trim())) {
    rest = rest.charAt(0).toUpperCase() + rest.slice(1);
  }
  const heading = isGenericHeading(rest);

  // A line without a time can give its class's age: "Alder: Fra 13 år", but
  // not in a note: "(Børn 6-7 år træner … sammen med deres forældre)"
  const lineAge =
    !timeRange && !isNote(item)
      ? getAgeAndRankFromClassName(item).ageRange
      : undefined;

  return {
    team,
    weekdays,
    timeRange,
    instructors,
    heading,
    trainsWith,
    name:
      !heading &&
      rest &&
      !notNames.some((test) => test(rest, line, !!timeRange))
        ? // A table cell's name is the whole cell: "børnehold (fra 7 år)"
          rest.charAt(0).toUpperCase() + rest.slice(1)
        : undefined,
    introduces: item.endsWith(":"),
    age:
      lineAge && (lineAge.min !== null || lineAge.max !== null)
        ? lineAge
        : undefined,
    labeledAge: /^alder\b/i.test(item),
    // The name came after the time and a full stop, giving the level of the
    // team named above: "Kl. 16.00 – 16.45. Begynder (Dojo 2)"
    levelAfterTime: !!afterStop && !trailing,
  };
}

const isWeekdayList = (item: TextTree): item is [string, ...string[]] =>
  Array.isArray(item) &&
  item.every((s) => typeof s === "string" && danishWeekDayRE.test(s));
const isTimeList = (item: TextTree): item is [string, ...string[]] =>
  Array.isArray(item) &&
  item.every((s) => typeof s === "string" && timeRangeRE.test(s));

// Table columns: ["Tirsdag", "Torsdag"], ["17:00-18:30", "18:30-20:00"]
// become rows: ["Tirsdag", "17:00-18:30"], ["Torsdag", "18:30-20:00"]
const zipColumns = (node: TextTree[]): TextTree[] => {
  const result: TextTree[] = [];
  for (let i = 0; i < node.length; i++) {
    const days = node[i];
    const times = node[i + 1];
    if (
      isWeekdayList(days) &&
      isTimeList(times) &&
      days.length === times.length
    ) {
      result.push(...days.map((day, j) => [day, times[j]] as TextTree));
      i++;
    } else {
      result.push(days);
    }
  }
  return result;
};

// Between schedules on one line: "Mandag 18-19, onsdag 17-18", "Mandag
// 18.45—20.30 Onsdag 18.00—20.00". Non-capturing, or split() returns the
// weekday names too
const scheduleSeparatorRE = (() => {
  const weekday = danishWeekDayRE.source.replace("(", "(?:");
  return new RegExp(
    `\\s*[,;/]\\s*(?=${weekday})|(?<=\\d)\\s+(?=${weekday})`,
    "i",
  );
})();

// One line per weekday and time: "Mandag 17:00 - 18:30, onsdag 17:00 -
// 18:00". A name before the first weekday goes on each:
// "Unge 8-12 år: Tirsdag kl 17-18, Torsdag kl 18-19"
const splitSchedules = (node: TextTree[]): TextTree[] =>
  node.flatMap((item): TextTree[] => {
    if (typeof item !== "string") return [item];
    // A second class straight after, the same day: "Tirsdag 19:00 till 20:30
    // og herefter cardio/styrke og kamp kl 20.30 til 21:00"
    const after =
      /^(\D*)(\d.*?\d)\s+og\s+(?:herefter|derefter|bagefter)\s+(\S)(.*\d[:.]\d{2}.*)$/i.exec(
        item,
      );
    if (after) {
      const [, day, first, initial, second] = after;
      return [day + first, day + initial.toUpperCase() + second];
    }
    const parts = item.split(scheduleSeparatorRE);
    if (parts.length < 2 || !parts.every((part) => timeRangeRE.test(part))) {
      return [item];
    }
    const name = parts[0].slice(0, parts[0].search(danishWeekDayRE));
    return [parts[0], ...parts.slice(1).map((part) => name + part)];
  });

interface Context {
  weekdays?: Weekday[];
  timeRange?: TimeRange;
  className?: string;
  ageRange?: { min: number | null; max: number | null };
  // The weekdays in effect when className was set, to tell whether a
  // weekday came between a heading and a nested name
  classNameWeekdays?: Weekday[];
  // Whether classes have used className already
  classNameUsed?: boolean;
  instructors?: string[];
}

// Details a node gives for the classes beside it, not just inside it
// A row's weekday carries on to the rows after it that leave theirs blank
// So does a team named in a block of its own: [["Børneholdet", […]],
// ["Tirsdag 17:45 till 19:00"]]
type Beside = Pick<
  Context,
  "ageRange" | "instructors" | "weekdays" | "className"
>;

// A line that only names a class, with no time or weekday of its own
const isPlainName = (item: TextTree | undefined, now: Date) => {
  if (typeof item !== "string") return false;
  const next = readLine(item, now);
  return !!next.name && !next.timeRange && !next.weekdays;
};

const keyName = (name: string) => name.toLowerCase().replace(/\s+/g, "");

const length = (parsed: ParsedClass) =>
  parsed.nextEnd.getTime() - parsed.nextStart.getTime();

const union = (ranges: { min: number | null; max: number | null }[]) => ({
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
    let team:
      { name: string; weekdays?: Weekday[]; introduces?: boolean } | undefined;
    let combined = false;
    // A name set in this node that no class has used yet
    let nameUnused = false;
    // "Alder: …" and instructor lines in this node also apply beside it
    const beside: Beside = {};
    let previousWasInstructors = false;
    let previousWasAgeLabel = false;
    // The weekday the row just before gave its classes
    let rowWeekdays: Weekday[] | undefined;
    // The team the block just before named, without times of its own
    let teamBlock: string | undefined;

    const items = splitSchedules(zipColumns(node));
    for (const [index, entry] of items.entries()) {
      const previous = justAdded;
      justAdded = [];

      const previousRowWeekdays = rowWeekdays;
      rowWeekdays = undefined;
      const previousTeam = teamBlock;
      teamBlock = undefined;
      if (Array.isArray(entry)) {
        previousWasInstructors = false;
        const classCount = classes.length;
        // A table row starting with its time takes the weekday of the row
        // above, whose cell it leaves blank: ["Onsdag", "16:15-16:45", …],
        // ["17:00-18:00", "børnehold (fra 7 år)", …]
        const [first] = entry;
        const blankWeekday =
          previousRowWeekdays &&
          typeof first === "string" &&
          timeRangeRE.test(first) &&
          !entry.some((e) => typeof e === "string" && danishWeekDayRE.test(e));
        const childBeside = visit(entry, {
          ...data,
          // A name its own times have used doesn't qualify names after it:
          // "Voksne øvede" > ["Mandag 17:30-18:30"], ["Fællestræning", …]
          classNameUsed: namedHere ? !nameUnused : data.classNameUsed,
          ...(blankWeekday && { weekdays: previousRowWeekdays }),
          // A team named in the block just before: [["Børneholdet", […]],
          // ["Tirsdag 17:45 till 19:00"]]
          ...(previousTeam &&
            !data.className && {
              className: previousTeam,
              classNameWeekdays: data.weekdays,
            }),
        });
        teamBlock =
          classes.length === classCount ? childBeside.className : undefined;
        // Details given beside the times rather than above them:
        // [["Alder: 6-15 år", "Underviser: Senpai Jesper"], ["MANDAG", "…"]]
        if (classes.length === classCount) {
          data.ageRange = childBeside.ageRange ?? data.ageRange;
          data.instructors = childBeside.instructors ?? data.instructors;
        }
        // Times nested under a name use it: "Mini (5-7 år)" > ["Onsdag …"]
        if (classes.length > classCount) nameUnused = false;
        rowWeekdays =
          childBeside.weekdays ??
          (blankWeekday ? previousRowWeekdays : undefined);
        continue;
      }

      const line = readLine(entry, now);
      if (line.team) teamKey.set(keyName(line.team.name), line.team);

      if (line.onlyInstructors) {
        // After a class it's that class's; before one, it's for what follows
        if (previous.length) {
          for (const parsed of previous) {
            parsed.instructors = line.onlyInstructors;
          }
        } else {
          // Instructor lines in a row add up
          const listed = previousWasInstructors ? (data.instructors ?? []) : [];
          data.instructors = [...listed, ...line.onlyInstructors];
          beside.instructors = data.instructors;
        }
        previousWasInstructors = true;
        continue;
      }
      previousWasInstructors = false;
      if (line.ignored) continue;

      if (line.prose) continue;

      // A team training with another for now: "Børn (8-17 år) øvede Pt.
      // fællestræning med voksne øvede", or under "Voksne begyndere":
      // "Onsdag pt. fællestræning med voksne øvede"
      const sharer = line.name ?? data.className;
      if (line.trainsWith && sharer) {
        sharing.push({
          team: sharer,
          partner: line.trainsWith,
          weekdays: line.weekdays,
        });
      }

      // An age under its label: "Alder:" > "7-10 år"
      const ageLabelled = previousWasAgeLabel;
      previousWasAgeLabel = !!line.labeledAge && !line.age && !line.timeRange;
      if (ageLabelled && line.age && !line.timeRange) {
        data.ageRange = beside.ageRange = line.age;
        continue;
      }

      if (line.weekdays) data.weekdays = beside.weekdays = line.weekdays;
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
        nameUnused &&
        !line.timeRange &&
        !line.introduces &&
        !/^(?:voksne?|børn|junior|senior|unge)\b/i.test(line.name ?? "");
      const named = !!line.name && !options.className && !isSubtitle;
      if (named) {
        // Nested names qualify the heading above them: "Kidzz" > "3-5 år",
        // unless a weekday came in between: "Træningstider" > "Tirsdag" > "Børn"
        data.className =
          inherited.className &&
          !inherited.classNameUsed &&
          inherited.classNameWeekdays === data.weekdays
            ? `${inherited.className}, ${line.name}`
            : line.name;
        combined = false;
        if (!line.timeRange) {
          team = {
            name: data.className!,
            weekdays: data.weekdays,
            introduces: line.introduces && !line.weekdays,
          };
        } else if (
          team &&
          (team.introduces ||
            (line.levelAfterTime && team.weekdays === data.weekdays))
        ) {
          data.className = `${team.name}, ${line.name}`;
          combined = true;
        }
        data.classNameWeekdays = data.weekdays;
        namedHere = true;
        nameUnused = true;
      } else if (line.age) {
        // A standalone age line ("Alder: Fra 13 år") applies to its class
        data.ageRange = line.age;
        if (line.labeledAge) beside.ageRange = line.age;
      }

      const { weekdays: days, timeRange: range } = data;
      const className =
        options.className ??
        data.className ??
        (line.timeRange && !isPlainName(items[index + 1], now)
          ? options.unnamed
          : undefined);
      if ((!line.timeRange && !named) || !days || !range || !className) {
        continue;
      }
      // A time before its name: ["18:00 – 19:00:", "Mon hold"]
      if (
        line.timeRange &&
        !named &&
        !namedHere &&
        !options.className &&
        isPlainName(items[index + 1], now)
      ) {
        continue;
      }

      const { ageRange, rankRange } = getAgeAndRankFromClassName(
        className,
        options,
      );
      const nameHasAge = ageRange.min !== null || ageRange.max !== null;

      const type = classType(className);

      for (const weekday of days) {
        const parsed: ParsedClass = {
          className,
          weekday: weekday.toString(),
          ...getNextStartAndEnd(range, weekday, now),
          ageRange: nameHasAge ? ageRange : (data.ageRange ?? ageRange),
          type,
          rankRange,
          ...((line.instructors ?? data.instructors) && {
            instructors: line.instructors ?? data.instructors,
          }),
        };
        justAdded.push(parsed);
      }

      if (line.timeRange) data.timeRange = undefined;
      // The team stays for its next times
      if (named) {
        data.className = combined ? team?.name : inherited.className;
      }
      // A team whose own times came without a level isn't one to qualify:
      // ["Børnehold", "16-17", "Voksne 17-18"]
      if (!named && !team?.introduces) team = undefined;
      nameUnused = false;
      classes.push(...justAdded);
    }

    if (
      nameUnused &&
      namedHere &&
      !inherited.className &&
      /hold(?:et)?$/i.test(data.className ?? "")
    ) {
      beside.className = data.className;
    }
    return beside;
  }

  visit(tree, {});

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
    if (ages.every((a) => a.min !== null || a.max !== null)) {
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
    const exact = classes.filter(
      (parsed) =>
        onDay(parsed) && keyName(parsed.className) === keyName(partner),
    );
    const partners = exact.length
      ? exact
      : classes.filter(
          (parsed) =>
            onDay(parsed) &&
            keyName(parsed.className).includes(keyName(partner)),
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
  const seen = new Set<string>();
  return classes.filter((parsed) => {
    const key = JSON.stringify(parsed);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export const renderClasses = (
  node: Parameters<typeof renderTextTree>[0],
  now: Date,
  options?: ParseClassesOptions,
) => parseClassesSchedulesTree(renderTextTree(node), now, options);

// Klubmodul's team plan (/cms/teamoverviewplan.aspx): a column per weekday
// (id="monday" …) of team cards, each with a name, a time, an age range and
// a description
export function parseKlubmodulTeamPlan(
  page: string | CheerioAPI,
  now: Date,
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
        .flatMap((card): ParsedClass[] => {
          const text = (selector: string) =>
            $(card).find(selector).first().text().replace(/\s+/g, " ").trim();
          // "Tiger | TIG": the team code isn't part of the name, nor is the
          // column's weekday: "Kamphold tirsdag"
          const className = text(".team-header > span.bold")
            .replace(danishWeekDayREG, "")
            .replace(/\s+/g, " ")
            .trim();
          const time = timeRangeRE.exec(text(".team-time"));
          const timeRange = time && safeParseTimeRange(time[0], now);
          if (!className || !timeRange || timeRange.end <= timeRange.start) {
            return [];
          }

          const named = getAgeAndRankFromClassName(className);
          const description = text(".team-text");
          // Listed even when the club hides them: "Per Hansen / Lars Nielsen"
          const instructors = splitInstructors(text(".team-instruk"));
          const ageFrom = Number($(card).attr("agefrom"));
          const ageTo = Number($(card).attr("ageto"));
          const cardAge = getAgeAndRankFromClassName(
            `${ageFrom} - ${ageTo} år`,
          ).ageRange;
          const nameHasAge =
            named.ageRange.min !== null || named.ageRange.max !== null;
          // The description can give the grades: "RIKAI +13 år 3-2-1kyu",
          // unless the name does
          const nameHasGrades =
            named.rankRange.min !== -10.5 || named.rankRange.max !== null;
          const descriptionGrades =
            !nameHasGrades &&
            /(?:\d|\b)(?:kyu|mon|dan)\b|\bnye\b|øvede/i.test(description)
              ? getAgeAndRankFromClassName(description).rankRange
              : null;

          return [
            {
              className,
              weekday: weekday.toString(),
              ...getNextStartAndEnd(timeRange, weekday, now),
              ageRange: nameHasAge ? named.ageRange : cardAge,
              type: classType(className),
              rankRange: descriptionGrades ?? named.rankRange,
              ...(instructors.length && { instructors }),
            },
          ];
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
  return classes;
}

// Weekly classes from Holdsport's activities (/activities?club_id=…): each
// training session is an activity naming its team, and a team's sessions
// recurring on a weekday at the same times make a class. A session that
// doesn't recur is a one-off, not a class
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
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Copenhagen",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const weekdays: Record<string, Weekday> = {
    Mon: RRule.MO,
    Tue: RRule.TU,
    Wed: RRule.WE,
    Thu: RRule.TH,
    Fri: RRule.FR,
    Sat: RRule.SA,
    Sun: RRule.SU,
  };
  const sessions = new Map<
    string,
    {
      className: string;
      teams: string[];
      weekday: Weekday;
      start: Date;
      end: Date;
      count: number;
    }
  >();
  for (const activity of activities) {
    // Training, not events
    if (!trainingTypes.includes(activity.event_type) || !activity.end) continue;
    const $ = cheerio.load(activity.title);
    const text = (selector: string) =>
      $(selector).first().text().replace(/\s+/g, " ").trim();
    // A session can be for several teams, in any order: "GKK Børnehold 9-15
    // år, GKK Voksenhold 15+ år"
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
      // …but not from a name: "Fri træning", "Kobudo - Selvforsvar - kamptræning"
      .replace(/(?:^|\s*-\s*)træning\s*$/i, "")
      .trim();
    // Named by what the session is, or else by its teams
    const className = label || teams.join(" + ");
    const start = new Date(activity.start);
    const end = new Date(activity.end);
    if (!teams.length || start < now) continue;
    const [day, startTime] = local.format(start).split(" ");
    // "Kobudo ALLE" and "Kobudo Alle" are one class
    const key = [
      className.toLowerCase(),
      day,
      startTime,
      local.format(end),
    ].join("|");
    const known = sessions.get(key);
    if (known) {
      known.count++;
      if (start < known.start) Object.assign(known, { start, end });
    } else {
      sessions.set(key, {
        className,
        teams,
        weekday: weekdays[day.replace(",", "")],
        start,
        end,
        count: 1,
      });
    }
  }
  return [...sessions.values()]
    .filter((session) => session.count > 1 && session.weekday)
    .map(({ className, teams, weekday, start, end }) => {
      const byTeam = teams.map((team) =>
        getAgeAndRankFromClassName(team, options),
      );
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
        weekday: weekday.toString(),
        nextStart: start,
        nextEnd: end,
        ageRange,
        type: classType(className),
        rankRange,
      };
    });
}

// Kids' classes: "Børnehold", "Mini-budo (5 - 7 år)", "Minibudo"
const kidsRE = /børn|\bmini-?budo\b|\bminibudo\b/i;

export function getAgeAndRankFromClassName(
  className: string,
  { monGrades = true }: { monGrades?: boolean } = {},
): {
  ageRange: { min: number | null; max: number | null };
  rankRange: { min: number | null; max: number | null };
} {
  className = className
    .trim()
    .replace("kyu junior", "mon")
    // "6-16 year old", "16+ years old"
    .replace(/\b(?:years?|yrs?)(?: old)?\b/gi, "år")
    // A team's number isn't an age or a grade: "Hold 10, Begyndere 6–7 år"
    .replace(/\bhold\s*\d+\b/gi, "hold")
    // Who a class is shared with isn't who it's for: "Kata træning fælles
    // med børneholdet"
    .replace(/\s*\bfælles med\b.*$/i, "");
  // Kids' kyu grades are mon grades: "Børn 5 - 4kyu-2kyu"
  if (
    monGrades &&
    kidsRE.test(className) &&
    !/\bung(?:e|dom)\b/i.test(className)
  ) {
    className = className.replace(/kyu/gi, "mon");
  }
  const lClassName = className.toLowerCase();

  const ageIndices: number[] = [];
  const rankIndices: number[] = [];
  let ageResult;
  const ageRegex = /år/gi;
  while ((ageResult = ageRegex.exec(lClassName)))
    ageIndices.push(ageResult.index);
  let rankResult;
  const tierRegex = /kyu|mon|dan/gi;
  while ((rankResult = tierRegex.exec(lClassName)))
    rankIndices.push(rankResult.index);

  const ageMentions: string[] = [];
  const rankMentions: string[] = [];

  let lastIndex = -1;
  for (const m of [...ageIndices, ...rankIndices].sort((a, b) => a - b)) {
    if (rankIndices.includes(m)) {
      rankMentions.push(
        lClassName.slice(lastIndex === -1 ? 0 : lastIndex + 2, m),
      );
    }
    if (ageIndices.includes(m)) {
      ageMentions.push(
        lClassName.slice(lastIndex === -1 ? 0 : lastIndex + 3, m),
      );
    }
    lastIndex = m;
  }

  const cleanRankTier = lClassName.match(tierRegex)?.[0]?.toLowerCase();
  const cleanAgeMentions = ageMentions
    .flatMap((m) => m.match(/\d+/g)?.map(Number) || [])
    .flat();
  const cleanRankMentions = rankMentions
    .flatMap((m) => m.match(/\d+/g)?.map(Number) || [])
    .filter((n, i, arr) => arr.indexOf(n) === i)
    .map((n) =>
      // 1. dan is the first grade above 1. kyu (-1): 0, then 1, 2, …
      cleanRankTier === "mon" ? -n - 10 : cleanRankTier === "dan" ? n - 1 : -n,
    );

  const ageRange: { min: number | null; max: number | null } = {
    min: null,
    max: null,
  };

  if (lClassName.includes("mini bushi")) {
    ageRange.min = 3;
    ageRange.max = 5;
  }
  if (lClassName.includes("forældre/børn")) {
    ageRange.min = 5;
    ageRange.max = 9;
  }

  const minSuffixAge = /([1-9][0-9])\+/i.exec(lClassName)?.[1];
  if (minSuffixAge) ageRange.min = parseInt(minSuffixAge, 10);
  // "+13 år", "fra 15 år", "+12år"
  const minPrefixAge = /(\+|minimum|fra) ?(?:ca\. ?)?([1-9][0-9]?) ?år/i.exec(
    lClassName,
  )?.[2];
  if (minPrefixAge) ageRange.min = parseInt(minPrefixAge, 10);
  // "15 år og op", "15 år og opefter"
  const minSuffixWordAge = /([1-9][0-9]?) år og op/i.exec(lClassName)?.[1];
  if (minSuffixWordAge) ageRange.min = parseInt(minSuffixWordAge, 10);
  // "Voksne (14-)": 14 and up
  const minOpenAge = /\b([1-9][0-9]?)\s*-\s*(?:\)|$)/.exec(lClassName)?.[1];
  if (minOpenAge) ageRange.min = parseInt(minOpenAge, 10);
  const maxAgeMatch = /til og med ([1-9][0-9]) år/i.exec(lClassName)?.[1];
  if (maxAgeMatch) ageRange.max = parseInt(maxAgeMatch, 10);

  if (cleanAgeMentions.length > 1) {
    ageRange.min = Math.min(...cleanAgeMentions);
    ageRange.max = Math.max(...cleanAgeMentions);
  }

  if (lClassName.includes("alle aldre")) {
    ageRange.min = null;
    ageRange.max = null;
  }

  // Default ages for named kids' programmes, unless the name gives them
  const hasExplicitAge = ageRange.min !== null || ageRange.max !== null;
  if (!hasExplicitAge && /\bkidzz?\b/.test(lClassName)) {
    ageRange.min = 5;
    ageRange.max = 9;
  }
  if (!hasExplicitAge && lClassName.includes("karate kids")) {
    ageRange.min = 6;
    ageRange.max = 8;
  }

  const rankRange: { min: number | null; max: number | null } = {
    min: -10.5,
    max: null,
  };

  if (
    monGrades &&
    kidsRE.test(lClassName) &&
    !/\bung(?:e|dom)\b/.test(lClassName) &&
    // "Voksne/Børn", "Børnehold + Voksenhold": adults and kids together
    !/voks(?:e)?n/.test(lClassName) &&
    // "Børn 6 - 1kyu-Dan": up to junior dan
    !/dan/.test(lClassName)
  ) {
    rankRange.min = null;
    rankRange.max = -11;
  }
  // "Mon hold": kids' grades, without naming a specific one
  if (
    monGrades &&
    /\bmon\b/.test(lClassName) &&
    cleanRankMentions.length === 0
  ) {
    rankRange.min = null;
    rankRange.max = -11;
  }
  if (
    lClassName.includes("mini bushi") ||
    /\bkidzz?\b/.test(lClassName) ||
    // "Karate Kids", "Kids Hold 1": too young for grades
    /\bkids\b/.test(lClassName)
  ) {
    rankRange.min = null;
    rankRange.max = -21;
  }

  // Parents with their kids, but not "børn og evt. forældre"
  if (
    lClassName.includes("forældre") &&
    !/\bevt\.? forældre/.test(lClassName)
  ) {
    rankRange.max = -21;
  }

  const minKyuMatch = /^(\d+)\. kyu/i.exec(lClassName)?.[1];
  if (minKyuMatch) rankRange.min = -parseInt(minKyuMatch, 10);

  // "Min. 6. kyu", "Min. 6 Kyu", "over 5 kyu"
  const minPrefixedKyuMatch =
    /(minimum|min\.|fra|over).*(10|[1-9])\.? ?kyu/i.exec(lClassName)?.[2];
  if (minPrefixedKyuMatch) rankRange.min = -parseInt(minPrefixedKyuMatch, 10);
  // "Katahold (+ 7 KYU)": that grade and up
  const plusKyuMatch = /\+\s*(10|[1-9])\.? ?kyu/i.exec(lClassName)?.[1];
  if (plusKyuMatch) rankRange.min = -parseInt(plusKyuMatch, 10);
  const minSuffixedKyuMatch = /(\d+)\.? ?kyu ?[-+|og op]/i.exec(
    lClassName,
  )?.[1];
  if (minSuffixedKyuMatch) rankRange.min = -parseInt(minSuffixedKyuMatch, 10);
  // "til og med 7. kyu", "til og med graduerede 4. kyu"
  const maxKyuMatch = /til og med (?:\p{L}+ )?(\d+)\. kyu/iu.exec(
    lClassName,
  )?.[1];
  if (maxKyuMatch) rankRange.max = -parseInt(maxKyuMatch, 10);
  // "Begynder – 9. kyu", "Nye-5kyu"
  // …but not "Øvede – 6. kyu og op"
  const maxKyuMatch2 = /[-–] ?(\d+)\.? ?kyu(?! ?(?:og op|\+))/i.exec(
    lClassName,
  )?.[1];
  if (maxKyuMatch2) rankRange.max = -parseInt(maxKyuMatch2, 10);
  if (cleanRankMentions.length > 1) {
    rankRange.min = Math.min(...cleanRankMentions);
    rankRange.max = Math.max(...cleanRankMentions);
  }

  const monMax = /til.*(10|[1-9])\. mon/i.exec(lClassName)?.[1];
  if (monMax) rankRange.max = -parseInt(monMax, 10) - 10;
  const monMin =
    /(10|[1-9])\. mon(.+)(og op|\+)/i.exec(lClassName)?.[1] ??
    // "1mon-dan"
    /(10|[1-9])\.? ?mon ?[-+]\s*dan/i.exec(lClassName)?.[1] ??
    // "Børn, over 5 kyu" (kids' kyu grades are mon grades)
    /(?:minimum|min\.|fra|over) (10|[1-9])\.? ?mon/i.exec(lClassName)?.[1] ??
    // "Katahold for børn (+ 7 KYU)"
    /\+\s*(10|[1-9])\.? ?mon/i.exec(lClassName)?.[1];
  if (monMin) rankRange.min = -parseInt(monMin, 10) - 10;
  // Dan grades only: "Dan-hold", "2. dan og op". Not "1 kyu-Dan", which
  // starts at 1. kyu, or "1.-3. dan", a range above
  if (
    /(?:\d|\b)dan\b/.test(lClassName) &&
    !/kyu|mon/.test(lClassName) &&
    cleanRankMentions.length < 2
  ) {
    rankRange.min = cleanRankMentions[0] ?? 0;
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
  // "Nye og let øvede – 8-7 kyu": new students start in white
  if (mentionsBeginners && rankRange.min !== null && rankRange.min > -10) {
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
export const safeParseTimeRange = (timeRangeStr: string, now: Date) => {
  if (!timeRangeStr.match(/\d/gi)) return null;
  if (timeRangeStr.match(/år/gi)) return null;
  const matches = timeRangeStr.match(timeRangeRE)?.slice(1) || [];
  const [startHourStr, startMinuteStr, endHourStr, endMinuteStr] = matches;

  const startHour = parseInt(startHourStr, 10);
  const startMinute = isNaN(startHour)
    ? NaN
    : parseInt(startMinuteStr?.replace(/^[:\.]/, "") ?? "0", 10);
  const endHour = parseInt(endHourStr, 10);
  const endMinute = isNaN(endHour)
    ? NaN
    : parseInt(endMinuteStr?.replace(/^[:\.]/, "") ?? "0", 10);

  if ([startHour, startMinute, endHour, endMinute].some((v) => isNaN(v)))
    return null;

  const start = new Date(now);
  start.setHours(startHour, startMinute, 0, 0);

  const end = new Date(now);
  end.setHours(endHour, endMinute, 0, 0);

  return { start, end };
};

export function getNextStartAndEnd(
  timeRange: { start: Date; end: Date },
  weekday: Weekday,
  now: Date,
) {
  const nextStart = new RRule({
    byweekday: weekday,
    freq: RRule.WEEKLY,
    dtstart: timeRange.start,
  }).after(now);

  if (!nextStart) throw new Error("Could not determine next start date");

  const duration = timeRange.end.getTime() - timeRange.start.getTime();
  const nextEnd = new Date(nextStart.getTime() + duration);

  return { nextStart, nextEnd };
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
  brun: "#784421",
  sort: "#333",
};

// A colour word: "gult", "brune", "sortbælter", but not "Rødovre"
const beltColorWordRE = new RegExp(
  `^(${Object.keys(beltColors).join("|")})(?:t|e|ne)?(?:bælter?|bæltet)?$`,
);

/**
 * Grades for a class named by belt colours, using a federation's scale:
 * "Gul" -> 9.-8. kyu, "GRØN- BLÅ – BRUN" -> 7.-1. kyu
 */
export function getRankRangeFromBeltColors(
  className: string,
  ranks: readonly { index: number; colors: readonly string[] }[],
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
  if (!indices.length) return null;
  // "Fra gult bælte og opefter": and every grade above
  const andUp = /\bog\s+op(?:efter)?\b/i.test(className);
  return {
    min: Math.min(...indices),
    max: andUp
      ? Math.max(...ranks.map((rank) => rank.index))
      : Math.max(...indices),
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
  jks: jksRanks,
  dwk: dwkRanks,
  skif: skifRanks,
} as const;
