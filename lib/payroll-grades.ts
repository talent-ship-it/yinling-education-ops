import { parse } from "csv-parse/sync";

type Pupil = { name: string; original: string; member: string };
type RangeReader = (start: number, end: number, left: number, right: number) => Promise<unknown>;
const columns = ["姓名", "所在地", "年级", "教务宝学员编号"];

function page(value: unknown, rows: number, width: number) {
  if (typeof value !== "string" || value.length > 512_000) throw new Error("grade_data_invalid");
  const result: string[][] = parse(value, { bom: true, max_record_size: 4096 });
  if (result.length !== rows || result.some((r) => r.length !== width)) throw new Error("grade_page_incomplete");
  return result;
}

// CSV preserves the position of empty cells. Never request the intervening columns.
async function readRows(read: RangeReader, start: number, end: number) {
  const [abc, ids] = await Promise.all([read(start, end, 0, 2), read(start, end, 26, 26)]);
  const count = end - start + 1;
  const numbers = page(ids, count, 1);
  return page(abc, count, 3).map((row, i) => [...row, numbers[i][0]].map((s) => s.trim()));
}

export async function readGradeRoster(count: number, read: RangeReader) {
  if (!Number.isSafeInteger(count) || count < 2 || count > 20_000) throw new Error("grade_sheet_invalid");
  const [header] = await readRows(read, 0, 0);
  if (columns.some((name, i) => header[i] !== name)) throw new Error("grade_header_invalid");
  const rows: string[][] = [];
  for (let start = 1; start < count; start += 345) {
    rows.push(...await readRows(read, start, Math.min(start + 344, count - 1)));
  }
  return rows;
}

const locations = new Map<string, string>();
for (const group of [
  "wa,perth,western australia,珀斯,西澳", "nsw,sydney,new south wales,悉尼,新州,新南威尔士",
  "vic,melbourne,victoria,墨尔本,维州,维多利亚", "qld,brisbane,queensland,布里斯班,昆州,昆士兰,黄金海岸,gold coast",
  "sa,adelaide,south australia,阿德莱德,南澳", "act,canberra,堪培拉,首都领地", "nt,darwin,northern territory,北领地,达尔文",
  "tas,hobart,tasmania,霍巴特,塔州,塔斯马尼亚", "nz,nzl,auckland,new zealand,奥克兰,新西兰",
  "cn,chn,china,中国,中国大陆,国内,上海,北京,广东,深圳", "hk,hkg,hong kong,香港", "sg,sgp,singapore,新加坡",
  "au,aus,australia,澳大利亚,澳洲", "uk,gbr,英国", "ca,canada,加拿大", "us,usa,美国",
]) {
  const names = group.split(",");
  for (const name of names) locations.set(name, names[0]);
}
const states = new Set(["wa", "nsw", "vic", "qld", "sa", "act", "nt", "tas"]);
const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
function identity(value: string) {
  const text = normalize(value);
  const suffix = /\(([^()]+)\)$/u.exec(text);
  const area = suffix && locations.get(suffix[1].trim());
  const name = area ? text.slice(0, suffix.index).trim() : text;
  return { name: name.replace(/ (?=\p{Script=Han})/gu, ""), area: area || "" };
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
  return /^(?:(?:y(?:ear)?|g(?:rade)?|yr|level)\s*\.?\s*)?(?:[1-9]|1[0-3])(?:年级)?$/iu.test(value)
    || /^(?:kindergarten|kindy|prep|foundation|reception|k|pre[ -]?primary|[一二三四五六七八九十]{1,2}年级)$/iu.test(value)
    || /^(?:(?:小学|初中?|高中?|大)[一二三四五六七八九](?:年级)?|学前班|预科|幼儿园|中班|大班|幼儿园大班|初[一二三]升初[二三]|幼小衔接)$/u.test(value);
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
  const names = new Map<string, string>();
  const areas = new Map<string, string[]>();
  const blocked = new Set<string>();
  for (const { name: label, member, original } of pupils) {
    const { name, area } = identity(label);
    const source = identity(original);
    const other = names.get(member);
    if (other && other !== name) { blocked.add(other); blocked.add(name); }
    if (source.name !== name || (members.has(name) && members.get(name) !== member)) blocked.add(name);
    members.set(name, member);
    names.set(member, name);
    const places = areas.get(name) ?? [];
    places.push(area, source.area);
    areas.set(name, places);
  }
  return { blocked, areas };
}

function codeMatches(code: string, member: string, ids: Map<string, number>) {
  // Name-only matching is safe only when the roster has no row claiming this member.
  if (!code) return !ids.has(member.trim());
  return ids.get(code) === 1 && /^\d+$/u.test(code) && code === member;
}
/** Return only positional grade hints to the authorised caller. Never return the roster. */
export function payrollGrades(pupils: Pupil[], rows: string[][]) {
  const { names, ids } = rosterIndex(rows);
  const { blocked, areas } = conflicts(pupils);
  return pupils.map((pupil) => {
    const { name } = identity(pupil.name);
    const row = names.get(name);
    if (!row || blocked.has(name) || !fullName(name)) return null;
    const [label, place, grade, code] = row;
    if (!codeMatches(code, pupil.member, ids)) return null;
    const location = place ? locations.get(normalize(place)) ?? "?" : "";
    const compatible = samePlace([location, identity(label).area, ...areas.get(name)!]);
    return compatible && validGrade(grade) ? grade : null;
  });
}
