import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  Clock,
  DoorOpen,
  FileSpreadsheet,
  Plus,
  RotateCcw,
  Sliders,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  DAYS_OF_WEEK,
  DEFAULT_TIME_STRUCTURE,
  DIURNO_SLOTS,
  NOTURNO_SLOTS,
  formatMinutesHHMM,
  getTimeSlots,
  isTechnicalDiscipline,
} from '../constants/timetable';
import {
  ATPCArea,
  AttributionItem,
  DailyWorkWindow,
  InstitutionalRulesConfig,
  RoomCategory,
  RoomManagementMode,
  Shift,
  SlotAvailabilityState,
  SpecificScheduleRule,
  TeacherProfile,
  TimeSlotMeta,
} from '../types/schedule';
import { ParsedMatrix, parseTeacherNamesCsvText } from '../utils/parser';

interface ImportSetupViewProps {
  matrix: ParsedMatrix | null;
  rules: InstitutionalRulesConfig;
  isLoadingFile: boolean;
  fileError: string | null;
  onUploadFile: (file: File) => void;
  onLoadReference: () => void;
  onAssignTeacher: (attributionId: string, teacherCode: string | null) => void;
  onQuickAssignTechnicalDefaults: () => void;
  onUpdateTeacher: (teacherCode: string, patch: Partial<TeacherProfile>) => void;
  onUpdateRules: (updater: (prev: InstitutionalRulesConfig) => InstitutionalRulesConfig) => void;
  onGenerateClick: () => void;
}

type SetupSubTab = 'diagnostico' | 'docentes' | 'hibridos' | 'regras' | 'configuracoes';

interface WorkWindowPreset {
  id: string;
  label: string;
  startMin: number;
  endMin: number;
}

const WORK_WINDOW_PRESETS: WorkWindowPreset[] = [
  { id: '0700_1600', label: '07:00–16:00 (9h · Manhã/Tarde)', startMin: 420, endMin: 960 },
  { id: '0700_1400', label: '07:00–14:00 (7h · Diurno Estud.)', startMin: 420, endMin: 840 },
  { id: '0750_1600', label: '07:50–16:00 (8,2h)', startMin: 470, endMin: 960 },
  { id: '0900_1800', label: '09:00–18:00 (9h · Intermediário)', startMin: 540, endMin: 1080 },
  { id: '1040_1940', label: '10:40–19:40 (9h · Intermediário)', startMin: 640, endMin: 1180 },
  { id: '1130_2030', label: '11:30–20:30 (9h · Intermediário)', startMin: 690, endMin: 1230 },
  { id: '1220_2120', label: '12:20–21:20 (9h · Tarde/Noite)', startMin: 740, endMin: 1280 },
  { id: '1420_2120', label: '14:20–21:20 (7h · Noturno Estud.)', startMin: 860, endMin: 1280 },
];

const ROOM_CATEGORIES: RoomCategory[] = [
  'Exatas / Ciências',
  'Linguagens / Arte',
  'Humanas / PV',
  'Informática / Redação / Inglês',
  'Ed. Física / Práticas',
];

function formatMinutesLabel(min: number): string {
  return formatMinutesHHMM(min);
}

function parseHHMMToMinutes(val: string, fallback: number): number {
  const [hh, mm] = val.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return fallback;
  return Math.max(0, Math.min(23 * 60 + 59, hh * 60 + mm));
}

function getTeacherDayAtpcRequirement(
  teacher: TeacherProfile,
  day: number,
  rules: InstitutionalRulesConfig,
  timeSlots: TimeSlotMeta[]
): { label: string; startMin: number; endMin: number } | null {
  if (!teacher.includeInAtpc) return null;
  const labels: string[] = [];
  let reqStart = Infinity;
  let reqEnd = -Infinity;

  const fullStart =
    teacher.atpcShift === 'diurno'
      ? timeSlots[8]?.startMin ?? 860
      : timeSlots[6]?.startMin ?? 740;
  const fullEnd =
    teacher.atpcShift === 'diurno'
      ? timeSlots[9]?.endMin ?? 960
      : timeSlots[7]?.endMin ?? 840;
  const alinhStart =
    teacher.atpcShift === 'diurno'
      ? timeSlots[8]?.startMin ?? 860
      : timeSlots[7]?.startMin ?? 790;
  const alinhEnd =
    teacher.atpcShift === 'diurno'
      ? timeSlots[8]?.endMin ?? 910
      : timeSlots[7]?.endMin ?? 840;

  if (day === rules.atpcgDay) {
    labels.push('ATPCG');
    reqStart = Math.min(reqStart, fullStart);
    reqEnd = Math.max(reqEnd, fullEnd);
  }
  const isPaacAllAtpca = (rules.paacBothAtpcaShifts ?? true) && teacher.isPartial;
  if (isPaacAllAtpca) {
    const matchingAreas = (['Humanas', 'Linguagens', 'Exatas'] as ATPCArea[]).filter(
      (area) => rules.atpcaDays[area] === day
    );
    if (matchingAreas.length > 0) {
      const areaTags = matchingAreas.map((a) => a.slice(0, 3).toUpperCase()).join('/');
      labels.push(`ATPCA ${areaTags} (2 turnos)`);
      reqStart = Math.min(reqStart, timeSlots[6]?.startMin ?? 740);
      reqEnd = Math.max(reqEnd, timeSlots[9]?.endMin ?? 960);
    }
  } else if (day === rules.atpcaDays[teacher.area]) {
    labels.push('ATPCA');
    reqStart = Math.min(reqStart, fullStart);
    reqEnd = Math.max(reqEnd, fullEnd);
  }
  if (day === rules.alinhamentoDay) {
    labels.push('Alinh.');
    reqStart = Math.min(reqStart, alinhStart);
    reqEnd = Math.max(reqEnd, alinhEnd);
  }

  if (labels.length === 0) return null;
  return {
    label: `${labels.join(' + ')} (${formatMinutesLabel(reqStart)}–${formatMinutesLabel(reqEnd)})`,
    startMin: reqStart,
    endMin: reqEnd,
  };
}

function buildSuggestedHybridWindows(
  teacher: TeacherProfile,
  rules: InstitutionalRulesConfig,
  timeSlots: TimeSlotMeta[]
): Record<number, DailyWorkWindow> {
  const noturnoDaysNeeded = Math.max(1, Math.min(4, Math.ceil(teacher.noturnoLessons / 4)));
  const result: Record<number, DailyWorkWindow> = {};
  const dayIndices = [0, 1, 2, 3, 4];
  const noturnoDays = new Set<number>();

  const preferredNoturnoOrder = [1, 3, 2, 4, 0];
  for (const d of preferredNoturnoOrder) {
    if (noturnoDays.size >= noturnoDaysNeeded) break;
    noturnoDays.add(d);
  }

  const dStart = timeSlots[0]?.startMin ?? 420;
  const dEnd = timeSlots[9]?.endMin ?? 960;
  const nStart = timeSlots[6]?.startMin ?? 740;
  const nEnd = timeSlots[15]?.endMin ?? 1280;

  for (const d of dayIndices) {
    if (noturnoDays.has(d)) {
      result[d] = { enabled: true, startMin: nStart, endMin: nEnd };
    } else {
      result[d] = { enabled: true, startMin: dStart, endMin: dEnd };
    }
    const atpcReq = getTeacherDayAtpcRequirement(teacher, d, rules, timeSlots);
    if (atpcReq) {
      if (result[d].startMin > atpcReq.startMin) result[d].startMin = atpcReq.startMin;
      if (result[d].endMin < atpcReq.endMin) result[d].endMin = atpcReq.endMin;
    }
  }
  return result;
}

export const ImportSetupView: React.FC<ImportSetupViewProps> = ({
  matrix,
  rules,
  isLoadingFile,
  fileError,
  onUploadFile,
  onLoadReference,
  onAssignTeacher,
  onQuickAssignTechnicalDefaults,
  onUpdateTeacher,
  onUpdateRules,
  onGenerateClick,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [subTab, setSubTab] = useState<SetupSubTab>('diagnostico');
  const [isDragging, setIsDragging] = useState(false);
  const [extraScheduleTeachers, setExtraScheduleTeachers] = useState<string[]>([]);
  const [selectedExtraTeacher, setSelectedExtraTeacher] = useState<string>('');
  const [focusedTeacherCode, setFocusedTeacherCode] = useState<string | null>(null);
  const [showTechnicalList, setShowTechnicalList] = useState(false);

  // Specific rule builder state
  const [ruleDiscipline, setRuleDiscipline] = useState<string>('__TECHNICAL__');
  const [ruleClassId, setRuleClassId] = useState<string>('');
  const [ruleShift, setRuleShift] = useState<'' | Shift>('');
  const [ruleDays, setRuleDays] = useState<number[]>([1, 2, 4]); // Ter, Qua, Sex default example
  const [ruleSlotGroup, setRuleSlotGroup] = useState<'all' | 'early' | 'mid' | 'late'>('all');

  // Bulk teacher names import state
  const [showBulkNamesModal, setShowBulkNamesModal] = useState(false);
  const [bulkNamesText, setBulkNamesText] = useState('');
  const [bulkNamesStatus, setBulkNamesStatus] = useState<string | null>(null);

  // Room CRUD state
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomCategory, setNewRoomCategory] = useState<RoomCategory>('Exatas / Ciências');

  // Schedule UI modes (unified same-hours-every-day vs per-day, and full 16-slot availability matrix)
  const [perDayScheduleOpen, setPerDayScheduleOpen] = useState<Record<string, boolean>>({});
  const [fullGridSlotsOpen, setFullGridSlotsOpen] = useState<Record<string, boolean>>({});

  const timeSlots = useMemo(() => getTimeSlots(rules), [rules]);
  const startBoundaries = useMemo(
    () => timeSlots.map((s) => ({ min: s.startMin, label: s.shortTime })),
    [timeSlots]
  );
  const endBoundaries = useMemo(
    () => timeSlots.map((s) => ({ min: s.endMin, label: formatMinutesHHMM(s.endMin) })),
    [timeSlots]
  );

  const handleFiles = (files: FileList | null) => {
    if (files && files[0]) {
      onUploadFile(files[0]);
    }
  };

  const unassignedItems: AttributionItem[] =
    matrix?.attributions.filter((a) => a.originallyUnassigned || a.teacherCode === null) ?? [];

  const stillWithoutTeacherCount =
    matrix?.attributions
      .filter((a) => a.teacherCode === null)
      .reduce((acc, a) => acc + a.weeklyCount, 0) ?? 0;

  const existingTeacherCodes = matrix?.teachers.map((t) => t.code) ?? [];

  const hybridAndConfiguredTeachers = useMemo(() => {
    if (!matrix) return [];
    const extraSet = new Set(extraScheduleTeachers);
    return matrix.teachers.filter((t) => {
      if (t.isPartial) return true; // PAAC (cargo P) always accessible
      if (t.shiftMode === 'ambos') return true;
      if (extraSet.has(t.code)) return true;
      if (t.dailyWindows && Object.values(t.dailyWindows).some((w) => w?.enabled)) return true;
      if (t.slotAvailability && Object.keys(t.slotAvailability).length > 0) return true;
      if (t.disciplines.some((d) => isTechnicalDiscipline(d, rules))) return true;
      return false;
    });
  }, [matrix, extraScheduleTeachers, rules]);

  const addableTeachers = useMemo(() => {
    if (!matrix) return [];
    const shown = new Set(hybridAndConfiguredTeachers.map((t) => t.code));
    return matrix.teachers.filter((t) => !shown.has(t.code));
  }, [matrix, hybridAndConfiguredTeachers]);

  const applyUnifiedWindow = (
    teacher: TeacherProfile,
    nextWindow: { startMin: number; endMin: number } | null
  ) => {
    const prev = teacher.dailyWindows ?? {};
    const updated: Record<number, DailyWorkWindow> = {};
    let hasEntries = false;

    for (let d = 0; d < 5; d++) {
      const existing = prev[d];
      const isOff = Boolean(existing?.enabled && (existing.startMin < 0 || existing.endMin < 0));
      if (isOff) {
        updated[d] = { enabled: true, startMin: -1, endMin: -1 };
        hasEntries = true;
      } else if (nextWindow) {
        updated[d] = {
          enabled: true,
          startMin: nextWindow.startMin,
          endMin: nextWindow.endMin,
        };
        hasEntries = true;
      }
    }

    onUpdateTeacher(teacher.code, {
      dailyWindows: hasEntries ? updated : undefined,
    });
  };

  const updateTeacherDayWindow = (
    teacher: TeacherProfile,
    day: number,
    nextWindow: DailyWorkWindow | null
  ) => {
    const prev = teacher.dailyWindows ?? {};
    const updated: Record<number, DailyWorkWindow> = { ...prev };
    if (!nextWindow || !nextWindow.enabled) {
      delete updated[day];
    } else {
      updated[day] = nextWindow;
    }
    onUpdateTeacher(teacher.code, {
      dailyWindows: Object.keys(updated).length > 0 ? updated : undefined,
    });
  };

  const setTeacherAllowedDays = (teacher: TeacherProfile, allowedDays: number[]) => {
    const prev = teacher.dailyWindows ?? {};
    const updated: Record<number, DailyWorkWindow> = {};
    let hasCustom = false;

    for (let d = 0; d < 5; d++) {
      if (allowedDays.includes(d)) {
        const existing = prev[d];
        if (existing?.enabled && existing.startMin >= 0 && existing.endMin > existing.startMin) {
          updated[d] = existing;
          hasCustom = true;
        }
      } else {
        updated[d] = { enabled: true, startMin: -1, endMin: -1 };
        hasCustom = true;
      }
    }

    onUpdateTeacher(teacher.code, {
      dailyWindows: hasCustom ? updated : undefined,
    });
  };

  const handleAddSpecificRule = () => {
    if (ruleDays.length === 0) return;
    let allowedSlots: number[] | undefined;
    if (ruleSlotGroup === 'early') allowedSlots = [0, 1, 8, 9];
    else if (ruleSlotGroup === 'mid') allowedSlots = [2, 3, 4, 10, 11, 12];
    else if (ruleSlotGroup === 'late') allowedSlots = [6, 7, 14, 15];

    const newRule: SpecificScheduleRule = {
      id: `rule__${Date.now()}__${Math.random().toString(36).slice(2, 6)}`,
      discipline: ruleDiscipline,
      classId: ruleClassId || undefined,
      shift: ruleShift || undefined,
      allowedDays: [...ruleDays].sort((a, b) => a - b),
      allowedSlots,
    };
    onUpdateRules((prev) => ({
      ...prev,
      specificRules: [...prev.specificRules, newRule],
    }));
  };

  return (
    <div className="space-y-6">
      {/* Upload & Reference Banner */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="space-y-1.5 max-w-2xl">
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              Matriz de Atribuição {rules.schoolProfile?.academicYear || '2027'} e Regras Institucionais
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Importe a planilha <span className="font-mono text-slate-800">ATRIBUIÇÃO proposta.xlsx</span>{' '}
              (aba <span className="font-mono text-slate-800">NOVO</span>) para validar turmas,
              atribuir docentes pendentes, configurar a escola e definir horários antes de gerar a grade.
            </p>
            {matrix && (
              <div className="pt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-medium text-slate-700">{matrix.fileName}</span>
                <span aria-hidden="true">·</span>
                <span>Aba {matrix.sheetName}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{matrix.classes.length} turmas</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{matrix.totalLessons} aulas semanais</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoadingFile}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap"
            >
              <Upload className="w-4 h-4 text-slate-500" />
              Importar .xlsx / .csv
            </button>
            <button
              type="button"
              onClick={onLoadReference}
              disabled={isLoadingFile}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4 text-slate-500" />
              Carregar Matriz 2027
            </button>
          </div>
        </div>

        {/* Drag-and-Drop Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`mt-5 border border-dashed rounded-md px-4 py-3 text-xs flex items-center justify-between cursor-pointer transition-colors ${
            isDragging
              ? 'border-blue-500 bg-blue-50/60 text-blue-800'
              : 'border-slate-300 bg-slate-50/50 text-slate-600 hover:border-slate-400'
          }`}
        >
          <span className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-slate-500 shrink-0" />
            Arraste o arquivo Excel (.xlsx) aqui ou clique para selecionar outra planilha de atribuição.
          </span>
          <span className="font-mono text-[11px] text-slate-500 hidden sm:inline">
            Formato esperado: 22 turmas (B..W) · Linhas pares/ímpares
          </span>
        </div>

        {fileError && (
          <div className="mt-4 bg-red-50 border border-red-200 rounded-md px-3.5 py-2.5 text-xs text-red-800 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{fileError}</span>
          </div>
        )}
      </div>

      {matrix && (
        <>
          {/* 4-column Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Turmas Ativas</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {matrix.classes.length}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {matrix.classes.filter((c) => c.shift === 'diurno').length} Diurno ·{' '}
                {matrix.classes.filter((c) => c.shift === 'noturno').length} Vesp./Noturno
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Carga Semanal Total</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {matrix.totalLessons}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                35 aulas por turma (PEI 7 horas)
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Docentes Identificados</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {matrix.teachers.length}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {matrix.teachers.filter((t) => t.shiftMode === 'ambos').length} cruzam turnos ·{' '}
                {matrix.teachers.filter((t) => t.isPartial).length} PAAC (cargo P)
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Aulas Sem Docente</div>
              <div
                className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
                  stillWithoutTeacherCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {stillWithoutTeacherCount}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {stillWithoutTeacherCount > 0
                  ? `${matrix.attributions.filter((a) => a.teacherCode === null).length} componentes pendentes`
                  : 'Todas atribuídas a códigos docentes'}
              </div>
            </div>
          </div>

          {/* Sub-Navigation */}
          <div className="bg-white border border-slate-200 rounded-lg">
            <div className="border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setSubTab('diagnostico')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    subTab === 'diagnostico'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Aulas Sem Docente ({unassignedItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('docentes')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    subTab === 'docentes'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Docentes e Turnos ({matrix.teachers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('hibridos')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    subTab === 'hibridos'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Disponibilidade e Horários ({hybridAndConfiguredTeachers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('regras')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    subTab === 'regras'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Blocos Fixos e Restrições
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('configuracoes')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    subTab === 'configuracoes'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Configurações da Escola
                </button>
              </div>

              <button
                type="button"
                onClick={onGenerateClick}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Gerar Grade {rules.schoolProfile?.academicYear || '2027'}
              </button>
            </div>

            {/* Sub-tab 1: Unassigned Lessons */}
            {subTab === 'diagnostico' && (
              <div className="p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Disciplinas Técnicas / Itinerários Sem Código Docente na Planilha
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Associe um código (ex: <span className="font-mono">TEC 01</span>,{' '}
                      <span className="font-mono">TEC 02</span>) ou deixe em branco para que o
                      algoritmo aloque a turma e a sala sem choque docente.
                    </p>
                  </div>
                  {unassignedItems.length > 0 && (
                    <button
                      type="button"
                      onClick={onQuickAssignTechnicalDefaults}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Sugerir códigos TEC 01 / TEC 02
                    </button>
                  )}
                </div>

                {unassignedItems.length === 0 ? (
                  <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md p-4">
                    Todas as disciplinas importadas já possuem código de professor atribuído na matriz.
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <th className="py-2.5 px-3 font-semibold">Turma</th>
                          <th className="py-2.5 px-3 font-semibold">Turno</th>
                          <th className="py-2.5 px-3 font-semibold">Disciplina / Componente</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Aulas/Sem</th>
                          <th className="py-2.5 px-3 font-semibold">Código do Docente</th>
                          <th className="py-2.5 px-3 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {unassignedItems.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                              {item.classId}
                            </td>
                            <td className="py-2 px-3 text-slate-600">
                              {item.shift === 'diurno' ? 'Diurno' : 'Vesp./Noturno'}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-800">
                              {item.discipline}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                              {item.weeklyCount}
                            </td>
                            <td className="py-2 px-3">
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  list="teacher-codes-list"
                                  value={item.teacherCode ?? ''}
                                  placeholder="Ex: TEC 01 (ou vazio)"
                                  onChange={(e) =>
                                    onAssignTeacher(
                                      item.id,
                                      e.target.value.trim() ? e.target.value.toUpperCase() : null
                                    )
                                  }
                                  className="w-44 px-2.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                                />
                                {item.teacherCode && (
                                  <button
                                    type="button"
                                    onClick={() => onAssignTeacher(item.id, null)}
                                    className="text-[11px] text-slate-500 hover:text-slate-800 underline"
                                  >
                                    Limpar
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="py-2 px-3">
                              {item.teacherCode ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                  <Check className="w-3.5 h-3.5" /> Atribuído ({item.teacherCode})
                                </span>
                              ) : (
                                <span className="text-amber-700">Alocável sem docente</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <datalist id="teacher-codes-list">
                      {existingTeacherCodes.map((tc) => (
                        <option key={tc} value={tc} />
                      ))}
                      <option value="TEC 01" />
                      <option value="TEC 02" />
                      <option value="TEC 03" />
                    </datalist>
                  </div>
                )}

                {matrix.warnings.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-xs text-amber-900">
                    <div className="font-semibold mb-1">Observações da Planilha:</div>
                    {matrix.warnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Sub-tab 2: Teachers & Shifts */}
            {subTab === 'docentes' && (
              <div className="p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <Users className="w-4 h-4 text-slate-500" />
                      Corpo Docente, Nomes Reais e Turno de Formação
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Associe o nome real e contato de cada código docente para exibição nas grades,
                      impressões A4 e exportação Excel.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowBulkNamesModal((v) => !v);
                      setBulkNamesStatus(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Importar Nomes em Lote (CSV)
                  </button>
                </div>

                {showBulkNamesModal && (
                  <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Colar lista Código → Nome do Professor (CSV, Ponto e vírgula ou Tabulação do Excel)
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          Formato por linha: <span className="font-mono">CÓDIGO;Nome Completo;e-mail;observação</span> (ex.: <span className="font-mono">LETRAS 04;Ana Paula Silva;ana@escola.sp.gov.br;Readaptada</span>)
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowBulkNamesModal(false)}
                        className="text-xs text-slate-500 hover:text-slate-800 underline"
                      >
                        Fechar
                      </button>
                    </div>
                    <textarea
                      rows={5}
                      value={bulkNamesText}
                      onChange={(e) => setBulkNamesText(e.target.value)}
                      placeholder={'LETRAS 04;Ana Paula Silva;ana@educacao.sp.gov.br\nMAT 02;Carlos Eduardo Mendes\nHUM 01 P;Mariana Costa;mariana@educacao.sp.gov.br;Acúmulo manhã'}
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs text-emerald-700 font-medium">
                        {bulkNamesStatus ?? ''}
                      </div>
                      <button
                        type="button"
                        disabled={!bulkNamesText.trim()}
                        onClick={() => {
                          const rows = parseTeacherNamesCsvText(bulkNamesText);
                          const teacherCodes = new Set(matrix.teachers.map((t) => t.code.toUpperCase()));
                          let matched = 0;
                          for (const row of rows) {
                            const target = matrix.teachers.find(
                              (t) => t.code.toUpperCase() === row.code
                            );
                            if (target && teacherCodes.has(row.code)) {
                              onUpdateTeacher(target.code, {
                                fullName: row.fullName,
                                email: row.email ?? target.email,
                                notes: row.notes ?? target.notes,
                              });
                              matched++;
                            }
                          }
                          setBulkNamesStatus(
                            `${matched} docente(s) atualizado(s) de ${rows.length} linha(s) lida(s).`
                          );
                        }}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded transition-colors"
                      >
                        Aplicar Nomes
                      </button>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2.5 px-3 font-semibold">Código</th>
                        <th className="py-2.5 px-3 font-semibold">Nome Real do Docente</th>
                        <th className="py-2.5 px-3 font-semibold">E-mail / Obs.</th>
                        <th className="py-2.5 px-3 font-semibold">Perfil</th>
                        <th className="py-2.5 px-3 font-semibold">Área ATPCA</th>
                        <th className="py-2.5 px-3 font-semibold text-right">D / N / Total</th>
                        <th className="py-2.5 px-3 font-semibold">Turno ATPC</th>
                        <th className="py-2.5 px-3 font-semibold text-center">ATPC</th>
                        <th className="py-2.5 px-3 font-semibold text-center">Tut.</th>
                        <th className="py-2.5 px-3 font-semibold text-center">Int.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {matrix.teachers.map((t) => (
                        <tr key={t.code} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {t.code}
                          </td>
                          <td className="py-1.5 px-3">
                            <input
                              type="text"
                              value={t.fullName ?? ''}
                              placeholder="Nome completo..."
                              onChange={(e) =>
                                onUpdateTeacher(t.code, {
                                  fullName: e.target.value || undefined,
                                })
                              }
                              className="w-44 px-2 py-1 text-xs border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                            />
                          </td>
                          <td className="py-1.5 px-3">
                            <input
                              type="text"
                              value={t.notes ?? t.email ?? ''}
                              placeholder="E-mail ou observação"
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val.includes('@')) {
                                  onUpdateTeacher(t.code, { email: val, notes: undefined });
                                } else {
                                  onUpdateTeacher(t.code, { notes: val || undefined });
                                }
                              }}
                              className="w-36 px-2 py-1 text-xs border border-slate-300 rounded bg-white text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-500"
                            />
                          </td>
                          <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                            <div className="flex flex-col gap-0.5">
                              <span>
                                {t.shiftMode === 'ambos'
                                  ? 'Cruza turnos'
                                  : t.shiftMode === 'diurno'
                                  ? 'Diurno'
                                  : 'Vesp./Noturno'}
                                {t.isPartial ? ' · PAAC (P)' : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setExtraScheduleTeachers((prev) =>
                                    prev.includes(t.code) ? prev : [...prev, t.code]
                                  );
                                  setFocusedTeacherCode(t.code);
                                  setSubTab('hibridos');
                                }}
                                className="text-[11px] font-medium text-blue-700 hover:text-blue-900 underline text-left whitespace-nowrap"
                              >
                                Grade disponibilidade
                              </button>
                            </div>
                          </td>
                          <td className="py-2 px-3">
                            <select
                              value={t.area}
                              onChange={(e) =>
                                onUpdateTeacher(t.code, { area: e.target.value as ATPCArea })
                              }
                              className="px-2 py-1 text-xs border border-slate-300 rounded bg-white text-slate-800"
                            >
                              <option value="Humanas">Humanas</option>
                              <option value="Linguagens">Linguagens</option>
                              <option value="Exatas">Exatas</option>
                            </select>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className="text-slate-500">{t.diurnoLessons}</span>
                            <span className="text-slate-300 mx-1">/</span>
                            <span className="text-slate-500">{t.noturnoLessons}</span>
                            <span className="text-slate-300 mx-1">/</span>
                            <span className="font-semibold text-slate-900">{t.totalLessons}</span>
                          </td>
                          <td className="py-2 px-3">
                            <select
                              value={t.atpcShift}
                              onChange={(e) =>
                                onUpdateTeacher(t.code, { atpcShift: e.target.value as Shift })
                              }
                              className="px-2 py-1 text-xs border border-slate-300 rounded bg-white text-slate-800"
                            >
                              <option value="diurno">
                                {formatMinutesHHMM(timeSlots[8]?.startMin ?? 860)}–
                                {formatMinutesHHMM(timeSlots[9]?.endMin ?? 960)} (Diurno)
                              </option>
                              <option value="noturno">
                                {formatMinutesHHMM(timeSlots[6]?.startMin ?? 740)}–
                                {formatMinutesHHMM(timeSlots[7]?.endMin ?? 840)} (Noturno)
                              </option>
                            </select>
                          </td>
                          <td className="py-2 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={t.includeInAtpc}
                              onChange={(e) =>
                                onUpdateTeacher(t.code, { includeInAtpc: e.target.checked })
                              }
                              className="rounded border-slate-300 text-blue-600"
                            />
                          </td>
                          <td className="py-2 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={t.includeInTutoria}
                              onChange={(e) =>
                                onUpdateTeacher(t.code, { includeInTutoria: e.target.checked })
                              }
                              className="rounded border-slate-300 text-blue-600"
                            />
                          </td>
                          <td className="py-2 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={t.includeInIntDirigido}
                              onChange={(e) =>
                                onUpdateTeacher(t.code, { includeInIntDirigido: e.target.checked })
                              }
                              className="rounded border-slate-300 text-blue-600"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Sub-tab 2B: Hybrid Teachers Work Hours */}
            {subTab === 'hibridos' && (
              <div className="p-5 space-y-5">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <Clock className="w-4 h-4 text-slate-500" />
                      Disponibilidade e Horários de Trabalho (PAACs, Híbridos e Técnicos)
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5 max-w-3xl">
                      Defina um horário único para toda a semana (Seg–Sex) ou personalize por dia quando necessário.
                      Docentes com cargo <span className="font-mono font-semibold">P</span> (PAAC) exibem todos os horários do dia e participam de todos os ATPCA (todas as áreas, turnos Noturno e Diurno).
                    </p>
                  </div>

                  {addableTeachers.length > 0 && (
                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={selectedExtraTeacher}
                        onChange={(e) => setSelectedExtraTeacher(e.target.value)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-800"
                      >
                        <option value="">Adicionar outro docente...</option>
                        {addableTeachers.map((t) => (
                          <option key={t.code} value={t.code}>
                            {t.code} ({t.shiftMode === 'diurno' ? 'Diurno' : 'Noturno'}
                            {t.isPartial ? ' · PAAC' : ''})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedExtraTeacher}
                        onClick={() => {
                          if (!selectedExtraTeacher) return;
                          setExtraScheduleTeachers((prev) =>
                            prev.includes(selectedExtraTeacher) ? prev : [...prev, selectedExtraTeacher]
                          );
                          setFocusedTeacherCode(selectedExtraTeacher);
                          setSelectedExtraTeacher('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 border border-slate-300 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Adicionar
                      </button>
                    </div>
                  )}
                </div>

                {hybridAndConfiguredTeachers.length === 0 ? (
                  <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md p-4">
                    Nenhum docente cruza turnos nesta matriz. Utilize o seletor acima caso queira
                    restringir os horários de algum docente específico.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {hybridAndConfiguredTeachers.map((teacher) => {
                      const customDaysCount = [0, 1, 2, 3, 4].filter(
                        (d) => teacher.dailyWindows?.[d]?.enabled
                      ).length;

                      // Calculate capacity across 5 days
                      let diurnoCapacity = 0;
                      let noturnoCapacity = 0;
                      let hasInvalidRange = false;

                      for (let d = 0; d < 5; d++) {
                        const win = teacher.dailyWindows?.[d];
                        const isFreeDay = win?.enabled && (win.startMin < 0 || win.endMin < 0);
                        if (isFreeDay) continue;
                        if (win?.enabled && win.startMin >= win.endMin) {
                          hasInvalidRange = true;
                          continue;
                        }
                        for (const sIdx of DIURNO_SLOTS) {
                          if (teacher.shiftMode === 'noturno') continue;
                          const sMeta = timeSlots[sIdx];
                          if (!sMeta) continue;
                          if (teacher.slotAvailability?.[`${d}_${sIdx}`] === 'blocked') continue;
                          if (!win?.enabled || (sMeta.startMin >= win.startMin && sMeta.endMin <= win.endMin)) {
                            diurnoCapacity++;
                          }
                        }
                        for (const sIdx of NOTURNO_SLOTS) {
                          if (teacher.shiftMode === 'diurno') continue;
                          const sMeta = timeSlots[sIdx];
                          if (!sMeta) continue;
                          if (teacher.slotAvailability?.[`${d}_${sIdx}`] === 'blocked') continue;
                          if (!win?.enabled || (sMeta.startMin >= win.startMin && sMeta.endMin <= win.endMin)) {
                            noturnoCapacity++;
                          }
                        }
                      }

                      const capacityShortfall =
                        (teacher.diurnoLessons > 0 && diurnoCapacity < teacher.diurnoLessons) ||
                        (teacher.noturnoLessons > 0 && noturnoCapacity < teacher.noturnoLessons);

                      return (
                        <div
                          key={teacher.code}
                          className={`border rounded-lg overflow-hidden bg-white ${
                            focusedTeacherCode === teacher.code
                              ? 'border-blue-500 ring-1 ring-blue-500'
                              : 'border-slate-200'
                          }`}
                        >
                          {/* Teacher Card Header */}
                          <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span className="font-mono text-sm font-bold text-slate-900">
                                {teacher.code}
                              </span>
                              {teacher.fullName && (
                                <span className="text-xs font-medium text-slate-800">
                                  {teacher.fullName}
                                </span>
                              )}
                              <span className="text-xs text-slate-600">
                                {teacher.area} ·{' '}
                                {teacher.shiftMode === 'ambos'
                                  ? 'Híbrido (Diurno + Noturno)'
                                  : teacher.shiftMode === 'diurno'
                                  ? 'Diurno'
                                  : 'Noturno'}
                                {teacher.isPartial ? ' · PAAC (P)' : ''}
                              </span>
                              <span className="text-xs font-mono tabular-nums text-slate-700 bg-white border border-slate-200 rounded px-2 py-0.5">
                                {teacher.diurnoLessons}D + {teacher.noturnoLessons}N = {teacher.totalLessons} aulas
                              </span>
                              {teacher.includeInAtpc && (
                                <span className="text-xs text-slate-600">
                                  ATPC:{' '}
                                  {teacher.atpcShift === 'diurno'
                                    ? `${formatMinutesHHMM(timeSlots[8]?.startMin ?? 860)}–${formatMinutesHHMM(
                                        timeSlots[9]?.endMin ?? 960
                                      )}`
                                    : `${formatMinutesHHMM(timeSlots[6]?.startMin ?? 740)}–${formatMinutesHHMM(
                                        timeSlots[7]?.endMin ?? 840
                                      )}`}
                                  {(rules.paacBothAtpcaShifts ?? true) && teacher.isPartial
                                    ? ` · Todos os ATPCA (${formatMinutesHHMM(
                                        timeSlots[6]?.startMin ?? 740
                                      )}–${formatMinutesHHMM(timeSlots[9]?.endMin ?? 960)})`
                                    : ''}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-3">
                              <div className="flex items-center gap-3 text-xs text-slate-700">
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={teacher.includeInAtpc}
                                    onChange={(e) =>
                                      onUpdateTeacher(teacher.code, {
                                        includeInAtpc: e.target.checked,
                                      })
                                    }
                                    className="rounded border-slate-300 text-blue-600"
                                  />
                                  <span>ATPC</span>
                                </label>
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={teacher.includeInTutoria}
                                    onChange={(e) =>
                                      onUpdateTeacher(teacher.code, {
                                        includeInTutoria: e.target.checked,
                                      })
                                    }
                                    className="rounded border-slate-300 text-blue-600"
                                  />
                                  <span>Tutoria</span>
                                </label>
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={teacher.includeInIntDirigido}
                                    onChange={(e) =>
                                      onUpdateTeacher(teacher.code, {
                                        includeInIntDirigido: e.target.checked,
                                      })
                                    }
                                    className="rounded border-slate-300 text-blue-600"
                                  />
                                  <span>Int. Dir.</span>
                                </label>
                              </div>

                              {teacher.shiftMode === 'ambos' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateTeacher(teacher.code, {
                                      dailyWindows: buildSuggestedHybridWindows(
                                        teacher,
                                        rules,
                                        timeSlots
                                      ),
                                    })
                                  }
                                  className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors whitespace-nowrap"
                                >
                                  Sugerir jornada equilibrada
                                </button>
                              )}
                              {customDaysCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateTeacher(teacher.code, { dailyWindows: undefined })
                                  }
                                  className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 rounded transition-colors whitespace-nowrap"
                                >
                                  Resetar para automático
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Unified Schedule Bar (Default: same work hours Seg-Sex) */}
                          {(() => {
                            const activeDayIndices = [0, 1, 2, 3, 4].filter((d) => {
                              const w = teacher.dailyWindows?.[d];
                              return !(w?.enabled && (w.startMin < 0 || w.endMin < 0));
                            });
                            const activeWindows = activeDayIndices.map((d) => teacher.dailyWindows?.[d]);
                            const allActiveAuto = activeWindows.every((w) => !w?.enabled);
                            const firstWin = activeWindows.find(
                              (w) => w?.enabled && w.startMin >= 0 && w.endMin > 0
                            );
                            const hasMixedDayWindows =
                              !allActiveAuto &&
                              activeWindows.some(
                                (w) =>
                                  !w?.enabled ||
                                  !firstWin ||
                                  w.startMin !== firstWin.startMin ||
                                  w.endMin !== firstWin.endMin
                              );
                            const showPerDay = perDayScheduleOpen[teacher.code] ?? hasMixedDayWindows;

                            const unifiedPresetId = allActiveAuto
                              ? 'auto'
                              : hasMixedDayWindows
                              ? 'mixed'
                              : firstWin
                              ? WORK_WINDOW_PRESETS.find(
                                  (p) => p.startMin === firstWin.startMin && p.endMin === firstWin.endMin
                                )?.id ?? 'custom'
                              : 'auto';

                            const maxSpanMin = rules.timeStructure?.maxDailySpanMin ?? 540;
                            const unifiedDurationMin =
                              !allActiveAuto && !hasMixedDayWindows && firstWin
                                ? firstWin.endMin - firstWin.startMin
                                : 0;
                            const unifiedDurationHours = Math.round((unifiedDurationMin / 60) * 10) / 10;
                            const unifiedInvalid =
                              !allActiveAuto &&
                              !hasMixedDayWindows &&
                              Boolean(firstWin && firstWin.startMin >= firstWin.endMin);
                            const unifiedExceedsSpan =
                              rules.enforce9hSpan &&
                              !allActiveAuto &&
                              !hasMixedDayWindows &&
                              unifiedDurationMin > maxSpanMin;

                            // Check if unified schedule misses ATPC/ATPCA on any active day
                            let atpcCoverageReq: { startMin: number; endMin: number; label: string } | null = null;
                            if (!allActiveAuto && !hasMixedDayWindows && firstWin) {
                              for (const dIdx of activeDayIndices) {
                                const req = getTeacherDayAtpcRequirement(teacher, dIdx, rules, timeSlots);
                                if (
                                  req &&
                                  (firstWin.startMin > req.startMin || firstWin.endMin < req.endMin)
                                ) {
                                  atpcCoverageReq = {
                                    startMin: atpcCoverageReq
                                      ? Math.min(atpcCoverageReq.startMin, req.startMin)
                                      : req.startMin,
                                    endMin: atpcCoverageReq
                                      ? Math.max(atpcCoverageReq.endMin, req.endMin)
                                      : req.endMin,
                                    label: `${DAYS_OF_WEEK[dIdx].slice(0, 3)}: ${req.label}`,
                                  };
                                }
                              }
                            }

                            const showAllDaySlots =
                              fullGridSlotsOpen[teacher.code] ??
                              (teacher.isPartial || teacher.shiftMode === 'ambos');

                            const matrixSlotIndices = showAllDaySlots
                              ? timeSlots.map((s) => s.slotIndex)
                              : teacher.shiftMode === 'diurno'
                              ? [...DIURNO_SLOTS]
                              : teacher.shiftMode === 'noturno'
                              ? [...NOTURNO_SLOTS]
                              : [...DIURNO_SLOTS, ...NOTURNO_SLOTS];

                            return (
                              <>
                                {/* Unified Daily Schedule Bar */}
                                <div className="px-4 py-3 bg-white border-b border-slate-200 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex flex-wrap items-center gap-3">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[11px] font-semibold text-slate-600">
                                          Horário padrão (Seg–Sex):
                                        </span>
                                        <select
                                          value={unifiedPresetId}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            if (val === 'auto') {
                                              applyUnifiedWindow(teacher, null);
                                            } else if (val === 'custom') {
                                              applyUnifiedWindow(teacher, {
                                                startMin: timeSlots[0]?.startMin ?? 420,
                                                endMin: timeSlots[9]?.endMin ?? 960,
                                              });
                                            } else {
                                              const preset = WORK_WINDOW_PRESETS.find((p) => p.id === val);
                                              if (preset) {
                                                applyUnifiedWindow(teacher, {
                                                  startMin: preset.startMin,
                                                  endMin: preset.endMin,
                                                });
                                              }
                                            }
                                          }}
                                          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-900"
                                        >
                                          <option value="auto">Automático (até {Math.round((maxSpanMin / 60) * 10) / 10}h)</option>
                                          {WORK_WINDOW_PRESETS.map((p) => (
                                            <option key={p.id} value={p.id}>
                                              {p.label}
                                            </option>
                                          ))}
                                          <option value="custom">Personalizado (Entrada/Saída)</option>
                                          {hasMixedDayWindows && (
                                            <option value="mixed">Vários horários por dia</option>
                                          )}
                                        </select>
                                      </div>

                                      {!allActiveAuto && !hasMixedDayWindows && firstWin && (
                                        <div className="flex items-center gap-2">
                                          <div className="flex items-center gap-1">
                                            <span className="text-[11px] text-slate-500">Entrada</span>
                                            <select
                                              value={firstWin.startMin}
                                              onChange={(e) =>
                                                applyUnifiedWindow(teacher, {
                                                  startMin: Number(e.target.value),
                                                  endMin: firstWin.endMin,
                                                })
                                              }
                                              className="px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                                            >
                                              {startBoundaries.map((b) => (
                                                <option key={b.min} value={b.min}>
                                                  {b.label}
                                                </option>
                                              ))}
                                            </select>
                                          </div>

                                          <div className="flex items-center gap-1">
                                            <span className="text-[11px] text-slate-500">Saída</span>
                                            <select
                                              value={firstWin.endMin}
                                              onChange={(e) =>
                                                applyUnifiedWindow(teacher, {
                                                  startMin: firstWin.startMin,
                                                  endMin: Number(e.target.value),
                                                })
                                              }
                                              className="px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                                            >
                                              {endBoundaries.map((b) => (
                                                <option key={b.min} value={b.min}>
                                                  {b.label}
                                                </option>
                                              ))}
                                            </select>
                                          </div>

                                          <span
                                            className={`font-mono text-xs tabular-nums px-2 py-0.5 rounded border ${
                                              unifiedInvalid || unifiedExceedsSpan
                                                ? 'bg-red-50 border-red-200 text-red-700 font-semibold'
                                                : 'bg-slate-50 border-slate-200 text-slate-700'
                                            }`}
                                          >
                                            {unifiedDurationHours}h/dia
                                          </span>
                                        </div>
                                      )}
                                    </div>

                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPerDayScheduleOpen((prev) => ({
                                          ...prev,
                                          [teacher.code]: !showPerDay,
                                        }))
                                      }
                                      className="text-[11px] font-medium text-blue-700 hover:text-blue-900 underline whitespace-nowrap"
                                    >
                                      {showPerDay
                                        ? 'Ocultar ajuste por dia da semana'
                                        : 'Personalizar por dia da semana'}
                                    </button>
                                  </div>

                                  {/* Quick Weekday Selector Bar */}
                                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-[11px] font-semibold text-slate-600">
                                        Dias ativos:
                                      </span>
                                      <div className="flex items-center gap-1">
                                        {DAYS_OF_WEEK.map((dName, dIdx) => {
                                          const w = teacher.dailyWindows?.[dIdx];
                                          const isOff = Boolean(
                                            w?.enabled && (w.startMin < 0 || w.endMin < 0)
                                          );
                                          return (
                                            <button
                                              key={dName}
                                              type="button"
                                              onClick={() => {
                                                const nextDays = isOff
                                                  ? [...activeDayIndices, dIdx].sort((a, b) => a - b)
                                                  : activeDayIndices.filter((idx) => idx !== dIdx);
                                                setTeacherAllowedDays(teacher, nextDays);
                                              }}
                                              className={`px-2 py-1 text-[11px] font-semibold rounded border transition-colors ${
                                                !isOff
                                                  ? 'bg-slate-900 text-white border-slate-900'
                                                  : 'bg-slate-50 text-slate-400 border-slate-200 line-through'
                                              }`}
                                            >
                                              {dName.slice(0, 3)}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                      <span className="text-slate-400">Atalhos:</span>
                                      <button
                                        type="button"
                                        onClick={() => setTeacherAllowedDays(teacher, [0, 1, 2, 3, 4])}
                                        className="px-2 py-0.5 text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded"
                                      >
                                        Seg–Sex
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setTeacherAllowedDays(teacher, [1, 2, 4])}
                                        className="px-2 py-0.5 text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded"
                                      >
                                        Ter / Qua / Sex
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setTeacherAllowedDays(teacher, [0, 2, 4])}
                                        className="px-2 py-0.5 text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded"
                                      >
                                        Seg / Qua / Sex
                                      </button>
                                    </div>
                                  </div>

                                  {atpcCoverageReq && firstWin && (
                                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
                                      <span>
                                        O horário padrão selecionado não cobre toda a formação fixa ({atpcCoverageReq.label}).
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          applyUnifiedWindow(teacher, {
                                            startMin: Math.min(firstWin.startMin, atpcCoverageReq!.startMin),
                                            endMin: Math.max(firstWin.endMin, atpcCoverageReq!.endMin),
                                          })
                                        }
                                        className="font-semibold text-amber-900 underline"
                                      >
                                        Ajustar para cobrir ATPC/ATPCA
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {/* Optional 5-day Per-Day Breakdown (collapsed unless mixed or requested) */}
                                {showPerDay && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 border-b border-slate-200">
                                    {DAYS_OF_WEEK.map((dayName, dayIdx) => {
                                      const win = teacher.dailyWindows?.[dayIdx];
                                      const isEnabled = Boolean(win?.enabled);
                                      const isFolga =
                                        isEnabled && (win!.startMin < 0 || win!.endMin < 0);
                                      const matchingPreset = isEnabled
                                        ? isFolga
                                          ? 'folga'
                                          : WORK_WINDOW_PRESETS.find(
                                              (p) =>
                                                p.startMin === win!.startMin &&
                                                p.endMin === win!.endMin
                                            )?.id ?? 'custom'
                                        : 'auto';

                                      const durationMin =
                                        isEnabled && !isFolga ? win!.endMin - win!.startMin : 0;
                                      const durationHours =
                                        Math.round((durationMin / 60) * 10) / 10;
                                      const exceeds9h =
                                        rules.enforce9hSpan &&
                                        isEnabled &&
                                        !isFolga &&
                                        durationMin > maxSpanMin;
                                      const invalidOrder =
                                        isEnabled && !isFolga && win!.startMin >= win!.endMin;

                                      const atpcReq = getTeacherDayAtpcRequirement(
                                        teacher,
                                        dayIdx,
                                        rules,
                                        timeSlots
                                      );
                                      const missesAtpc = Boolean(
                                        atpcReq &&
                                          isEnabled &&
                                          (isFolga ||
                                            win!.startMin > atpcReq.startMin ||
                                            win!.endMin < atpcReq.endMin)
                                      );

                                      return (
                                        <div key={dayName} className="p-3 space-y-2.5">
                                          <div className="flex items-center justify-between gap-2">
                                            <span className="text-xs font-semibold text-slate-800">
                                              {dayName}
                                            </span>
                                            {isEnabled && !isFolga && (
                                              <span
                                                className={`font-mono text-[11px] tabular-nums ${
                                                  invalidOrder || exceeds9h
                                                    ? 'text-red-700 font-semibold'
                                                    : 'text-slate-500'
                                                }`}
                                              >
                                                {durationHours}h
                                              </span>
                                            )}
                                            {isFolga && (
                                              <span className="text-[11px] font-medium text-amber-700">
                                                Folga
                                              </span>
                                            )}
                                            {!isEnabled && (
                                              <span className="text-[11px] text-slate-400">
                                                Automático
                                              </span>
                                            )}
                                          </div>

                                          {atpcReq && (
                                            <div className="text-[11px] text-indigo-700 bg-indigo-50 border border-indigo-100 rounded px-2 py-0.5 font-mono tabular-nums">
                                              {atpcReq.label}
                                            </div>
                                          )}

                                          <select
                                            value={matchingPreset}
                                            onChange={(e) => {
                                              const val = e.target.value;
                                              if (val === 'auto') {
                                                updateTeacherDayWindow(teacher, dayIdx, null);
                                              } else if (val === 'folga') {
                                                updateTeacherDayWindow(teacher, dayIdx, {
                                                  enabled: true,
                                                  startMin: -1,
                                                  endMin: -1,
                                                });
                                              } else if (val === 'custom') {
                                                updateTeacherDayWindow(teacher, dayIdx, {
                                                  enabled: true,
                                                  startMin: 420,
                                                  endMin: 960,
                                                });
                                              } else {
                                                const preset = WORK_WINDOW_PRESETS.find(
                                                  (p) => p.id === val
                                                );
                                                if (preset) {
                                                  updateTeacherDayWindow(teacher, dayIdx, {
                                                    enabled: true,
                                                    startMin: preset.startMin,
                                                    endMin: preset.endMin,
                                                  });
                                                }
                                              }
                                            }}
                                            className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-800"
                                          >
                                            <option value="auto">Automático (até 9h)</option>
                                            {WORK_WINDOW_PRESETS.map((p) => (
                                              <option key={p.id} value={p.id}>
                                                {p.label}
                                              </option>
                                            ))}
                                            <option value="folga">Folga / Indisponível</option>
                                            {matchingPreset === 'custom' && (
                                              <option value="custom">Personalizado</option>
                                            )}
                                          </select>

                                          {isEnabled && !isFolga && (
                                            <div className="grid grid-cols-2 gap-1.5">
                                              <div>
                                                <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                                                  Entrada
                                                </label>
                                                <select
                                                  value={win!.startMin}
                                                  onChange={(e) =>
                                                    updateTeacherDayWindow(teacher, dayIdx, {
                                                      enabled: true,
                                                      startMin: Number(e.target.value),
                                                      endMin: win!.endMin,
                                                    })
                                                  }
                                                  className="w-full px-1.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                                                >
                                                  {startBoundaries.map((b) => (
                                                    <option key={b.min} value={b.min}>
                                                      {b.label}
                                                    </option>
                                                  ))}
                                                </select>
                                              </div>

                                              <div>
                                                <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                                                  Saída
                                                </label>
                                                <select
                                                  value={win!.endMin}
                                                  onChange={(e) =>
                                                    updateTeacherDayWindow(teacher, dayIdx, {
                                                      enabled: true,
                                                      startMin: win!.startMin,
                                                      endMin: Number(e.target.value),
                                                    })
                                                  }
                                                  className="w-full px-1.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                                                >
                                                  {endBoundaries.map((b) => (
                                                    <option key={b.min} value={b.min}>
                                                      {b.label}
                                                    </option>
                                                  ))}
                                                </select>
                                              </div>
                                            </div>
                                          )}

                                          {invalidOrder && (
                                            <div className="text-[11px] text-red-700 leading-snug">
                                              Saída deve ser maior que a entrada.
                                            </div>
                                          )}

                                          {exceeds9h && !invalidOrder && (
                                            <div className="text-[11px] text-amber-700 leading-snug">
                                              Janela de {durationHours}h (o algoritmo limitará aulas em até 9h contínuas).
                                            </div>
                                          )}

                                          {missesAtpc && atpcReq && (
                                            <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 space-y-1">
                                              <div>Não cobre a formação fixa ({atpcReq.label}).</div>
                                              <div className="flex flex-wrap gap-2">
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    if (isFolga) {
                                                      updateTeacherDayWindow(teacher, dayIdx, {
                                                        enabled: true,
                                                        startMin:
                                                          teacher.atpcShift === 'diurno' ? 420 : 740,
                                                        endMin:
                                                          teacher.atpcShift === 'diurno' ? 960 : 1280,
                                                      });
                                                    } else {
                                                      updateTeacherDayWindow(teacher, dayIdx, {
                                                        enabled: true,
                                                        startMin: Math.min(
                                                          win!.startMin,
                                                          atpcReq.startMin
                                                        ),
                                                        endMin: Math.max(
                                                          win!.endMin,
                                                          atpcReq.endMin
                                                        ),
                                                      });
                                                    }
                                                  }}
                                                  className="font-semibold text-amber-900 underline"
                                                >
                                                  Cobrir ATPC
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    onUpdateTeacher(teacher.code, {
                                                      includeInAtpc: false,
                                                    })
                                                  }
                                                  className="font-semibold text-slate-700 underline"
                                                >
                                                  Desativar ATPC
                                                </button>
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {/* Visual Slot Availability Matrix (Dia x Horário) */}
                                <div className="px-4 py-3 bg-slate-50/40 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="text-[11px] font-semibold text-slate-700">
                                      Matriz Visual de Disponibilidade (clique em &quot;Todos&quot; para marcar a semana toda de uma vez)
                                    </div>
                                    <div className="flex flex-wrap items-center gap-3 text-[11px]">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setFullGridSlotsOpen((prev) => ({
                                            ...prev,
                                            [teacher.code]: !showAllDaySlots,
                                          }))
                                        }
                                        className="text-blue-700 hover:text-blue-900 font-medium underline"
                                      >
                                        {showAllDaySlots
                                          ? 'Mostrar apenas horários do turno das aulas'
                                          : 'Abrir todos os horários (07:00–21:20)'}
                                      </button>
                                      <span className="inline-flex items-center gap-1 text-slate-600">
                                        <span className="w-2.5 h-2.5 rounded-xs bg-white border border-slate-300 inline-block" />
                                        Livre
                                      </span>
                                      <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                                        <span className="w-2.5 h-2.5 rounded-xs bg-red-200 border border-red-400 inline-block" />
                                        Bloqueado
                                      </span>
                                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                        <span className="w-2.5 h-2.5 rounded-xs bg-emerald-200 border border-emerald-400 inline-block" />
                                        Preferencial
                                      </span>
                                      {teacher.slotAvailability &&
                                        Object.keys(teacher.slotAvailability).length > 0 && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onUpdateTeacher(teacher.code, {
                                                slotAvailability: undefined,
                                              })
                                            }
                                            className="text-slate-500 hover:text-slate-900 underline ml-1"
                                          >
                                            Limpar matriz
                                          </button>
                                        )}
                                    </div>
                                  </div>

                                  <div className="overflow-x-auto border border-slate-200 rounded bg-white">
                                    <table className="w-full text-[10px] border-collapse">
                                      <thead>
                                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                                          <th className="py-1 px-2 text-left font-semibold">
                                            Horário
                                          </th>
                                          <th className="py-1 px-2 text-center font-semibold bg-slate-100/70">
                                            Todos (Seg–Sex)
                                          </th>
                                          {DAYS_OF_WEEK.map((dName) => (
                                            <th
                                              key={dName}
                                              className="py-1 px-2 text-center font-semibold"
                                            >
                                              {dName.slice(0, 3)}
                                            </th>
                                          ))}
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {matrixSlotIndices.map((slotIdx) => {
                                          const sMeta = timeSlots[slotIdx];
                                          if (!sMeta) return null;

                                          const rowStates = [0, 1, 2, 3, 4].map(
                                            (d) =>
                                              teacher.slotAvailability?.[`${d}_${slotIdx}`] ??
                                              'free'
                                          );
                                          const allRowBlocked = rowStates.every(
                                            (st) => st === 'blocked'
                                          );
                                          const allRowPreferred = rowStates.every(
                                            (st) => st === 'preferred'
                                          );
                                          const rowNextState: SlotAvailabilityState =
                                            allRowBlocked
                                              ? 'preferred'
                                              : allRowPreferred
                                              ? 'free'
                                              : 'blocked';

                                          const shiftTag = sMeta.isDiurnoMealSlot
                                            ? 'Almoço'
                                            : sMeta.isNoturnoMealSlot
                                            ? 'Jantar'
                                            : sMeta.isDiurnoFormacaoSlot &&
                                              sMeta.isNoturnoClassSlot
                                            ? 'Form.D / N'
                                            : sMeta.isNoturnoFormacaoSlot &&
                                              sMeta.isDiurnoClassSlot
                                            ? 'D / Form.N'
                                            : sMeta.isDiurnoClassSlot
                                            ? 'Diurno'
                                            : 'Noturno';

                                          return (
                                            <tr
                                              key={slotIdx}
                                              className={
                                                sMeta.isDiurnoMealSlot || sMeta.isNoturnoMealSlot
                                                  ? 'bg-amber-50/30'
                                                  : ''
                                              }
                                            >
                                              <td className="py-1 px-2 font-mono text-slate-600 whitespace-nowrap bg-slate-50/50">
                                                {sMeta.label}{' '}
                                                <span className="text-slate-400">({shiftTag})</span>
                                              </td>
                                              <td className="p-0.5 text-center bg-slate-50/40">
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const nextMap = {
                                                      ...(teacher.slotAvailability ?? {}),
                                                    };
                                                    for (let d = 0; d < 5; d++) {
                                                      const k = `${d}_${slotIdx}`;
                                                      if (rowNextState === 'free') {
                                                        delete nextMap[k];
                                                      } else {
                                                        nextMap[k] = rowNextState;
                                                      }
                                                    }
                                                    onUpdateTeacher(teacher.code, {
                                                      slotAvailability:
                                                        Object.keys(nextMap).length > 0
                                                          ? nextMap
                                                          : undefined,
                                                    });
                                                  }}
                                                  className={`w-full py-0.5 px-1.5 rounded-xs border font-semibold transition-colors ${
                                                    allRowBlocked
                                                      ? 'bg-red-100 text-red-800 border-red-300'
                                                      : allRowPreferred
                                                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                                                  }`}
                                                >
                                                  {allRowBlocked
                                                    ? 'Bloq. todos'
                                                    : allRowPreferred
                                                    ? 'Pref. todos'
                                                    : 'Marcar todos'}
                                                </button>
                                              </td>
                                              {DAYS_OF_WEEK.map((dName, dIdx) => {
                                                const k = `${dIdx}_${slotIdx}`;
                                                const state: SlotAvailabilityState =
                                                  teacher.slotAvailability?.[k] ?? 'free';
                                                const cellStyle =
                                                  state === 'blocked'
                                                    ? 'bg-red-100 text-red-800 border-red-300 font-semibold'
                                                    : state === 'preferred'
                                                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300 font-semibold'
                                                    : 'bg-white text-slate-400 border-slate-200 hover:bg-slate-50';

                                                return (
                                                  <td key={dName} className="p-0.5 text-center">
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        const nextMap = {
                                                          ...(teacher.slotAvailability ?? {}),
                                                        };
                                                        if (state === 'free') nextMap[k] = 'blocked';
                                                        else if (state === 'blocked')
                                                          nextMap[k] = 'preferred';
                                                        else delete nextMap[k];

                                                        onUpdateTeacher(teacher.code, {
                                                          slotAvailability:
                                                            Object.keys(nextMap).length > 0
                                                              ? nextMap
                                                              : undefined,
                                                        });
                                                      }}
                                                      className={`w-full py-0.5 px-1 rounded-xs border transition-colors ${cellStyle}`}
                                                    >
                                                      {state === 'blocked'
                                                        ? 'Bloq.'
                                                        : state === 'preferred'
                                                        ? 'Pref.'
                                                        : '·'}
                                                    </button>
                                                  </td>
                                                );
                                              })}
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              </>
                            );
                          })()}

                          {/* Capacity / Feasibility Footer */}
                          {(capacityShortfall || hasInvalidRange) && (
                            <div className="bg-red-50 border-t border-red-200 px-4 py-2 text-xs text-red-800 flex items-center gap-2">
                              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                              <span>
                                {hasInvalidRange
                                  ? 'Há um dia com horário de entrada maior ou igual ao horário de saída.'
                                  : `Atenção: os horários/bloqueios definidos oferecem ${diurnoCapacity} vagas no Diurno (precisa de ${teacher.diurnoLessons}) e ${noturnoCapacity} vagas no Noturno (precisa de ${teacher.noturnoLessons}).`}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Sub-tab 3: Institutional Fixed Blocks & Solver Rules */}
            {subTab === 'regras' && (
              <div className="p-5 space-y-6">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <Sliders className="w-4 h-4 text-slate-500" />
                      Regras Rígidas e Preferências Pedagógicas
                    </h3>

                    <label className="flex items-start gap-3 p-3 border border-slate-200 rounded-md cursor-pointer hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={rules.syncEletivasBySegment}
                        onChange={(e) =>
                          onUpdateRules((p) => ({ ...p, syncEletivasBySegment: e.target.checked }))
                        }
                        className="mt-0.5 rounded border-slate-300 text-blue-600"
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Sincronizar Eletivas no mesmo dia e horário por segmento
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Todas as turmas do Ensino Fundamental (Diurno) fazem Eletiva simultaneamente; o mesmo ocorre no Ensino Médio (Vesp./Noturno).
                        </div>
                      </div>
                    </label>

                    <div className="border border-slate-200 rounded-md divide-y divide-slate-100">
                      <label className="flex items-start gap-3 p-3 cursor-pointer hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={rules.enforceMax2TeacherPerClassDay}
                          onChange={(e) =>
                            onUpdateRules((p) => ({
                              ...p,
                              enforceMax2TeacherPerClassDay: e.target.checked,
                            }))
                          }
                          className="mt-0.5 rounded border-slate-300 text-blue-600"
                        />
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            Proibir 3+ aulas do mesmo professor na mesma turma no mesmo dia
                          </div>
                          <div className="text-xs text-slate-600 mt-0.5">
                            Limita em no máximo 2 aulas diárias por docente em uma mesma turma (mesmo lecionando componentes diferentes).
                          </div>
                        </div>
                      </label>

                      {rules.enforceMax2TeacherPerClassDay && (
                        <div className="p-3 bg-slate-50/60 space-y-2">
                          <label className="flex items-start gap-3 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={rules.exemptTechnicalFromMax2TeacherPerClassDay}
                              onChange={(e) =>
                                onUpdateRules((p) => ({
                                  ...p,
                                  exemptTechnicalFromMax2TeacherPerClassDay: e.target.checked,
                                }))
                              }
                              className="mt-0.5 rounded border-slate-300 text-blue-600"
                            />
                            <div>
                              <div className="text-xs font-semibold text-slate-900">
                                Isentar matérias técnicas deste limite (permite 3+ aulas/dia do mesmo prof. técnico na turma)
                              </div>
                              <div className="text-xs text-slate-600 mt-0.5">
                                Essencial quando um docente técnico ministra vários componentes técnicos na mesma turma (ex: 3AT / 2AT) ou em dias concentrados.
                              </div>
                            </div>
                          </label>

                          {rules.exemptTechnicalFromMax2TeacherPerClassDay && (
                            <div className="pl-6">
                              <button
                                type="button"
                                onClick={() => setShowTechnicalList((v) => !v)}
                                className="text-[11px] font-medium text-blue-700 hover:text-blue-900 underline"
                              >
                                {showTechnicalList
                                  ? 'Ocultar lista de disciplinas técnicas'
                                  : `Selecionar quais disciplinas são técnicas (${
                                      matrix.disciplines.filter((d) =>
                                        isTechnicalDiscipline(d, rules)
                                      ).length
                                    } marcadas)`}
                              </button>

                              {showTechnicalList && (
                                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto border border-slate-200 rounded bg-white p-2.5">
                                  {matrix.disciplines.map((disc) => {
                                    const checked = isTechnicalDiscipline(disc, rules);
                                    return (
                                      <label
                                        key={disc}
                                        className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={(e) => {
                                            const key = disc.toUpperCase().trim();
                                            onUpdateRules((p) => ({
                                              ...p,
                                              technicalDisciplineOverrides: {
                                                ...p.technicalDisciplineOverrides,
                                                [key]: e.target.checked,
                                              },
                                            }));
                                          }}
                                          className="rounded border-slate-300 text-blue-600"
                                        />
                                        <span className="truncate">{disc}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <label className="flex items-start gap-3 p-3 border border-slate-200 rounded-md cursor-pointer hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={rules.roomMode === 'fixed'}
                        onChange={(e) => {
                          const fixed = e.target.checked;
                          onUpdateRules((p) => ({
                            ...p,
                            roomMode: fixed ? 'fixed' : 'thematic',
                            ignoreThematicRooms: fixed,
                          }));
                        }}
                        className="mt-0.5 rounded border-slate-300 text-blue-600"
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Sala fixa por turma (modo atual: {rules.roomMode === 'fixed' ? 'Sala Fixa' : rules.roomMode === 'hybrid' ? 'Híbrido' : 'Salas Temáticas'})
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Cada turma permanece em sua própria sala fixa. Para configurar Salas Temáticas ou Modo Híbrido, acesse a aba Configurações da Escola.
                        </div>
                      </div>
                    </label>

                    <label className="flex items-start gap-3 p-3 border border-slate-200 rounded-md cursor-pointer hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={rules.enforce1hMeal}
                        onChange={(e) =>
                          onUpdateRules((p) => ({ ...p, enforce1hMeal: e.target.checked }))
                        }
                        className="mt-0.5 rounded border-slate-300 text-blue-600"
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Garantir refeição contínua para todos os docentes
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Deixa livre a 5ª ou a 6ª aula sempre que o docente tiver Tutoria, Intervalo Dirigido ou aulas atravessando o almoço ou jantar.
                        </div>
                      </div>
                    </label>

                    <label className="flex items-start gap-3 p-3 border border-slate-200 rounded-md cursor-pointer hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={rules.enforce9hSpan}
                        onChange={(e) =>
                          onUpdateRules((p) => ({ ...p, enforce9hSpan: e.target.checked }))
                        }
                        className="mt-0.5 rounded border-slate-300 text-blue-600"
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Limitar jornada diária contínua a no máximo{' '}
                          {Math.round(((rules.timeStructure?.maxDailySpanMin ?? 540) / 60) * 10) / 10}h (turnos cruzados)
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Impede que docentes que atuam nos dois turnos ultrapassem o teto de amplitude diária.
                        </div>
                      </div>
                    </label>

                    <div className="border border-slate-200 rounded-md divide-y divide-slate-100">
                      <label className="flex items-start gap-3 p-3 cursor-pointer hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={rules.preferDoubles}
                          onChange={(e) =>
                            onUpdateRules((p) => ({ ...p, preferDoubles: e.target.checked }))
                          }
                          className="mt-0.5 rounded border-slate-300 text-blue-600"
                        />
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            Priorizar aulas duplas (dobradinhas)
                          </div>
                          <div className="text-xs text-slate-600 mt-0.5">
                            Agrupa em pares consecutivos sem quebra de intervalo.
                          </div>
                        </div>
                      </label>

                      <div className="p-3 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-xs text-slate-700 font-medium">
                          Máximo de aulas seguidas da mesma disciplina no dia
                        </span>
                        <select
                          value={rules.maxConsecutiveSameDiscipline ?? 2}
                          onChange={(e) =>
                            onUpdateRules((p) => ({
                              ...p,
                              maxConsecutiveSameDiscipline: Number(e.target.value),
                            }))
                          }
                          className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white text-slate-900 font-mono"
                        >
                          <option value={1}>1 aula (sem dobradinha)</option>
                          <option value={2}>2 aulas seguidas (padrão PEI)</option>
                          <option value={3}>3 aulas seguidas</option>
                        </select>
                      </div>

                      <label className="flex items-start gap-3 p-3 cursor-pointer hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={rules.avoidConsecutiveDaysFor2Lessons ?? true}
                          onChange={(e) =>
                            onUpdateRules((p) => ({
                              ...p,
                              avoidConsecutiveDaysFor2Lessons: e.target.checked,
                            }))
                          }
                          className="mt-0.5 rounded border-slate-300 text-blue-600"
                        />
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            Evitar dias consecutivos para disciplinas de 2 aulas divididas
                          </div>
                          <div className="text-xs text-slate-600 mt-0.5">
                            Quando 2 aulas semanais ficam separadas, distribui em dias alternados (ex.: Seg e Qua).
                          </div>
                        </div>
                      </label>
                    </div>

                    <label className="flex items-start gap-3 p-3 border border-slate-200 rounded-md cursor-pointer hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={rules.paacBothAtpcaShifts ?? true}
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            paacBothAtpcaShifts: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 text-blue-600"
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          PAAC (cargo P) participa de todos os ATPCA (todas as áreas e turnos)
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Aloca automaticamente os PAACs (HUM 01 P, LETRAS 01 P, MAT 01 P) nos ATPCA de Humanas, Linguagens e Exatas, nos turnos Noturno e Diurno.
                        </div>
                      </div>
                    </label>

                    <label className="flex items-start gap-3 p-3 border border-slate-200 rounded-md cursor-pointer hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={rules.partialGetsTutoria}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          onUpdateRules((p) => ({
                            ...p,
                            partialGetsTutoria: checked,
                            partialGetsIntDirigido: checked,
                          }));
                        }}
                        className="mt-0.5 rounded border-slate-300 text-blue-600"
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Incluir PAACs (cargo P) em Tutoria e Intervalo Dirigido
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Por padrão, apenas docentes regulares recebem 1 Tutoria e 1 Intervalo Dirigido semanais; PAACs ficam dedicados à articulação e a todos os ATPCA.
                        </div>
                      </div>
                    </label>
                  </div>

                  <div className="space-y-4">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Dias dos Blocos Fixos Institucionais
                    </h3>
                    <div className="border border-slate-200 rounded-md divide-y divide-slate-100 text-xs">
                      <div className="p-3 flex items-center justify-between gap-4">
                        <div>
                          <div className="font-semibold text-slate-900">ATPCG (2 aulas)</div>
                          <div className="text-slate-500">12:20–14:00 (Noturno) · 14:20–16:00 (Diurno)</div>
                        </div>
                        <select
                          value={rules.atpcgDay}
                          onChange={(e) =>
                            onUpdateRules((p) => ({ ...p, atpcgDay: Number(e.target.value) }))
                          }
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-800"
                        >
                          {DAYS_OF_WEEK.map((d, i) => (
                            <option key={d} value={i}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </div>

                      {(['Humanas', 'Linguagens', 'Exatas'] as ATPCArea[]).map((area) => (
                        <div key={area} className="p-3 flex items-center justify-between gap-4">
                          <div>
                            <div className="font-semibold text-slate-900">ATPCA — {area} (2 aulas)</div>
                            <div className="text-slate-500">12:20–14:00 (Noturno) · 14:20–16:00 (Diurno)</div>
                          </div>
                          <select
                            value={rules.atpcaDays[area]}
                            onChange={(e) =>
                              onUpdateRules((p) => ({
                                ...p,
                                atpcaDays: { ...p.atpcaDays, [area]: Number(e.target.value) },
                              }))
                            }
                            className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-800"
                          >
                            {DAYS_OF_WEEK.map((d, i) => (
                              <option key={d} value={i}>
                                {d}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}

                      <div className="p-3 flex items-center justify-between gap-4">
                        <div>
                          <div className="font-semibold text-slate-900">Alinhamento Geral (1 aula)</div>
                          <div className="text-slate-500">13:10–14:00 (Noturno) · 14:20–15:10 (Diurno)</div>
                        </div>
                        <select
                          value={rules.alinhamentoDay}
                          onChange={(e) =>
                            onUpdateRules((p) => ({ ...p, alinhamentoDay: Number(e.target.value) }))
                          }
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-800"
                        >
                          {DAYS_OF_WEEK.map((d, i) => (
                            <option key={d} value={i}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Specific Day / Slot Rules Builder */}
                <div className="border-t border-slate-200 pt-5 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-slate-500" />
                      Regras Específicas de Dia e Horário (por Disciplina ou Turma)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Restrinja uma disciplina, todas as matérias técnicas ou uma turma específica a
                      dias determinados (ex.: somente Terça, Quarta e Sexta).
                    </p>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-md p-3 flex flex-wrap items-end gap-3 text-xs">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Disciplina / Grupo
                      </label>
                      <select
                        value={ruleDiscipline}
                        onChange={(e) => setRuleDiscipline(e.target.value)}
                        className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900 min-w-[200px]"
                      >
                        <option value="__TECHNICAL__">Todas as Matérias Técnicas</option>
                        <option value="__ALL__">Todas as Disciplinas</option>
                        {matrix.disciplines.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Turma
                      </label>
                      <select
                        value={ruleClassId}
                        onChange={(e) => setRuleClassId(e.target.value)}
                        className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
                      >
                        <option value="">Todas as turmas</option>
                        {matrix.classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Turno
                      </label>
                      <select
                        value={ruleShift}
                        onChange={(e) => setRuleShift(e.target.value as '' | Shift)}
                        className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
                      >
                        <option value="">Todos</option>
                        <option value="diurno">Diurno (Fund.)</option>
                        <option value="noturno">Vesp./Noturno (EM)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Dias permitidos
                      </label>
                      <div className="flex items-center gap-1">
                        {DAYS_OF_WEEK.map((dName, dIdx) => {
                          const active = ruleDays.includes(dIdx);
                          return (
                            <button
                              key={dName}
                              type="button"
                              onClick={() =>
                                setRuleDays((prev) =>
                                  prev.includes(dIdx)
                                    ? prev.filter((x) => x !== dIdx)
                                    : [...prev, dIdx].sort((a, b) => a - b)
                                )
                              }
                              className={`px-2 py-1.5 text-[11px] font-semibold rounded border transition-colors ${
                                active
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-500 border-slate-300 hover:text-slate-800'
                              }`}
                            >
                              {dName.slice(0, 3)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Faixa de horário
                      </label>
                      <select
                        value={ruleSlotGroup}
                        onChange={(e) =>
                          setRuleSlotGroup(e.target.value as 'all' | 'early' | 'mid' | 'late')
                        }
                        className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
                      >
                        <option value="all">Qualquer aula do turno</option>
                        <option value="early">1ª e 2ª aula (pré-intervalo)</option>
                        <option value="mid">3ª a 5ª aula (pré-refeição)</option>
                        <option value="late">6ª e 7ª aula (pós-refeição)</option>
                      </select>
                    </div>

                    <button
                      type="button"
                      disabled={ruleDays.length === 0}
                      onClick={handleAddSpecificRule}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Adicionar regra
                    </button>
                  </div>

                  {rules.specificRules.length > 0 && (
                    <div className="overflow-x-auto border border-slate-200 rounded-md">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <th className="py-2 px-3 font-semibold">Disciplina / Escopo</th>
                            <th className="py-2 px-3 font-semibold">Turma / Turno</th>
                            <th className="py-2 px-3 font-semibold">Dias Permitidos</th>
                            <th className="py-2 px-3 font-semibold">Horário</th>
                            <th className="py-2 px-3 font-semibold text-right">Ação</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {rules.specificRules.map((r) => (
                            <tr key={r.id} className="hover:bg-slate-50">
                              <td className="py-2 px-3 font-medium text-slate-900">
                                {r.discipline === '__TECHNICAL__'
                                  ? 'Todas as Matérias Técnicas'
                                  : r.discipline === '__ALL__'
                                  ? 'Todas as Disciplinas'
                                  : r.discipline}
                              </td>
                              <td className="py-2 px-3 text-slate-600 font-mono">
                                {r.classId ?? 'Todas'} ·{' '}
                                {r.shift ? (r.shift === 'diurno' ? 'Diurno' : 'Noturno') : 'Todos turnos'}
                              </td>
                              <td className="py-2 px-3 text-slate-800 font-medium">
                                {r.allowedDays.map((d) => DAYS_OF_WEEK[d]).join(', ')}
                              </td>
                              <td className="py-2 px-3 text-slate-600">
                                {!r.allowedSlots
                                  ? 'Qualquer aula'
                                  : r.allowedSlots.includes(0)
                                  ? '1ª e 2ª aula'
                                  : r.allowedSlots.includes(2)
                                  ? '3ª a 5ª aula'
                                  : '6ª e 7ª aula'}
                              </td>
                              <td className="py-2 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateRules((p) => ({
                                      ...p,
                                      specificRules: p.specificRules.filter((item) => item.id !== r.id),
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 text-xs font-medium"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Remover
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Sub-tab 5: School Profile, Editable Time Structure, Rooms & Extra Blocks */}
            {subTab === 'configuracoes' && (
              <div className="p-5 space-y-6">
                {/* 1. Institutional Profile */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-slate-500" />
                    Identificação Institucional da Escola
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 bg-slate-50 border border-slate-200 rounded-md p-4 text-xs">
                    <div className="lg:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Nome da Escola
                      </label>
                      <input
                        type="text"
                        value={rules.schoolProfile?.schoolName ?? ''}
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            schoolProfile: { ...p.schoolProfile, schoolName: e.target.value },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900 font-medium"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Ano Letivo
                      </label>
                      <input
                        type="text"
                        value={rules.schoolProfile?.academicYear ?? '2027'}
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            schoolProfile: { ...p.schoolProfile, academicYear: e.target.value },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Diretor(a)
                      </label>
                      <input
                        type="text"
                        value={rules.schoolProfile?.principalName ?? ''}
                        placeholder="Nome do(a) Diretor(a)"
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            schoolProfile: { ...p.schoolProfile, principalName: e.target.value },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Versão / Cenário
                      </label>
                      <input
                        type="text"
                        value={rules.schoolProfile?.scenarioName ?? ''}
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            schoolProfile: { ...p.schoolProfile, scenarioName: e.target.value },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </div>
                    <div className="md:col-span-2 lg:col-span-5">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Coordenadores (CGPG / CGPAC)
                      </label>
                      <input
                        type="text"
                        value={rules.schoolProfile?.coordinators ?? ''}
                        placeholder="Ex.: Prof. João (CGPG), Profª Maria (Linguagens)..."
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            schoolProfile: { ...p.schoolProfile, coordinators: e.target.value },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </div>
                  </div>
                </div>

                {/* 2. Editable Time Structure */}
                <div className="border-t border-slate-200 pt-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                        <Clock className="w-4 h-4 text-slate-500" />
                        Estrutura Temporal Base (Turnos, Aulas e Intervalos)
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Altere os horários iniciais e durações para recalcular automaticamente os 16 blocos horários em todas as grades e validações.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateRules((p) => ({
                          ...p,
                          timeStructure: { ...DEFAULT_TIME_STRUCTURE },
                        }))
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restaurar padrão PEI 2027
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 bg-slate-50 border border-slate-200 rounded-md p-4 text-xs">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Início Diurno
                      </label>
                      <input
                        type="time"
                        value={formatMinutesHHMM(rules.timeStructure?.diurnoStartMin ?? 420)}
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            timeStructure: {
                              ...p.timeStructure,
                              diurnoStartMin: parseHHMMToMinutes(
                                e.target.value,
                                p.timeStructure.diurnoStartMin
                              ),
                            },
                          }))
                        }
                        className="w-full px-2 py-1.5 font-mono border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Início Vesp./Noturno
                      </label>
                      <input
                        type="time"
                        value={formatMinutesHHMM(rules.timeStructure?.noturnoStartMin ?? 860)}
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            timeStructure: {
                              ...p.timeStructure,
                              noturnoStartMin: parseHHMMToMinutes(
                                e.target.value,
                                p.timeStructure.noturnoStartMin
                              ),
                            },
                          }))
                        }
                        className="w-full px-2 py-1.5 font-mono border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Duração Aula (min)
                      </label>
                      <input
                        type="number"
                        min={25}
                        max={90}
                        value={rules.timeStructure?.lessonDurationMin ?? 50}
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            timeStructure: {
                              ...p.timeStructure,
                              lessonDurationMin: Number(e.target.value) || 50,
                            },
                          }))
                        }
                        className="w-full px-2 py-1.5 font-mono border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Intervalo (min)
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={60}
                        value={rules.timeStructure?.breakDurationMin ?? 20}
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            timeStructure: {
                              ...p.timeStructure,
                              breakDurationMin: Number(e.target.value) || 20,
                            },
                          }))
                        }
                        className="w-full px-2 py-1.5 font-mono border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Refeição (min)
                      </label>
                      <input
                        type="number"
                        min={20}
                        max={90}
                        value={rules.timeStructure?.mealDurationMin ?? 50}
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            timeStructure: {
                              ...p.timeStructure,
                              mealDurationMin: Number(e.target.value) || 50,
                            },
                          }))
                        }
                        className="w-full px-2 py-1.5 font-mono border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Jornada Máx (min)
                      </label>
                      <input
                        type="number"
                        min={360}
                        max={720}
                        step={10}
                        value={rules.timeStructure?.maxDailySpanMin ?? 540}
                        onChange={(e) =>
                          onUpdateRules((p) => ({
                            ...p,
                            timeStructure: {
                              ...p.timeStructure,
                              maxDailySpanMin: Number(e.target.value) || 540,
                            },
                          }))
                        }
                        className="w-full px-2 py-1.5 font-mono border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </div>
                  </div>

                  {/* Compact live preview */}
                  <div className="overflow-x-auto border border-slate-200 rounded-md max-h-60 overflow-y-auto">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-1.5 px-3 font-semibold">Slot</th>
                          <th className="py-1.5 px-3 font-semibold">Horário Calculado</th>
                          <th className="py-1.5 px-3 font-semibold">Diurno (Fund.)</th>
                          <th className="py-1.5 px-3 font-semibold">Vesp./Noturno (EM)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {timeSlots.map((s) => (
                          <tr key={s.slotIndex} className="hover:bg-slate-50">
                            <td className="py-1 px-3 font-mono text-slate-500">#{s.slotIndex + 1}</td>
                            <td className="py-1 px-3 font-mono font-semibold text-slate-900">
                              {s.label}
                            </td>
                            <td className="py-1 px-3 text-slate-700">{s.diurnoLabel}</td>
                            <td className="py-1 px-3 text-slate-700">{s.noturnoLabel}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 3. Rooms Management (3 Modes + CRUD) */}
                <div className="border-t border-slate-200 pt-5 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <DoorOpen className="w-4 h-4 text-slate-500" />
                      Gestão de Ambientes e Salas de Aula
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Escolha entre Sala Fixa por Turma, Salas Temáticas por Área ou Modo Híbrido (sala fixa para a turma, exceto laboratórios/disciplinas específicas).
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    {(
                      [
                        {
                          mode: 'fixed' as RoomManagementMode,
                          title: 'Sala Fixa por Turma',
                          desc: 'Cada uma das 22 turmas possui sua sala fixa permanente.',
                        },
                        {
                          mode: 'thematic' as RoomManagementMode,
                          title: 'Salas Temáticas por Área',
                          desc: 'Estudantes circulam pelas salas temáticas conforme a disciplina.',
                        },
                        {
                          mode: 'hybrid' as RoomManagementMode,
                          title: 'Modo Híbrido (Fixa + Laboratórios)',
                          desc: 'Turmas em sala fixa, exceto disciplinas especiais selecionadas abaixo.',
                        },
                      ]
                    ).map((opt) => {
                      const active = rules.roomMode === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          onClick={() =>
                            onUpdateRules((p) => ({
                              ...p,
                              roomMode: opt.mode,
                              ignoreThematicRooms: opt.mode === 'fixed',
                            }))
                          }
                          className={`text-left p-3.5 rounded-md border transition-colors ${
                            active
                              ? 'border-blue-600 bg-blue-50/60 ring-1 ring-blue-600'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="font-semibold text-slate-900">{opt.title}</div>
                          <div className="text-[11px] text-slate-600 mt-1">{opt.desc}</div>
                        </button>
                      );
                    })}
                  </div>

                  {rules.roomMode !== 'fixed' && (
                    <div className="space-y-4 bg-slate-50/60 border border-slate-200 rounded-md p-4">
                      {/* Room CRUD */}
                      <div className="space-y-2.5">
                        <div className="text-xs font-semibold text-slate-900">
                          Cadastro de Salas Temáticas / Laboratórios ({rules.rooms.length})
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={newRoomName}
                            placeholder="Nome da sala (ex.: 17 LAB QUÍMICA)"
                            onChange={(e) => setNewRoomName(e.target.value)}
                            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-900 w-60"
                          />
                          <select
                            value={newRoomCategory}
                            onChange={(e) => setNewRoomCategory(e.target.value as RoomCategory)}
                            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-800"
                          >
                            {ROOM_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!newRoomName.trim()}
                            onClick={() => {
                              const trimmed = newRoomName.trim().toUpperCase();
                              if (!trimmed) return;
                              if (rules.rooms.some((r) => r.id.toUpperCase() === trimmed)) return;
                              onUpdateRules((p) => ({
                                ...p,
                                rooms: [
                                  ...p.rooms,
                                  { id: trimmed, name: trimmed, category: newRoomCategory },
                                ],
                              }));
                              setNewRoomName('');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Adicionar Sala
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {rules.rooms.map((room) => (
                            <div
                              key={room.id}
                              className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5 text-xs"
                            >
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <input
                                  type="text"
                                  value={room.name}
                                  onChange={(e) => {
                                    const nextName = e.target.value;
                                    onUpdateRules((p) => ({
                                      ...p,
                                      rooms: p.rooms.map((r) =>
                                        r.id === room.id ? { ...r, name: nextName } : r
                                      ),
                                    }));
                                  }}
                                  className="font-mono font-semibold text-slate-900 w-24 px-1 py-0.5 border border-transparent hover:border-slate-300 focus:border-blue-500 rounded bg-transparent focus:bg-white focus:outline-none"
                                />
                                <select
                                  value={room.category}
                                  onChange={(e) => {
                                    const nextCat = e.target.value as RoomCategory;
                                    onUpdateRules((p) => ({
                                      ...p,
                                      rooms: p.rooms.map((r) =>
                                        r.id === room.id ? { ...r, category: nextCat } : r
                                      ),
                                    }));
                                  }}
                                  className="text-[11px] text-slate-600 bg-transparent border-0 focus:outline-none truncate max-w-[140px]"
                                >
                                  {ROOM_CATEGORIES.map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateRules((p) => ({
                                    ...p,
                                    rooms: p.rooms.filter((r) => r.id !== room.id),
                                  }))
                                }
                                title="Excluir sala"
                                className="text-slate-400 hover:text-red-700 p-0.5"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Hybrid mode special disciplines */}
                      {rules.roomMode === 'hybrid' && (
                        <div className="border-t border-slate-200 pt-3 space-y-2">
                          <div className="text-xs font-semibold text-slate-900">
                            Disciplinas que usam Salas Especiais / Temáticas no Modo Híbrido
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5 bg-white border border-slate-200 rounded p-2.5 max-h-40 overflow-y-auto">
                            {matrix.disciplines.map((disc) => {
                              const key = disc.toUpperCase().trim();
                              const checked = (rules.hybridSpecialRoomDisciplines ?? []).some(
                                (d) => d.toUpperCase().trim() === key
                              );
                              return (
                                <label
                                  key={disc}
                                  className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      onUpdateRules((p) => {
                                        const current = p.hybridSpecialRoomDisciplines ?? [];
                                        const next = e.target.checked
                                          ? [...current.filter((x) => x.toUpperCase().trim() !== key), key]
                                          : current.filter((x) => x.toUpperCase().trim() !== key);
                                        return { ...p, hybridSpecialRoomDisciplines: next };
                                      });
                                    }}
                                    className="rounded border-slate-300 text-blue-600"
                                  />
                                  <span className="truncate">{disc}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Discipline -> Room Mapping */}
                      <div className="border-t border-slate-200 pt-3 space-y-2">
                        <div className="text-xs font-semibold text-slate-900">
                          Vínculo Disciplina → Salas Permitidas
                        </div>
                        <div className="overflow-x-auto border border-slate-200 rounded bg-white max-h-64 overflow-y-auto">
                          <table className="w-full text-left border-collapse text-[11px]">
                            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                              <tr>
                                <th className="py-1.5 px-3 font-semibold">Disciplina</th>
                                <th className="py-1.5 px-3 font-semibold">Salas Permitidas</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {matrix.disciplines
                                .filter((d) => {
                                  if (rules.roomMode === 'thematic') return true;
                                  const key = d.toUpperCase().trim();
                                  return (rules.hybridSpecialRoomDisciplines ?? []).some(
                                    (sp) => sp.toUpperCase().trim() === key
                                  );
                                })
                                .map((disc) => {
                                  const key = disc.toUpperCase();
                                  const mapped = rules.disciplineRoomMap?.[key] ?? [];
                                  return (
                                    <tr key={disc}>
                                      <td className="py-1.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                                        {disc}
                                      </td>
                                      <td className="py-1.5 px-3">
                                        <div className="flex flex-wrap gap-1">
                                          {rules.rooms.map((r) => {
                                            const active = mapped.includes(r.id);
                                            return (
                                              <button
                                                key={r.id}
                                                type="button"
                                                onClick={() => {
                                                  onUpdateRules((p) => {
                                                    const curr = p.disciplineRoomMap?.[key] ?? [];
                                                    const nextList = active
                                                      ? curr.filter((x) => x !== r.id)
                                                      : [...curr, r.id];
                                                    return {
                                                      ...p,
                                                      disciplineRoomMap: {
                                                        ...p.disciplineRoomMap,
                                                        [key]: nextList,
                                                      },
                                                    };
                                                  });
                                                }}
                                                className={`px-1.5 py-0.5 rounded border font-mono text-[10px] transition-colors ${
                                                  active
                                                    ? 'bg-slate-900 text-white border-slate-900'
                                                    : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
                                                }`}
                                              >
                                                {r.name}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* 4. Extra Institutional Blocks */}
                <div className="border-t border-slate-200 pt-5 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Blocos Institucionais Configuráveis (Clubes Juvenis, Gestão e Atendimento)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Além de ATPCG, ATPCA e Alinhamento Geral, ative blocos extras semanais para alocação automática na grade docente.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
                    {(
                      [
                        { key: 'clubesJuvenis' as const, title: 'Clubes Juvenis' },
                        { key: 'alinhamentoGestao' as const, title: 'Alinhamento de Gestão' },
                        { key: 'atendimentoEstudo' as const, title: 'Atendimento / Estudo' },
                      ]
                    ).map(({ key, title }) => {
                      const blk = rules.extraBlocks?.[key];
                      if (!blk) return null;
                      return (
                        <div
                          key={key}
                          className="border border-slate-200 rounded-md p-3.5 bg-white space-y-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 font-semibold text-slate-900 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={blk.enabled}
                                onChange={(e) =>
                                  onUpdateRules((p) => ({
                                    ...p,
                                    extraBlocks: {
                                      ...p.extraBlocks,
                                      [key]: { ...p.extraBlocks[key], enabled: e.target.checked },
                                    },
                                  }))
                                }
                                className="rounded border-slate-300 text-blue-600"
                              />
                              <span>{title}</span>
                            </label>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                                Rótulo
                              </label>
                              <input
                                type="text"
                                value={blk.label}
                                onChange={(e) =>
                                  onUpdateRules((p) => ({
                                    ...p,
                                    extraBlocks: {
                                      ...p.extraBlocks,
                                      [key]: { ...p.extraBlocks[key], label: e.target.value },
                                    },
                                  }))
                                }
                                className="w-full px-2 py-1 border border-slate-300 rounded text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                                Dia
                              </label>
                              <select
                                value={blk.day}
                                onChange={(e) =>
                                  onUpdateRules((p) => ({
                                    ...p,
                                    extraBlocks: {
                                      ...p.extraBlocks,
                                      [key]: {
                                        ...p.extraBlocks[key],
                                        day: Number(e.target.value),
                                      },
                                    },
                                  }))
                                }
                                className="w-full px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                              >
                                {DAYS_OF_WEEK.map((d, i) => (
                                  <option key={d} value={i}>
                                    {d}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div>
                            <div className="text-[10px] font-medium text-slate-500 mb-1">
                              Horários de Formação / Turno
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {[6, 7, 8, 9].map((slotIdx) => {
                                const sMeta = timeSlots[slotIdx];
                                const active = blk.slots.includes(slotIdx);
                                return (
                                  <button
                                    key={slotIdx}
                                    type="button"
                                    onClick={() =>
                                      onUpdateRules((p) => {
                                        const curr = p.extraBlocks[key].slots;
                                        const next = active
                                          ? curr.filter((x) => x !== slotIdx)
                                          : [...curr, slotIdx].sort((a, b) => a - b);
                                        return {
                                          ...p,
                                          extraBlocks: {
                                            ...p.extraBlocks,
                                            [key]: { ...p.extraBlocks[key], slots: next },
                                          },
                                        };
                                      })
                                    }
                                    className={`px-2 py-1 rounded border font-mono text-[10px] ${
                                      active
                                        ? 'bg-slate-900 text-white border-slate-900'
                                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-400'
                                    }`}
                                  >
                                    {sMeta?.shortTime ?? slotIdx}{' '}
                                    {slotIdx <= 7 ? '(N)' : '(D)'}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
