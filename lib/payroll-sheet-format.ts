import type { OpenXmlPart } from "./openxml-xlsx";

// Only formatting is reused. No prior payroll cells, screenshot or printer driver data.
export const templateWidths = [7.5, 33, 27, 21.8125, 27.1875, 32.1875, 22.3125, 23.3125, 31.3125, 40.5, 37.1875, 41.3125, 45.9375];
export const format = {
  normal: 0, title: 1, region: 2, heading: 3, bold: 4, hours: 5, money: 6,
  text: 7, memo: 8, tier: 9, missing: 10, total: 11, converted: 12, fx: 13, muted: 14,
  pink: 15, orange: 16, cyan: 17, green: 18, overseas: 19, foreignHours: 20,
  foreignMoney: 21, foreignText: 22, foreignMemo: 23, foreignName: 24, totalHours: 25,
} as const;

export function teacherSheetStyles() {
  const fonts = [[14, false], [36, true], [28, true], [14, true], [12, false], [14, true, "C00000"],
    [28, false, "000000", "Calibri"], [20, true], [14, false, "000000", "微软雅黑"]] as const;
  const fills = ["FFFFFF", "FFD966", "E2F0D9", "FFF2CC", "D9E1F2", "FCD9FF", "FFC000", "B9ECEA", "92D050", "FFFF00"];
  // Font, fill, number format, alignment and border. Account columns are text.
  const cells = [
    [0], [1, 1], [2, 2], [3], [3], [3, 0, 164], [3, 0, 165], [0, 0, 49], [0, 0, 0, 1], [4],
    [5], [6, 0, 165], [7, 3, 165], [3, 4, 166], [4, 0, 0, 1], [3, 5], [3, 6], [3, 7], [3, 8],
    [3, 9], [3, 9, 164], [3, 9, 165], [0, 9, 49], [0, 9, 0, 1], [8, 9], [6, 0, 164],
  ];
  const xf = cells.map(([font, fill = 0, num = 0, left]) =>
    `<xf numFmtId="${num}" fontId="${font}" fillId="${fill + 2}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" applyNumberFormat="1"><alignment vertical="center" horizontal="${left ? "left" : "center"}" wrapText="1"/></xf>`);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="0.00##"/><numFmt numFmtId="165" formatCode="#,##0.00;[Red](#,##0.00)"/><numFmt numFmtId="166" formatCode="0.0#####"/></numFmts>
<fonts count="${fonts.length}">${fonts.map(([size, bold, color = "000000", name = "宋体"]) => `<font>${bold ? "<b/>" : ""}<sz val="${size}"/><color rgb="FF${color}"/><name val="${name}"/></font>`).join("")}</fonts>
<fills count="${fills.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.map((rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/></patternFill></fill>`).join("")}</fills>
<borders count="2"><border/><border>${["left", "right", "top", "bottom"].map((side) => `<${side} style="thin"><color rgb="FF000000"/></${side}>`).join("")}</border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${xf.length}">${xf.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

const ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
function relationship(type: string, target: string) {
  return `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/${type}" Target="${target}"/></Relationships>`;
}

// Match the original A:D anchor. The illustration reflects this month's snapshot.
export function teacherSheetArtwork(row: number, summary: string[]) {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 790;
  canvas.height = 220;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = "#f3f7f5";
  context.fillRect(0, 0, 790, 220);
  context.fillStyle = "#123f3b";
  context.font = "bold 32px sans-serif";
  context.fillText(summary[0], 32, 59, 726);
  context.font = "28px sans-serif";
  context.fillText(summary[1], 32, 122, 726);
  context.fillText(summary[2], 32, 177, 726);
  const png = Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]), (c) => c.charCodeAt(0));
  const drawing = `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${ns}">
<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>0</xdr:col><xdr:colOff>544287</xdr:colOff><xdr:row>${row - 1}</xdr:row><xdr:rowOff>333375</xdr:rowOff></xdr:from>
<xdr:to><xdr:col>3</xdr:col><xdr:colOff>1093207</xdr:colOff><xdr:row>${row + 1}</xdr:row><xdr:rowOff>367391</xdr:rowOff></xdr:to>
<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="当月课时核对图"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
  const parts: OpenXmlPart[] = [
    { name: "xl/media/image1.png", xml: png },
    { name: "xl/drawings/drawing1.xml", xml: drawing },
    { name: "xl/drawings/_rels/drawing1.xml.rels", xml: relationship("image", "../media/image1.png") },
    { name: "xl/worksheets/_rels/sheet1.xml.rels", xml: relationship("drawing", "../drawings/drawing1.xml") },
  ];
  return { parts, drawing: `<drawing xmlns:r="${ns}" r:id="rId1"/>`,
    types: '<Default Extension="png" ContentType="image/png"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' };
}
