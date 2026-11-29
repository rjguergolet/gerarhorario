import ExcelJS from 'exceljs';
import {
  DAYS_OF_WEEK,
  disciplineUsesThematicRoom,
  getAreaVisualStyle,
  getFixedRoomForClass,
  getTimeSlots,
  inferDisciplineArea,
} from '../constants/timetable';
import {
  ClassGroup,
  InstitutionalRulesConfig,
  ScheduleResult,
  TeacherProfile,
} from '../types/schedule';
import { getTeacherDayMealDisplaySlots } from './validator';

function getColLetter(colIndex1Based: number): string {
  let temp = '';
  let n = colIndex1Based;
  while (n > 0) {
    const rem = (n - 1) % 26;
    temp = String.fromCharCode(65 + rem) + temp;
    n = Math.floor((n - 1) / 26);
  }
  return temp;
}

function thinBorder(): Partial<ExcelJS.Borders> {
  return {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };
}

function headerStyle(cell: ExcelJS.Cell, bgHex = 'FF0F172A', fgHex = 'FFFFFFFF'): void {
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgHex } };
  cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: fgHex } };
  cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  cell.border = thinBorder();
}

export async function exportScheduleToExcel(
  schedule: ScheduleResult,
  teachers: TeacherProfile[],
  classes: ClassGroup[],
  rules: InstitutionalRulesConfig,
  fileName?: string
): Promise<void> {
  const timeSlots = getTimeSlots(rules);
  const profile = rules.schoolProfile;
  const schoolTitle = profile?.schoolName || 'Escola Estadual PEI';
  const yearLabel = profile?.academicYear || '2027';
  const scenarioLabel = profile?.scenarioName || 'Proposta Oficial';
  const resolvedFileName =
    fileName ||
    `Grade_Horaria_${schoolTitle.replace(/[^a-zA-Z0-9]+/g, '_')}_${yearLabel}.xlsx`;

  const wb = new ExcelJS.Workbook();
  wb.creator = schoolTitle;
  wb.created = new Date();

  const teacherMap = new Map(teachers.map((t) => [t.code, t]));

  // =========================================================================
  // ABA 1: GRADE GERAL (PROFESSORES)
  // =========================================================================
  const wsProf = wb.addWorksheet('Grade Geral (Professores)', {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 3 }],
  });

  const totalProfCols = 2 + teachers.length;
  const lastProfColLetter = getColLetter(totalProfCols);

  wsProf.mergeCells(`A1:${lastProfColLetter}1`);
  const titleCell = wsProf.getCell('A1');
  titleCell.value = `${schoolTitle.toUpperCase()} · GRADE HORÁRIA ${yearLabel} — PEI 7H (${scenarioLabel})`;
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  wsProf.getRow(1).height = 28;

  wsProf.mergeCells(`A2:${lastProfColLetter}2`);
  const subCell = wsProf.getCell('A2');
  const mgmtParts = [
    profile?.principalName ? `Direção: ${profile.principalName}` : '',
    profile?.coordinators ? `Coordenação: ${profile.coordinators}` : '',
    `Turmas: ${classes.length}`,
    `Aulas Alocadas: ${schedule.validation.totalPlaced}/${schedule.validation.totalExpected}`,
    `Choques: ${schedule.validation.classConflicts + schedule.validation.teacherConflicts + schedule.validation.roomConflicts}`,
    `Refeição 1h: ${schedule.validation.mealCompliancePct}%`,
  ].filter(Boolean);
  subCell.value = mgmtParts.join(' · ');
  subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF334155' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  wsProf.getRow(2).height = 20;

  const profHeaderRow = wsProf.getRow(3);
  profHeaderRow.height = 38;
  profHeaderRow.getCell(1).value = 'DIA';
  profHeaderRow.getCell(2).value = 'HORÁRIO';
  headerStyle(profHeaderRow.getCell(1), 'FF1E293B');
  headerStyle(profHeaderRow.getCell(2), 'FF1E293B');

  teachers.forEach((t, idx) => {
    const c = profHeaderRow.getCell(3 + idx);
    c.value = t.fullName
      ? `${t.code}\n${t.fullName} (${t.area.slice(0, 3).toUpperCase()})`
      : `${t.code}\n(${t.area.slice(0, 3).toUpperCase()})`;
    headerStyle(c, 'FF1E293B');
  });

  wsProf.getColumn(1).width = 13;
  wsProf.getColumn(2).width = 16;
  teachers.forEach((_, idx) => {
    wsProf.getColumn(3 + idx).width = 22;
  });

  const lessonByTeacher = new Map<string, typeof schedule.lessons[number]>();
  for (const l of schedule.lessons) {
    if (l.teacherCode) {
      lessonByTeacher.set(`${l.teacherCode}__${l.day}__${l.slot}`, l);
    }
  }
  const dutyByTeacher = new Map<string, typeof schedule.duties[number]>();
  for (const d of schedule.duties) {
    dutyByTeacher.set(`${d.teacherCode}__${d.day}__${d.slot}`, d);
  }

  const mealByTeacherDay = new Map<string, ReturnType<typeof getTeacherDayMealDisplaySlots>>();
  for (const t of teachers) {
    for (let d = 0; d < 5; d++) {
      mealByTeacherDay.set(
        `${t.code}__${d}`,
        getTeacherDayMealDisplaySlots(
          t,
          d,
          (slotIdx) =>
            lessonByTeacher.has(`${t.code}__${d}__${slotIdx}`) ||
            dutyByTeacher.has(`${t.code}__${d}__${slotIdx}`),
          timeSlots
        )
      );
    }
  }

  let currentRow = 4;
  const firstDataRow = currentRow;

  for (let day = 0; day < 5; day++) {
    const dayStartRow = currentRow;

    for (const slotMeta of timeSlots) {
      if (slotMeta.breakBefore) {
        const bRow = wsProf.getRow(currentRow);
        bRow.height = 16;
        bRow.getCell(1).value = DAYS_OF_WEEK[day].toUpperCase();
        bRow.getCell(2).value = slotMeta.breakBefore.split('·')[0].trim();
        for (let cIdx = 1; cIdx <= totalProfCols; cIdx++) {
          const cell = bRow.getCell(cIdx);
          if (cIdx > 2) cell.value = 'INTERVALO / TRANSIÇÃO';
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
          cell.font = { name: 'Calibri', size: 8, italic: true, color: { argb: 'FF64748B' } };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.border = thinBorder();
        }
        currentRow++;
      }

      const row = wsProf.getRow(currentRow);
      row.height = slotMeta.isDiurnoMealSlot || slotMeta.isNoturnoMealSlot ? 24 : 30;

      row.getCell(1).value = DAYS_OF_WEEK[day].toUpperCase();
      row.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      row.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      row.getCell(1).border = thinBorder();

      row.getCell(2).value = slotMeta.label;
      row.getCell(2).font = { name: 'Consolas', size: 9, bold: true, color: { argb: 'FF334155' } };
      row.getCell(2).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(2).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: {
          argb:
            slotMeta.isDiurnoMealSlot || slotMeta.isNoturnoMealSlot ? 'FFFEF9C3' : 'FFF8FAFC',
        },
      };
      row.getCell(2).border = thinBorder();

      teachers.forEach((t, idx) => {
        const cell = row.getCell(3 + idx);
        cell.border = thinBorder();
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

        const k = `${t.code}__${day}__${slotMeta.slotIndex}`;
        const lesson = lessonByTeacher.get(k);
        const duty = dutyByTeacher.get(k);

        if (lesson) {
          const area = inferDisciplineArea(lesson.discipline);
          const style = getAreaVisualStyle(
            lesson.discipline.toUpperCase().includes('ELETIVA') ? 'Eletiva' : area
          );
          const showRoom = disciplineUsesThematicRoom(lesson.discipline, rules);
          cell.value = showRoom
            ? `${lesson.classId} · ${lesson.discipline}\n${lesson.roomId}`
            : `${lesson.classId} · ${lesson.discipline}`;
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.excelHex } };
          cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF0F172A' } };
        } else if (duty) {
          cell.value = duty.label;
          const isMealDuty = duty.type === 'TUTORIA' || duty.type === 'INT_DIRIGIDO';
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: isMealDuty ? 'FFCCFBF1' : 'FFDBEAFE' },
          };
          cell.font = {
            name: 'Calibri',
            size: 9,
            bold: true,
            color: { argb: isMealDuty ? 'FF115E59' : 'FF1E3A8A' },
          };
        } else if (mealByTeacherDay.get(`${t.code}__${day}`)?.almocoSlot === slotMeta.slotIndex) {
          cell.value = 'ALMOÇO';
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF9C3' } };
          cell.font = { name: 'Calibri', size: 8, bold: true, color: { argb: 'FF78350F' } };
        } else if (mealByTeacherDay.get(`${t.code}__${day}`)?.jantarSlot === slotMeta.slotIndex) {
          cell.value = 'JANTAR';
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF9C3' } };
          cell.font = { name: 'Calibri', size: 8, bold: true, color: { argb: 'FF78350F' } };
        } else {
          cell.value = '';
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
        }
      });

      currentRow++;
    }

    const dayEndRow = currentRow - 1;
    wsProf.mergeCells(`A${dayStartRow}:A${dayEndRow}`);
  }

  const lastDataRow = currentRow - 1;

  const summarySpecs = [
    {
      label: 'Aulas Atribuídas (Semana)',
      formula: (col: string) => `=COUNTIF(${col}${firstDataRow}:${col}${lastDataRow},"*·*")`,
      bg: 'FFECFDF5',
    },
    {
      label: 'ATPC / Formação / Blocos',
      formula: (col: string) =>
        `=COUNTIF(${col}${firstDataRow}:${col}${lastDataRow},"*ATPC*")+COUNTIF(${col}${firstDataRow}:${col}${lastDataRow},"*ALINH*")+COUNTIF(${col}${firstDataRow}:${col}${lastDataRow},"*CLUBES*")+COUNTIF(${col}${firstDataRow}:${col}${lastDataRow},"*ATEND*")`,
      bg: 'FFEFF6FF',
    },
    {
      label: 'Tutoria + Int. Dirigido',
      formula: (col: string) =>
        `=COUNTIF(${col}${firstDataRow}:${col}${lastDataRow},"TUTORIA")+COUNTIF(${col}${firstDataRow}:${col}${lastDataRow},"INT. DIRIGIDO")`,
      bg: 'FFF0FDFA',
    },
    {
      label: 'Horas de Estudo / Janelas (Base 40h)',
      formula: (col: string, rIdx: number) =>
        `=MAX(0, 40-(${col}${rIdx - 3}+${col}${rIdx - 2}+${col}${rIdx - 1}))`,
      bg: 'FFF8FAFC',
    },
  ];

  summarySpecs.forEach((spec) => {
    const r = wsProf.getRow(currentRow);
    r.height = 22;
    wsProf.mergeCells(`A${currentRow}:B${currentRow}`);
    const labelCell = r.getCell(1);
    labelCell.value = spec.label;
    labelCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    labelCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: spec.bg } };
    labelCell.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };
    labelCell.border = thinBorder();
    r.getCell(2).border = thinBorder();

    teachers.forEach((_, idx) => {
      const colLetter = getColLetter(3 + idx);
      const cell = r.getCell(3 + idx);
      cell.value = { formula: spec.formula(colLetter, currentRow) };
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: spec.bg } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder();
    });
    currentRow++;
  });

  // =========================================================================
  // ABA 2: GRADE POR TURMA
  // =========================================================================
  const wsTurma = wb.addWorksheet('Grade por Turma', {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 2 }],
  });

  wsTurma.mergeCells('A1:G1');
  const tTitle = wsTurma.getCell('A1');
  tTitle.value = `${schoolTitle.toUpperCase()} · GRADE SEMANAL POR TURMA (${yearLabel} · ${scenarioLabel})`;
  tTitle.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
  tTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  tTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  wsTurma.getRow(1).height = 26;

  wsTurma.getColumn(1).width = 16;
  for (let d = 0; d < 5; d++) wsTurma.getColumn(2 + d).width = 25;
  wsTurma.getColumn(7).width = 16;

  const diurnoStart = timeSlots[0]?.shortTime || '07:00';
  const diurnoEnd = timeSlots[7]?.label.split('-')[1]?.trim() || '14:00';
  const noturnoStart = timeSlots[8]?.shortTime || '14:20';
  const noturnoEnd = timeSlots[15]?.label.split('-')[1]?.trim() || '21:20';

  let tRow = 3;
  for (const cls of classes) {
    wsTurma.mergeCells(`A${tRow}:F${tRow}`);
    const banner = wsTurma.getCell(`A${tRow}`);
    banner.value = `TURMA ${cls.name} — ${cls.level.toUpperCase()} (${cls.shift === 'diurno' ? `${diurnoStart} às ${diurnoEnd}` : `${noturnoStart} às ${noturnoEnd}`})`;
    headerStyle(banner, cls.shift === 'diurno' ? 'FF1E3A8A' : 'FF312E81');
    const countHeader = wsTurma.getCell(`G${tRow}`);
    countHeader.value = 'TOTAL AULAS';
    headerStyle(countHeader, 'FF0F172A');
    wsTurma.getRow(tRow).height = 24;
    tRow++;

    const hdr = wsTurma.getRow(tRow);
    hdr.height = 22;
    hdr.getCell(1).value = 'HORÁRIO';
    headerStyle(hdr.getCell(1), 'FF334155');
    DAYS_OF_WEEK.forEach((dName, dIdx) => {
      hdr.getCell(2 + dIdx).value = dName.toUpperCase();
      headerStyle(hdr.getCell(2 + dIdx), 'FF334155');
    });
    hdr.getCell(7).value = 'VERIFICAÇÃO';
    headerStyle(hdr.getCell(7), 'FF334155');
    tRow++;

    const classSlots = timeSlots.filter((s) =>
      cls.shift === 'diurno'
        ? s.isDiurnoClassSlot || s.isDiurnoMealSlot
        : s.isNoturnoClassSlot || s.isNoturnoMealSlot
    );

    const gridStartRow = tRow;
    for (const sMeta of classSlots) {
      const r = wsTurma.getRow(tRow);
      r.height = sMeta.isDiurnoMealSlot || sMeta.isNoturnoMealSlot ? 20 : 34;
      r.getCell(1).value = sMeta.label;
      r.getCell(1).font = { name: 'Consolas', size: 9, bold: true, color: { argb: 'FF334155' } };
      r.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
      r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      r.getCell(1).border = thinBorder();

      if (sMeta.isDiurnoMealSlot || sMeta.isNoturnoMealSlot) {
        for (let d = 0; d < 5; d++) {
          const c = r.getCell(2 + d);
          c.value = sMeta.isDiurnoMealSlot
            ? `ALMOÇO ESTUDANTES (${rules.timeStructure?.mealDurationMin ?? 50} min)`
            : `JANTAR ESTUDANTES (${rules.timeStructure?.mealDurationMin ?? 50} min)`;
          c.font = { name: 'Calibri', size: 8, italic: true, color: { argb: 'FF64748B' } };
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF9C3' } };
          c.alignment = { vertical: 'middle', horizontal: 'center' };
          c.border = thinBorder();
        }
      } else {
        for (let d = 0; d < 5; d++) {
          const c = r.getCell(2 + d);
          c.border = thinBorder();
          c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
          const lesson = schedule.lessons.find(
            (l) => l.classId === cls.id && l.day === d && l.slot === sMeta.slotIndex
          );
          if (lesson) {
            const area = inferDisciplineArea(lesson.discipline);
            const style = getAreaVisualStyle(
              lesson.discipline.toUpperCase().includes('ELETIVA') ? 'Eletiva' : area
            );
            const tProfile = lesson.teacherCode ? teacherMap.get(lesson.teacherCode) : undefined;
            const teacherLabel = tProfile?.fullName
              ? `${lesson.teacherCode} (${tProfile.fullName})`
              : lesson.teacherCode ?? 'SEM DOC.';
            const showRoom = disciplineUsesThematicRoom(lesson.discipline, rules);
            c.value = showRoom
              ? `${lesson.discipline}\n${teacherLabel} · ${lesson.roomId}`
              : `${lesson.discipline}\n${teacherLabel}`;
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.excelHex } };
            c.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF0F172A' } };
          } else {
            c.value = '—';
          }
        }
      }
      r.getCell(7).border = thinBorder();
      tRow++;
    }
    const gridEndRow = tRow - 1;

    wsTurma.mergeCells(`G${gridStartRow}:G${gridEndRow}`);
    const totalCell = wsTurma.getCell(`G${gridStartRow}`);
    totalCell.value = {
      formula: `=COUNTA(B${gridStartRow}:F${gridEndRow})-COUNTIF(B${gridStartRow}:F${gridEndRow},"*ESTUDANTES*")`,
    };
    totalCell.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF0F172A' } };
    totalCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
    totalCell.alignment = { vertical: 'middle', horizontal: 'center' };
    totalCell.border = thinBorder();

    tRow++;
  }

  // =========================================================================
  // ABA 3: OCUPAÇÃO DE SALAS
  // =========================================================================
  const wsRooms = wb.addWorksheet('Ocupação de Salas', {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 3 }],
  });

  const roomIds =
    rules.roomMode === 'fixed'
      ? classes.map((c) => getFixedRoomForClass(c.id))
      : rules.roomMode === 'hybrid'
      ? [
          ...rules.rooms.map((r) => r.id),
          ...classes.map((c) => getFixedRoomForClass(c.id)),
        ]
      : rules.rooms.map((r) => r.id);

  const uniqueRooms = Array.from(new Set(roomIds));
  const lastRoomCol = getColLetter(2 + uniqueRooms.length);

  wsRooms.mergeCells(`A1:${lastRoomCol}1`);
  wsRooms.getCell('A1').value = `${schoolTitle.toUpperCase()} · OCUPAÇÃO DE SALAS (${yearLabel} · Modo ${
    rules.roomMode === 'fixed' ? 'Sala Fixa' : rules.roomMode === 'hybrid' ? 'Híbrido' : 'Temático'
  })`;
  headerStyle(wsRooms.getCell('A1'), 'FF0F172A');
  wsRooms.getRow(1).height = 26;

  wsRooms.mergeCells(`A2:${lastRoomCol}2`);
  wsRooms.getCell('A2').value = `Cenário: ${scenarioLabel} · Total de salas monitoradas: ${uniqueRooms.length}`;
  wsRooms.getCell('A2').font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };
  wsRooms.getRow(2).height = 18;

  const rHdr = wsRooms.getRow(3);
  rHdr.height = 26;
  rHdr.getCell(1).value = 'DIA';
  rHdr.getCell(2).value = 'HORÁRIO';
  headerStyle(rHdr.getCell(1), 'FF1E293B');
  headerStyle(rHdr.getCell(2), 'FF1E293B');
  wsRooms.getColumn(1).width = 13;
  wsRooms.getColumn(2).width = 16;

  uniqueRooms.forEach((rm, idx) => {
    const c = rHdr.getCell(3 + idx);
    c.value = rm;
    headerStyle(c, 'FF334155');
    wsRooms.getColumn(3 + idx).width = 20;
  });

  const roomLookup = new Map<string, typeof schedule.lessons[number]>();
  for (const l of schedule.lessons) {
    roomLookup.set(`${l.roomId}__${l.day}__${l.slot}`, l);
  }

  let rCursor = 4;
  for (let day = 0; day < 5; day++) {
    const dayStart = rCursor;
    for (const sMeta of timeSlots) {
      if (sMeta.isDiurnoMealSlot || sMeta.isNoturnoMealSlot) continue;
      const r = wsRooms.getRow(rCursor);
      r.height = 26;
      r.getCell(1).value = DAYS_OF_WEEK[day].toUpperCase();
      r.getCell(1).font = { name: 'Calibri', size: 9, bold: true };
      r.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
      r.getCell(1).border = thinBorder();

      r.getCell(2).value = sMeta.label;
      r.getCell(2).font = { name: 'Consolas', size: 8, bold: true };
      r.getCell(2).alignment = { vertical: 'middle', horizontal: 'center' };
      r.getCell(2).border = thinBorder();

      uniqueRooms.forEach((rm, idx) => {
        const cell = r.getCell(3 + idx);
        cell.border = thinBorder();
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        const occupant = roomLookup.get(`${rm}__${day}__${sMeta.slotIndex}`);
        if (occupant) {
          cell.value = `${occupant.classId} · ${occupant.discipline}\n${occupant.teacherCode ?? 'SEM DOC.'}`;
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } };
          cell.font = { name: 'Calibri', size: 8, bold: true, color: { argb: 'FF0F172A' } };
        } else {
          cell.value = 'Livre';
          cell.font = { name: 'Calibri', size: 8, color: { argb: 'FF94A3B8' } };
        }
      });

      rCursor++;
    }
    if (rCursor - 1 >= dayStart) {
      wsRooms.mergeCells(`A${dayStart}:A${rCursor - 1}`);
    }
  }

  // =========================================================================
  // ABA 4: RESUMO E AUDITORIA
  // =========================================================================
  const wsAudit = wb.addWorksheet('Resumo e Auditoria');
  wsAudit.mergeCells('A1:J1');
  headerStyle(wsAudit.getCell('A1'), 'FF0F172A');
  wsAudit.getCell('A1').value = `${schoolTitle.toUpperCase()} · AUDITORIA DOCENTE E CONFORMIDADE — ${yearLabel}`;
  wsAudit.getRow(1).height = 26;

  const auditHeaders = [
    'Código',
    'Nome do Professor',
    'Área',
    'Turno',
    'Aulas Alocadas',
    'ATPC / Form.',
    'Tutoria',
    'Int. Dirigido',
    'Janelas Internas',
    '1h Refeição OK',
  ];
  const ah = wsAudit.getRow(2);
  ah.height = 24;
  auditHeaders.forEach((h, i) => {
    ah.getCell(1 + i).value = h;
    headerStyle(ah.getCell(1 + i), 'FF334155');
    wsAudit.getColumn(1 + i).width = i === 1 ? 26 : i === 0 ? 16 : 15;
  });

  schedule.validation.teacherMetrics.forEach((m, idx) => {
    const tProfile = teacherMap.get(m.teacherCode);
    const r = wsAudit.getRow(3 + idx);
    r.height = 20;
    const vals = [
      m.teacherCode,
      tProfile?.fullName || '—',
      m.area,
      m.shiftMode === 'ambos' ? 'Cruzado' : m.shiftMode === 'diurno' ? 'Diurno' : 'Noturno',
      m.assignedLessons,
      m.atpcSlots,
      m.tutoriaSlots,
      m.intDirigidoSlots,
      m.gapsCount,
      m.mealOkAllDays ? 'SIM (100%)' : `NÃO (${m.mealIssues.length})`,
    ];
    vals.forEach((v, ci) => {
      const c = r.getCell(1 + ci);
      c.value = v;
      c.border = thinBorder();
      c.alignment = { vertical: 'middle', horizontal: ci <= 1 ? 'left' : 'center' };
      c.font = { name: 'Calibri', size: 10, bold: ci === 0 };
      if (ci === 9) {
        c.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: m.mealOkAllDays ? 'FFDCFCE7' : 'FFFEE2E2' },
        };
      }
    });
  });

  const totAuditRowIdx = 3 + schedule.validation.teacherMetrics.length;
  const totAuditRow = wsAudit.getRow(totAuditRowIdx);
  totAuditRow.height = 22;
  totAuditRow.getCell(1).value = 'TOTAL GERAL';
  headerStyle(totAuditRow.getCell(1), 'FF1E293B');
  for (let ci = 2; ci <= 10; ci++) {
    const c = totAuditRow.getCell(ci);
    if (ci >= 5 && ci <= 9) {
      const colL = getColLetter(ci);
      c.value = { formula: `=SUM(${colL}3:${colL}${totAuditRowIdx - 1})` };
    } else {
      c.value = '';
    }
    headerStyle(c, 'FF1E293B');
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = resolvedFileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
