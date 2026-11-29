export type Shift = 'diurno' | 'noturno';
export type TeacherShiftMode = 'diurno' | 'noturno' | 'ambos';
export type ATPCArea = 'Humanas' | 'Linguagens' | 'Exatas';
export type RoomCategory =
  | 'Exatas / Ciências'
  | 'Linguagens / Arte'
  | 'Humanas / PV'
  | 'Informática / Redação / Inglês'
  | 'Ed. Física / Práticas';

export type RoomManagementMode = 'fixed' | 'thematic' | 'hybrid';
export type SlotAvailabilityState = 'free' | 'blocked' | 'preferred';

export interface SchoolProfileConfig {
  schoolName: string;
  principalName: string;
  coordinators: string;
  academicYear: string;
  scenarioName: string;
}

export interface TimeStructureConfig {
  lessonDurationMin: number; // default 50
  breakDurationMin: number; // default 20
  mealDurationMin: number; // default 50
  diurnoStartMin: number; // default 420 (07:00)
  noturnoStartMin: number; // default 860 (14:20)
  maxDailySpanMin: number; // default 540 (9h)
}

export interface ExtraInstitutionalBlockConfig {
  enabled: boolean;
  day: number; // 0..4
  slots: number[]; // slot indices in TIME_SLOTS
  label: string;
}

export interface TimeSlotMeta {
  slotIndex: number; // 0..15
  label: string; // e.g., "07:00 - 07:50"
  shortTime: string; // "07:00"
  startMin: number; // minutes from 00:00
  endMin: number;
  diurnoLabel: string;
  noturnoLabel: string;
  isDiurnoClassSlot: boolean;
  isNoturnoClassSlot: boolean;
  isDiurnoMealSlot: boolean; // 11:30-12:20
  isNoturnoMealSlot: boolean; // 18:50-19:40
  isDiurnoFormacaoSlot: boolean; // 14:20-16:00
  isNoturnoFormacaoSlot: boolean; // 12:20-14:00
  breakBefore?: string; // e.g., "08:40 - 09:00 · Intervalo Diurno (20 min)"
}

export interface RoomConfig {
  id: string;
  name: string;
  category: RoomCategory;
}

export interface ClassGroup {
  id: string;
  name: string;
  shift: Shift;
  level: 'Ensino Fundamental' | 'Ensino Médio';
  order: number;
}

export interface AttributionItem {
  id: string;
  discipline: string;
  classId: string;
  shift: Shift;
  weeklyCount: number;
  teacherCode: string | null; // null when unassigned in spreadsheet
  originallyUnassigned: boolean;
}

export interface DailyWorkWindow {
  enabled: boolean;
  startMin: number; // -1 means day off (folga)
  endMin: number; // -1 means day off (folga)
}

export interface TeacherProfile {
  code: string;
  fullName?: string;
  email?: string;
  notes?: string;
  area: ATPCArea;
  shiftMode: TeacherShiftMode;
  atpcShift: Shift;
  isPartial: boolean; // ends with "P"
  includeInAtpc: boolean;
  includeInTutoria: boolean;
  includeInIntDirigido: boolean;
  diurnoLessons: number;
  noturnoLessons: number;
  totalLessons: number;
  disciplines: string[];
  classes: string[];
  dailyWindows?: Record<number, DailyWorkWindow>; // 0..4 (Segunda..Sexta)
  slotAvailability?: Record<string, 'blocked' | 'preferred'>; // `${day}_${slot}`
}

export interface SpecificScheduleRule {
  id: string;
  discipline: string; // '__ALL__' | '__TECHNICAL__' | exact discipline name
  classId?: string;
  shift?: Shift;
  allowedDays: number[]; // 0..4
  allowedSlots?: number[]; // optional subset of slot indices 0..15
  note?: string;
}

export interface InstitutionalRulesConfig {
  schoolProfile: SchoolProfileConfig;
  timeStructure: TimeStructureConfig;
  rooms: RoomConfig[];
  roomMode: RoomManagementMode;
  hybridSpecialRoomDisciplines: string[]; // discipline uppercase names that still use thematic rooms in hybrid mode
  disciplineRoomMap: Record<string, string[]>; // discipline uppercase -> list of allowed roomIds
  ignoreThematicRooms: boolean; // true when roomMode === 'fixed'
  syncEletivasBySegment: boolean; // all Eletivas in a segment occur on the same day & slots
  enforceMax2TeacherPerClassDay: boolean; // same teacher cannot teach 3+ non-technical lessons to same class on same day
  exemptTechnicalFromMax2TeacherPerClassDay: boolean; // technical disciplines are exempt from the 2-lessons/day same-teacher limit
  technicalDisciplineOverrides: Record<string, boolean>; // discipline uppercase -> override technical status
  specificRules: SpecificScheduleRule[]; // day/slot constraints per discipline, class, or shift
  maxConsecutiveSameDiscipline: number; // default 2
  avoidConsecutiveDaysFor2Lessons: boolean; // avoid consecutive days when 2 weekly lessons are split
  partialGetsTutoria: boolean;
  partialGetsIntDirigido: boolean;
  partialGetsAtpc: boolean;
  paacBothAtpcaShifts: boolean; // PAAC (cargo P) participates in both Noturno & Diurno ATPCA
  preferDoubles: boolean;
  enforce9hSpan: boolean;
  enforce1hMeal: boolean;
  atpcgDay: number; // 0 = Segunda
  atpcaDays: Record<ATPCArea, number>; // Humanas: 1, Linguagens: 2, Exatas: 3
  alinhamentoDay: number; // 4 = Sexta
  extraBlocks: {
    clubesJuvenis: ExtraInstitutionalBlockConfig;
    alinhamentoGestao: ExtraInstitutionalBlockConfig;
    atendimentoEstudo: ExtraInstitutionalBlockConfig;
  };
}

export interface LessonAssignment {
  id: string;
  attributionId: string;
  classId: string;
  shift: Shift;
  discipline: string;
  teacherCode: string | null; // null if unassigned placeholder
  roomId: string;
  day: number; // 0..4
  slot: number; // 0..15
  isLocked?: boolean;
}

export type InstitutionalDutyType =
  | 'ATPCG'
  | 'ATPCA'
  | 'ALINHAMENTO'
  | 'TUTORIA'
  | 'INT_DIRIGIDO'
  | 'CLUBES'
  | 'ALINHAMENTO_GESTAO'
  | 'ATENDIMENTO';

export interface TeacherDuty {
  id: string;
  teacherCode: string;
  type: InstitutionalDutyType;
  day: number; // 0..4
  slot: number; // 0..15
  shift: Shift;
  label: string;
  isLocked?: boolean;
}

export interface UnplacedLesson {
  attributionId: string;
  classId: string;
  discipline: string;
  teacherCode: string | null;
  remainingCount: number;
  reason: string;
}

export interface ConflictDetail {
  type:
    | 'class'
    | 'teacher'
    | 'room'
    | 'meal'
    | 'span'
    | 'shift'
    | 'unplaced'
    | 'eletiva'
    | 'teacher_class_day'
    | 'specific_rule';
  message: string;
  day?: number;
  slot?: number;
  entityId?: string;
}

export interface TeacherAuditMetric {
  teacherCode: string;
  area: ATPCArea;
  shiftMode: TeacherShiftMode;
  assignedLessons: number;
  atpcSlots: number;
  tutoriaSlots: number;
  intDirigidoSlots: number;
  gapsCount: number; // internal idle slots (excluding meal break)
  studyFreeSlots: number; // free hours within 9h base jornada
  maxDailySpanMin: number;
  mealOkAllDays: boolean;
  mealIssues: string[];
}

export interface ScheduleValidationReport {
  classConflicts: number;
  teacherConflicts: number;
  roomConflicts: number;
  mealViolations: number;
  spanViolations: number;
  shiftViolations: number;
  eletivaConflicts: number;
  teacherClassDayViolations: number;
  specificRuleViolations: number;
  unplacedCount: number;
  totalPlaced: number;
  totalExpected: number;
  doubleLessonsCount: number;
  eligibleDoubleBlocks: number;
  doubleRatePct: number;
  totalTeacherGaps: number;
  mealCompliancePct: number;
  conflicts: ConflictDetail[];
  teacherMetrics: TeacherAuditMetric[];
  isValid: boolean;
}

export interface ScheduleResult {
  lessons: LessonAssignment[];
  duties: TeacherDuty[];
  unplaced: UnplacedLesson[];
  validation: ScheduleValidationReport;
  generatedAt: string;
  elapsedMs: number;
}

export interface SwapEvaluation {
  valid: boolean;
  reason?: string;
  isSwap: boolean;
  swapLessonId?: string;
  assignedRoomA?: string;
  assignedRoomB?: string;
}

export interface SavedScenario {
  id: string;
  name: string;
  savedAt: string;
  rules: InstitutionalRulesConfig;
  schedule: ScheduleResult | null;
  teachersPatch?: Array<{
    code: string;
    fullName?: string;
    email?: string;
    notes?: string;
    area: ATPCArea;
    atpcShift: Shift;
    includeInAtpc: boolean;
    includeInTutoria: boolean;
    includeInIntDirigido: boolean;
    dailyWindows?: Record<number, DailyWorkWindow>;
    slotAvailability?: Record<string, 'blocked' | 'preferred'>;
  }>;
}
