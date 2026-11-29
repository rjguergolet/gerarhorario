import { DEFAULT_RULES_CONFIG } from '../constants/timetable';
import {
  InstitutionalRulesConfig,
  SavedScenario,
  ScheduleResult,
  TeacherProfile,
} from '../types/schedule';
import { ParsedMatrix } from './parser';

const AUTO_SAVE_KEY = 'pei_grade_2027_autosave_v1';
const SCENARIOS_KEY = 'pei_grade_2027_scenarios_v1';

export interface PersistedWorkspaceState {
  version: number;
  savedAt: string;
  rules: InstitutionalRulesConfig;
  matrix: ParsedMatrix | null;
  schedule: ScheduleResult | null;
}

export function migrateRulesConfig(raw?: Partial<InstitutionalRulesConfig>): InstitutionalRulesConfig {
  if (!raw) return DEFAULT_RULES_CONFIG;

  const roomMode =
    raw.roomMode ?? (raw.ignoreThematicRooms === false ? 'thematic' : DEFAULT_RULES_CONFIG.roomMode);

  return {
    ...DEFAULT_RULES_CONFIG,
    ...raw,
    schoolProfile: {
      ...DEFAULT_RULES_CONFIG.schoolProfile,
      ...(raw.schoolProfile ?? {}),
    },
    timeStructure: {
      ...DEFAULT_RULES_CONFIG.timeStructure,
      ...(raw.timeStructure ?? {}),
    },
    rooms: raw.rooms && raw.rooms.length > 0 ? raw.rooms : DEFAULT_RULES_CONFIG.rooms,
    roomMode,
    ignoreThematicRooms: roomMode === 'fixed',
    hybridSpecialRoomDisciplines:
      raw.hybridSpecialRoomDisciplines ?? DEFAULT_RULES_CONFIG.hybridSpecialRoomDisciplines,
    disciplineRoomMap: raw.disciplineRoomMap ?? {},
    technicalDisciplineOverrides: raw.technicalDisciplineOverrides ?? {},
    specificRules: raw.specificRules ?? [],
    maxConsecutiveSameDiscipline:
      raw.maxConsecutiveSameDiscipline ?? DEFAULT_RULES_CONFIG.maxConsecutiveSameDiscipline,
    avoidConsecutiveDaysFor2Lessons:
      raw.avoidConsecutiveDaysFor2Lessons ?? DEFAULT_RULES_CONFIG.avoidConsecutiveDaysFor2Lessons,
    paacBothAtpcaShifts:
      raw.paacBothAtpcaShifts ?? DEFAULT_RULES_CONFIG.paacBothAtpcaShifts,
    atpcaDays: {
      ...DEFAULT_RULES_CONFIG.atpcaDays,
      ...(raw.atpcaDays ?? {}),
    },
    extraBlocks: {
      clubesJuvenis: {
        ...DEFAULT_RULES_CONFIG.extraBlocks.clubesJuvenis,
        ...(raw.extraBlocks?.clubesJuvenis ?? {}),
      },
      alinhamentoGestao: {
        ...DEFAULT_RULES_CONFIG.extraBlocks.alinhamentoGestao,
        ...(raw.extraBlocks?.alinhamentoGestao ?? {}),
      },
      atendimentoEstudo: {
        ...DEFAULT_RULES_CONFIG.extraBlocks.atendimentoEstudo,
        ...(raw.extraBlocks?.atendimentoEstudo ?? {}),
      },
    },
  };
}

export function saveAutoState(state: Omit<PersistedWorkspaceState, 'version' | 'savedAt'>): void {
  try {
    const payload: PersistedWorkspaceState = {
      version: 1,
      savedAt: new Date().toISOString(),
      rules: state.rules,
      matrix: state.matrix,
      schedule: state.schedule,
    };
    localStorage.setItem(AUTO_SAVE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors silently
  }
}

export function loadAutoSavedState(): PersistedWorkspaceState | null {
  try {
    const raw = localStorage.getItem(AUTO_SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedWorkspaceState;
    return {
      ...parsed,
      rules: migrateRulesConfig(parsed.rules),
    };
  } catch {
    return null;
  }
}

export function clearAutoSavedState(): void {
  try {
    localStorage.removeItem(AUTO_SAVE_KEY);
  } catch {
    // Ignore
  }
}

export function loadScenarios(): SavedScenario[] {
  try {
    const raw = localStorage.getItem(SCENARIOS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as SavedScenario[];
    if (!Array.isArray(list)) return [];
    return list.map((s) => ({
      ...s,
      rules: migrateRulesConfig(s.rules),
    }));
  } catch {
    return [];
  }
}

export function createScenarioTeachersPatch(teachers: TeacherProfile[]): SavedScenario['teachersPatch'] {
  return teachers.map((t) => ({
    code: t.code,
    fullName: t.fullName,
    email: t.email,
    notes: t.notes,
    area: t.area,
    atpcShift: t.atpcShift,
    includeInAtpc: t.includeInAtpc,
    includeInTutoria: t.includeInTutoria,
    includeInIntDirigido: t.includeInIntDirigido,
    dailyWindows: t.dailyWindows,
    slotAvailability: t.slotAvailability,
  }));
}

export function applyTeachersPatch(
  teachers: TeacherProfile[],
  patch?: SavedScenario['teachersPatch']
): TeacherProfile[] {
  if (!patch || patch.length === 0) return teachers;
  const map = new Map(patch.map((p) => [p.code, p]));
  return teachers.map((t) => {
    const p = map.get(t.code);
    if (!p) return t;
    return {
      ...t,
      fullName: p.fullName,
      email: p.email,
      notes: p.notes,
      area: p.area,
      atpcShift: p.atpcShift,
      includeInAtpc: p.includeInAtpc,
      includeInTutoria: p.includeInTutoria,
      includeInIntDirigido: p.includeInIntDirigido,
      dailyWindows: p.dailyWindows,
      slotAvailability: p.slotAvailability,
    };
  });
}

export function saveScenario(scenario: SavedScenario): SavedScenario[] {
  const existing = loadScenarios();
  const idx = existing.findIndex((s) => s.id === scenario.id);
  const updated =
    idx >= 0
      ? existing.map((s, i) => (i === idx ? scenario : s))
      : [scenario, ...existing].slice(0, 20);
  try {
    localStorage.setItem(SCENARIOS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore
  }
  return updated;
}

export function deleteScenario(scenarioId: string): SavedScenario[] {
  const updated = loadScenarios().filter((s) => s.id !== scenarioId);
  try {
    localStorage.setItem(SCENARIOS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore
  }
  return updated;
}

export function exportFullBackupJson(
  rules: InstitutionalRulesConfig,
  matrix: ParsedMatrix | null,
  schedule: ScheduleResult | null,
  scenarios: SavedScenario[]
): void {
  const payload = {
    app: 'Grade Horária PEI 2027',
    version: 1,
    exportedAt: new Date().toISOString(),
    rules,
    matrix,
    schedule,
    scenarios,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = (rules.schoolProfile.scenarioName || 'cenario')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  a.href = url;
  a.download = `backup_pei_${rules.schoolProfile.academicYear || '2027'}_${slug}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function parseFullBackupJson(text: string): {
  rules: InstitutionalRulesConfig;
  matrix: ParsedMatrix | null;
  schedule: ScheduleResult | null;
  scenarios: SavedScenario[];
} {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || !parsed.rules) {
    throw new Error('Arquivo JSON inválido ou incompatível com o backup da Grade Horária.');
  }
  return {
    rules: migrateRulesConfig(parsed.rules),
    matrix: parsed.matrix ?? null,
    schedule: parsed.schedule ?? null,
    scenarios: Array.isArray(parsed.scenarios)
      ? parsed.scenarios.map((s: SavedScenario) => ({
          ...s,
          rules: migrateRulesConfig(s.rules),
        }))
      : [],
  };
}
