import * as XLSX from 'xlsx';
import {
  DIURNO_CLASS_NAMES,
  NOTURNO_CLASS_NAMES,
  inferDefaultRoomsForDiscipline,
  inferIsTechnicalDiscipline,
  isTechnicalDiscipline,
} from '../constants/timetable';
import {
  ATPCArea,
  AttributionItem,
  ClassGroup,
  InstitutionalRulesConfig,
  Shift,
  TeacherProfile,
} from '../types/schedule';

export interface ParsedMatrix {
  fileName: string;
  sheetName: string;
  classes: ClassGroup[];
  disciplines: string[];
  attributions: AttributionItem[];
  teachers: TeacherProfile[];
  totalLessons: number;
  unassignedLessonsCount: number;
  warnings: string[];
}

function normalizeText(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\uFEFF/g, '').trim();
}

function parseNumeric(val: unknown): number {
  if (typeof val === 'number' && !Number.isNaN(val)) return Math.round(val);
  const str = normalizeText(val).replace(',', '.');
  if (!str) return 0;
  const n = Number(str);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function inferClassShift(className: string, colIdx: number): Shift {
  const upper = className.toUpperCase();
  if (DIURNO_CLASS_NAMES.includes(upper)) return 'diurno';
  if (NOTURNO_CLASS_NAMES.includes(upper)) return 'noturno';
  if (/^[6-9]/.test(upper)) return 'diurno';
  if (/^[1-3]/.test(upper)) return 'noturno';
  return colIdx < 14 ? 'diurno' : 'noturno';
}

export function inferTeacherArea(teacherCode: string, disciplines: string[]): ATPCArea {
  const code = teacherCode.toUpperCase();
  if (code.startsWith('HUM')) return 'Humanas';
  if (code.startsWith('LETRAS') || code.startsWith('ARTE') || code.startsWith('ED FIS')) {
    return 'Linguagens';
  }
  if (
    code.startsWith('MAT') ||
    code.startsWith('CIE') ||
    code.startsWith('BIO') ||
    code.startsWith('FIS') ||
    code.startsWith('QUI') ||
    code.startsWith('TECN')
  ) {
    return 'Exatas';
  }
  // Fallback based on disciplines
  const joined = disciplines.join(' ').toUpperCase();
  if (joined.includes('HIST') || joined.includes('GEOG') || joined.includes('FILO') || joined.includes('SOCI')) {
    return 'Humanas';
  }
  if (joined.includes('PORT') || joined.includes('INGL') || joined.includes('ARTE') || joined.includes('ED. F')) {
    return 'Linguagens';
  }
  return 'Exatas';
}

export function isPartialTeacherCode(teacherCode: string): boolean {
  const upper = teacherCode.trim().toUpperCase();
  return /\sP$/.test(upper) || upper.endsWith('(P)');
}

export function rebuildTeachersFromAttributions(
  attributions: AttributionItem[],
  rules: InstitutionalRulesConfig,
  existingTeachers?: TeacherProfile[]
): TeacherProfile[] {
  const existingMap = new Map<string, TeacherProfile>();
  existingTeachers?.forEach((t) => existingMap.set(t.code, t));

  const map = new Map<
    string,
    {
      diurno: number;
      noturno: number;
      disciplines: Set<string>;
      classes: Set<string>;
    }
  >();

  for (const item of attributions) {
    if (!item.teacherCode || item.weeklyCount <= 0) continue;
    const code = item.teacherCode.trim();
    if (!code) continue;
    let entry = map.get(code);
    if (!entry) {
      entry = { diurno: 0, noturno: 0, disciplines: new Set(), classes: new Set() };
      map.set(code, entry);
    }
    if (item.shift === 'diurno') entry.diurno += item.weeklyCount;
    else entry.noturno += item.weeklyCount;
    entry.disciplines.add(item.discipline);
    entry.classes.add(item.classId);
  }

  const teachers: TeacherProfile[] = [];
  for (const [code, data] of map.entries()) {
    const prev = existingMap.get(code);
    const shiftMode =
      data.diurno > 0 && data.noturno > 0
        ? 'ambos'
        : data.diurno > 0
        ? 'diurno'
        : 'noturno';
    const defaultAtpcShift: Shift =
      shiftMode === 'diurno'
        ? 'diurno'
        : shiftMode === 'noturno'
        ? 'noturno'
        : data.diurno >= data.noturno
        ? 'diurno'
        : 'noturno';

    const isPartial = isPartialTeacherCode(code);
    const disciplines = Array.from(data.disciplines);
    const area = prev?.area ?? inferTeacherArea(code, disciplines);
    const isTechnicalOnly =
      disciplines.length > 0 && disciplines.every((d) => isTechnicalDiscipline(d, rules));

    teachers.push({
      code,
      fullName: prev?.fullName,
      email: prev?.email,
      notes: prev?.notes,
      area,
      shiftMode,
      atpcShift: prev ? (shiftMode === 'ambos' ? prev.atpcShift : defaultAtpcShift) : defaultAtpcShift,
      isPartial,
      includeInAtpc: prev?.includeInAtpc ?? (isTechnicalOnly ? false : !isPartial || rules.partialGetsAtpc),
      includeInTutoria:
        prev?.includeInTutoria ?? (isTechnicalOnly ? false : !isPartial || rules.partialGetsTutoria),
      includeInIntDirigido:
        prev?.includeInIntDirigido ??
        (isTechnicalOnly ? false : !isPartial || rules.partialGetsIntDirigido),
      diurnoLessons: data.diurno,
      noturnoLessons: data.noturno,
      totalLessons: data.diurno + data.noturno,
      disciplines,
      classes: Array.from(data.classes),
      dailyWindows: prev?.dailyWindows,
      slotAvailability: prev?.slotAvailability,
    });
  }

  return teachers.sort((a, b) => a.code.localeCompare(b.code, 'pt-BR'));
}

export interface ImportedTeacherNameRow {
  code: string;
  fullName: string;
  email?: string;
  notes?: string;
}

export function parseTeacherNamesCsvText(rawText: string): ImportedTeacherNameRow[] {
  const clean = rawText.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const results: ImportedTeacherNameRow[] = [];

  for (const line of lines) {
    const sep = line.includes(';') ? ';' : line.includes('\t') ? '\t' : ',';
    const cols = line.split(sep).map((c) => c.trim());
    if (cols.length < 2) continue;
    const code = cols[0].toUpperCase();
    if (!code || code === 'CODIGO' || code === 'CÓDIGO' || code === 'DOCENTE') continue;
    const fullName = cols[1];
    if (!fullName) continue;
    results.push({
      code,
      fullName,
      email: cols[2] || undefined,
      notes: cols[3] || undefined,
    });
  }
  return results;
}

function parseGridRows(
  rows: unknown[][],
  fileName: string,
  sheetName: string,
  rules: InstitutionalRulesConfig
): ParsedMatrix {
  const warnings: string[] = [];
  if (rows.length < 2) {
    throw new Error('Planilha vazia ou sem cabeçalho de turmas na linha 1.');
  }

  // Row 0 contains class headers starting at column B (index 1)
  const headerRow = rows[0] ?? [];
  const classes: ClassGroup[] = [];
  const classColIndices: number[] = [];

  for (let c = 1; c < headerRow.length; c++) {
    const raw = normalizeText(headerRow[c]);
    if (!raw) break;
    const upper = raw.toUpperCase();
    if (upper.includes('TOTAL') || upper.includes('CALCULO')) break;
    const shift = inferClassShift(raw, c - 1);
    classes.push({
      id: raw,
      name: raw,
      shift,
      level: shift === 'diurno' ? 'Ensino Fundamental' : 'Ensino Médio',
      order: c - 1,
    });
    classColIndices.push(c);
  }

  if (classes.length === 0) {
    throw new Error('Nenhuma turma encontrada na linha 1 (colunas B em diante).');
  }

  const attributions: AttributionItem[] = [];
  const disciplinesSet = new Set<string>();

  let r = 1;
  while (r < rows.length) {
    const row = rows[r] ?? [];
    const colA = normalizeText(row[0]);
    const colAUpper = colA.toUpperCase();

    if (!colA || colAUpper === 'TOTAL' || colAUpper.startsWith('TOTAL ')) {
      r++;
      continue;
    }

    // Check if this row actually has any numeric counts in class columns
    let rowSum = 0;
    for (const colIdx of classColIndices) {
      rowSum += parseNumeric(row[colIdx]);
    }

    // Look at the next row for teacher codes
    const nextRow = rows[r + 1] ?? [];
    const nextColA = normalizeText(nextRow[0]);
    const hasTeacherRowBelow = nextColA === '' && r + 1 < rows.length;

    if (rowSum > 0) {
      disciplinesSet.add(colA);
      for (let i = 0; i < classes.length; i++) {
        const cls = classes[i];
        const colIdx = classColIndices[i];
        const count = parseNumeric(row[colIdx]);
        if (count <= 0) continue;

        const rawTeacher = hasTeacherRowBelow ? normalizeText(nextRow[colIdx]) : '';
        const teacherCode = rawTeacher ? rawTeacher : null;

        attributions.push({
          id: `${cls.id}__${colA}`,
          discipline: colA,
          classId: cls.id,
          shift: cls.shift,
          weeklyCount: count,
          teacherCode,
          originallyUnassigned: teacherCode === null,
        });
      }
    }

    r += hasTeacherRowBelow ? 2 : 1;
  }

  const totalLessons = attributions.reduce((acc, item) => acc + item.weeklyCount, 0);
  const unassignedLessonsCount = attributions
    .filter((a) => a.teacherCode === null)
    .reduce((acc, a) => acc + a.weeklyCount, 0);

  // Check per-class totals
  for (const cls of classes) {
    const sum = attributions
      .filter((a) => a.classId === cls.id)
      .reduce((acc, a) => acc + a.weeklyCount, 0);
    if (sum !== 35) {
      warnings.push(`Turma ${cls.id} soma ${sum} aulas semanais (esperado: 35).`);
    }
  }

  const teachers = rebuildTeachersFromAttributions(attributions, rules);

  return {
    fileName,
    sheetName,
    classes,
    disciplines: Array.from(disciplinesSet),
    attributions,
    teachers,
    totalLessons,
    unassignedLessonsCount,
    warnings,
  };
}

export function buildDefaultDisciplineRoomMap(
  disciplines: string[],
  existing: Record<string, string[]>
): Record<string, string[]> {
  const next: Record<string, string[]> = { ...existing };
  for (const d of disciplines) {
    const key = d.toUpperCase();
    if (!next[key] || next[key].length === 0) {
      next[key] = inferDefaultRoomsForDiscipline(d);
    }
  }
  return next;
}

export function buildDefaultTechnicalOverrides(
  attributions: AttributionItem[],
  existing: Record<string, boolean>
): Record<string, boolean> {
  const next: Record<string, boolean> = { ...existing };
  for (const a of attributions) {
    const key = a.discipline.toUpperCase().trim();
    if (next[key] === undefined && (a.originallyUnassigned || inferIsTechnicalDiscipline(a.discipline))) {
      next[key] = true;
    }
  }
  return next;
}

export async function parseAttributionFile(
  file: File,
  rules: InstitutionalRulesConfig
): Promise<ParsedMatrix> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.csv')) {
    const text = await file.text();
    return parseAttributionCsvText(text, file.name, rules);
  }

  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });

  const targetSheetName =
    workbook.SheetNames.find((n) => n.trim().toUpperCase() === 'NOVO') ??
    workbook.SheetNames[0];

  if (!targetSheetName) {
    throw new Error('Nenhuma aba encontrada no arquivo Excel.');
  }

  const worksheet = workbook.Sheets[targetSheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
    header: 1,
    defval: '',
    blankrows: true,
  });

  return parseGridRows(rows, file.name, targetSheetName, rules);
}

export function parseAttributionCsvText(
  csvText: string,
  fileName: string,
  rules: InstitutionalRulesConfig
): ParsedMatrix {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanText.split(/\r?\n/);
  const rows: unknown[][] = lines.map((line) => line.split(';'));
  return parseGridRows(rows, fileName, 'NOVO (CSV)', rules);
}
