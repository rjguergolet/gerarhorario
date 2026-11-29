import {
  DIURNO_ADJACENT_PAIRS,
  DIURNO_SLOTS,
  NOTURNO_ADJACENT_PAIRS,
  NOTURNO_SLOTS,
  disciplineUsesThematicRoom,
  getFixedRoomForClass,
  getTimeSlots,
  isDisciplineExemptFromTeacherClassDayLimit,
  isEletivaDiscipline,
} from '../constants/timetable';
import {
  ATPCArea,
  AttributionItem,
  InstitutionalDutyType,
  InstitutionalRulesConfig,
  LessonAssignment,
  ScheduleResult,
  Shift,
  TeacherDuty,
  TeacherProfile,
  TimeSlotMeta,
  UnplacedLesson,
} from '../types/schedule';
import {
  checkTeacherDayMealAndSpan,
  getAllowedRoomsForDiscipline,
  isDayAndSlotAllowedBySpecificRules,
  validateSchedule,
} from './validator';

export interface GenerateScheduleOptions {
  mode?: 'full' | 'unlocked_only';
  existingSchedule?: ScheduleResult | null;
}

interface PendingBlock {
  attributionId: string;
  classId: string;
  shift: Shift;
  discipline: string;
  teacherCode: string | null;
  size: 1 | 2;
  allowedRooms: string[];
  usesThematicRoom: boolean;
  isCrossShift: boolean;
  teacherLoad: number;
  weeklyCount: number;
}

interface SolverWorkspace {
  lessons: LessonAssignment[];
  duties: TeacherDuty[];
  classGrid: Map<string, LessonAssignment>;
  teacherLessonGrid: Map<string, LessonAssignment>;
  teacherDutyGrid: Map<string, TeacherDuty>;
  roomGrid: Map<string, LessonAssignment>;
  teacherMap: Map<string, TeacherProfile>;
  timeSlots: TimeSlotMeta[];
  maxSpanMin: number;
}

function key3(a: string, day: number, slot: number): string {
  return `${a}__${day}__${slot}`;
}

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createWorkspace(
  teachers: TeacherProfile[],
  rules: InstitutionalRulesConfig
): SolverWorkspace {
  const teacherMap = new Map<string, TeacherProfile>();
  teachers.forEach((t) => teacherMap.set(t.code, t));
  return {
    lessons: [],
    duties: [],
    classGrid: new Map(),
    teacherLessonGrid: new Map(),
    teacherDutyGrid: new Map(),
    roomGrid: new Map(),
    teacherMap,
    timeSlots: getTimeSlots(rules),
    maxSpanMin: rules.timeStructure?.maxDailySpanMin ?? 540,
  };
}

function addLesson(ws: SolverWorkspace, lesson: LessonAssignment): void {
  ws.lessons.push(lesson);
  ws.classGrid.set(key3(lesson.classId, lesson.day, lesson.slot), lesson);
  if (lesson.teacherCode) {
    ws.teacherLessonGrid.set(key3(lesson.teacherCode, lesson.day, lesson.slot), lesson);
  }
  ws.roomGrid.set(key3(lesson.roomId, lesson.day, lesson.slot), lesson);
}

function removeLesson(ws: SolverWorkspace, lesson: LessonAssignment): void {
  const idx = ws.lessons.indexOf(lesson);
  if (idx !== -1) ws.lessons.splice(idx, 1);
  ws.classGrid.delete(key3(lesson.classId, lesson.day, lesson.slot));
  if (lesson.teacherCode) {
    ws.teacherLessonGrid.delete(key3(lesson.teacherCode, lesson.day, lesson.slot));
  }
  ws.roomGrid.delete(key3(lesson.roomId, lesson.day, lesson.slot));
}

function addDuty(ws: SolverWorkspace, duty: TeacherDuty): void {
  const k = key3(duty.teacherCode, duty.day, duty.slot);
  if (ws.teacherDutyGrid.has(k) || ws.teacherLessonGrid.has(k)) return;
  ws.duties.push(duty);
  ws.teacherDutyGrid.set(k, duty);
}

function getTeacherDayOccupied(
  ws: SolverWorkspace,
  teacherCode: string,
  day: number
): { busyNonMeal: Set<number>; mealDuties: Set<number> } {
  const busyNonMeal = new Set<number>();
  const mealDuties = new Set<number>();

  for (let s = 0; s < 16; s++) {
    const k = key3(teacherCode, day, s);
    if (ws.teacherLessonGrid.has(k)) {
      busyNonMeal.add(s);
    } else if (ws.teacherDutyGrid.has(k)) {
      if (s === 5 || s === 13) mealDuties.add(s);
      else busyNonMeal.add(s);
    }
  }
  return { busyNonMeal, mealDuties };
}

function isTeacherFreeAndValid(
  ws: SolverWorkspace,
  teacherCode: string | null,
  day: number,
  slots: number[],
  rules: InstitutionalRulesConfig
): boolean {
  if (!teacherCode) return true;
  const profile = ws.teacherMap.get(teacherCode);

  for (const s of slots) {
    const k = key3(teacherCode, day, s);
    if (ws.teacherLessonGrid.has(k) || ws.teacherDutyGrid.has(k)) return false;
    if (profile?.shiftMode === 'diurno' && s >= 8) return false;
    if (profile?.shiftMode === 'noturno' && s <= 7) return false;
    if (profile?.slotAvailability?.[`${day}_${s}`] === 'blocked') return false;
  }

  const { busyNonMeal, mealDuties } = getTeacherDayOccupied(ws, teacherCode, day);
  for (const s of slots) busyNonMeal.add(s);

  const check = checkTeacherDayMealAndSpan(
    profile,
    busyNonMeal,
    mealDuties,
    rules.enforce9hSpan,
    rules.enforce1hMeal,
    day,
    ws.timeSlots,
    ws.maxSpanMin
  );
  if (!check.spanOk || !check.mealOk || !check.windowOk) return false;

  // Ensure teacher retains enough days with free 5th/6th period AND compatible span for Tutoria & Int. Dirigido
  if (rules.enforce1hMeal && profile && slots.length > 0) {
    const neededDuties =
      (profile.includeInTutoria ? 1 : 0) + (profile.includeInIntDirigido ? 1 : 0);
    if (neededDuties > 0) {
      const canHostMealDutyOnDay = (d: number, mealSlot: number, extraBusy?: Set<number>): boolean => {
        if (profile.slotAvailability?.[`${d}_${mealSlot}`] === 'blocked') return false;
        const occ = extraBusy ?? getTeacherDayOccupied(ws, teacherCode, d).busyNonMeal;
        const sA = mealSlot === 5 ? 4 : 12;
        const sB = mealSlot === 5 ? 6 : 14;
        if (occ.has(sA) && occ.has(sB)) return false;

        const win = profile.dailyWindows?.[d];
        if (win?.enabled) {
          if (win.startMin < 0 || win.endMin < 0) return false;
          if (
            ws.timeSlots[mealSlot].startMin < win.startMin ||
            ws.timeSlots[mealSlot].endMin > win.endMin
          ) {
            return false;
          }
        }

        if (!rules.enforce9hSpan) return true;
        let minStart = ws.timeSlots[mealSlot].startMin;
        let maxEnd = ws.timeSlots[mealSlot].endMin;
        for (const s of occ) {
          if (ws.timeSlots[s].startMin < minStart) minStart = ws.timeSlots[s].startMin;
          if (ws.timeSlots[s].endMin > maxEnd) maxEnd = ws.timeSlots[s].endMin;
        }
        return maxEnd - minStart <= ws.maxSpanMin;
      };

      const checkDiurnoBuffer =
        (profile.shiftMode === 'diurno' ||
          (profile.shiftMode === 'ambos' && profile.diurnoLessons >= profile.noturnoLessons)) &&
        slots.some((s) => s === 4 || s === 6);
      if (checkDiurnoBuffer && !canHostMealDutyOnDay(day, 5, busyNonMeal)) {
        let validDays = 0;
        for (let d = 0; d < 5; d++) {
          if (d === day) continue;
          if (
            canHostMealDutyOnDay(d, 5) ||
            (profile.shiftMode === 'ambos' && canHostMealDutyOnDay(d, 13))
          ) {
            validDays++;
          }
        }
        if (validDays < neededDuties) return false;
      }

      const checkNoturnoBuffer =
        (profile.shiftMode === 'noturno' ||
          (profile.shiftMode === 'ambos' && profile.noturnoLessons > profile.diurnoLessons)) &&
        slots.some((s) => s === 12 || s === 14);
      if (checkNoturnoBuffer && !canHostMealDutyOnDay(day, 13, busyNonMeal)) {
        let validDays = 0;
        for (let d = 0; d < 5; d++) {
          if (d === day) continue;
          if (
            canHostMealDutyOnDay(d, 13) ||
            (profile.shiftMode === 'ambos' && canHostMealDutyOnDay(d, 5))
          ) {
            validDays++;
          }
        }
        if (validDays < neededDuties) return false;
      }
    }
  }

  return true;
}

function findFreeRoomOrFixed(
  ws: SolverWorkspace,
  classId: string,
  discipline: string,
  allowedRooms: string[],
  rules: InstitutionalRulesConfig,
  day: number,
  slots: number[]
): string | null {
  if (!disciplineUsesThematicRoom(discipline, rules)) {
    return getFixedRoomForClass(classId);
  }
  for (const roomId of allowedRooms) {
    let free = true;
    for (const s of slots) {
      const occupant = ws.roomGrid.get(key3(roomId, day, s));
      if (occupant && disciplineUsesThematicRoom(occupant.discipline, rules)) {
        free = false;
        break;
      }
    }
    if (free) return roomId;
  }
  return null;
}

function countClassDisciplineOnDay(
  ws: SolverWorkspace,
  classId: string,
  discipline: string,
  day: number
): number {
  let count = 0;
  for (let s = 0; s < 16; s++) {
    const l = ws.classGrid.get(key3(classId, day, s));
    if (l && l.discipline === discipline) count++;
  }
  return count;
}

function countClassTeacherOnDay(
  ws: SolverWorkspace,
  classId: string,
  teacherCode: string | null,
  day: number,
  rules: InstitutionalRulesConfig
): number {
  if (!teacherCode) return 0;
  let count = 0;
  for (let s = 0; s < 16; s++) {
    const l = ws.classGrid.get(key3(classId, day, s));
    if (
      l &&
      l.teacherCode === teacherCode &&
      !isDisciplineExemptFromTeacherClassDayLimit(l.discipline, rules)
    ) {
      count++;
    }
  }
  return count;
}

function isClassDayTeacherOk(
  ws: SolverWorkspace,
  classId: string,
  teacherCode: string | null,
  discipline: string,
  day: number,
  addedCount: number,
  rules: InstitutionalRulesConfig
): boolean {
  if (!rules.enforceMax2TeacherPerClassDay || !teacherCode) return true;
  if (isDisciplineExemptFromTeacherClassDayLimit(discipline, rules)) return true;
  return countClassTeacherOnDay(ws, classId, teacherCode, day, rules) + addedCount <= 2;
}

function isSpecificRuleOk(
  classId: string,
  shift: Shift,
  discipline: string,
  day: number,
  slots: number[],
  rules: InstitutionalRulesConfig
): boolean {
  if (!rules.specificRules || rules.specificRules.length === 0) return true;
  for (const s of slots) {
    if (!isDayAndSlotAllowedBySpecificRules(classId, shift, discipline, day, s, rules).ok) {
      return false;
    }
  }
  return true;
}

function scorePlacement(
  ws: SolverWorkspace,
  block: PendingBlock,
  day: number,
  slots: number[],
  roomId: string,
  rules: InstitutionalRulesConfig,
  rng: () => number
): number {
  let score = 0;

  // Avoid extra lessons of same discipline on same day
  const existingSameDisc = countClassDisciplineOnDay(ws, block.classId, block.discipline, day);
  if (existingSameDisc > 0) {
    score -= existingSameDisc * 500;
  }

  // Avoid consecutive days for 2-lesson subjects when split into singles
  if (rules.avoidConsecutiveDaysFor2Lessons && block.weeklyCount === 2 && block.size === 1) {
    for (let dAdj = 0; dAdj < 5; dAdj++) {
      if (Math.abs(dAdj - day) === 1 && countClassDisciplineOnDay(ws, block.classId, block.discipline, dAdj) > 0) {
        score -= 45;
      }
    }
  }

  // Prefer keeping same room as other lessons of this class+discipline
  for (const l of ws.lessons) {
    if (l.classId === block.classId && l.discipline === block.discipline && l.roomId === roomId) {
      score += 12;
      break;
    }
  }

  // Teacher compactness, gaps, span & preferred slots
  if (block.teacherCode) {
    const profile = ws.teacherMap.get(block.teacherCode);
    for (const s of slots) {
      if (profile?.slotAvailability?.[`${day}_${s}`] === 'preferred') {
        score += 32;
      }
    }

    const { busyNonMeal, mealDuties } = getTeacherDayOccupied(ws, block.teacherCode, day);
    const allBefore = new Set<number>([...busyNonMeal, ...mealDuties]);

    const afterSet = new Set<number>(allBefore);
    slots.forEach((s) => afterSet.add(s));

    let minStart = Infinity;
    let maxEnd = -Infinity;
    for (const s of afterSet) {
      const m = ws.timeSlots[s];
      if (!m) continue;
      if (m.startMin < minStart) minStart = m.startMin;
      if (m.endMin > maxEnd) maxEnd = m.endMin;
    }
    const newSpan = maxEnd - minStart;

    let prevSpan = 0;
    if (allBefore.size > 0) {
      let pMin = Infinity;
      let pMax = -Infinity;
      for (const s of allBefore) {
        const m = ws.timeSlots[s];
        if (!m) continue;
        if (m.startMin < pMin) pMin = m.startMin;
        if (m.endMin > pMax) pMax = m.endMin;
      }
      prevSpan = pMax - pMin;
    }

    const spanGrowth = newSpan - prevSpan;
    score -= (spanGrowth / 50) * (block.isCrossShift ? 28 : 14);

    if (slots.includes(4) && allBefore.has(6)) score -= 24;
    if (slots.includes(6) && allBefore.has(4)) score -= 24;
    if (slots.includes(12) && allBefore.has(14)) score -= 24;
    if (slots.includes(14) && allBefore.has(12)) score -= 24;

    for (const s of slots) {
      if (allBefore.has(s - 1) || allBefore.has(s + 1)) score += 35;
      if ((s === 2 && allBefore.has(1)) || (s === 1 && allBefore.has(2))) score += 20;
      if ((s === 8 && allBefore.has(7)) || (s === 7 && allBefore.has(8))) score += 20;
      if ((s === 10 && allBefore.has(9)) || (s === 9 && allBefore.has(10))) score += 20;
    }

    if (allBefore.size >= 5) score -= 18;
  }

  score += rng() * 3;
  return score;
}

function tryAddDutyIfCompatible(
  ws: SolverWorkspace,
  teacher: TeacherProfile,
  duty: TeacherDuty,
  rules: InstitutionalRulesConfig
): void {
  const k = key3(teacher.code, duty.day, duty.slot);
  if (ws.teacherDutyGrid.has(k) || ws.teacherLessonGrid.has(k)) return;
  if (teacher.slotAvailability?.[`${duty.day}_${duty.slot}`] === 'blocked') return;

  const { busyNonMeal, mealDuties } = getTeacherDayOccupied(ws, teacher.code, duty.day);
  busyNonMeal.add(duty.slot);
  const check = checkTeacherDayMealAndSpan(
    teacher,
    busyNonMeal,
    mealDuties,
    rules.enforce9hSpan,
    rules.enforce1hMeal,
    duty.day,
    ws.timeSlots,
    ws.maxSpanMin
  );
  if (!check.windowOk || !check.spanOk) return;
  addDuty(ws, duty);
}

function placeInstitutionalFixedBlocks(
  ws: SolverWorkspace,
  teachers: TeacherProfile[],
  rules: InstitutionalRulesConfig
): void {
  const dutyLabels: Record<InstitutionalDutyType, string> = {
    ATPCG: 'ATPCG',
    ATPCA: 'ATPCA',
    ALINHAMENTO: 'ALINHAMENTO',
    TUTORIA: 'TUTORIA',
    INT_DIRIGIDO: 'INT. DIRIGIDO',
    CLUBES: rules.extraBlocks?.clubesJuvenis?.label || 'CLUBES JUVENIS',
    ALINHAMENTO_GESTAO: rules.extraBlocks?.alinhamentoGestao?.label || 'ALINH. GESTÃO',
    ATENDIMENTO: rules.extraBlocks?.atendimentoEstudo?.label || 'ATEND. / ESTUDO',
  };

  for (const t of teachers) {
    if (!t.includeInAtpc) continue;
    const slots2 = t.atpcShift === 'diurno' ? [8, 9] : [6, 7];
    const alinhSlot = t.atpcShift === 'diurno' ? 8 : 7;

    // ATPCG (2 aulas)
    for (const s of slots2) {
      addDuty(ws, {
        id: `duty__${t.code}__ATPCG__${rules.atpcgDay}__${s}`,
        teacherCode: t.code,
        type: 'ATPCG',
        day: rules.atpcgDay,
        slot: s,
        shift: t.atpcShift,
        label: dutyLabels.ATPCG,
      });
    }

    // ATPCA (2 aulas by area; PAAC/cargo P participates in ALL areas' ATPCA in BOTH shifts [6,7] and [8,9])
    const isPaacAllAtpca = (rules.paacBothAtpcaShifts ?? true) && t.isPartial;
    if (isPaacAllAtpca) {
      const allAreas: ATPCArea[] = ['Humanas', 'Linguagens', 'Exatas'];
      const seenDaySlot = new Set<string>();
      for (const area of allAreas) {
        const areaDay = rules.atpcaDays[area];
        const areaTag = area.slice(0, 3).toUpperCase();
        for (const s of [6, 7, 8, 9]) {
          const dk = `${areaDay}__${s}`;
          if (seenDaySlot.has(dk)) continue;
          seenDaySlot.add(dk);
          addDuty(ws, {
            id: `duty__${t.code}__ATPCA_${areaTag}__${areaDay}__${s}`,
            teacherCode: t.code,
            type: 'ATPCA',
            day: areaDay,
            slot: s,
            shift: s <= 7 ? 'noturno' : 'diurno',
            label: `${dutyLabels.ATPCA} (${areaTag})`,
          });
        }
      }
    } else {
      const atpcaDay = rules.atpcaDays[t.area];
      for (const s of slots2) {
        addDuty(ws, {
          id: `duty__${t.code}__ATPCA__${atpcaDay}__${s}`,
          teacherCode: t.code,
          type: 'ATPCA',
          day: atpcaDay,
          slot: s,
          shift: t.atpcShift,
          label: `${dutyLabels.ATPCA} (${t.area.slice(0, 3).toUpperCase()})`,
        });
      }
    }

    // Alinhamento Geral (1 aula)
    addDuty(ws, {
      id: `duty__${t.code}__ALINHAMENTO__${rules.alinhamentoDay}__${alinhSlot}`,
      teacherCode: t.code,
      type: 'ALINHAMENTO',
      day: rules.alinhamentoDay,
      slot: alinhSlot,
      shift: t.atpcShift,
      label: dutyLabels.ALINHAMENTO,
    });

    // Optional Extra Institutional Blocks
    const extraConfigs: Array<{
      cfg: InstitutionalRulesConfig['extraBlocks']['clubesJuvenis'];
      type: InstitutionalDutyType;
      label: string;
    }> = [
      {
        cfg: rules.extraBlocks?.clubesJuvenis,
        type: 'CLUBES',
        label: dutyLabels.CLUBES,
      },
      {
        cfg: rules.extraBlocks?.alinhamentoGestao,
        type: 'ALINHAMENTO_GESTAO',
        label: dutyLabels.ALINHAMENTO_GESTAO,
      },
      {
        cfg: rules.extraBlocks?.atendimentoEstudo,
        type: 'ATENDIMENTO',
        label: dutyLabels.ATENDIMENTO,
      },
    ];

    for (const item of extraConfigs) {
      if (!item.cfg?.enabled) continue;
      for (const s of item.cfg.slots) {
        if (t.shiftMode === 'diurno' && s >= 8) continue;
        if (t.shiftMode === 'noturno' && s <= 7) continue;
        tryAddDutyIfCompatible(
          ws,
          t,
          {
            id: `duty__${t.code}__${item.type}__${item.cfg.day}__${s}`,
            teacherCode: t.code,
            type: item.type,
            day: item.cfg.day,
            slot: s,
            shift: s <= 7 ? 'diurno' : 'noturno',
            label: item.label,
          },
          rules
        );
      }
    }
  }
}

function tryPlaceSingleBlock(
  ws: SolverWorkspace,
  block: PendingBlock,
  rules: InstitutionalRulesConfig,
  rng: () => number,
  allowSameDisciplineOnDay: boolean,
  lessonCounter: { val: number }
): boolean {
  const maxDiscPerDay = Math.max(1, rules.maxConsecutiveSameDiscipline || 2);
  const shiftSlots = block.shift === 'diurno' ? DIURNO_SLOTS : NOTURNO_SLOTS;
  const candidatePairs: ReadonlyArray<number[]> =
    block.size === 2
      ? block.shift === 'diurno'
        ? DIURNO_ADJACENT_PAIRS
        : NOTURNO_ADJACENT_PAIRS
      : shiftSlots.map((s) => [s]);

  let best: { day: number; slots: number[]; roomId: string; score: number } | null = null;

  for (let day = 0; day < 5; day++) {
    const existingSameDisc = countClassDisciplineOnDay(ws, block.classId, block.discipline, day);
    if (!allowSameDisciplineOnDay && existingSameDisc > 0) continue;
    if (existingSameDisc + block.size > maxDiscPerDay) continue;
    if (
      !isClassDayTeacherOk(
        ws,
        block.classId,
        block.teacherCode,
        block.discipline,
        day,
        block.size,
        rules
      )
    ) {
      continue;
    }

    for (const slots of candidatePairs) {
      if (!isSpecificRuleOk(block.classId, block.shift, block.discipline, day, slots, rules)) {
        continue;
      }

      let classFree = true;
      for (const s of slots) {
        if (ws.classGrid.has(key3(block.classId, day, s))) {
          classFree = false;
          break;
        }
      }
      if (!classFree) continue;

      if (!isTeacherFreeAndValid(ws, block.teacherCode, day, slots, rules)) continue;

      const roomId = findFreeRoomOrFixed(
        ws,
        block.classId,
        block.discipline,
        block.allowedRooms,
        rules,
        day,
        slots
      );
      if (!roomId) continue;

      const sc = scorePlacement(ws, block, day, slots, roomId, rules, rng);
      if (!best || sc > best.score) {
        best = { day, slots, roomId, score: sc };
      }
    }
  }

  if (!best) return false;

  for (const s of best.slots) {
    lessonCounter.val++;
    addLesson(ws, {
      id: `l__${lessonCounter.val}__${block.classId}__${best.day}__${s}`,
      attributionId: block.attributionId,
      classId: block.classId,
      shift: block.shift,
      discipline: block.discipline,
      teacherCode: block.teacherCode,
      roomId: best.roomId,
      day: best.day,
      slot: s,
    });
  }
  return true;
}

function tryEjectionRepairSingle(
  ws: SolverWorkspace,
  block: PendingBlock,
  rules: InstitutionalRulesConfig,
  rng: () => number,
  lessonCounter: { val: number },
  lockedLessonIds: Set<string>,
  depth = 0,
  visitedClasses = new Set<string>()
): boolean {
  if (depth > 2) return false;
  const maxDiscPerDay = Math.max(1, rules.maxConsecutiveSameDiscipline || 2);
  const shiftSlots = block.shift === 'diurno' ? DIURNO_SLOTS : NOTURNO_SLOTS;

  // Strategy 1: Class free at (d, s); relocate teacher or room blocker
  for (let d = 0; d < 5; d++) {
    const existingSameDisc = countClassDisciplineOnDay(ws, block.classId, block.discipline, d);
    if (existingSameDisc >= maxDiscPerDay) continue;
    if (
      !isClassDayTeacherOk(ws, block.classId, block.teacherCode, block.discipline, d, 1, rules)
    ) {
      continue;
    }

    for (const s of shiftSlots) {
      if (!isSpecificRuleOk(block.classId, block.shift, block.discipline, d, [s], rules)) continue;
      if (ws.classGrid.has(key3(block.classId, d, s))) continue;

      const teacherBlocker = block.teacherCode
        ? ws.teacherLessonGrid.get(key3(block.teacherCode, d, s))
        : undefined;
      const dutyBlocker = block.teacherCode
        ? ws.teacherDutyGrid.get(key3(block.teacherCode, d, s))
        : undefined;
      if (dutyBlocker) continue;

      if (teacherBlocker) {
        if (lockedLessonIds.has(teacherBlocker.id)) continue;
        removeLesson(ws, teacherBlocker);
        const roomId = findFreeRoomOrFixed(
          ws,
          block.classId,
          block.discipline,
          block.allowedRooms,
          rules,
          d,
          [s]
        );
        if (roomId && isTeacherFreeAndValid(ws, block.teacherCode, d, [s], rules)) {
          lessonCounter.val++;
          const placedNew: LessonAssignment = {
            id: `l__${lessonCounter.val}__${block.classId}__${d}__${s}`,
            attributionId: block.attributionId,
            classId: block.classId,
            shift: block.shift,
            discipline: block.discipline,
            teacherCode: block.teacherCode,
            roomId,
            day: d,
            slot: s,
          };
          addLesson(ws, placedNew);

          const usesThematicBlocker = disciplineUsesThematicRoom(
            teacherBlocker.discipline,
            rules
          );
          const blockerBlock: PendingBlock = {
            attributionId: teacherBlocker.attributionId,
            classId: teacherBlocker.classId,
            shift: teacherBlocker.shift,
            discipline: teacherBlocker.discipline,
            teacherCode: teacherBlocker.teacherCode,
            size: 1,
            allowedRooms: usesThematicBlocker
              ? getAllowedRoomsForDiscipline(teacherBlocker.discipline, rules)
              : [getFixedRoomForClass(teacherBlocker.classId)],
            usesThematicRoom: usesThematicBlocker,
            isCrossShift:
              ws.teacherMap.get(teacherBlocker.teacherCode ?? '')?.shiftMode === 'ambos',
            teacherLoad:
              ws.teacherMap.get(teacherBlocker.teacherCode ?? '')?.totalLessons ?? 0,
            weeklyCount: 2,
          };

          const relocated =
            tryPlaceSingleBlock(ws, blockerBlock, rules, rng, true, lessonCounter) ||
            (depth < 2 &&
              !visitedClasses.has(teacherBlocker.classId) &&
              tryEjectionRepairSingle(
                ws,
                blockerBlock,
                rules,
                rng,
                lessonCounter,
                lockedLessonIds,
                depth + 1,
                new Set([...visitedClasses, block.classId])
              ));
          if (relocated) {
            return true;
          }
          removeLesson(ws, placedNew);
        }
        addLesson(ws, teacherBlocker);
      }

      if (
        !teacherBlocker &&
        disciplineUsesThematicRoom(block.discipline, rules) &&
        isTeacherFreeAndValid(ws, block.teacherCode, d, [s], rules)
      ) {
        for (const candidateRoom of block.allowedRooms) {
          const roomBlocker = ws.roomGrid.get(key3(candidateRoom, d, s));
          if (
            !roomBlocker ||
            lockedLessonIds.has(roomBlocker.id) ||
            !disciplineUsesThematicRoom(roomBlocker.discipline, rules)
          ) {
            continue;
          }
          const altRooms = getAllowedRoomsForDiscipline(roomBlocker.discipline, rules).filter(
            (r) => r !== candidateRoom
          );
          const freeAltRoom = findFreeRoomOrFixed(
            ws,
            roomBlocker.classId,
            roomBlocker.discipline,
            altRooms,
            rules,
            d,
            [s]
          );
          if (freeAltRoom) {
            removeLesson(ws, roomBlocker);
            addLesson(ws, { ...roomBlocker, roomId: freeAltRoom });
            lessonCounter.val++;
            addLesson(ws, {
              id: `l__${lessonCounter.val}__${block.classId}__${d}__${s}`,
              attributionId: block.attributionId,
              classId: block.classId,
              shift: block.shift,
              discipline: block.discipline,
              teacherCode: block.teacherCode,
              roomId: candidateRoom,
              day: d,
              slot: s,
            });
            return true;
          }

          // Fallback: relocate roomBlocker to another (day, slot)
          removeLesson(ws, roomBlocker);
          lessonCounter.val++;
          const placedInRoom: LessonAssignment = {
            id: `l__${lessonCounter.val}__${block.classId}__${d}__${s}`,
            attributionId: block.attributionId,
            classId: block.classId,
            shift: block.shift,
            discipline: block.discipline,
            teacherCode: block.teacherCode,
            roomId: candidateRoom,
            day: d,
            slot: s,
          };
          addLesson(ws, placedInRoom);

          const roomBlockerBlock: PendingBlock = {
            attributionId: roomBlocker.attributionId,
            classId: roomBlocker.classId,
            shift: roomBlocker.shift,
            discipline: roomBlocker.discipline,
            teacherCode: roomBlocker.teacherCode,
            size: 1,
            allowedRooms: getAllowedRoomsForDiscipline(roomBlocker.discipline, rules),
            usesThematicRoom: true,
            isCrossShift:
              ws.teacherMap.get(roomBlocker.teacherCode ?? '')?.shiftMode === 'ambos',
            teacherLoad:
              ws.teacherMap.get(roomBlocker.teacherCode ?? '')?.totalLessons ?? 0,
            weeklyCount: 2,
          };

          const movedRoomBlocker =
            tryPlaceSingleBlock(ws, roomBlockerBlock, rules, rng, true, lessonCounter) ||
            (depth < 2 &&
              !visitedClasses.has(roomBlocker.classId) &&
              tryEjectionRepairSingle(
                ws,
                roomBlockerBlock,
                rules,
                rng,
                lessonCounter,
                lockedLessonIds,
                depth + 1,
                new Set([...visitedClasses, block.classId])
              ));
          if (movedRoomBlocker) {
            return true;
          }
          removeLesson(ws, placedInRoom);
          addLesson(ws, roomBlocker);
        }
      }
    }
  }

  // Strategy 2: Move class blocker elsewhere
  for (let d = 0; d < 5; d++) {
    const existingSameDisc = countClassDisciplineOnDay(ws, block.classId, block.discipline, d);
    if (existingSameDisc >= maxDiscPerDay) continue;

    for (const s of shiftSlots) {
      if (!isSpecificRuleOk(block.classId, block.shift, block.discipline, d, [s], rules)) continue;
      const classBlocker = ws.classGrid.get(key3(block.classId, d, s));
      if (!classBlocker || lockedLessonIds.has(classBlocker.id)) continue;

      removeLesson(ws, classBlocker);
      const teacherDayOk = isClassDayTeacherOk(
        ws,
        block.classId,
        block.teacherCode,
        block.discipline,
        d,
        1,
        rules
      );
      const teacherOk =
        teacherDayOk && isTeacherFreeAndValid(ws, block.teacherCode, d, [s], rules);
      const roomId = teacherOk
        ? findFreeRoomOrFixed(
            ws,
            block.classId,
            block.discipline,
            block.allowedRooms,
            rules,
            d,
            [s]
          )
        : null;
      if (!teacherOk || !roomId) {
        addLesson(ws, classBlocker);
        continue;
      }

      lessonCounter.val++;
      const placedNew: LessonAssignment = {
        id: `l__${lessonCounter.val}__${block.classId}__${d}__${s}`,
        attributionId: block.attributionId,
        classId: block.classId,
        shift: block.shift,
        discipline: block.discipline,
        teacherCode: block.teacherCode,
        roomId,
        day: d,
        slot: s,
      };
      addLesson(ws, placedNew);

      const usesThematicBlocker = disciplineUsesThematicRoom(classBlocker.discipline, rules);
      const blockerBlock: PendingBlock = {
        attributionId: classBlocker.attributionId,
        classId: classBlocker.classId,
        shift: classBlocker.shift,
        discipline: classBlocker.discipline,
        teacherCode: classBlocker.teacherCode,
        size: 1,
        allowedRooms: usesThematicBlocker
          ? getAllowedRoomsForDiscipline(classBlocker.discipline, rules)
          : [getFixedRoomForClass(classBlocker.classId)],
        usesThematicRoom: usesThematicBlocker,
        isCrossShift:
          ws.teacherMap.get(classBlocker.teacherCode ?? '')?.shiftMode === 'ambos',
        teacherLoad:
          ws.teacherMap.get(classBlocker.teacherCode ?? '')?.totalLessons ?? 0,
        weeklyCount: 2,
      };

      const moved =
        tryPlaceSingleBlock(ws, blockerBlock, rules, rng, true, lessonCounter) ||
        (depth < 1 &&
          tryEjectionRepairSingle(
            ws,
            blockerBlock,
            rules,
            rng,
            lessonCounter,
            lockedLessonIds,
            depth + 1,
            new Set([...visitedClasses, block.classId])
          ));
      if (moved) {
        return true;
      }
      removeLesson(ws, placedNew);
      addLesson(ws, classBlocker);
    }
  }

  return false;
}

function assignTutoriaAndIntDirigido(
  ws: SolverWorkspace,
  teachers: TeacherProfile[],
  rules: InstitutionalRulesConfig
): void {
  for (const t of teachers) {
    const existingTutoria = ws.duties.some(
      (d) => d.teacherCode === t.code && d.type === 'TUTORIA'
    );
    const existingIntDir = ws.duties.some(
      (d) => d.teacherCode === t.code && d.type === 'INT_DIRIGIDO'
    );

    const dutiesToPlace: Array<{ type: 'TUTORIA' | 'INT_DIRIGIDO'; label: string }> = [];
    if (t.includeInTutoria && !existingTutoria) {
      dutiesToPlace.push({ type: 'TUTORIA', label: 'TUTORIA' });
    }
    if (t.includeInIntDirigido && !existingIntDir) {
      dutiesToPlace.push({ type: 'INT_DIRIGIDO', label: 'INT. DIRIGIDO' });
    }
    if (dutiesToPlace.length === 0) continue;

    const candidateMealSlots: Array<{ slot: number; shift: Shift }> =
      t.shiftMode === 'diurno'
        ? [{ slot: 5, shift: 'diurno' }]
        : t.shiftMode === 'noturno'
        ? [{ slot: 13, shift: 'noturno' }]
        : t.diurnoLessons >= t.noturnoLessons
        ? [
            { slot: 5, shift: 'diurno' },
            { slot: 13, shift: 'noturno' },
          ]
        : [
            { slot: 13, shift: 'noturno' },
            { slot: 5, shift: 'diurno' },
          ];

    const usedDays = new Set<number>(
      ws.duties
        .filter(
          (d) =>
            d.teacherCode === t.code &&
            (d.type === 'TUTORIA' || d.type === 'INT_DIRIGIDO')
        )
        .map((d) => d.day)
    );

    for (const item of dutiesToPlace) {
      let bestChoice: { day: number; slot: number; shift: Shift; score: number } | null = null;

      for (let day = 0; day < 5; day++) {
        if (usedDays.has(day)) continue;
        const { busyNonMeal, mealDuties } = getTeacherDayOccupied(ws, t.code, day);

        for (const ms of candidateMealSlots) {
          if (mealDuties.has(ms.slot)) continue;
          const nextMeal = new Set<number>(mealDuties);
          nextMeal.add(ms.slot);

          const check = checkTeacherDayMealAndSpan(
            t,
            busyNonMeal,
            nextMeal,
            rules.enforce9hSpan,
            rules.enforce1hMeal,
            day,
            ws.timeSlots,
            ws.maxSpanMin
          );
          if (!check.spanOk || !check.mealOk || !check.windowOk) continue;

          let sc = 0;
          if (ms.shift === candidateMealSlots[0].shift) sc += 100;
          if (t.slotAvailability?.[`${day}_${ms.slot}`] === 'preferred') sc += 25;
          if (ms.slot === 5) {
            if ([0, 1, 2, 3, 4].some((s) => busyNonMeal.has(s))) sc += 30;
            if ([6, 7].some((s) => busyNonMeal.has(s))) sc += 20;
            if (!busyNonMeal.has(4) && !busyNonMeal.has(6)) sc += 10;
          } else {
            if ([8, 9, 10, 11, 12].some((s) => busyNonMeal.has(s))) sc += 30;
            if ([14, 15].some((s) => busyNonMeal.has(s))) sc += 20;
            if (!busyNonMeal.has(12) && !busyNonMeal.has(14)) sc += 10;
          }
          const totalDutiesOnDaySlot = ws.duties.filter(
            (d) => d.day === day && d.slot === ms.slot && d.type === item.type
          ).length;
          sc -= totalDutiesOnDaySlot * 6;

          if (!bestChoice || sc > bestChoice.score) {
            bestChoice = { day, slot: ms.slot, shift: ms.shift, score: sc };
          }
        }
      }

      if (bestChoice) {
        usedDays.add(bestChoice.day);
        addDuty(ws, {
          id: `duty__${t.code}__${item.type}__${bestChoice.day}__${bestChoice.slot}`,
          teacherCode: t.code,
          type: item.type,
          day: bestChoice.day,
          slot: bestChoice.slot,
          shift: bestChoice.shift,
          label: item.label,
        });
      }
    }
  }
}

/**
 * Balances unlocked Tutoria & Int. Dirigido duties evenly across weekdays 0..4
 */
function balanceMealDutiesPass(
  ws: SolverWorkspace,
  rules: InstitutionalRulesConfig,
  lockedDutyIds: Set<string>
): void {
  const mealDutiesList = ws.duties.filter(
    (d) => (d.type === 'TUTORIA' || d.type === 'INT_DIRIGIDO') && !lockedDutyIds.has(d.id)
  );

  for (let pass = 0; pass < 2; pass++) {
    for (const duty of mealDutiesList) {
      const profile = ws.teacherMap.get(duty.teacherCode);
      const currentDayLoad = ws.duties.filter(
        (d) => d.day === duty.day && d.slot === duty.slot && d.type === duty.type
      ).length;

      let bestDay = duty.day;
      let bestLoad = currentDayLoad;

      for (let targetDay = 0; targetDay < 5; targetDay++) {
        if (targetDay === duty.day) continue;
        // Teacher must not already have a meal duty on targetDay
        const alreadyOnDay = ws.duties.some(
          (d) =>
            d.teacherCode === duty.teacherCode &&
            d.day === targetDay &&
            (d.slot === 5 || d.slot === 13)
        );
        if (alreadyOnDay) continue;

        const targetDayLoad = ws.duties.filter(
          (d) => d.day === targetDay && d.slot === duty.slot && d.type === duty.type
        ).length;
        if (targetDayLoad + 1 >= bestLoad) continue;

        const { busyNonMeal } = getTeacherDayOccupied(ws, duty.teacherCode, targetDay);
        const check = checkTeacherDayMealAndSpan(
          profile,
          busyNonMeal,
          new Set([duty.slot]),
          rules.enforce9hSpan,
          rules.enforce1hMeal,
          targetDay,
          ws.timeSlots,
          ws.maxSpanMin
        );
        if (check.spanOk && check.mealOk && check.windowOk) {
          bestDay = targetDay;
          bestLoad = targetDayLoad + 1;
        }
      }

      if (bestDay !== duty.day) {
        ws.teacherDutyGrid.delete(key3(duty.teacherCode, duty.day, duty.slot));
        duty.day = bestDay;
        ws.teacherDutyGrid.set(key3(duty.teacherCode, duty.day, duty.slot), duty);
      }
    }
  }
}

function placeSynchronizedEletivas(
  ws: SolverWorkspace,
  eletivaAttrs: AttributionItem[],
  rules: InstitutionalRulesConfig,
  rng: () => number,
  lessonCounter: { val: number },
  lockedLessonIds: Set<string>
): AttributionItem[] {
  const unplacedEletivas: AttributionItem[] = [];

  for (const shift of ['diurno', 'noturno'] as const) {
    const shiftAttrs = eletivaAttrs.filter((a) => a.shift === shift && a.weeklyCount > 0);
    if (shiftAttrs.length === 0) continue;

    // If locked Eletivas already exist in this shift, prefer aligning unlocked ones with them
    const existingEletivaPositions = ws.lessons.filter(
      (l) => l.shift === shift && isEletivaDiscipline(l.discipline)
    );

    const maxCount = Math.max(...shiftAttrs.map((a) => a.weeklyCount));
    const candidatePairs: ReadonlyArray<number[]> =
      maxCount >= 2
        ? shift === 'diurno'
          ? DIURNO_ADJACENT_PAIRS
          : NOTURNO_ADJACENT_PAIRS
        : (shift === 'diurno' ? DIURNO_SLOTS : NOTURNO_SLOTS).map((s) => [s]);

    let bestChoice: { day: number; slots: number[]; score: number } | null = null;

    if (existingEletivaPositions.length > 0) {
      const firstDay = existingEletivaPositions[0].day;
      const lockedSlots = Array.from(
        new Set(
          existingEletivaPositions
            .filter((l) => l.day === firstDay)
            .map((l) => l.slot)
        )
      ).sort((a, b) => a - b);
      if (lockedSlots.length > 0) {
        bestChoice = { day: firstDay, slots: lockedSlots, score: 1000 };
      }
    }

    if (!bestChoice) {
      for (let day = 0; day < 5; day++) {
        for (const slots of candidatePairs) {
          let allValid = true;
          let totalScore = 0;

          for (const attr of shiftAttrs) {
            const neededSlots = slots.slice(0, Math.min(slots.length, attr.weeklyCount));
            for (const s of neededSlots) {
              if (ws.classGrid.has(key3(attr.classId, day, s))) {
                allValid = false;
                break;
              }
            }
            if (!allValid) break;

            if (
              !isSpecificRuleOk(attr.classId, attr.shift, attr.discipline, day, neededSlots, rules)
            ) {
              allValid = false;
              break;
            }
            if (
              !isClassDayTeacherOk(
                ws,
                attr.classId,
                attr.teacherCode,
                attr.discipline,
                day,
                neededSlots.length,
                rules
              )
            ) {
              allValid = false;
              break;
            }
            if (!isTeacherFreeAndValid(ws, attr.teacherCode, day, neededSlots, rules)) {
              allValid = false;
              break;
            }

            const roomId = findFreeRoomOrFixed(
              ws,
              attr.classId,
              attr.discipline,
              getAllowedRoomsForDiscipline(attr.discipline, rules),
              rules,
              day,
              neededSlots
            );
            if (!roomId) {
              allValid = false;
              break;
            }

            const prof = attr.teacherCode ? ws.teacherMap.get(attr.teacherCode) : undefined;
            totalScore += scorePlacement(
              ws,
              {
                attributionId: attr.id,
                classId: attr.classId,
                shift: attr.shift,
                discipline: attr.discipline,
                teacherCode: attr.teacherCode,
                size: neededSlots.length === 2 ? 2 : 1,
                allowedRooms: [roomId],
                usesThematicRoom: disciplineUsesThematicRoom(attr.discipline, rules),
                isCrossShift: prof?.shiftMode === 'ambos',
                teacherLoad: prof?.totalLessons ?? 0,
                weeklyCount: attr.weeklyCount,
              },
              day,
              neededSlots,
              roomId,
              rules,
              rng
            );
          }

          if (!allValid) continue;

          if (slots.includes(4) || slots.includes(12)) totalScore -= 10;
          totalScore += rng() * 20;

          if (!bestChoice || totalScore > bestChoice.score) {
            bestChoice = { day, slots, score: totalScore };
          }
        }
      }
    }

    if (!bestChoice) {
      unplacedEletivas.push(...shiftAttrs);
      continue;
    }

    for (const attr of shiftAttrs) {
      const freeTargetSlots = bestChoice.slots.filter(
        (s) => !ws.classGrid.has(key3(attr.classId, bestChoice.day, s))
      );
      const neededSlots = freeTargetSlots.slice(
        0,
        Math.min(freeTargetSlots.length, attr.weeklyCount)
      );
      if (
        neededSlots.length < attr.weeklyCount ||
        !isTeacherFreeAndValid(ws, attr.teacherCode, bestChoice.day, neededSlots, rules)
      ) {
        unplacedEletivas.push(attr);
        continue;
      }

      const roomId =
        findFreeRoomOrFixed(
          ws,
          attr.classId,
          attr.discipline,
          getAllowedRoomsForDiscipline(attr.discipline, rules),
          rules,
          bestChoice.day,
          neededSlots
        ) ?? getFixedRoomForClass(attr.classId);

      for (const s of neededSlots) {
        lessonCounter.val++;
        const lesson: LessonAssignment = {
          id: `l__${lessonCounter.val}__${attr.classId}__${bestChoice.day}__${s}`,
          attributionId: attr.id,
          classId: attr.classId,
          shift: attr.shift,
          discipline: attr.discipline,
          teacherCode: attr.teacherCode,
          roomId,
          day: bestChoice.day,
          slot: s,
        };
        addLesson(ws, lesson);
        lockedLessonIds.add(lesson.id);
      }
    }
  }

  return unplacedEletivas;
}

function isAdjacentDoublePair(l1: LessonAssignment, l2: LessonAssignment): boolean {
  if (l1.day !== l2.day) return false;
  const min = Math.min(l1.slot, l2.slot);
  const max = Math.max(l1.slot, l2.slot);
  return max - min === 1 && min !== 4 && min !== 12;
}

function countClassAttributionDoubles(ws: SolverWorkspace, attributionId: string): number {
  const list = ws.lessons.filter((l) => l.attributionId === attributionId);
  let pairs = 0;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (isAdjacentDoublePair(list[i], list[j])) pairs++;
    }
  }
  return pairs;
}

function countTeacherDayGaps(ws: SolverWorkspace, teacherCode: string | null, day: number): number {
  if (!teacherCode) return 0;
  const { busyNonMeal, mealDuties } = getTeacherDayOccupied(ws, teacherCode, day);
  const allDay = new Set<number>([...busyNonMeal, ...mealDuties]);
  if (allDay.size === 0) return 0;
  const minS = Math.min(...allDay);
  const maxS = Math.max(...allDay);
  let gaps = 0;
  let usedLunch = false;
  let usedDinner = false;
  for (let s = minS + 1; s < maxS; s++) {
    if (allDay.has(s) || s === 5 || s === 13) continue;
    if ((s === 4 || s === 6) && !usedLunch) {
      usedLunch = true;
      continue;
    }
    if ((s === 12 || s === 14) && !usedDinner) {
      usedDinner = true;
      continue;
    }
    gaps++;
  }
  return gaps;
}

function canSwapOrMoveWithinClass(
  ws: SolverWorkspace,
  lessonA: LessonAssignment,
  targetDay: number,
  targetSlot: number,
  rules: InstitutionalRulesConfig,
  lockedLessonIds: Set<string>
): boolean {
  const maxDiscPerDay = Math.max(1, rules.maxConsecutiveSameDiscipline || 2);
  if (lockedLessonIds.has(lessonA.id)) return false;
  if (lessonA.day === targetDay && lessonA.slot === targetSlot) return false;

  const lessonB = ws.classGrid.get(key3(lessonA.classId, targetDay, targetSlot));
  if (lessonB && lockedLessonIds.has(lessonB.id)) return false;

  const prevDoublesA = countClassAttributionDoubles(ws, lessonA.attributionId);
  const prevDoublesB = lessonB ? countClassAttributionDoubles(ws, lessonB.attributionId) : 0;

  removeLesson(ws, lessonA);
  if (lessonB) removeLesson(ws, lessonB);

  const okA =
    isSpecificRuleOk(lessonA.classId, lessonA.shift, lessonA.discipline, targetDay, [targetSlot], rules) &&
    countClassDisciplineOnDay(ws, lessonA.classId, lessonA.discipline, targetDay) + 1 <= maxDiscPerDay &&
    isClassDayTeacherOk(ws, lessonA.classId, lessonA.teacherCode, lessonA.discipline, targetDay, 1, rules) &&
    isTeacherFreeAndValid(ws, lessonA.teacherCode, targetDay, [targetSlot], rules);

  const roomA = okA
    ? findFreeRoomOrFixed(
        ws,
        lessonA.classId,
        lessonA.discipline,
        getAllowedRoomsForDiscipline(lessonA.discipline, rules),
        rules,
        targetDay,
        [targetSlot]
      )
    : null;

  if (!okA || !roomA) {
    addLesson(ws, lessonA);
    if (lessonB) addLesson(ws, lessonB);
    return false;
  }

  const newA: LessonAssignment = { ...lessonA, day: targetDay, slot: targetSlot, roomId: roomA };
  addLesson(ws, newA);

  let newB: LessonAssignment | undefined;
  if (lessonB) {
    const okB =
      isSpecificRuleOk(lessonB.classId, lessonB.shift, lessonB.discipline, lessonA.day, [lessonA.slot], rules) &&
      countClassDisciplineOnDay(ws, lessonB.classId, lessonB.discipline, lessonA.day) + 1 <= maxDiscPerDay &&
      isClassDayTeacherOk(ws, lessonB.classId, lessonB.teacherCode, lessonB.discipline, lessonA.day, 1, rules) &&
      isTeacherFreeAndValid(ws, lessonB.teacherCode, lessonA.day, [lessonA.slot], rules);

    const roomB = okB
      ? findFreeRoomOrFixed(
          ws,
          lessonB.classId,
          lessonB.discipline,
          getAllowedRoomsForDiscipline(lessonB.discipline, rules),
          rules,
          lessonA.day,
          [lessonA.slot]
        )
      : null;

    if (!okB || !roomB) {
      removeLesson(ws, newA);
      addLesson(ws, lessonA);
      addLesson(ws, lessonB);
      return false;
    }

    newB = { ...lessonB, day: lessonA.day, slot: lessonA.slot, roomId: roomB };
    addLesson(ws, newB);

    if (
      newA.teacherCode &&
      newA.teacherCode === newB.teacherCode &&
      !isTeacherFreeAndValid(ws, newA.teacherCode, targetDay, [], rules)
    ) {
      removeLesson(ws, newA);
      removeLesson(ws, newB);
      addLesson(ws, lessonA);
      addLesson(ws, lessonB);
      return false;
    }
  }

  const nextDoublesA = countClassAttributionDoubles(ws, newA.attributionId);
  const nextDoublesB = newB ? countClassAttributionDoubles(ws, newB.attributionId) : 0;
  const delta = nextDoublesA + nextDoublesB - (prevDoublesA + prevDoublesB);

  if (delta > 0) {
    return true;
  }

  removeLesson(ws, newA);
  if (newB) removeLesson(ws, newB);
  addLesson(ws, lessonA);
  if (lessonB) addLesson(ws, lessonB);
  return false;
}

function tryFormDoubleAtPair(
  ws: SolverWorkspace,
  l1: LessonAssignment,
  l2: LessonAssignment,
  targetDay: number,
  s1: number,
  s2: number,
  rules: InstitutionalRulesConfig,
  lockedLessonIds: Set<string>
): boolean {
  const maxDiscPerDay = Math.max(1, rules.maxConsecutiveSameDiscipline || 2);
  if (lockedLessonIds.has(l1.id) || lockedLessonIds.has(l2.id)) return false;
  if (l1.day === targetDay && (l1.slot === s1 || l1.slot === s2)) return false;
  if (l2.day === targetDay && (l2.slot === s1 || l2.slot === s2)) return false;

  const b1 = ws.classGrid.get(key3(l1.classId, targetDay, s1));
  const b2 = ws.classGrid.get(key3(l1.classId, targetDay, s2));
  if (b1 && lockedLessonIds.has(b1.id)) return false;
  if (b2 && lockedLessonIds.has(b2.id)) return false;

  const prevDoubles =
    countClassAttributionDoubles(ws, l1.attributionId) +
    (b1 ? countClassAttributionDoubles(ws, b1.attributionId) : 0) +
    (b2 && b2.attributionId !== b1?.attributionId
      ? countClassAttributionDoubles(ws, b2.attributionId)
      : 0);

  removeLesson(ws, l1);
  removeLesson(ws, l2);
  if (b1) removeLesson(ws, b1);
  if (b2) removeLesson(ws, b2);

  const okTarget =
    isSpecificRuleOk(l1.classId, l1.shift, l1.discipline, targetDay, [s1, s2], rules) &&
    countClassDisciplineOnDay(ws, l1.classId, l1.discipline, targetDay) + 2 <= maxDiscPerDay &&
    isClassDayTeacherOk(ws, l1.classId, l1.teacherCode, l1.discipline, targetDay, 2, rules) &&
    isTeacherFreeAndValid(ws, l1.teacherCode, targetDay, [s1, s2], rules);

  const roomTarget = okTarget
    ? findFreeRoomOrFixed(
        ws,
        l1.classId,
        l1.discipline,
        getAllowedRoomsForDiscipline(l1.discipline, rules),
        rules,
        targetDay,
        [s1, s2]
      )
    : null;

  if (!okTarget || !roomTarget) {
    addLesson(ws, l1);
    addLesson(ws, l2);
    if (b1) addLesson(ws, b1);
    if (b2) addLesson(ws, b2);
    return false;
  }

  const newL1: LessonAssignment = { ...l1, day: targetDay, slot: s1, roomId: roomTarget };
  const newL2: LessonAssignment = { ...l2, day: targetDay, slot: s2, roomId: roomTarget };
  addLesson(ws, newL1);
  addLesson(ws, newL2);

  let newB1: LessonAssignment | undefined;
  let newB2: LessonAssignment | undefined;
  let bOk = true;

  if (b1) {
    const okB1 =
      isSpecificRuleOk(b1.classId, b1.shift, b1.discipline, l1.day, [l1.slot], rules) &&
      countClassDisciplineOnDay(ws, b1.classId, b1.discipline, l1.day) + 1 <= maxDiscPerDay &&
      isClassDayTeacherOk(ws, b1.classId, b1.teacherCode, b1.discipline, l1.day, 1, rules) &&
      isTeacherFreeAndValid(ws, b1.teacherCode, l1.day, [l1.slot], rules);
    const roomB1 = okB1
      ? findFreeRoomOrFixed(
          ws,
          b1.classId,
          b1.discipline,
          getAllowedRoomsForDiscipline(b1.discipline, rules),
          rules,
          l1.day,
          [l1.slot]
        )
      : null;
    if (!okB1 || !roomB1) {
      bOk = false;
    } else {
      newB1 = { ...b1, day: l1.day, slot: l1.slot, roomId: roomB1 };
      addLesson(ws, newB1);
    }
  }

  if (bOk && b2) {
    const okB2 =
      isSpecificRuleOk(b2.classId, b2.shift, b2.discipline, l2.day, [l2.slot], rules) &&
      countClassDisciplineOnDay(ws, b2.classId, b2.discipline, l2.day) + 1 <= maxDiscPerDay &&
      isClassDayTeacherOk(ws, b2.classId, b2.teacherCode, b2.discipline, l2.day, 1, rules) &&
      isTeacherFreeAndValid(ws, b2.teacherCode, l2.day, [l2.slot], rules);
    const roomB2 = okB2
      ? findFreeRoomOrFixed(
          ws,
          b2.classId,
          b2.discipline,
          getAllowedRoomsForDiscipline(b2.discipline, rules),
          rules,
          l2.day,
          [l2.slot]
        )
      : null;
    if (!okB2 || !roomB2) {
      bOk = false;
    } else {
      newB2 = { ...b2, day: l2.day, slot: l2.slot, roomId: roomB2 };
      addLesson(ws, newB2);
    }
  }

  if (bOk) {
    const nextDoubles =
      countClassAttributionDoubles(ws, newL1.attributionId) +
      (newB1 ? countClassAttributionDoubles(ws, newB1.attributionId) : 0) +
      (newB2 && newB2.attributionId !== newB1?.attributionId
        ? countClassAttributionDoubles(ws, newB2.attributionId)
        : 0);
    if (nextDoubles > prevDoubles) {
      return true;
    }
  }

  removeLesson(ws, newL1);
  removeLesson(ws, newL2);
  if (newB1) removeLesson(ws, newB1);
  if (newB2) removeLesson(ws, newB2);
  addLesson(ws, l1);
  addLesson(ws, l2);
  if (b1) addLesson(ws, b1);
  if (b2) addLesson(ws, b2);
  return false;
}

function maximizeDoublesPass(
  ws: SolverWorkspace,
  attributions: AttributionItem[],
  rules: InstitutionalRulesConfig,
  lockedLessonIds: Set<string>
): void {
  for (let pass = 0; pass < 4; pass++) {
    let improved = false;

    for (const attr of attributions) {
      if (attr.weeklyCount < 2) continue;
      if (rules.syncEletivasBySegment && isEletivaDiscipline(attr.discipline)) continue;

      const targetDoubles = Math.floor(attr.weeklyCount / 2);
      const currentDoubles = countClassAttributionDoubles(ws, attr.id);
      if (currentDoubles >= targetDoubles) continue;

      const attrLessons = ws.lessons.filter((l) => l.attributionId === attr.id);
      const pairedIds = new Set<string>();
      for (let i = 0; i < attrLessons.length; i++) {
        for (let j = i + 1; j < attrLessons.length; j++) {
          if (isAdjacentDoublePair(attrLessons[i], attrLessons[j])) {
            pairedIds.add(attrLessons[i].id);
            pairedIds.add(attrLessons[j].id);
          }
        }
      }

      const singles = attrLessons.filter((l) => !pairedIds.has(l.id));
      if (singles.length < 2) continue;

      const adjPairs =
        attr.shift === 'diurno' ? DIURNO_ADJACENT_PAIRS : NOTURNO_ADJACENT_PAIRS;

      let fixedThisAttr = false;
      for (let i = 0; i < singles.length && !fixedThisAttr; i++) {
        const l1 = singles[i];
        const partnerSlots: number[] = [];
        for (const [a, b] of adjPairs) {
          if (a === l1.slot) partnerSlots.push(b);
          if (b === l1.slot) partnerSlots.push(a);
        }
        for (const pSlot of partnerSlots) {
          for (let j = 0; j < singles.length; j++) {
            if (i === j) continue;
            const l2 = singles[j];
            if (canSwapOrMoveWithinClass(ws, l2, l1.day, pSlot, rules, lockedLessonIds)) {
              improved = true;
              fixedThisAttr = true;
              break;
            }
          }
          if (fixedThisAttr) break;
        }
      }

      if (!fixedThisAttr) {
        for (let i = 0; i < singles.length && !fixedThisAttr; i++) {
          for (let j = i + 1; j < singles.length && !fixedThisAttr; j++) {
            const l1 = singles[i];
            const l2 = singles[j];
            for (let d = 0; d < 5 && !fixedThisAttr; d++) {
              for (const [s1, s2] of adjPairs) {
                if (tryFormDoubleAtPair(ws, l1, l2, d, s1, s2, rules, lockedLessonIds)) {
                  improved = true;
                  fixedThisAttr = true;
                  break;
                }
              }
            }
          }
        }
      }
    }

    if (!improved) break;
  }
}

/**
 * Simulated Annealing + Tabu list refinement reducing teacher gaps, maximizing doubles,
 * honoring preferred availability slots, and avoiding consecutive days on 2-lesson splits.
 */
function optimizeDoublesAndGaps(
  ws: SolverWorkspace,
  rules: InstitutionalRulesConfig,
  rng: () => number,
  iterations: number,
  lockedLessonIds: Set<string>
): void {
  if (ws.lessons.length < 2) return;
  const maxDiscPerDay = Math.max(1, rules.maxConsecutiveSameDiscipline || 2);
  const tabuQueue: string[] = [];
  const tabuSet = new Set<string>();
  const TABU_LIMIT = 40;

  const evalLocalQuality = (
    l: LessonAssignment,
    partner?: LessonAssignment
  ): number => {
    let q = 0;
    q += countClassAttributionDoubles(ws, l.attributionId) * 40;
    if (partner && partner.attributionId !== l.attributionId) {
      q += countClassAttributionDoubles(ws, partner.attributionId) * 40;
    }
    const impactedTeachers = new Set<string>();
    if (l.teacherCode) impactedTeachers.add(l.teacherCode);
    if (partner?.teacherCode) impactedTeachers.add(partner.teacherCode);
    for (const tc of impactedTeachers) {
      const prof = ws.teacherMap.get(tc);
      for (let d = 0; d < 5; d++) {
        q -= countTeacherDayGaps(ws, tc, d) * 14;
      }
      if (prof?.slotAvailability) {
        for (const ls of ws.lessons) {
          if (ls.teacherCode === tc && prof.slotAvailability[`${ls.day}_${ls.slot}`] === 'preferred') {
            q += 10;
          }
        }
      }
    }
    if (rules.avoidConsecutiveDaysFor2Lessons) {
      const check2Lesson = (attrId: string) => {
        const attrLessons = ws.lessons.filter((x) => x.attributionId === attrId);
        if (attrLessons.length === 2 && Math.abs(attrLessons[0].day - attrLessons[1].day) === 1) {
          q -= 8;
        }
      };
      check2Lesson(l.attributionId);
      if (partner && partner.attributionId !== l.attributionId) {
        check2Lesson(partner.attributionId);
      }
    }
    return q;
  };

  for (let iter = 0; iter < iterations; iter++) {
    const idxA = Math.floor(rng() * ws.lessons.length);
    const lessonA = ws.lessons[idxA];
    if (!lessonA || lockedLessonIds.has(lessonA.id)) continue;

    const shiftSlots = lessonA.shift === 'diurno' ? DIURNO_SLOTS : NOTURNO_SLOTS;
    const targetDay = Math.floor(rng() * 5);
    const targetSlot = shiftSlots[Math.floor(rng() * shiftSlots.length)];
    if (targetDay === lessonA.day && targetSlot === lessonA.slot) continue;

    const moveKey = `${lessonA.id}__${targetDay}__${targetSlot}`;
    if (tabuSet.has(moveKey)) continue;

    const lessonB = ws.classGrid.get(key3(lessonA.classId, targetDay, targetSlot));
    if (lessonB && lockedLessonIds.has(lessonB.id)) continue;

    const beforeScore = evalLocalQuality(lessonA, lessonB);

    removeLesson(ws, lessonA);
    if (lessonB) removeLesson(ws, lessonB);

    const validA =
      isSpecificRuleOk(lessonA.classId, lessonA.shift, lessonA.discipline, targetDay, [targetSlot], rules) &&
      countClassDisciplineOnDay(ws, lessonA.classId, lessonA.discipline, targetDay) + 1 <= maxDiscPerDay &&
      isClassDayTeacherOk(ws, lessonA.classId, lessonA.teacherCode, lessonA.discipline, targetDay, 1, rules) &&
      isTeacherFreeAndValid(ws, lessonA.teacherCode, targetDay, [targetSlot], rules);

    const roomA = validA
      ? findFreeRoomOrFixed(
          ws,
          lessonA.classId,
          lessonA.discipline,
          getAllowedRoomsForDiscipline(lessonA.discipline, rules),
          rules,
          targetDay,
          [targetSlot]
        )
      : null;

    if (!validA || !roomA) {
      addLesson(ws, lessonA);
      if (lessonB) addLesson(ws, lessonB);
      continue;
    }

    const newA: LessonAssignment = {
      ...lessonA,
      day: targetDay,
      slot: targetSlot,
      roomId: roomA,
    };
    addLesson(ws, newA);

    let newB: LessonAssignment | undefined;
    if (lessonB) {
      const validB =
        isSpecificRuleOk(lessonB.classId, lessonB.shift, lessonB.discipline, lessonA.day, [lessonA.slot], rules) &&
        countClassDisciplineOnDay(ws, lessonB.classId, lessonB.discipline, lessonA.day) + 1 <= maxDiscPerDay &&
        isClassDayTeacherOk(ws, lessonB.classId, lessonB.teacherCode, lessonB.discipline, lessonA.day, 1, rules) &&
        isTeacherFreeAndValid(ws, lessonB.teacherCode, lessonA.day, [lessonA.slot], rules);

      const roomB = validB
        ? findFreeRoomOrFixed(
            ws,
            lessonB.classId,
            lessonB.discipline,
            getAllowedRoomsForDiscipline(lessonB.discipline, rules),
            rules,
            lessonA.day,
            [lessonA.slot]
          )
        : null;

      if (!validB || !roomB) {
        removeLesson(ws, newA);
        addLesson(ws, lessonA);
        addLesson(ws, lessonB);
        continue;
      }

      newB = {
        ...lessonB,
        day: lessonA.day,
        slot: lessonA.slot,
        roomId: roomB,
      };
      addLesson(ws, newB);

      if (
        newA.teacherCode &&
        newA.teacherCode === newB.teacherCode &&
        !isTeacherFreeAndValid(ws, newA.teacherCode, targetDay, [], rules)
      ) {
        removeLesson(ws, newA);
        removeLesson(ws, newB);
        addLesson(ws, lessonA);
        addLesson(ws, lessonB);
        continue;
      }
    }

    const afterScore = evalLocalQuality(newA, newB);
    const delta = afterScore - beforeScore;
    const temp = Math.max(0.4, 8 * (1 - iter / iterations));

    if (delta > 0 || (delta === 0 && rng() < 0.08) || (delta < 0 && rng() < Math.exp(delta / temp))) {
      tabuQueue.push(moveKey);
      tabuSet.add(moveKey);
      if (tabuQueue.length > TABU_LIMIT) {
        const oldest = tabuQueue.shift();
        if (oldest) tabuSet.delete(oldest);
      }
    } else {
      removeLesson(ws, newA);
      if (newB) removeLesson(ws, newB);
      addLesson(ws, lessonA);
      if (lessonB) addLesson(ws, lessonB);
    }
  }
}

export interface SolverProgress {
  percent: number;
  stage: string;
}

export async function generateScheduleAsync(
  attributions: AttributionItem[],
  teachers: TeacherProfile[],
  rules: InstitutionalRulesConfig,
  onProgress?: (progress: SolverProgress) => void,
  options?: GenerateScheduleOptions
): Promise<ScheduleResult> {
  const startTime = performance.now();
  const yieldFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const mode = options?.mode ?? 'full';
  const existing = options?.existingSchedule;

  onProgress?.({
    percent: 8,
    stage:
      mode === 'unlocked_only'
        ? 'Preservando aulas travadas e preparando recálculo parcial...'
        : 'Preparando matriz de restrições e blocos fixos...',
  });
  await yieldFrame();

  const teacherMap = new Map<string, TeacherProfile>();
  teachers.forEach((t) => teacherMap.set(t.code, t));

  // Pre-calculate locked counts per attribution if in unlocked_only mode
  const pinnedLessons =
    mode === 'unlocked_only' && existing
      ? existing.lessons.filter((l) => l.isLocked)
      : [];
  const pinnedDuties =
    mode === 'unlocked_only' && existing
      ? existing.duties.filter((d) => d.isLocked)
      : [];

  const lockedCountByAttr = new Map<string, number>();
  for (const pl of pinnedLessons) {
    lockedCountByAttr.set(pl.attributionId, (lockedCountByAttr.get(pl.attributionId) ?? 0) + 1);
  }

  const remainingAttributions: AttributionItem[] = attributions
    .map((attr) => {
      const lockedCnt = lockedCountByAttr.get(attr.id) ?? 0;
      const rem = Math.max(0, attr.weeklyCount - lockedCnt);
      return { ...attr, weeklyCount: rem };
    })
    .filter((attr) => attr.weeklyCount > 0);

  const eletivaAttributions = rules.syncEletivasBySegment
    ? remainingAttributions.filter((a) => isEletivaDiscipline(a.discipline))
    : [];
  const regularAttributions = rules.syncEletivasBySegment
    ? remainingAttributions.filter((a) => !isEletivaDiscipline(a.discipline))
    : remainingAttributions;

  const buildBlocks = (extraAttrs: AttributionItem[] = []): PendingBlock[] => {
    const blocks: PendingBlock[] = [];
    for (const attr of [...regularAttributions, ...extraAttrs]) {
      const usesThematic = disciplineUsesThematicRoom(attr.discipline, rules);
      const allowedRooms = usesThematic
        ? getAllowedRoomsForDiscipline(attr.discipline, rules)
        : [getFixedRoomForClass(attr.classId)];
      const profile = attr.teacherCode ? teacherMap.get(attr.teacherCode) : undefined;
      const isCrossShift = profile?.shiftMode === 'ambos';
      const teacherLoad = profile?.totalLessons ?? 0;

      let rem = attr.weeklyCount;
      while (rem > 0) {
        if (rules.preferDoubles && rem >= 2) {
          blocks.push({
            attributionId: attr.id,
            classId: attr.classId,
            shift: attr.shift,
            discipline: attr.discipline,
            teacherCode: attr.teacherCode,
            size: 2,
            allowedRooms,
            usesThematicRoom: usesThematic,
            isCrossShift,
            teacherLoad,
            weeklyCount: attr.weeklyCount,
          });
          rem -= 2;
        } else {
          blocks.push({
            attributionId: attr.id,
            classId: attr.classId,
            shift: attr.shift,
            discipline: attr.discipline,
            teacherCode: attr.teacherCode,
            size: 1,
            allowedRooms,
            usesThematicRoom: usesThematic,
            isCrossShift,
            teacherLoad,
            weeklyCount: attr.weeklyCount,
          });
          rem -= 1;
        }
      }
    }
    return blocks;
  };

  let bestResult: {
    ws: SolverWorkspace;
    unplaced: UnplacedLesson[];
    score: number;
  } | null = null;

  const MAX_ATTEMPTS = 5;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const rng = createSeededRng(202701 + attempt * 7919);
    const ws = createWorkspace(teachers, rules);
    const lessonCounter = { val: 10000 };
    const lockedLessonIds = new Set<string>();
    const lockedDutyIds = new Set<string>();

    onProgress?.({
      percent: 16 + attempt * 15,
      stage:
        attempt === 0
          ? 'Alocando blocos fixos, Eletivas sincronizadas e turnos cruzados...'
          : `Refinando dobradinhas, janelas e restrições (tentativa ${attempt + 1}/${MAX_ATTEMPTS})...`,
    });
    await yieldFrame();

    // 0. Seed locked lessons & locked duties in unlocked_only mode
    for (const pl of pinnedLessons) {
      addLesson(ws, { ...pl });
      lockedLessonIds.add(pl.id);
    }
    for (const pd of pinnedDuties) {
      addDuty(ws, { ...pd });
      lockedDutyIds.add(pd.id);
    }

    // 1. Place fixed ATPCG, ATPCA, Alinhamento & extra blocks (without overwriting pinned items)
    placeInstitutionalFixedBlocks(ws, teachers, rules);

    // 1B. Place synchronized Eletivas per segment
    const fallbackEletivas = rules.syncEletivasBySegment
      ? placeSynchronizedEletivas(
          ws,
          eletivaAttributions,
          rules,
          rng,
          lessonCounter,
          lockedLessonIds
        )
      : [];

    // 2. Sort pending blocks (MRV)
    const blocks = buildBlocks(fallbackEletivas);
    const hasCustomWindow = (teacherCode: string | null): boolean => {
      if (!teacherCode) return false;
      const prof = teacherMap.get(teacherCode);
      return Boolean(
        (prof?.dailyWindows && Object.values(prof.dailyWindows).some((w) => w?.enabled)) ||
          (prof?.slotAvailability &&
            Object.values(prof.slotAvailability).some((v) => v === 'blocked'))
      );
    };
    const getAvailableDaysCount = (block: PendingBlock): number => {
      const prof = block.teacherCode ? teacherMap.get(block.teacherCode) : undefined;
      const shiftSlots = block.shift === 'diurno' ? DIURNO_SLOTS : NOTURNO_SLOTS;
      let openDays = 0;
      for (let d = 0; d < 5; d++) {
        const win = prof?.dailyWindows?.[d];
        if (win?.enabled && (win.startMin < 0 || win.endMin < 0)) continue;
        let hasValidSlot = false;
        for (const s of shiftSlots) {
          if (!isSpecificRuleOk(block.classId, block.shift, block.discipline, d, [s], rules)) {
            continue;
          }
          if (prof?.slotAvailability?.[`${d}_${s}`] === 'blocked') continue;
          if (win?.enabled) {
            const meta = ws.timeSlots[s];
            if (meta.startMin < win.startMin || meta.endMin > win.endMin) continue;
          }
          hasValidSlot = true;
          break;
        }
        if (hasValidSlot) openDays++;
      }
      return openDays;
    };

    const availableDaysCache = new Map<PendingBlock, number>();
    for (const blk of blocks) {
      availableDaysCache.set(blk, getAvailableDaysCount(blk));
    }

    blocks.sort((a, b) => {
      const aDays = availableDaysCache.get(a) ?? 5;
      const bDays = availableDaysCache.get(b) ?? 5;
      if (aDays !== bDays) return aDays - bDays;
      const aConstrained = a.isCrossShift || hasCustomWindow(a.teacherCode);
      const bConstrained = b.isCrossShift || hasCustomWindow(b.teacherCode);
      if (aConstrained !== bConstrained) return aConstrained ? -1 : 1;
      if (a.isCrossShift !== b.isCrossShift) return a.isCrossShift ? -1 : 1;
      if (a.usesThematicRoom !== b.usesThematicRoom) return a.usesThematicRoom ? -1 : 1;
      if (a.usesThematicRoom && b.usesThematicRoom && a.allowedRooms.length !== b.allowedRooms.length) {
        return a.allowedRooms.length - b.allowedRooms.length;
      }
      if (a.size !== b.size) return b.size - a.size;
      if (a.teacherLoad !== b.teacherLoad) return b.teacherLoad - a.teacherLoad;
      return attempt === 0 ? a.classId.localeCompare(b.classId) : rng() - 0.5;
    });

    const deferredSingles: PendingBlock[] = [];

    for (const block of blocks) {
      const ok = tryPlaceSingleBlock(ws, block, rules, rng, false, lessonCounter);
      if (!ok) {
        if (block.size === 2) {
          for (let k = 0; k < 2; k++) {
            const single: PendingBlock = { ...block, size: 1 };
            if (!tryPlaceSingleBlock(ws, single, rules, rng, false, lessonCounter)) {
              if (!tryPlaceSingleBlock(ws, single, rules, rng, true, lessonCounter)) {
                deferredSingles.push(single);
              }
            }
          }
        } else {
          if (!tryPlaceSingleBlock(ws, block, rules, rng, true, lessonCounter)) {
            deferredSingles.push(block);
          }
        }
      }
    }

    // 3. Ejection repair for deferred singles
    const stillUnplacedSingles: PendingBlock[] = [];
    for (const single of deferredSingles) {
      const fixed = tryEjectionRepairSingle(ws, single, rules, rng, lessonCounter, lockedLessonIds);
      if (!fixed) stillUnplacedSingles.push(single);
    }

    // 4. Assign Tutoria & Intervalo Dirigido + weekday load balance
    assignTutoriaAndIntDirigido(ws, teachers, rules);
    balanceMealDutiesPass(ws, rules, lockedDutyIds);

    // 5. Maximize doubles & optimize gaps/preferences via Simulated Annealing + Tabu
    if (rules.preferDoubles) {
      maximizeDoublesPass(ws, attributions, rules, lockedLessonIds);
      optimizeDoublesAndGaps(ws, rules, rng, 2800, lockedLessonIds);
      maximizeDoublesPass(ws, attributions, rules, lockedLessonIds);
    } else {
      optimizeDoublesAndGaps(ws, rules, rng, 1500, lockedLessonIds);
    }

    const unplacedMap = new Map<string, UnplacedLesson>();
    for (const u of stillUnplacedSingles) {
      const prev = unplacedMap.get(u.attributionId);
      if (prev) {
        prev.remainingCount++;
      } else {
        unplacedMap.set(u.attributionId, {
          attributionId: u.attributionId,
          classId: u.classId,
          discipline: u.discipline,
          teacherCode: u.teacherCode,
          remainingCount: 1,
          reason: 'Sem janela simultânea livre respeitando regras, disponibilidade e jornada.',
        });
      }
    }
    const unplaced = Array.from(unplacedMap.values());

    const validation = validateSchedule(ws.lessons, ws.duties, attributions, teachers, rules);
    const score =
      validation.totalPlaced * 1000 -
      validation.classConflicts * 5000 -
      validation.teacherConflicts * 5000 -
      validation.roomConflicts * 5000 -
      validation.eletivaConflicts * 4000 -
      validation.teacherClassDayViolations * 4000 -
      validation.specificRuleViolations * 4000 -
      validation.mealViolations * 3000 -
      validation.spanViolations * 3000 +
      validation.doubleRatePct * 15 -
      validation.totalTeacherGaps;

    if (!bestResult || score > bestResult.score) {
      bestResult = { ws, unplaced, score };
    }

    if (validation.isValid && validation.doubleRatePct >= 95) {
      break;
    }
  }

  onProgress?.({ percent: 94, stage: 'Auditando choques, dobradinhas e jornadas...' });
  await yieldFrame();

  const chosen = bestResult!;
  const finalValidation = validateSchedule(
    chosen.ws.lessons,
    chosen.ws.duties,
    attributions,
    teachers,
    rules
  );

  onProgress?.({
    percent: 100,
    stage: `Grade ${rules.schoolProfile?.academicYear || '2027'} concluída!`,
  });

  return {
    lessons: chosen.ws.lessons,
    duties: chosen.ws.duties,
    unplaced: chosen.unplaced,
    validation: finalValidation,
    generatedAt: new Date().toISOString(),
    elapsedMs: Math.round(performance.now() - startTime),
  };
}
