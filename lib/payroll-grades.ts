import { parse } from "csv-parse/sync";

type Pupil = { name: string; original: string; member: string; shared?: boolean };
type RangeReader = (start: number, end: number, left: number, right: number) => Promise<unknown>;
const columns = ["姓名", "所在地", "年级", "教务宝学员编号"];

function page(value: unknown, rows: number, width: number) {
  if (typeof value !== "string" || value.length > 512_000) throw new Error("grade_data_invalid");
  const result: string[][] = parse(value, { bom: true, max_record_size: 64_000 });
  if (result.length !== rows || result.some((r) => r.length !== width)) throw new Error("grade_page_incomplete");
  return result.map((row) => row.map((cell) => cell.trim()));
}

/** Reads every row and column, so a moved column is still found. Only the grade column counts; notes may describe another child. */
export async function readGradeRoster(count: number, width: number, read: RangeReader) {
  if (!Number.isSafeInteger(count) || count < 2 || count > 20_000) throw new Error("grade_sheet_invalid");
  if (!Number.isSafeInteger(width) || width < columns.length || width > 200) throw new Error("grade_sheet_invalid");
  const load = async (start: number, end: number) => page(await read(start, end, 0, width - 1), end - start + 1, width);
  const [header] = await load(0, 0);
  const places = columns.map((name) => header.indexOf(name));
  if (places.some((at, i) => at < 0 || header.lastIndexOf(columns[i]) !== at)) throw new Error("grade_header_invalid");
  const rows: string[][] = [];
  for (let start = 1; start < count; start += 345) {
    for (const row of await load(start, Math.min(start + 344, count - 1))) {
      rows.push(places.map((at) => row[at]));
    }
  }
  return rows;
}

const locations = new Map<string, string>();
for (const group of [
  "wa,perth,western australia,珀斯,西澳", "nsw,sydney,new south wales,悉尼,新州,新南威尔士",
  "vic,melbourne,victoria,墨尔本,维州,维多利亚", "qld,brisbane,queensland,布里斯班,昆州,昆士兰,黄金海岸,gold coast",
  "sa,adelaide,south australia,阿德莱德,南澳", "act,canberra,堪培拉,首都领地", "nt,darwin,northern territory,北领地,达尔文",
  "tas,hbt,hobart,tasmania,霍巴特,塔州,塔斯马尼亚", "nz,nzl,auckland,new zealand,奥克兰,新西兰",
  "cn,chn,china,中国,中国大陆,国内,上海,北京,广东,深圳", "hk,hkg,hong kong,香港", "sg,sgp,singapore,新加坡",
  "au,aus,australia,澳大利亚,澳洲", "uk,gbr,英国", "ca,canada,加拿大", "us,usa,美国",
  "my,msia,malaysia,马来西亚", "jp,jpn,japan,日本", "br,bra,brazil,巴西", "eg,egypt,cairo,埃及,开罗",
]) {
  const names = group.split(",");
  for (const name of names) locations.set(name, names[0]);
}
const states = new Set(["wa", "nsw", "vic", "qld", "sa", "act", "nt", "tas"]);
const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
// Sibling and partner notes describe the row; they are not part of the name.
const familyNote = /^(?:(?:姐姐?|妹妹?|哥哥?|弟弟?|双胞胎) ?:.+|.+(?:姐姐|妹妹|哥哥|弟弟)|rose)$/u;
function identity(value: string) {
  // The request allows 200 characters; a longer roster cell is not a name.
  const text = value.length <= 200 ? normalize(value) : "";
  const tag = /^(?:【旧】|\d\ufe0f?\u20e3)/u.exec(text)?.[0] ?? "";
  let name = text.slice(tag.length).trim();
  let area = "";
  const notes: string[] = [];
  for (let suffix = /\(([^()]+)\)$/u.exec(name); suffix; suffix = /\(([^()]+)\)$/u.exec(name)) {
    const label = suffix[1].trim();
    const place = locations.get(label);
    if (place && !area) area = place;
    else if (familyNote.test(label)) notes.push(label);
    else if (label !== "试听") break;
    name = name.slice(0, suffix.index).trim();
  }
  name = name.replace(/ (?=\p{Script=Han})/gu, "");
  // A retired account stays a separate source identity even though it is the same child in the roster.
  return { name, area, notes: notes.sort().join("|"), account: tag + name };
}
function fullName(name: string) {
  if (!/^[a-z\p{Script=Han} .'’\-]+$/u.test(name) || /共享|试听|未分配|待核|未知|和同学|多人/u.test(name)) return false;
  if (/\p{Script=Han}[^\p{Script=Han}]+\p{Script=Han}/u.test(name)) return false;
  return /\p{Script=Han}{2}/u.test(name) || /[a-z]{2,}[. '’\-]+[a-z]{2,}/u.test(name);
}
function samePlace(areas: string[]) {
  const places = new Set(areas.filter(Boolean));
  if (areas.some((area) => states.has(area))) places.delete("au");
  return !places.has("?") && places.size <= 1;
}
function validGrade(value: string) {
  if (value.length > 48) return false;
  return /^(?:(?:y(?:ear)?|g(?:rade)?|yr|level)\s*\.?\s*)?(?:[1-9]|1[0-3])(?:年级)?$/iu.test(value)
    || /^(?:kindergarten|kindy|prep|foundation|reception|k|pre[ -]?primary|[一二三四五六七八九十]{1,2}年级)$/iu.test(value)
    || /^(?:(?:小学|初中?|高中?|大)[一二三四五六七八九](?:年级)?|[大研][一二三四五][上下]|成人|学前班|预科|幼儿园|中班|大班|幼儿园大班|初[一二三]升初[二三]|幼小衔接)$/u.test(value);
}
function rosterIndex(rows: string[][]) {
  const names = new Map<string, string[] | null>();
  const ids = new Map<string, number>();
  for (const row of rows) {
    const { name } = identity(row[0]);
    names.set(name, names.has(name) ? null : row);
    if (row[3]) ids.set(row[3], (ids.get(row[3]) ?? 0) + 1);
  }
  return { names, ids };
}
function conflicts(pupils: Pupil[]) {
  const members = new Map<string, string>();
  const accounts = new Map<string, string>();
  const areas = new Map<string, string[]>();
  const blocked = new Set<string>();
  for (const pupil of pupils) {
    const { member } = pupil;
    const { name, account, area } = identity(pupil.name);
    const source = identity(pupil.original);
    // Every query with this name uses one roster row, so all their locations must agree.
    areas.set(name, [...areas.get(name) ?? [], area, source.area]);
    // A shared trial account's number belongs to no single child.
    if (pupil.shared) continue;
    const other = accounts.get(member);
    if (other && other !== account) { blocked.add(identity(other).name); blocked.add(name); }
    if (source.account !== account || (members.has(account) && members.get(account) !== member)) blocked.add(name);
    members.set(account, member);
    accounts.set(member, account);
  }
  return { blocked, areas };
}

function codeMatches(code: string, member: string, ids: Map<string, number>) {
  // Name-only matching is safe only when the roster has no row claiming this member.
  if (!code) return !ids.has(member.trim());
  return ids.get(code) === 1 && /^\d+$/u.test(code) && code === member;
}
// Without a student number, a shared trial needs a unique Chinese name.
function rowMatches(pupil: Pupil, [label, , , code]: string[], ids: Map<string, number>) {
  const { name, notes } = identity(pupil.name);
  const expected = identity(label).notes;
  if ([notes, identity(pupil.original).notes].some((note) => note && note !== expected)) return false;
  return pupil.shared ? /\p{Script=Han}{2}/u.test(name) : codeMatches(code, pupil.member, ids);
}
function placeMatches(pupil: Pupil, [label, place]: string[], areas: string[]) {
  const location = place ? locations.get(normalize(place)) ?? "?" : "";
  return samePlace([location, identity(label).area, identity(pupil.name).area, ...areas]);
}
/** Return only positional grade hints to the authorised caller. Never return the roster. */
export function payrollGrades(pupils: Pupil[], rows: string[][]) {
  const { names, ids } = rosterIndex(rows);
  const { blocked, areas } = conflicts(pupils);
  return pupils.map((pupil) => {
    const { name } = identity(pupil.name);
    const row = names.get(name);
    if (!row || blocked.has(name) || !fullName(name)) return null;
    if (!rowMatches(pupil, row, ids) || !placeMatches(pupil, row, areas.get(name) ?? [])) return null;
    return validGrade(row[2]) ? row[2] : null;
  });
}

type Review = { row: number; reason: string; confidence: "低" | "中" };

// Index only requested spellings. Bound both key generation and retained positions per key.
function reviewKeys(name: string) {
  const keys = [`name:${name}`];
  const han = name.match(/\p{Script=Han}{2,}/u)?.[0];
  if (name.length >= 2 && name.length <= 32) {
    for (let i = 0; i < name.length; i++) keys.push(`edit:${name.slice(0, i)}*${name.slice(i + 1)}`);
  }
  if (han) keys.push(`han:${han}`);
  return keys;
}

/** One-based sheet coordinates only. No roster values may enter the review response. */
export function gradeReviews(pupils: Pupil[], rows: string[][], grades: (string | null)[]) {
  const index = new Map<string, number[]>();
  const queries = pupils.map((pupil, i) => {
    const { name } = identity(pupil.name);
    if (pupil.shared || grades[i] !== null || name.length < 2) return [];
    // A given name alone can only point to the row with exactly the same label.
    const keys = fullName(name) ? reviewKeys(name) : [`name:${name}`];
    if (/^\d+$/u.test(pupil.member)) keys.unshift(`id:${pupil.member}`);
    for (const key of keys) index.set(key, []);
    return keys;
  });
  if (!index.size) return pupils.map(() => []);
  rows.forEach(([label, , , code], i) => {
    const { name } = identity(label);
    if (!name) return;
    const keys = fullName(name) ? reviewKeys(name) : [`name:${name}`];
    if (code) keys.push(`id:${code}`);
    for (const key of keys) {
      const positions = index.get(key);
      if (positions && positions.length < 3) positions.push(i + 2);
    }
  });
  return queries.map((keys, i) => {
    const found = new Map<number, Review>();
    for (const key of keys) {
      const positions = index.get(key)!;
      for (const row of positions) {
        if (!found.has(row)) found.set(row, reviewMatch(pupils[i], rows[row - 2], row, key, positions.length, index));
        if (found.size === 3) return [...found.values()];
      }
    }
    return [...found.values()];
  });
}

function sameNameReason(index: Map<string, number[]>, name: string) {
  return (index.get(`name:${name}`)?.length ?? 0) > 1 ? "重名" : "同名待核";
}

function reviewIdentity(pupil: Pupil, label: string, place: string) {
  const target = identity(pupil.name);
  const candidate = identity(label);
  const location = place ? locations.get(normalize(place)) ?? "?" : "";
  const compatible = samePlace([target.area, identity(pupil.original).area, candidate.area, location]);
  return { target, candidate, compatible };
}

function reviewMatch(pupil: Pupil, cells: string[], row: number, key: string, count: number, index: Map<string, number[]>): Review {
  const [label, place, , code] = cells;
  const { target, candidate, compatible } = reviewIdentity(pupil, label, place);
  const low = (reason: string): Review => ({ row, reason, confidence: "低" });
  if (!compatible) return low("地区冲突或未知");
  if (code && code !== pupil.member) return low("编号冲突");
  if (candidate.name === target.name) return low(sameNameReason(index, target.name));
  if (key.startsWith("id:")) return { row, reason: "编号相同，姓名不同", confidence: count === 1 ? "中" : "低" };
  return low(key.startsWith("edit:") ? "姓名相差一字" : "中文名相同，疑似别名");
}
