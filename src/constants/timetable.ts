import {
  ATPCArea,
  ClassGroup,
  InstitutionalRulesConfig,
  RoomConfig,
  SchoolProfileConfig,
  TimeSlotMeta,
  TimeStructureConfig,
} from '../types/schedule';

export const DAYS_OF_WEEK = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta'] as const;
export const DAYS_SHORT = ['SEG', 'TER', 'QUA', 'QUI', 'SEX'] as const;

export const DIURNO_CLASS_NAMES = [
  '6A', '6B', '6C', '7A', '7B', '7C', '7D', '8A', '8B', '8C', '8D', '9A', '9B', '9C',
];

export const NOTURNO_CLASS_NAMES = [
  '1AT', '1BT', '1C', '1D', '2AT', '2B', '3AT', '3B',
];

export const DEFAULT_CLASSES: ClassGroup[] = [
  ...DIURNO_CLASS_NAMES.map((name, idx) => ({
    id: name,
    name,
    shift: 'diurno' as const,
    level: 'Ensino Fundamental' as const,
    order: idx,
  })),
  ...NOTURNO_CLASS_NAMES.map((name, idx) => ({
    id: name,
    name,
    shift: 'noturno' as const,
    level: 'Ensino Médio' as const,
    order: DIURNO_CLASS_NAMES.length + idx,
  })),
];

export const DEFAULT_SCHOOL_PROFILE: SchoolProfileConfig = {
  schoolName: 'E.E. Clovis de Lucca',
  principalName: '',
  coordinators: '',
  academicYear: '2027',
  scenarioName: 'Proposta Oficial 2027',
};

export const DEFAULT_TIME_STRUCTURE: TimeStructureConfig = {
  lessonDurationMin: 50,
  breakDurationMin: 20,
  mealDurationMin: 50,
  diurnoStartMin: 420, // 07:00
  noturnoStartMin: 860, // 14:20
  maxDailySpanMin: 540, // 9h
};

export function formatMinutesHHMM(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function computeTimeSlots(ts: TimeStructureConfig = DEFAULT_TIME_STRUCTURE): TimeSlotMeta[] {
  const L = Math.max(25, Math.min(90, ts.lessonDurationMin || 50));
  const B = Math.max(5, Math.min(60, ts.breakDurationMin || 20));
  const M = Math.max(20, Math.min(90, ts.mealDurationMin || 50));
  const d0 = ts.diurnoStartMin || 420;

  // Diurno sequence: 2 lessons, break B, 3 lessons, meal M, 2 lessons
  const s0Start = d0;
  const s0End = s0Start + L;
  const s1Start = s0End;
  const s1End = s1Start + L;

  const s2Start = s1End + B;
  const s2End = s2Start + L;
  const s3Start = s2End;
  const s3End = s3Start + L;
  const s4Start = s3End;
  const s4End = s4Start + L;

  const s5Start = s4End;
  const s5End = s5Start + M; // Almoço estudantes

  const s6Start = s5End;
  const s6End = s6Start + L;
  const s7Start = s6End;
  const s7End = s7Start + L;

  // Noturno sequence starts at noturnoStartMin (ensure >= s7End)
  const n0 = Math.max(ts.noturnoStartMin || 860, s7End);
  const s8Start = n0;
  const s8End = s8Start + L;
  const s9Start = s8End;
  const s9End = s9Start + L;

  const s10Start = s9End + B;
  const s10End = s10Start + L;
  const s11Start = s10End;
  const s11End = s11Start + L;
  const s12Start = s11End;
  const s12End = s12Start + L;

  const s13Start = s12End;
  const s13End = s13Start + M; // Jantar estudantes

  const s14Start = s13End;
  const s14End = s14Start + L;
  const s15Start = s14End;
  const s15End = s15Start + L;

  const makeSlot = (
    slotIndex: number,
    startMin: number,
    endMin: number,
    diurnoLabel: string,
    noturnoLabel: string,
    flags: Partial<TimeSlotMeta> = {}
  ): TimeSlotMeta => ({
    slotIndex,
    label: `${formatMinutesHHMM(startMin)} - ${formatMinutesHHMM(endMin)}`,
    shortTime: formatMinutesHHMM(startMin),
    startMin,
    endMin,
    diurnoLabel,
    noturnoLabel,
    isDiurnoClassSlot: false,
    isNoturnoClassSlot: false,
    isDiurnoMealSlot: false,
    isNoturnoMealSlot: false,
    isDiurnoFormacaoSlot: false,
    isNoturnoFormacaoSlot: false,
    ...flags,
  });

  const transitionMin = s8Start - s7End;

  return [
    makeSlot(0, s0Start, s0End, '1ª Aula (Diurno)', '—', { isDiurnoClassSlot: true }),
    makeSlot(1, s1Start, s1End, '2ª Aula (Diurno)', '—', { isDiurnoClassSlot: true }),
    makeSlot(2, s2Start, s2End, '3ª Aula (Diurno)', '—', {
      isDiurnoClassSlot: true,
      breakBefore: `${formatMinutesHHMM(s1End)} - ${formatMinutesHHMM(s2Start)} · Intervalo Estudantes Diurno (${B} min)`,
    }),
    makeSlot(3, s3Start, s3End, '4ª Aula (Diurno)', '—', { isDiurnoClassSlot: true }),
    makeSlot(4, s4Start, s4End, '5ª Aula (Diurno)', '—', { isDiurnoClassSlot: true }),
    makeSlot(5, s5Start, s5End, 'Almoço Estudantes / Tutoria / Int. Dir.', '—', {
      isDiurnoMealSlot: true,
    }),
    makeSlot(6, s6Start, s6End, '6ª Aula (Diurno)', 'Formação / ATPC (Noturno)', {
      isDiurnoClassSlot: true,
      isNoturnoFormacaoSlot: true,
    }),
    makeSlot(7, s7Start, s7End, '7ª Aula (Diurno)', 'Formação / ATPC / Alinh. (Noturno)', {
      isDiurnoClassSlot: true,
      isNoturnoFormacaoSlot: true,
    }),
    makeSlot(8, s8Start, s8End, 'Formação / ATPC / Alinh. (Diurno)', '1ª Aula (Vesp./Noturno)', {
      isNoturnoClassSlot: true,
      isDiurnoFormacaoSlot: true,
      breakBefore:
        transitionMin > 0
          ? `${formatMinutesHHMM(s7End)} - ${formatMinutesHHMM(s8Start)} · Transição entre Turnos (${transitionMin} min)`
          : undefined,
    }),
    makeSlot(9, s9Start, s9End, 'Formação / ATPC (Diurno)', '2ª Aula (Vesp./Noturno)', {
      isNoturnoClassSlot: true,
      isDiurnoFormacaoSlot: true,
    }),
    makeSlot(10, s10Start, s10End, '—', '3ª Aula (Vesp./Noturno)', {
      isNoturnoClassSlot: true,
      breakBefore: `${formatMinutesHHMM(s9End)} - ${formatMinutesHHMM(s10Start)} · Intervalo Estudantes Noturno (${B} min)`,
    }),
    makeSlot(11, s11Start, s11End, '—', '4ª Aula (Vesp./Noturno)', { isNoturnoClassSlot: true }),
    makeSlot(12, s12Start, s12End, '—', '5ª Aula (Vesp./Noturno)', { isNoturnoClassSlot: true }),
    makeSlot(13, s13Start, s13End, '—', 'Jantar Estudantes / Tutoria / Int. Dir.', {
      isNoturnoMealSlot: true,
    }),
    makeSlot(14, s14Start, s14End, '—', '6ª Aula (Vesp./Noturno)', { isNoturnoClassSlot: true }),
    makeSlot(15, s15Start, s15End, '—', '7ª Aula (Vesp./Noturno)', { isNoturnoClassSlot: true }),
  ];
}

export const TIME_SLOTS: TimeSlotMeta[] = computeTimeSlots(DEFAULT_TIME_STRUCTURE);

export function getTimeSlots(rules?: InstitutionalRulesConfig): TimeSlotMeta[] {
  if (!rules?.timeStructure) return TIME_SLOTS;
  return computeTimeSlots(rules.timeStructure);
}

export const DIURNO_SLOTS = [0, 1, 2, 3, 4, 6, 7] as const;
export const NOTURNO_SLOTS = [8, 9, 10, 11, 12, 14, 15] as const;

// Adjacent pairs within a shift that do NOT cross a break or meal
export const DIURNO_ADJACENT_PAIRS: ReadonlyArray<[number, number]> = [
  [0, 1],
  [2, 3],
  [3, 4],
  [6, 7],
];

export const NOTURNO_ADJACENT_PAIRS: ReadonlyArray<[number, number]> = [
  [8, 9],
  [10, 11],
  [11, 12],
  [14, 15],
];

export const DEFAULT_ROOMS: RoomConfig[] = [
  { id: '9 EXA', name: '9 EXA', category: 'Exatas / Ciências' },
  { id: '10 EXA', name: '10 EXA', category: 'Exatas / Ciências' },
  { id: '11 EXA', name: '11 EXA', category: 'Exatas / Ciências' },
  { id: '12 EXA', name: '12 EXA', category: 'Exatas / Ciências' },
  { id: '15 EXA', name: '15 EXA', category: 'Exatas / Ciências' },
  { id: '6 LGG', name: '6 LGG', category: 'Linguagens / Arte' },
  { id: '7 LGG', name: '7 LGG', category: 'Linguagens / Arte' },
  { id: '8 LGG', name: '8 LGG', category: 'Linguagens / Arte' },
  { id: '3 HUM', name: '3 HUM', category: 'Humanas / PV' },
  { id: '4 HUM', name: '4 HUM', category: 'Humanas / PV' },
  { id: '5 HUMANAS', name: '5 HUMANAS', category: 'Humanas / PV' },
  { id: '16 HUM', name: '16 HUM', category: 'Humanas / PV' },
  { id: '1 INFO', name: '1 INFO', category: 'Informática / Redação / Inglês' },
  { id: '2 INFO', name: '2 INFO', category: 'Informática / Redação / Inglês' },
  { id: '14 ACESSA', name: '14 ACESSA', category: 'Informática / Redação / Inglês' },
  { id: '13 LAB', name: '13 LAB', category: 'Ed. Física / Práticas' },
];

export const EXATAS_ROOMS = ['9 EXA', '10 EXA', '11 EXA', '12 EXA', '15 EXA'];
export const LGG_ROOMS = ['6 LGG', '7 LGG', '8 LGG'];
export const HUM_ROOMS = ['3 HUM', '4 HUM', '5 HUMANAS', '16 HUM'];
export const INFO_ROOMS = ['1 INFO', '2 INFO', '14 ACESSA'];
export const PRAT_ROOMS = ['13 LAB'];
export const ALL_FLEX_ROOMS = [...HUM_ROOMS, ...LGG_ROOMS, ...EXATAS_ROOMS, ...INFO_ROOMS];

export const DEFAULT_HYBRID_SPECIAL_DISCIPLINES = [
  'TEC E INOVAÇÃO',
  'REDAÇÃO E LEITURA',
  'LÍNGUA INGLESA',
  'INGLÊS',
  'ED. FÍSICA',
  'AUTOMAÇÃO LOGÍSTICA',
];

export function inferDefaultRoomsForDiscipline(disciplineName: string): string[] {
  const d = disciplineName.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  if (d.includes('ED. FIS') || d.includes('ED FIS') || d.includes('EDUCACAO FISICA')) {
    return [...PRAT_ROOMS];
  }
  if (
    d.includes('TEC') ||
    d.includes('INOV') ||
    d.includes('REDACAO') ||
    d.includes('INGLES') ||
    d.includes('MATIFIC') ||
    d.includes('KHAN') ||
    d.includes('MIDIAS DIGITAIS') ||
    d.includes('AUTOMACAO')
  ) {
    return [...INFO_ROOMS];
  }
  if (
    d.includes('MATEMATICA') ||
    d.includes('FINANCEIRA') ||
    d.includes('CIENCIAS') ||
    d.includes('BIOLOGIA') ||
    d.includes('FISICA') ||
    d.includes('QUIMICA')
  ) {
    return [...EXATAS_ROOMS];
  }
  if (
    d.includes('PORTUGUESA') ||
    d.includes('LINGUA') ||
    d.includes('ARTE') ||
    d.includes('LID E ORATORIA') ||
    d.includes('ORATORIA')
  ) {
    return [...LGG_ROOMS];
  }
  if (
    d.includes('GEOGRAFIA') ||
    d.includes('HISTORIA') ||
    d.includes('FILOSOFIA') ||
    d.includes('SOCIOLOGIA') ||
    d.includes('ATUALIDADES') ||
    d.includes('PROJETO DE VIDA')
  ) {
    return [...HUM_ROOMS];
  }
  if (d.includes('ELETIVA')) {
    return [...ALL_FLEX_ROOMS];
  }
  if (
    d.includes('LOGISTICA') ||
    d.includes('ESTOQUE') ||
    d.includes('LOG REVERSA') ||
    d.includes('CARREIRA') ||
    d.includes('VIDA PROFISSIONAL') ||
    d.includes('TRANSPORTES') ||
    d.includes('COMPRAS') ||
    d.includes('COMERCIO') ||
    d.includes('MULTDISCIPLINAR') ||
    d.includes('MULTIDISCIPLINAR')
  ) {
    return [...HUM_ROOMS, ...INFO_ROOMS, ...EXATAS_ROOMS];
  }
  return [...ALL_FLEX_ROOMS];
}

export function isEletivaDiscipline(discipline: string): boolean {
  const norm = discipline
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return norm.includes('ELETIVA');
}

export function inferIsTechnicalDiscipline(discipline: string): boolean {
  const d = discipline
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  return (
    d.includes('LOGISTICA') ||
    d.includes('ESTOQUE') ||
    d.includes('LOG REVERSA') ||
    d.includes('CARREIRA') ||
    d.includes('VIDA PROFISSIONAL') ||
    d.includes('TRANSPORTES') ||
    d.includes('COMPRAS') ||
    d.includes('SUPRIM') ||
    d.includes('COMERCIO') ||
    d.includes('MULTDISCIPLINAR') ||
    d.includes('MULTIDISCIPLINAR') ||
    d.includes('AUTOMACAO') ||
    d.includes('ORATORIA')
  );
}

export function isTechnicalDiscipline(
  discipline: string,
  rules?: InstitutionalRulesConfig
): boolean {
  const key = discipline.toUpperCase().trim();
  const override = rules?.technicalDisciplineOverrides?.[key];
  if (override !== undefined) return override;
  return inferIsTechnicalDiscipline(discipline);
}

export function isDisciplineExemptFromTeacherClassDayLimit(
  discipline: string,
  rules: InstitutionalRulesConfig
): boolean {
  if (!rules.exemptTechnicalFromMax2TeacherPerClassDay) return false;
  return isTechnicalDiscipline(discipline, rules);
}

export function getFixedRoomForClass(classId: string): string {
  return `Sala ${classId}`;
}

export function disciplineUsesThematicRoom(
  discipline: string,
  rules: InstitutionalRulesConfig
): boolean {
  if (rules.roomMode === 'fixed' || rules.ignoreThematicRooms) return false;
  if (rules.roomMode === 'thematic') return true;
  // Hybrid mode: fixed rooms for all classes EXCEPT special disciplines
  const key = discipline.toUpperCase().trim();
  return (rules.hybridSpecialRoomDisciplines ?? []).some(
    (d) => d.toUpperCase().trim() === key
  );
}

export const DEFAULT_RULES_CONFIG: InstitutionalRulesConfig = {
  schoolProfile: DEFAULT_SCHOOL_PROFILE,
  timeStructure: DEFAULT_TIME_STRUCTURE,
  rooms: DEFAULT_ROOMS,
  roomMode: 'fixed',
  hybridSpecialRoomDisciplines: DEFAULT_HYBRID_SPECIAL_DISCIPLINES,
  disciplineRoomMap: {},
  ignoreThematicRooms: true,
  syncEletivasBySegment: true,
  enforceMax2TeacherPerClassDay: true,
  exemptTechnicalFromMax2TeacherPerClassDay: true,
  technicalDisciplineOverrides: {},
  specificRules: [],
  maxConsecutiveSameDiscipline: 2,
  avoidConsecutiveDaysFor2Lessons: true,
  partialGetsTutoria: false,
  partialGetsIntDirigido: false,
  partialGetsAtpc: true,
  paacBothAtpcaShifts: true,
  preferDoubles: true,
  enforce9hSpan: true,
  enforce1hMeal: true,
  atpcgDay: 0,
  atpcaDays: {
    Humanas: 1,
    Linguagens: 2,
    Exatas: 3,
  },
  alinhamentoDay: 4,
  extraBlocks: {
    clubesJuvenis: {
      enabled: false,
      day: 2,
      slots: [8, 9],
      label: 'CLUBES JUVENIS',
    },
    alinhamentoGestao: {
      enabled: false,
      day: 3,
      slots: [8],
      label: 'ALINH. GESTÃO',
    },
    atendimentoEstudo: {
      enabled: false,
      day: 4,
      slots: [9],
      label: 'ATEND. / ESTUDO',
    },
  },
};

export function inferDisciplineArea(discipline: string): ATPCArea | 'Técnica' {
  const d = discipline.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (
    d.includes('PORTUGUES') ||
    d.includes('INGLES') ||
    d.includes('REDACAO') ||
    d.includes('ARTE') ||
    d.includes('ED. FIS') ||
    d.includes('ED FIS') ||
    d.includes('ORATORIA')
  ) {
    return 'Linguagens';
  }
  if (
    d.includes('GEOGRAFIA') ||
    d.includes('HISTORIA') ||
    d.includes('FILOSOFIA') ||
    d.includes('SOCIOLOGIA') ||
    d.includes('ATUALIDADES') ||
    d.includes('PROJETO DE VIDA')
  ) {
    return 'Humanas';
  }
  if (
    d.includes('MATEMATICA') ||
    d.includes('FINANCEIRA') ||
    d.includes('CIENCIAS') ||
    d.includes('BIOLOGIA') ||
    d.includes('FISICA') ||
    d.includes('QUIMICA') ||
    d.includes('TEC')
  ) {
    return 'Exatas';
  }
  return 'Técnica';
}

export function getAreaVisualStyle(area: ATPCArea | 'Técnica' | 'Eletiva'): {
  bg: string;
  border: string;
  text: string;
  excelHex: string;
} {
  switch (area) {
    case 'Linguagens':
      return {
        bg: 'bg-sky-50',
        border: 'border-sky-200',
        text: 'text-sky-900',
        excelHex: 'FFE0F2FE',
      };
    case 'Humanas':
      return {
        bg: 'bg-rose-50',
        border: 'border-rose-200',
        text: 'text-rose-900',
        excelHex: 'FFFFE4E6',
      };
    case 'Exatas':
      return {
        bg: 'bg-amber-50',
        border: 'border-amber-200',
        text: 'text-amber-900',
        excelHex: 'FFFEF3C7',
      };
    case 'Técnica':
      return {
        bg: 'bg-violet-50',
        border: 'border-violet-200',
        text: 'text-violet-900',
        excelHex: 'FFEDE9FE',
      };
    default:
      return {
        bg: 'bg-emerald-50',
        border: 'border-emerald-200',
        text: 'text-emerald-900',
        excelHex: 'FFD1FAE5',
      };
  }
}
