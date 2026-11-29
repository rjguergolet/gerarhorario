import {
  DAYS_OF_WEEK,
  DIURNO_SLOTS,
  NOTURNO_SLOTS,
  TIME_SLOTS,
  disciplineUsesThematicRoom,
  getFixedRoomForClass,
  getTimeSlots,
  inferDefaultRoomsForDiscipline,
  isDisciplineExemptFromTeacherClassDayLimit,
  isEletivaDiscipline,
  isTechnicalDiscipline,
} from '../constants/timetable';
import {
  AttributionItem,
  ConflictDetail,
  InstitutionalRulesConfig,
  LessonAssignment,
  ScheduleValidationReport,
  Shift,
  SpecificScheduleRule,
  SwapEvaluation,
  TeacherAuditMetric,
  TeacherDuty,
  TeacherProfile,
  TimeSlotMeta,
} from '../types/schedule';

export function getAllowedRoomsForDiscipline(
  discipline: string,
  rules: InstitutionalRulesConfig
): string[] {
  const key = discipline.toUpperCase();
  const mapped = rules.disciplineRoomMap[key];
  if (mapped && mapped.length > 0) return mapped;
  return inferDefaultRoomsForDiscipline(discipline);
}

export function isSlotValidForShift(slot: number, shift: 'diurno' | 'noturno'): boolean {
  return shift === 'diurno'
    ? (DIURNO_SLOTS as readonly number[]).includes(slot)
    : (NOTURNO_SLOTS as readonly number[]).includes(slot);
}

export function getMatchingSpecificRules(
  classId: string,
  shift: Shift,
  discipline: string,
  rules: InstitutionalRulesConfig
): SpecificScheduleRule[] {
  const discUpper = discipline.toUpperCase().trim();
  return (rules.specificRules ?? []).filter((r) => {
    if (r.classId && r.classId !== classId) return false;
    if (r.shift && r.shift !== shift) return false;
    if (r.discipline === '__ALL__') return true;
    if (r.discipline === '__TECHNICAL__') {
      return isTechnicalDiscipline(discipline, rules);
    }
    return r.discipline.toUpperCase().trim() === discUpper;
  });
}

export function isDayAndSlotAllowedBySpecificRules(
  classId: string,
  shift: Shift,
  discipline: string,
  day: number,
  slot: number,
  rules: InstitutionalRulesConfig
): { ok: boolean; reason?: string } {
  const matching = getMatchingSpecificRules(classId, shift, discipline, rules);
  for (const r of matching) {
    if (r.allowedDays.length > 0 && !r.allowedDays.includes(day)) {
      const dayLabels = r.allowedDays.map((d) => DAYS_OF_WEEK[d]).join(', ');
      return {
        ok: false,
        reason: `${discipline} (${classId}) exige alocação apenas em: ${dayLabels}`,
      };
    }
    if (r.allowedSlots && r.allowedSlots.length > 0 && !r.allowedSlots.includes(slot)) {
      return {
        ok: false,
        reason: `${discipline} (${classId}) está restrita a horários específicos configurados`,
      };
    }
  }
  return { ok: true };
}

function formatMinShort(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function checkTeacherDayMealAndSpan(
  teacher: TeacherProfile | undefined,
  daySlotsBusy: Set<number>,
  dayMealDutySlots: Set<number>,
  enforce9hSpan: boolean,
  enforce1hMeal: boolean,
  day?: number,
  timeSlots: TimeSlotMeta[] = TIME_SLOTS,
  maxDailySpanMin = 540
): {
  spanOk: boolean;
  spanMin: number;
  mealOk: boolean;
  mealIssues: string[];
  windowOk: boolean;
  windowIssue?: string;
} {
  const allOccupied = new Set<number>([...daySlotsBusy, ...dayMealDutySlots]);
  if (allOccupied.size === 0) {
    return { spanOk: true, spanMin: 0, mealOk: true, mealIssues: [], windowOk: true };
  }

  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const s of allOccupied) {
    const meta = timeSlots[s];
    if (!meta) continue;
    if (meta.startMin < minStart) minStart = meta.startMin;
    if (meta.endMin > maxEnd) maxEnd = meta.endMin;
  }

  const spanMin = maxEnd - minStart;
  const spanOk = !enforce9hSpan || spanMin <= maxDailySpanMin;

  let windowOk = true;
  let windowIssue: string | undefined;
  if (day !== undefined && teacher?.dailyWindows?.[day]?.enabled) {
    const win = teacher.dailyWindows[day];
    if (win.startMin < 0 || win.endMin < 0) {
      windowOk = false;
      windowIssue = `Docente com folga / indisponível na ${DAYS_OF_WEEK[day]}`;
    } else if (minStart < win.startMin || maxEnd > win.endMin) {
      windowOk = false;
      windowIssue = `Fora do horário configurado (${formatMinShort(win.startMin)}–${formatMinShort(win.endMin)})`;
    }
  }

  if (windowOk && day !== undefined && teacher?.slotAvailability) {
    for (const s of allOccupied) {
      if (teacher.slotAvailability[`${day}_${s}`] === 'blocked') {
        windowOk = false;
        windowIssue = `Horário ${timeSlots[s]?.shortTime ?? s} bloqueado na matriz de disponibilidade`;
        break;
      }
    }
  }

  const mealIssues: string[] = [];
  if (enforce1hMeal) {
    // Midday (slots 4=10:40-11:30, 5=11:30-12:20, 6=12:20-13:10)
    const hasMiddayDuty = dayMealDutySlots.has(5);
    if (hasMiddayDuty) {
      const slot4Busy = daySlotsBusy.has(4);
      const slot6Busy = daySlotsBusy.has(6);
      if (slot4Busy && slot6Busy) {
        mealIssues.push(
          `Tutoria/Int. Dirigido em ${timeSlots[5]?.shortTime ?? '11:30'} sem 5ª ou 6ª aula livre`
        );
      }
    }

    // Dinner (slots 12=18:00-18:50, 13=18:50-19:40, 14=19:40-20:30)
    const hasDinnerDuty = dayMealDutySlots.has(13);
    if (hasDinnerDuty) {
      const slot12Busy = daySlotsBusy.has(12);
      const slot14Busy = daySlotsBusy.has(14);
      if (slot12Busy && slot14Busy) {
        mealIssues.push(
          `Tutoria/Int. Dirigido em ${timeSlots[13]?.shortTime ?? '18:50'} sem 5ª ou 6ª aula livre`
        );
      }
    }
  }

  return {
    spanOk,
    spanMin,
    mealOk: mealIssues.length === 0,
    mealIssues,
    windowOk,
    windowIssue,
  };
}

export interface TeacherDayMealDisplay {
  almocoSlot: number | null;
  jantarSlot: number | null;
}

/**
 * Computes which slot(s) represent the teacher's lunch (ALMOÇO) and dinner (JANTAR)
 * on a given day so meal breaks remain visible every day — including days when the
 * anchor meal slot (5 or 13) is occupied by Tutoria / Intervalo Dirigido and the
 * teacher eats in the adjacent free slot (4/6 or 12/14).
 */
export function getTeacherDayMealDisplaySlots(
  teacher: TeacherProfile,
  day: number,
  isSlotOccupied: (slot: number) => boolean,
  timeSlots: TimeSlotMeta[] = TIME_SLOTS
): TeacherDayMealDisplay {
  const win = teacher.dailyWindows?.[day];
  const isOffDay = Boolean(win?.enabled && (win.startMin < 0 || win.endMin < 0));
  if (isOffDay) {
    return { almocoSlot: null, jantarSlot: null };
  }

  const slotAllowedForMeal = (slotIdx: number): boolean => {
    const meta = timeSlots[slotIdx];
    if (!meta) return false;
    if (teacher.slotAvailability?.[`${day}_${slotIdx}`] === 'blocked') return false;
    if (win?.enabled) {
      if (meta.startMin < win.startMin || meta.endMin > win.endMin) return false;
    }
    return true;
  };

  let almocoSlot: number | null = null;
  const worksMidday =
    teacher.shiftMode !== 'noturno' &&
    (!win?.enabled ||
      Boolean(
        timeSlots[5] &&
          win.startMin <= timeSlots[5].startMin &&
          win.endMin >= timeSlots[5].endMin
      ));

  if (worksMidday) {
    if (!isSlotOccupied(5) && slotAllowedForMeal(5)) {
      almocoSlot = 5;
    } else if (!isSlotOccupied(6) && slotAllowedForMeal(6)) {
      almocoSlot = 6;
    } else if (!isSlotOccupied(4) && slotAllowedForMeal(4)) {
      almocoSlot = 4;
    }
  }

  let jantarSlot: number | null = null;
  const worksEvening =
    teacher.shiftMode !== 'diurno' &&
    (!win?.enabled ||
      Boolean(
        timeSlots[13] &&
          win.startMin <= timeSlots[13].startMin &&
          win.endMin >= timeSlots[13].endMin
      ));

  if (worksEvening) {
    if (!isSlotOccupied(13) && slotAllowedForMeal(13)) {
      jantarSlot = 13;
    } else if (!isSlotOccupied(14) && slotAllowedForMeal(14)) {
      jantarSlot = 14;
    } else if (!isSlotOccupied(12) && slotAllowedForMeal(12)) {
      jantarSlot = 12;
    }
  }

  return { almocoSlot, jantarSlot };
}

export function validateSchedule(
  lessons: LessonAssignment[],
  duties: TeacherDuty[],
  attributions: AttributionItem[],
  teachers: TeacherProfile[],
  rules: InstitutionalRulesConfig
): ScheduleValidationReport {
  const timeSlots = getTimeSlots(rules);
  const maxSpanMin = rules.timeStructure?.maxDailySpanMin ?? 540;
  const maxDiscPerDay = Math.max(1, rules.maxConsecutiveSameDiscipline || 2);
  const conflicts: ConflictDetail[] = [];
  const teacherMap = new Map<string, TeacherProfile>();
  teachers.forEach((t) => teacherMap.set(t.code, t));

  // 1. Class conflicts
  let classConflicts = 0;
  const classSlotMap = new Map<string, LessonAssignment[]>();
  for (const l of lessons) {
    const key = `${l.classId}__${l.day}__${l.slot}`;
    const list = classSlotMap.get(key) ?? [];
    list.push(l);
    classSlotMap.set(key, list);
  }
  for (const [key, list] of classSlotMap.entries()) {
    if (list.length > 1) {
      classConflicts += list.length - 1;
      const [cid, d, s] = key.split('__');
      conflicts.push({
        type: 'class',
        message: `Choque de turma ${cid} em ${DAYS_OF_WEEK[Number(d)]} (${timeSlots[Number(s)]?.label})`,
        day: Number(d),
        slot: Number(s),
        entityId: cid,
      });
    }
  }

  // 2. Teacher conflicts
  let teacherConflicts = 0;
  const teacherSlotMap = new Map<string, string[]>();
  for (const l of lessons) {
    if (!l.teacherCode) continue;
    const key = `${l.teacherCode}__${l.day}__${l.slot}`;
    const list = teacherSlotMap.get(key) ?? [];
    list.push(`${l.classId} (${l.discipline})`);
    teacherSlotMap.set(key, list);
  }
  for (const d of duties) {
    const key = `${d.teacherCode}__${d.day}__${d.slot}`;
    const list = teacherSlotMap.get(key) ?? [];
    list.push(d.label);
    teacherSlotMap.set(key, list);
  }
  for (const [key, list] of teacherSlotMap.entries()) {
    if (list.length > 1) {
      teacherConflicts += list.length - 1;
      const [tc, d, s] = key.split('__');
      conflicts.push({
        type: 'teacher',
        message: `Choque do docente ${tc} em ${DAYS_OF_WEEK[Number(d)]} (${timeSlots[Number(s)]?.label}): ${list.join(' + ')}`,
        day: Number(d),
        slot: Number(s),
        entityId: tc,
      });
    }
  }

  // 3. Room conflicts (for lessons assigned to thematic/shared rooms)
  let roomConflicts = 0;
  if (rules.roomMode !== 'fixed' && !rules.ignoreThematicRooms) {
    const roomSlotMap = new Map<string, LessonAssignment[]>();
    for (const l of lessons) {
      if (!disciplineUsesThematicRoom(l.discipline, rules)) continue;
      const key = `${l.roomId}__${l.day}__${l.slot}`;
      const list = roomSlotMap.get(key) ?? [];
      list.push(l);
      roomSlotMap.set(key, list);
    }
    for (const [key, list] of roomSlotMap.entries()) {
      if (list.length > 1) {
        roomConflicts += list.length - 1;
        const [rm, d, s] = key.split('__');
        conflicts.push({
          type: 'room',
          message: `Choque na sala ${rm} em ${DAYS_OF_WEEK[Number(d)]} (${timeSlots[Number(s)]?.label})`,
          day: Number(d),
          slot: Number(s),
          entityId: rm,
        });
      }
    }
  }

  // 4. Shift violations
  let shiftViolations = 0;
  for (const l of lessons) {
    if (!isSlotValidForShift(l.slot, l.shift)) {
      shiftViolations++;
      conflicts.push({
        type: 'shift',
        message: `Turma ${l.classId} (${l.shift}) alocada fora do turno em ${DAYS_OF_WEEK[l.day]} ${timeSlots[l.slot]?.label}`,
        day: l.day,
        slot: l.slot,
        entityId: l.classId,
      });
    }
  }

  // 4B. Max lessons per teacher/discipline in the same class on the same day
  let teacherClassDayViolations = 0;
  const classTeacherDayCount = new Map<string, number>();
  const classDiscDayCount = new Map<string, number>();
  for (const l of lessons) {
    if (l.teacherCode && !isDisciplineExemptFromTeacherClassDayLimit(l.discipline, rules)) {
      const tk = `${l.classId}__${l.teacherCode}__${l.day}`;
      classTeacherDayCount.set(tk, (classTeacherDayCount.get(tk) ?? 0) + 1);
    }
    const dk = `${l.classId}__${l.discipline}__${l.day}`;
    classDiscDayCount.set(dk, (classDiscDayCount.get(dk) ?? 0) + 1);
  }
  if (rules.enforceMax2TeacherPerClassDay) {
    for (const [key, count] of classTeacherDayCount.entries()) {
      if (count > 2) {
        teacherClassDayViolations += count - 2;
        const [cid, tc, d] = key.split('__');
        conflicts.push({
          type: 'teacher_class_day',
          message: `${tc} possui ${count} aulas regulares na turma ${cid} na ${DAYS_OF_WEEK[Number(d)]} (máximo permitido: 2)`,
          day: Number(d),
          entityId: tc,
        });
      }
    }
  }
  for (const [key, count] of classDiscDayCount.entries()) {
    if (count > maxDiscPerDay) {
      teacherClassDayViolations += count - maxDiscPerDay;
      const [cid, disc, d] = key.split('__');
      conflicts.push({
        type: 'teacher_class_day',
        message: `${cid} possui ${count} aulas de ${disc} na ${DAYS_OF_WEEK[Number(d)]} (máximo permitido: ${maxDiscPerDay})`,
        day: Number(d),
        entityId: cid,
      });
    }
  }

  // 4D. Specific Day/Slot Schedule Rules
  let specificRuleViolations = 0;
  if ((rules.specificRules?.length ?? 0) > 0) {
    for (const l of lessons) {
      const check = isDayAndSlotAllowedBySpecificRules(
        l.classId,
        l.shift,
        l.discipline,
        l.day,
        l.slot,
        rules
      );
      if (!check.ok) {
        specificRuleViolations++;
        conflicts.push({
          type: 'specific_rule',
          message: `${check.reason} (alocada em ${DAYS_OF_WEEK[l.day]} ${timeSlots[l.slot]?.shortTime})`,
          day: l.day,
          slot: l.slot,
          entityId: l.classId,
        });
      }
    }
  }

  // 4C. Synchronized Eletivas by segment
  let eletivaConflicts = 0;
  if (rules.syncEletivasBySegment) {
    for (const shift of ['diurno', 'noturno'] as const) {
      const eletivas = lessons.filter(
        (l) => l.shift === shift && isEletivaDiscipline(l.discipline)
      );
      if (eletivas.length === 0) continue;
      const byClass = new Map<string, string[]>();
      for (const el of eletivas) {
        const list = byClass.get(el.classId) ?? [];
        list.push(`${el.day}:${el.slot}`);
        byClass.set(el.classId, list);
      }
      const signatures = new Set<string>();
      for (const list of byClass.values()) {
        list.sort();
        signatures.add(list.join(','));
      }
      if (signatures.size > 1) {
        eletivaConflicts += signatures.size - 1;
        conflicts.push({
          type: 'eletiva',
          message: `Eletivas do ${
            shift === 'diurno' ? 'Ensino Fundamental (Diurno)' : 'Ensino Médio (Vesp./Noturno)'
          } estão em dias/horários diferentes (${signatures.size} horários distintos).`,
          entityId: shift,
        });
      }
    }
  }

  // 5. Meal, Span, Gaps per Teacher
  let mealViolations = 0;
  let spanViolations = 0;
  let totalTeacherGaps = 0;
  let teachersMealOk = 0;
  const teacherMetrics: TeacherAuditMetric[] = [];

  for (const t of teachers) {
    const tLessons = lessons.filter((l) => l.teacherCode === t.code);
    const tDuties = duties.filter((d) => d.teacherCode === t.code);

    let maxDailySpanMin = 0;
    let gapsCount = 0;
    let studyFreeSlots = 0;
    const mealIssues: string[] = [];

    for (let day = 0; day < 5; day++) {
      const busyNonMeal = new Set<number>();
      const mealDuties = new Set<number>();

      for (const l of tLessons) {
        if (l.day === day) busyNonMeal.add(l.slot);
      }
      for (const dt of tDuties) {
        if (dt.day === day) {
          if (dt.slot === 5 || dt.slot === 13) mealDuties.add(dt.slot);
          else busyNonMeal.add(dt.slot);
        }
      }

      const check = checkTeacherDayMealAndSpan(
        t,
        busyNonMeal,
        mealDuties,
        rules.enforce9hSpan,
        rules.enforce1hMeal,
        day,
        timeSlots,
        maxSpanMin
      );

      if (check.spanMin > maxDailySpanMin) maxDailySpanMin = check.spanMin;
      if (!check.spanOk) {
        spanViolations++;
        conflicts.push({
          type: 'span',
          message: `${t.code} excede ${(maxSpanMin / 60).toFixed(1)}h na ${DAYS_OF_WEEK[day]} (${Math.round((check.spanMin / 60) * 10) / 10}h)`,
          day,
          entityId: t.code,
        });
      }
      if (!check.windowOk && check.windowIssue) {
        spanViolations++;
        conflicts.push({
          type: 'span',
          message: `${t.code} (${DAYS_OF_WEEK[day]}): ${check.windowIssue}`,
          day,
          entityId: t.code,
        });
      }
      if (!check.mealOk) {
        mealViolations++;
        check.mealIssues.forEach((msg) => {
          const full = `${DAYS_OF_WEEK[day]}: ${msg}`;
          mealIssues.push(full);
          conflicts.push({
            type: 'meal',
            message: `${t.code} — ${full}`,
            day,
            entityId: t.code,
          });
        });
      }

      // Count internal gaps (excluding meal slots 5 and 13 and excluding 1 allowed meal buffer slot)
      const allDay = new Set<number>([...busyNonMeal, ...mealDuties]);
      if (allDay.size > 0) {
        const minS = Math.min(...allDay);
        const maxS = Math.max(...allDay);
        let dayGaps = 0;
        let usedLunchBuffer = false;
        let usedDinnerBuffer = false;
        for (let s = minS + 1; s < maxS; s++) {
          if (allDay.has(s)) continue;
          if (s === 5 || s === 13) continue;
          if ((s === 4 || s === 6) && !usedLunchBuffer) {
            usedLunchBuffer = true;
            studyFreeSlots++;
            continue;
          }
          if ((s === 12 || s === 14) && !usedDinnerBuffer) {
            usedDinnerBuffer = true;
            studyFreeSlots++;
            continue;
          }
          dayGaps++;
          studyFreeSlots++;
        }
        gapsCount += dayGaps;
      }
    }

    totalTeacherGaps += gapsCount;
    const mealOkAllDays = mealIssues.length === 0;
    if (mealOkAllDays) teachersMealOk++;

    teacherMetrics.push({
      teacherCode: t.code,
      area: t.area,
      shiftMode: t.shiftMode,
      assignedLessons: tLessons.length,
      atpcSlots: tDuties.filter(
        (d) =>
          d.type === 'ATPCG' ||
          d.type === 'ATPCA' ||
          d.type === 'ALINHAMENTO' ||
          d.type === 'CLUBES' ||
          d.type === 'ALINHAMENTO_GESTAO' ||
          d.type === 'ATENDIMENTO'
      ).length,
      tutoriaSlots: tDuties.filter((d) => d.type === 'TUTORIA').length,
      intDirigidoSlots: tDuties.filter((d) => d.type === 'INT_DIRIGIDO').length,
      gapsCount,
      studyFreeSlots,
      maxDailySpanMin,
      mealOkAllDays,
      mealIssues,
    });
  }

  // 6. Double lessons & totals
  const totalExpected = attributions.reduce((acc, a) => acc + a.weeklyCount, 0);
  const totalPlaced = lessons.length;
  const unplacedCount = Math.max(0, totalExpected - totalPlaced);

  let eligibleDoubleBlocks = 0;
  let doubleLessonsCount = 0;

  for (const attr of attributions) {
    if (attr.weeklyCount < 2) continue;
    const targetDoubles = Math.floor(attr.weeklyCount / 2);
    eligibleDoubleBlocks += targetDoubles;

    const attrLessons = lessons.filter((l) => l.attributionId === attr.id);
    let foundDoubles = 0;
    for (let day = 0; day < 5; day++) {
      const daySlots = attrLessons
        .filter((l) => l.day === day)
        .map((l) => l.slot)
        .sort((a, b) => a - b);
      for (let i = 0; i < daySlots.length - 1; i++) {
        const a = daySlots[i];
        const b = daySlots[i + 1];
        if (b - a === 1 && a !== 4 && a !== 12) {
          foundDoubles++;
          i++;
        }
      }
    }
    doubleLessonsCount += Math.min(targetDoubles, foundDoubles);
  }

  const doubleRatePct =
    eligibleDoubleBlocks > 0
      ? Math.round((doubleLessonsCount / eligibleDoubleBlocks) * 100)
      : 100;

  const mealCompliancePct =
    teachers.length > 0 ? Math.round((teachersMealOk / teachers.length) * 100) : 100;

  const isValid =
    classConflicts === 0 &&
    teacherConflicts === 0 &&
    roomConflicts === 0 &&
    mealViolations === 0 &&
    spanViolations === 0 &&
    shiftViolations === 0 &&
    eletivaConflicts === 0 &&
    teacherClassDayViolations === 0 &&
    specificRuleViolations === 0 &&
    unplacedCount === 0;

  return {
    classConflicts,
    teacherConflicts,
    roomConflicts,
    mealViolations,
    spanViolations,
    shiftViolations,
    eletivaConflicts,
    teacherClassDayViolations,
    specificRuleViolations,
    unplacedCount,
    totalPlaced,
    totalExpected,
    doubleLessonsCount,
    eligibleDoubleBlocks,
    doubleRatePct,
    totalTeacherGaps,
    mealCompliancePct,
    conflicts,
    teacherMetrics,
    isValid,
  };
}

/**
 * Evaluates moving lessonA to (targetDay, targetSlot) within lessonA's class
 * (or swapping with whatever lessonB is in lessonA's class at (targetDay, targetSlot)).
 */
export function evaluateClassSlotMove(
  lessons: LessonAssignment[],
  duties: TeacherDuty[],
  lessonA: LessonAssignment,
  targetDay: number,
  targetSlot: number,
  teachers: TeacherProfile[],
  rules: InstitutionalRulesConfig
): SwapEvaluation {
  const timeSlots = getTimeSlots(rules);
  const maxSpanMin = rules.timeStructure?.maxDailySpanMin ?? 540;
  const maxDiscPerDay = Math.max(1, rules.maxConsecutiveSameDiscipline || 2);

  if (lessonA.isLocked) {
    return {
      valid: false,
      reason: 'Esta aula está travada (cadeado ativo). Destrave antes de mover.',
      isSwap: false,
    };
  }

  if (lessonA.day === targetDay && lessonA.slot === targetSlot) {
    return { valid: false, reason: 'Horário atual selecionado.', isSwap: false };
  }

  if (!isSlotValidForShift(targetSlot, lessonA.shift)) {
    return {
      valid: false,
      reason: `Horário não pertence ao turno ${lessonA.shift === 'diurno' ? 'Diurno' : 'Vespertino/Noturno'}.`,
      isSwap: false,
    };
  }

  const teacherMap = new Map<string, TeacherProfile>();
  teachers.forEach((t) => teacherMap.set(t.code, t));

  const lessonB = lessons.find(
    (l) => l.classId === lessonA.classId && l.day === targetDay && l.slot === targetSlot
  );

  if (lessonB?.isLocked) {
    return {
      valid: false,
      reason: `A aula de destino (${lessonB.discipline}) está travada. Destrave antes de trocar.`,
      isSwap: true,
    };
  }

  const ruleCheckA = isDayAndSlotAllowedBySpecificRules(
    lessonA.classId,
    lessonA.shift,
    lessonA.discipline,
    targetDay,
    targetSlot,
    rules
  );
  if (!ruleCheckA.ok) {
    return {
      valid: false,
      reason: ruleCheckA.reason,
      isSwap: Boolean(lessonB),
    };
  }

  if (lessonB) {
    const ruleCheckB = isDayAndSlotAllowedBySpecificRules(
      lessonB.classId,
      lessonB.shift,
      lessonB.discipline,
      lessonA.day,
      lessonA.slot,
      rules
    );
    if (!ruleCheckB.ok) {
      return {
        valid: false,
        reason: `Na troca: ${ruleCheckB.reason}`,
        isSwap: true,
      };
    }
  }

  if (
    rules.syncEletivasBySegment &&
    (isEletivaDiscipline(lessonA.discipline) || (lessonB && isEletivaDiscipline(lessonB.discipline)))
  ) {
    return {
      valid: false,
      reason: 'Eletivas devem permanecer sincronizadas no mesmo dia e horário em todo o segmento.',
      isSwap: Boolean(lessonB),
    };
  }

  // Build simulated lessons array without A and B
  const others = lessons.filter(
    (l) => l.id !== lessonA.id && (!lessonB || l.id !== lessonB.id)
  );

  // Check teacher A availability at (targetDay, targetSlot)
  if (lessonA.teacherCode) {
    const teacherProfileA = teacherMap.get(lessonA.teacherCode);
    const busyLesson = others.find(
      (l) => l.teacherCode === lessonA.teacherCode && l.day === targetDay && l.slot === targetSlot
    );
    if (busyLesson) {
      return {
        valid: false,
        reason: `${lessonA.teacherCode} já está em aula na turma ${busyLesson.classId} (${busyLesson.discipline}).`,
        isSwap: Boolean(lessonB),
      };
    }
    const busyDuty = duties.find(
      (d) => d.teacherCode === lessonA.teacherCode && d.day === targetDay && d.slot === targetSlot
    );
    if (busyDuty) {
      return {
        valid: false,
        reason: `${lessonA.teacherCode} possui ${busyDuty.label} neste horário.`,
        isSwap: Boolean(lessonB),
      };
    }
    if (teacherProfileA?.shiftMode === 'diurno' && targetSlot >= 8) {
      return {
        valid: false,
        reason: `${lessonA.teacherCode} atua exclusivamente no turno Diurno.`,
        isSwap: Boolean(lessonB),
      };
    }
    if (teacherProfileA?.shiftMode === 'noturno' && targetSlot <= 7) {
      return {
        valid: false,
        reason: `${lessonA.teacherCode} atua exclusivamente no turno Noturno.`,
        isSwap: Boolean(lessonB),
      };
    }
  }

  // Check teacher B availability at (lessonA.day, lessonA.slot)
  if (lessonB && lessonB.teacherCode) {
    const teacherProfileB = teacherMap.get(lessonB.teacherCode);
    const busyLesson = others.find(
      (l) =>
        l.teacherCode === lessonB.teacherCode &&
        l.day === lessonA.day &&
        l.slot === lessonA.slot
    );
    if (busyLesson) {
      return {
        valid: false,
        reason: `Na troca, ${lessonB.teacherCode} já está na turma ${busyLesson.classId} na ${DAYS_OF_WEEK[lessonA.day]} às ${timeSlots[lessonA.slot]?.shortTime}.`,
        isSwap: true,
      };
    }
    const busyDuty = duties.find(
      (d) =>
        d.teacherCode === lessonB.teacherCode &&
        d.day === lessonA.day &&
        d.slot === lessonA.slot
    );
    if (busyDuty) {
      return {
        valid: false,
        reason: `Na troca, ${lessonB.teacherCode} possui ${busyDuty.label} no horário de origem.`,
        isSwap: true,
      };
    }
    if (teacherProfileB?.shiftMode === 'diurno' && lessonA.slot >= 8) {
      return {
        valid: false,
        reason: `${lessonB.teacherCode} atua exclusivamente no turno Diurno.`,
        isSwap: true,
      };
    }
    if (teacherProfileB?.shiftMode === 'noturno' && lessonA.slot <= 7) {
      return {
        valid: false,
        reason: `${lessonB.teacherCode} atua exclusivamente no turno Noturno.`,
        isSwap: true,
      };
    }
  }

  // Room assignment per discipline & roomMode (fixed | thematic | hybrid)
  let chosenRoomA: string | undefined;
  let chosenRoomB: string | undefined;

  if (!disciplineUsesThematicRoom(lessonA.discipline, rules)) {
    chosenRoomA = getFixedRoomForClass(lessonA.classId);
  } else {
    const allowedRoomsA = getAllowedRoomsForDiscipline(lessonA.discipline, rules);
    const occupiedRoomsAtTarget = new Set(
      others
        .filter(
          (l) =>
            l.day === targetDay &&
            l.slot === targetSlot &&
            disciplineUsesThematicRoom(l.discipline, rules)
        )
        .map((l) => l.roomId)
    );
    chosenRoomA = !occupiedRoomsAtTarget.has(lessonA.roomId) && allowedRoomsA.includes(lessonA.roomId)
      ? lessonA.roomId
      : allowedRoomsA.find((r) => !occupiedRoomsAtTarget.has(r));

    if (!chosenRoomA) {
      return {
        valid: false,
        reason: `Todas as salas compatíveis com ${lessonA.discipline} (${allowedRoomsA.join(', ')}) estão ocupadas neste horário.`,
        isSwap: Boolean(lessonB),
      };
    }
  }

  if (lessonB) {
    if (!disciplineUsesThematicRoom(lessonB.discipline, rules)) {
      chosenRoomB = getFixedRoomForClass(lessonB.classId);
    } else {
      const allowedRoomsB = getAllowedRoomsForDiscipline(lessonB.discipline, rules);
      const occupiedRoomsAtOrigin = new Set(
        others
          .filter(
            (l) =>
              l.day === lessonA.day &&
              l.slot === lessonA.slot &&
              disciplineUsesThematicRoom(l.discipline, rules)
          )
          .map((l) => l.roomId)
      );
      chosenRoomB = !occupiedRoomsAtOrigin.has(lessonB.roomId) && allowedRoomsB.includes(lessonB.roomId)
        ? lessonB.roomId
        : allowedRoomsB.find((r) => !occupiedRoomsAtOrigin.has(r));

      if (!chosenRoomB) {
        return {
          valid: false,
          reason: `Na troca, nenhuma sala compatível com ${lessonB.discipline} (${allowedRoomsB.join(', ')}) está livre no horário de origem.`,
          isSwap: true,
        };
      }
    }
  }

  // Simulate updated lessons for impacted teachers & class daily limits
  const impactedTeachers = new Set<string>();
  if (lessonA.teacherCode) impactedTeachers.add(lessonA.teacherCode);
  if (lessonB?.teacherCode) impactedTeachers.add(lessonB.teacherCode);

  const simulated = [
    ...others,
    { ...lessonA, day: targetDay, slot: targetSlot, roomId: chosenRoomA },
    ...(lessonB && chosenRoomB
      ? [{ ...lessonB, day: lessonA.day, slot: lessonA.slot, roomId: chosenRoomB }]
      : []),
  ];

  // Check max lessons per discipline & per teacher in the class on targetDay and lessonA.day
  for (const checkDay of [lessonA.day, targetDay]) {
    const classLessonsOnDay = simulated.filter(
      (l) => l.classId === lessonA.classId && l.day === checkDay
    );
    const discCounts = new Map<string, number>();
    const teacherCounts = new Map<string, number>();
    for (const l of classLessonsOnDay) {
      discCounts.set(l.discipline, (discCounts.get(l.discipline) ?? 0) + 1);
      if (l.teacherCode && !isDisciplineExemptFromTeacherClassDayLimit(l.discipline, rules)) {
        teacherCounts.set(l.teacherCode, (teacherCounts.get(l.teacherCode) ?? 0) + 1);
      }
    }
    for (const [disc, cnt] of discCounts.entries()) {
      if (cnt > maxDiscPerDay) {
        return {
          valid: false,
          reason: `Ultrapassaria ${maxDiscPerDay} aulas de ${disc} na turma ${lessonA.classId} na ${DAYS_OF_WEEK[checkDay]}.`,
          isSwap: Boolean(lessonB),
        };
      }
    }
    if (rules.enforceMax2TeacherPerClassDay) {
      for (const [tc, cnt] of teacherCounts.entries()) {
        if (cnt > 2) {
          return {
            valid: false,
            reason: `${tc} daria ${cnt} aulas na turma ${lessonA.classId} na ${DAYS_OF_WEEK[checkDay]} (máx. 2).`,
            isSwap: Boolean(lessonB),
          };
        }
      }
    }
  }

  const daysToCheck = new Set<number>([lessonA.day, targetDay]);

  for (const tc of impactedTeachers) {
    const profile = teacherMap.get(tc);
    for (const day of daysToCheck) {
      const busyNonMeal = new Set<number>();
      const mealDuties = new Set<number>();
      for (const l of simulated) {
        if (l.teacherCode === tc && l.day === day) busyNonMeal.add(l.slot);
      }
      for (const d of duties) {
        if (d.teacherCode === tc && d.day === day) {
          if (d.slot === 5 || d.slot === 13) mealDuties.add(d.slot);
          else busyNonMeal.add(d.slot);
        }
      }
      const check = checkTeacherDayMealAndSpan(
        profile,
        busyNonMeal,
        mealDuties,
        rules.enforce9hSpan,
        rules.enforce1hMeal,
        day,
        timeSlots,
        maxSpanMin
      );
      if (!check.windowOk && check.windowIssue) {
        return {
          valid: false,
          reason: `${tc} (${DAYS_OF_WEEK[day]}): ${check.windowIssue}.`,
          isSwap: Boolean(lessonB),
        };
      }
      if (!check.spanOk) {
        return {
          valid: false,
          reason: `Violaria jornada máxima de ${(maxSpanMin / 60).toFixed(1)}h do docente ${tc} na ${DAYS_OF_WEEK[day]} (${Math.round((check.spanMin / 60) * 10) / 10}h).`,
          isSwap: Boolean(lessonB),
        };
      }
      if (!check.mealOk) {
        return {
          valid: false,
          reason: `${tc} (${DAYS_OF_WEEK[day]}): ${check.mealIssues[0]}.`,
          isSwap: Boolean(lessonB),
        };
      }
    }
  }

  return {
    valid: true,
    isSwap: Boolean(lessonB),
    swapLessonId: lessonB?.id,
    assignedRoomA: chosenRoomA,
    assignedRoomB: chosenRoomB,
  };
}

/**
 * Evaluates moving a teacher's lesson OR swapping two slots in a teacher's timetable,
 * or moving a Tutoria / Int. Dirigido duty to another meal slot.
 */
export function evaluateTeacherSlotMove(
  lessons: LessonAssignment[],
  duties: TeacherDuty[],
  teacherCode: string,
  sourceDay: number,
  sourceSlot: number,
  targetDay: number,
  targetSlot: number,
  teachers: TeacherProfile[],
  rules: InstitutionalRulesConfig
): SwapEvaluation {
  const timeSlots = getTimeSlots(rules);
  const maxSpanMin = rules.timeStructure?.maxDailySpanMin ?? 540;

  if (sourceDay === targetDay && sourceSlot === targetSlot) {
    return { valid: false, reason: 'Horário atual.', isSwap: false };
  }

  // Check if source is a Tutoria or Int. Dirigido duty
  const sourceDuty = duties.find(
    (d) =>
      d.teacherCode === teacherCode &&
      d.day === sourceDay &&
      d.slot === sourceSlot &&
      (d.type === 'TUTORIA' || d.type === 'INT_DIRIGIDO')
  );

  if (sourceDuty) {
    if (sourceDuty.isLocked) {
      return {
        valid: false,
        reason: 'Este dever de Tutoria / Int. Dirigido está travado. Destrave para mover.',
        isSwap: false,
      };
    }
    if (targetSlot !== 5 && targetSlot !== 13) {
      return {
        valid: false,
        reason: `Tutoria e Intervalo Dirigido só podem ocorrer no horário de almoço (${timeSlots[5]?.shortTime}) ou jantar (${timeSlots[13]?.shortTime}).`,
        isSwap: false,
      };
    }
    const existingTargetDuty = duties.find(
      (d) => d.teacherCode === teacherCode && d.day === targetDay && d.slot === targetSlot
    );
    if (existingTargetDuty) {
      if (existingTargetDuty.isLocked) {
        return {
          valid: false,
          reason: `O dever de destino (${existingTargetDuty.label}) está travado.`,
          isSwap: true,
        };
      }
      if (sourceSlot === targetSlot) {
        return {
          valid: true,
          isSwap: true,
          swapLessonId: existingTargetDuty.id,
        };
      }
      // Cross-meal-slot swap (11:30 <-> 18:50): check both days
      const profile = teachers.find((t) => t.code === teacherCode);
      for (const [dCheck, mSlot] of [
        [sourceDay, targetSlot],
        [targetDay, sourceSlot],
      ] as Array<[number, number]>) {
        const busyNonMeal = new Set<number>(
          lessons.filter((l) => l.teacherCode === teacherCode && l.day === dCheck).map((l) => l.slot)
        );
        duties
          .filter(
            (d) =>
              d.teacherCode === teacherCode &&
              d.day === dCheck &&
              d.slot !== 5 &&
              d.slot !== 13
          )
          .forEach((d) => busyNonMeal.add(d.slot));
        const check = checkTeacherDayMealAndSpan(
          profile,
          busyNonMeal,
          new Set([mSlot]),
          rules.enforce9hSpan,
          rules.enforce1hMeal,
          dCheck,
          timeSlots,
          maxSpanMin
        );
        if (!check.windowOk || !check.spanOk || !check.mealOk) {
          return {
            valid: false,
            reason: !check.windowOk
              ? `${DAYS_OF_WEEK[dCheck]}: ${check.windowIssue}.`
              : !check.spanOk
              ? `Troca violaria jornada máxima na ${DAYS_OF_WEEK[dCheck]}.`
              : `${DAYS_OF_WEEK[dCheck]}: ${check.mealIssues[0]}.`,
            isSwap: true,
          };
        }
      }
      return {
        valid: true,
        isSwap: true,
        swapLessonId: existingTargetDuty.id,
      };
    }
    // Check 1h meal rule and span on targetDay
    const profile = teachers.find((t) => t.code === teacherCode);
    const busyNonMeal = new Set<number>(
      lessons.filter((l) => l.teacherCode === teacherCode && l.day === targetDay).map((l) => l.slot)
    );
    duties
      .filter(
        (d) =>
          d.teacherCode === teacherCode &&
          d.day === targetDay &&
          d.slot !== 5 &&
          d.slot !== 13
      )
      .forEach((d) => busyNonMeal.add(d.slot));

    const mealDuties = new Set<number>([targetSlot]);
    const check = checkTeacherDayMealAndSpan(
      profile,
      busyNonMeal,
      mealDuties,
      rules.enforce9hSpan,
      rules.enforce1hMeal,
      targetDay,
      timeSlots,
      maxSpanMin
    );
    if (!check.windowOk && check.windowIssue) {
      return {
        valid: false,
        reason: `${DAYS_OF_WEEK[targetDay]}: ${check.windowIssue}.`,
        isSwap: false,
      };
    }
    if (!check.spanOk) {
      return {
        valid: false,
        reason: `Violaria jornada máxima na ${DAYS_OF_WEEK[targetDay]}.`,
        isSwap: false,
      };
    }
    if (!check.mealOk) {
      return {
        valid: false,
        reason: check.mealIssues[0],
        isSwap: false,
      };
    }
    return { valid: true, isSwap: false };
  }

  // Otherwise source must be a lesson of this teacher
  const lessonA = lessons.find(
    (l) => l.teacherCode === teacherCode && l.day === sourceDay && l.slot === sourceSlot
  );
  if (!lessonA) {
    return { valid: false, reason: 'Nenhuma aula editável selecionada.', isSwap: false };
  }

  if (lessonA.isLocked) {
    return {
      valid: false,
      reason: 'Esta aula está travada (cadeado ativo). Destrave para mover.',
      isSwap: false,
    };
  }

  const targetTeacherBusy = lessons.find(
    (l) => l.teacherCode === teacherCode && l.day === targetDay && l.slot === targetSlot
  );
  if (targetTeacherBusy) {
    return {
      valid: false,
      reason: `Docente já possui aula (${targetTeacherBusy.classId} · ${targetTeacherBusy.discipline}) neste horário.`,
      isSwap: false,
    };
  }

  return evaluateClassSlotMove(
    lessons,
    duties,
    lessonA,
    targetDay,
    targetSlot,
    teachers,
    rules
  );
}
