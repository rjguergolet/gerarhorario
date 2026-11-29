import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Download,
  FileJson,
  Loader2,
  Lock,
  Printer,
  RefreshCw,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { DEFAULT_RULES_CONFIG } from './constants/timetable';
import {
  InstitutionalRulesConfig,
  SavedScenario,
  ScheduleResult,
  SwapEvaluation,
  TeacherProfile,
} from './types/schedule';
import {
  ParsedMatrix,
  buildDefaultDisciplineRoomMap,
  buildDefaultTechnicalOverrides,
  parseAttributionCsvText,
  parseAttributionFile,
  rebuildTeachersFromAttributions,
} from './utils/parser';
import { SolverProgress, generateScheduleAsync } from './utils/solver';
import { validateSchedule } from './utils/validator';
import { exportScheduleToExcel } from './utils/excelExport';
import {
  applyTeachersPatch,
  createScenarioTeachersPatch,
  deleteScenario,
  exportFullBackupJson,
  loadAutoSavedState,
  loadScenarios,
  parseFullBackupJson,
  saveAutoState,
  saveScenario,
} from './utils/storage';
import { ImportSetupView } from './components/ImportSetupView';
import { ValidationStrip } from './components/ValidationStrip';
import { TeacherMasterView } from './components/TeacherMasterView';
import { ClassGridView } from './components/ClassGridView';
import { RoomsOccupancyView } from './components/RoomsOccupancyView';
import { DutyCoverageView } from './components/DutyCoverageView';
import { PrintLayoutMode, PrintReportModal } from './components/PrintReportModal';

type MainTab = 'matriz' | 'professores' | 'turmas' | 'salas' | 'plantao';

const REFERENCE_CSV_URL = '/assets/aistudio/ATRIBUI__O_proposta_c2bff73b.csv';

export function App() {
  const [activeTab, setActiveTab] = useState<MainTab>('matriz');
  const [rules, setRules] = useState<InstitutionalRulesConfig>(DEFAULT_RULES_CONFIG);
  const [matrix, setMatrix] = useState<ParsedMatrix | null>(null);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [workspaceNotice, setWorkspaceNotice] = useState<string | null>(null);

  const [isGenerating, setIsGenerating] = useState(false);
  const [solverProgress, setSolverProgress] = useState<SolverProgress | null>(null);
  const [schedule, setSchedule] = useState<ScheduleResult | null>(null);
  const [undoStack, setUndoStack] = useState<ScheduleResult[]>([]);
  const [isExporting, setIsExporting] = useState(false);

  // Scenarios, backup & print states
  const [scenarios, setScenarios] = useState<SavedScenario[]>([]);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>('');
  const [isSavingScenario, setIsSavingScenario] = useState(false);
  const [scenarioNameInput, setScenarioNameInput] = useState('');
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [printLayoutMode, setPrintLayoutMode] = useState<PrintLayoutMode>('door_card');
  const [printTeacherCode, setPrintTeacherCode] = useState<string>('__ALL__');
  const [isHydrated, setIsHydrated] = useState(false);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const openPrintModal = (mode?: PrintLayoutMode, teacherCode = '__ALL__') => {
    const resolvedMode: PrintLayoutMode =
      mode ??
      (activeTab === 'professores'
        ? 'teacher_card'
        : activeTab === 'plantao'
        ? 'patio_scale'
        : 'door_card');
    setPrintLayoutMode(resolvedMode);
    setPrintTeacherCode(teacherCode);
    setIsPrintModalOpen(true);
  };

  const applyParsedMatrix = useCallback((parsed: ParsedMatrix) => {
    setRules((prev) => ({
      ...prev,
      disciplineRoomMap: buildDefaultDisciplineRoomMap(
        parsed.disciplines,
        prev.disciplineRoomMap
      ),
      technicalDisciplineOverrides: buildDefaultTechnicalOverrides(
        parsed.attributions,
        prev.technicalDisciplineOverrides
      ),
    }));
    setMatrix(parsed);
    setSchedule(null);
    setUndoStack([]);
    setFileError(null);
  }, []);

  const loadReferenceMatrix = useCallback(async () => {
    setIsLoadingFile(true);
    setFileError(null);
    try {
      const res = await fetch(REFERENCE_CSV_URL);
      if (!res.ok) {
        throw new Error('Não foi possível carregar a matriz de referência 2027.');
      }
      const csvText = await res.text();
      const parsed = parseAttributionCsvText(
        csvText,
        'ATRIBUIÇÃO proposta.xlsx',
        DEFAULT_RULES_CONFIG
      );
      applyParsedMatrix(parsed);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Erro ao carregar matriz padrão.');
    } finally {
      setIsLoadingFile(false);
    }
  }, [applyParsedMatrix]);

  // Initial hydration from localStorage or fallback reference matrix
  useEffect(() => {
    setScenarios(loadScenarios());
    const saved = loadAutoSavedState();
    if (saved && saved.matrix) {
      setRules(saved.rules);
      setMatrix(saved.matrix);
      if (saved.schedule) {
        const revalidated = validateSchedule(
          saved.schedule.lessons,
          saved.schedule.duties,
          saved.matrix.attributions,
          saved.matrix.teachers,
          saved.rules
        );
        setSchedule({ ...saved.schedule, validation: revalidated });
      }
      setIsHydrated(true);
    } else {
      loadReferenceMatrix().finally(() => setIsHydrated(true));
    }
  }, [loadReferenceMatrix]);

  // Debounced auto-save
  useEffect(() => {
    if (!isHydrated || !matrix) return;
    const timer = setTimeout(() => {
      saveAutoState({ rules, matrix, schedule });
    }, 400);
    return () => clearTimeout(timer);
  }, [isHydrated, rules, matrix, schedule]);

  // Keep browser document title synced with school profile
  useEffect(() => {
    const school = rules.schoolProfile?.schoolName || 'E.E. Clovis de Lucca';
    const year = rules.schoolProfile?.academicYear || '2027';
    document.title = `${school} · Grade Horária PEI ${year}`;
  }, [rules.schoolProfile?.schoolName, rules.schoolProfile?.academicYear]);

  const lockedLessonsCount = useMemo(
    () => schedule?.lessons.filter((l) => l.isLocked).length ?? 0,
    [schedule]
  );

  const lockedDutiesCount = useMemo(
    () => schedule?.duties.filter((d) => d.isLocked).length ?? 0,
    [schedule]
  );

  const totalLockedCount = lockedLessonsCount + lockedDutiesCount;

  const handleUploadFile = async (file: File) => {
    setIsLoadingFile(true);
    setFileError(null);
    try {
      const parsed = await parseAttributionFile(file, rules);
      applyParsedMatrix(parsed);
    } catch (err) {
      setFileError(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler a planilha. Verifique o formato (.xlsx ou .csv).'
      );
    } finally {
      setIsLoadingFile(false);
    }
  };

  const handleAssignTeacher = (attributionId: string, teacherCode: string | null) => {
    setMatrix((prev) => {
      if (!prev) return prev;
      const nextAttributions = prev.attributions.map((a) =>
        a.id === attributionId ? { ...a, teacherCode } : a
      );
      const nextTeachers = rebuildTeachersFromAttributions(
        nextAttributions,
        rules,
        prev.teachers
      );
      const unassignedLessonsCount = nextAttributions
        .filter((a) => a.teacherCode === null)
        .reduce((acc, a) => acc + a.weeklyCount, 0);

      return {
        ...prev,
        attributions: nextAttributions,
        teachers: nextTeachers,
        unassignedLessonsCount,
      };
    });
  };

  const handleQuickAssignTechnicalDefaults = () => {
    setMatrix((prev) => {
      if (!prev) return prev;
      const nextAttributions = prev.attributions.map((a) => {
        if (!a.originallyUnassigned && a.teacherCode !== null) return a;
        if (a.teacherCode !== null) return a;
        const d = a.discipline.toUpperCase();
        const suggested =
          a.classId === '3AT' || d.includes('AUTOMAÇÃO') || d.includes('COMPRAS')
            ? 'TEC 01'
            : 'TEC 02';
        return { ...a, teacherCode: suggested };
      });
      const nextTeachers = rebuildTeachersFromAttributions(
        nextAttributions,
        rules,
        prev.teachers
      );
      return {
        ...prev,
        attributions: nextAttributions,
        teachers: nextTeachers,
        unassignedLessonsCount: 0,
      };
    });
  };

  const handleUpdateTeacher = (teacherCode: string, patch: Partial<TeacherProfile>) => {
    setMatrix((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        teachers: prev.teachers.map((t) =>
          t.code === teacherCode ? { ...t, ...patch } : t
        ),
      };
    });
  };

  const handleUpdateRules = (
    updater: (prev: InstitutionalRulesConfig) => InstitutionalRulesConfig
  ) => {
    const nextRules = updater(rules);
    setRules(nextRules);

    if (matrix) {
      const nextTeachers = matrix.teachers.map((t) =>
        t.isPartial
          ? {
              ...t,
              includeInTutoria: nextRules.partialGetsTutoria,
              includeInIntDirigido: nextRules.partialGetsIntDirigido,
            }
          : t
      );
      setMatrix({ ...matrix, teachers: nextTeachers });

      if (schedule) {
        const validation = validateSchedule(
          schedule.lessons,
          schedule.duties,
          matrix.attributions,
          nextTeachers,
          nextRules
        );
        setSchedule({ ...schedule, validation });
      }
    }
  };

  const handleGenerateSchedule = async (mode: 'full' | 'unlocked_only' = 'full') => {
    if (!matrix || isGenerating) return;
    setIsGenerating(true);
    setWorkspaceNotice(null);
    setSolverProgress({
      percent: 5,
      stage:
        mode === 'unlocked_only'
          ? 'Preservando aulas travadas e realocando destravadas...'
          : 'Inicializando motor de alocação...',
    });

    try {
      const result = await generateScheduleAsync(
        matrix.attributions,
        matrix.teachers,
        rules,
        (prog) => setSolverProgress(prog),
        {
          mode,
          existingSchedule: mode === 'unlocked_only' ? schedule : null,
        }
      );
      if (schedule && mode === 'unlocked_only') {
        setUndoStack((prev) => [...prev.slice(-19), schedule]);
      } else {
        setUndoStack([]);
      }
      setSchedule(result);
      if (activeTab === 'matriz') {
        setActiveTab('professores');
      }
    } finally {
      setIsGenerating(false);
      setTimeout(() => setSolverProgress(null), 600);
    }
  };

  const commitUpdatedSchedule = (
    nextLessons: ScheduleResult['lessons'],
    nextDuties: ScheduleResult['duties']
  ) => {
    if (!schedule || !matrix) return;
    setUndoStack((prev) => [...prev.slice(-19), schedule]);
    const validation = validateSchedule(
      nextLessons,
      nextDuties,
      matrix.attributions,
      matrix.teachers,
      rules
    );
    setSchedule({
      ...schedule,
      lessons: nextLessons,
      duties: nextDuties,
      validation,
    });
  };

  const handleExecuteClassMove = (
    lessonAId: string,
    targetDay: number,
    targetSlot: number,
    evaluation: SwapEvaluation
  ) => {
    if (!schedule) return;
    const lessonA = schedule.lessons.find((l) => l.id === lessonAId);
    if (!lessonA || lessonA.isLocked) return;

    const lessonB = evaluation.swapLessonId
      ? schedule.lessons.find((l) => l.id === evaluation.swapLessonId)
      : undefined;
    if (lessonB?.isLocked) return;

    const nextLessons = schedule.lessons.map((l) => {
      if (l.id === lessonA.id) {
        return {
          ...l,
          day: targetDay,
          slot: targetSlot,
          roomId: evaluation.assignedRoomA ?? l.roomId,
        };
      }
      if (lessonB && l.id === lessonB.id) {
        return {
          ...l,
          day: lessonA.day,
          slot: lessonA.slot,
          roomId: evaluation.assignedRoomB ?? l.roomId,
        };
      }
      return l;
    });

    commitUpdatedSchedule(nextLessons, schedule.duties);
  };

  const handleMoveTeacherDuty = (
    dutyId: string,
    targetDay: number,
    targetSlot: number,
    swapDutyId?: string
  ) => {
    if (!schedule) return;
    const dutyA = schedule.duties.find((d) => d.id === dutyId);
    if (!dutyA || dutyA.isLocked) return;
    const dutyB = swapDutyId ? schedule.duties.find((d) => d.id === swapDutyId) : undefined;
    if (dutyB?.isLocked) return;

    const nextDuties = schedule.duties.map((d) => {
      if (d.id === dutyA.id) {
        return {
          ...d,
          day: targetDay,
          slot: targetSlot,
          shift: targetSlot === 5 ? ('diurno' as const) : ('noturno' as const),
        };
      }
      if (dutyB && d.id === dutyB.id) {
        return {
          ...d,
          day: dutyA.day,
          slot: dutyA.slot,
          shift: dutyA.slot === 5 ? ('diurno' as const) : ('noturno' as const),
        };
      }
      return d;
    });

    commitUpdatedSchedule(schedule.lessons, nextDuties);
  };

  const handleChangeLessonRoom = (lessonId: string, newRoomId: string) => {
    if (!schedule) return;
    const nextLessons = schedule.lessons.map((l) =>
      l.id === lessonId ? { ...l, roomId: newRoomId } : l
    );
    commitUpdatedSchedule(nextLessons, schedule.duties);
  };

  const handleToggleLessonLock = (lessonId: string) => {
    if (!schedule) return;
    setSchedule({
      ...schedule,
      lessons: schedule.lessons.map((l) =>
        l.id === lessonId ? { ...l, isLocked: !l.isLocked } : l
      ),
    });
  };

  const handleToggleDutyLock = (dutyId: string) => {
    if (!schedule) return;
    setSchedule({
      ...schedule,
      duties: schedule.duties.map((d) =>
        d.id === dutyId ? { ...d, isLocked: !d.isLocked } : d
      ),
    });
  };

  const handleToggleBulkTeacherLock = (teacherCode: string, lock: boolean) => {
    if (!schedule) return;
    setSchedule({
      ...schedule,
      lessons: schedule.lessons.map((l) =>
        l.teacherCode === teacherCode ? { ...l, isLocked: lock } : l
      ),
      duties: schedule.duties.map((d) =>
        d.teacherCode === teacherCode ? { ...d, isLocked: lock } : d
      ),
    });
  };

  const handleToggleBulkClassLock = (classId: string, lock: boolean) => {
    if (!schedule) return;
    setSchedule({
      ...schedule,
      lessons: schedule.lessons.map((l) =>
        l.classId === classId ? { ...l, isLocked: lock } : l
      ),
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setSchedule(previous);
  };

  const handleExportExcel = async () => {
    if (!schedule || !matrix || isExporting) return;
    setIsExporting(true);
    try {
      await exportScheduleToExcel(schedule, matrix.teachers, matrix.classes, rules);
    } finally {
      setIsExporting(false);
    }
  };

  const handleSaveScenarioConfirm = () => {
    if (!matrix) return;
    const trimmedName =
      scenarioNameInput.trim() ||
      rules.schoolProfile?.scenarioName ||
      `Cenário ${scenarios.length + 1}`;
    const nextRules: InstitutionalRulesConfig = {
      ...rules,
      schoolProfile: {
        ...rules.schoolProfile,
        scenarioName: trimmedName,
      },
    };
    setRules(nextRules);

    const scenario: SavedScenario = {
      id: `scn__${Date.now()}`,
      name: trimmedName,
      savedAt: new Date().toISOString(),
      rules: nextRules,
      schedule,
      teachersPatch: createScenarioTeachersPatch(matrix.teachers),
    };
    const updated = saveScenario(scenario);
    setScenarios(updated);
    setSelectedScenarioId(scenario.id);
    setIsSavingScenario(false);
    setScenarioNameInput('');
    setWorkspaceNotice(`Cenário "${trimmedName}" salvo com sucesso.`);
  };

  const handleLoadScenario = (scenarioId: string) => {
    setSelectedScenarioId(scenarioId);
    const found = scenarios.find((s) => s.id === scenarioId);
    if (!found) return;

    setRules(found.rules);
    if (matrix) {
      const nextTeachers = applyTeachersPatch(matrix.teachers, found.teachersPatch);
      const nextMatrix = { ...matrix, teachers: nextTeachers };
      setMatrix(nextMatrix);

      if (found.schedule) {
        const revalidated = validateSchedule(
          found.schedule.lessons,
          found.schedule.duties,
          nextMatrix.attributions,
          nextTeachers,
          found.rules
        );
        setSchedule({ ...found.schedule, validation: revalidated });
      } else {
        setSchedule(null);
      }
    } else {
      setSchedule(found.schedule);
    }
    setUndoStack([]);
    setWorkspaceNotice(`Cenário "${found.name}" carregado.`);
  };

  const handleDeleteScenario = () => {
    if (!selectedScenarioId) return;
    const updated = deleteScenario(selectedScenarioId);
    setScenarios(updated);
    setSelectedScenarioId('');
    setWorkspaceNotice('Cenário removido.');
  };

  const handleRestoreJsonBackup = async (file: File) => {
    try {
      const text = await file.text();
      const restored = parseFullBackupJson(text);
      setRules(restored.rules);
      if (restored.matrix) {
        setMatrix(restored.matrix);
      }
      if (restored.schedule && (restored.matrix || matrix)) {
        const activeM = restored.matrix ?? matrix!;
        const revalidated = validateSchedule(
          restored.schedule.lessons,
          restored.schedule.duties,
          activeM.attributions,
          activeM.teachers,
          restored.rules
        );
        setSchedule({ ...restored.schedule, validation: revalidated });
      } else {
        setSchedule(restored.schedule);
      }
      if (restored.scenarios.length > 0) {
        for (const sc of restored.scenarios) {
          saveScenario(sc);
        }
        setScenarios(loadScenarios());
      }
      setUndoStack([]);
      setWorkspaceNotice(`Backup "${file.name}" restaurado com sucesso.`);
    } catch (err) {
      setWorkspaceNotice(
        err instanceof Error ? err.message : 'Erro ao ler arquivo de backup JSON.'
      );
    }
  };

  const navItems: Array<{ id: MainTab; label: string; requiresSchedule?: boolean }> = [
    { id: 'matriz', label: 'Matriz e Regras' },
    { id: 'professores', label: 'Professores', requiresSchedule: true },
    { id: 'turmas', label: 'Turmas', requiresSchedule: true },
    { id: 'salas', label: 'Salas', requiresSchedule: true },
    { id: 'plantao', label: 'Plantão', requiresSchedule: true },
  ];

  const primaryActionLabel = !schedule
    ? `Gerar Grade ${rules.schoolProfile?.academicYear || '2027'}`
    : totalLockedCount > 0
    ? 'Regerar Destravadas'
    : `Regerar Grade ${rules.schoolProfile?.academicYear || '2027'}`;

  return (
    <div className="print-root min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="no-print sticky top-0 z-40 bg-white border-b border-slate-200 px-6 h-14 flex items-center justify-between gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('matriz');
          }}
          className="text-base font-bold font-display tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Grade Horária PEI {rules.schoolProfile?.academicYear || '2027'}
        </a>

        <nav className="flex items-center gap-6 overflow-x-auto">
          {navItems.map((item) => {
            const disabled = item.requiresSchedule && !schedule;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => setActiveTab(item.id)}
                className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-blue-700 text-slate-900'
                    : disabled
                    ? 'border-transparent text-slate-300 cursor-not-allowed'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            disabled={!matrix || isGenerating}
            onClick={() =>
              handleGenerateSchedule(
                schedule && totalLockedCount > 0 ? 'unlocked_only' : 'full'
              )
            }
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            {isGenerating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {primaryActionLabel}
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="no-print flex-1 max-w-[1440px] w-full mx-auto px-6 py-5 space-y-5">
        {/* Progress Bar when generating */}
        {solverProgress && (
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">{solverProgress.stage}</span>
              <span className="font-mono tabular-nums text-slate-600">
                {solverProgress.percent}%
              </span>
            </div>
            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-700 transition-all duration-200"
                style={{ width: `${solverProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Scenarios, Persistence & Actions Toolbar */}
        {matrix && (
          <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="font-semibold text-slate-800">
                {rules.schoolProfile?.schoolName || 'E.E. Clovis de Lucca'}
              </span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="text-slate-600">
                {rules.schoolProfile?.scenarioName || 'Proposta Oficial'}
              </span>

              <div className="flex items-center gap-1.5 ml-1">
                <select
                  value={selectedScenarioId}
                  onChange={(e) => handleLoadScenario(e.target.value)}
                  className="px-2 py-1 text-xs border border-slate-300 rounded bg-slate-50 text-slate-800 max-w-[180px]"
                >
                  <option value="">Cenários salvos ({scenarios.length})</option>
                  {scenarios.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                {selectedScenarioId && (
                  <button
                    type="button"
                    onClick={handleDeleteScenario}
                    title="Excluir cenário selecionado"
                    className="p-1 text-slate-400 hover:text-red-700 border border-slate-200 rounded bg-white"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}

                {isSavingScenario ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={scenarioNameInput}
                      onChange={(e) => setScenarioNameInput(e.target.value)}
                      placeholder="Nome do cenário..."
                      className="px-2 py-1 text-xs border border-blue-400 rounded bg-white text-slate-900 w-36 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleSaveScenarioConfirm}
                      className="px-2 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
                    >
                      Salvar
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsSavingScenario(false)}
                      className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setScenarioNameInput(rules.schoolProfile?.scenarioName || '');
                      setIsSavingScenario(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded transition-colors whitespace-nowrap"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5 text-slate-500" />
                    Salvar cenário
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={backupInputRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleRestoreJsonBackup(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => exportFullBackupJson(rules, matrix, schedule, scenarios)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-md transition-colors whitespace-nowrap"
              >
                <FileJson className="w-3.5 h-3.5 text-slate-500" />
                Backup .json
              </button>
              <button
                type="button"
                onClick={() => backupInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-md transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-slate-500" />
                Restaurar .json
              </button>

              {schedule && (
                <>
                  {totalLockedCount > 0 && (
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => handleGenerateSchedule('full')}
                      title="Ignora as travas e gera uma grade completamente nova"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-md transition-colors whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
                      Regerar Tudo
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={undoStack.length === 0}
                    onClick={handleUndo}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-200 rounded-md transition-colors whitespace-nowrap"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    Desfazer ({undoStack.length})
                  </button>

                  <button
                    type="button"
                    onClick={() => openPrintModal()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md transition-colors whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Imprimir / PDF
                  </button>

                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={handleExportExcel}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-md transition-colors whitespace-nowrap"
                  >
                    {isExporting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    Exportar Excel
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {workspaceNotice && (
          <div className="bg-blue-50 border border-blue-200 rounded-md px-3.5 py-2 text-xs text-blue-900 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-blue-700 shrink-0" />
              {workspaceNotice}
            </span>
            <button
              type="button"
              onClick={() => setWorkspaceNotice(null)}
              className="text-blue-700 hover:text-blue-900 font-medium underline"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Validation Strip when schedule is present */}
        {schedule && matrix && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 px-1">
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  Modo de Salas:{' '}
                  <strong className="text-slate-700">
                    {rules.roomMode === 'fixed'
                      ? 'Sala Fixa por Turma'
                      : rules.roomMode === 'hybrid'
                      ? 'Híbrido (Fixa + Especiais)'
                      : 'Salas Temáticas'}
                  </strong>
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums">{matrix.classes.length} turmas</span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums">{matrix.teachers.length} docentes</span>
                {totalLockedCount > 0 && (
                  <>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1 font-medium text-amber-700 tabular-nums">
                      <Lock className="w-3 h-3" />
                      {lockedLessonsCount} aula(s) e {lockedDutiesCount} bloco(s) travado(s)
                    </span>
                  </>
                )}
              </div>
              <span className="text-[11px] text-slate-400">
                Salvamento automático ativo neste navegador
              </span>
            </div>

            <ValidationStrip schedule={schedule} />
          </div>
        )}

        {/* Active Tab Content */}
        {activeTab === 'matriz' && (
          <ImportSetupView
            matrix={matrix}
            rules={rules}
            isLoadingFile={isLoadingFile}
            fileError={fileError}
            onUploadFile={handleUploadFile}
            onLoadReference={loadReferenceMatrix}
            onAssignTeacher={handleAssignTeacher}
            onQuickAssignTechnicalDefaults={handleQuickAssignTechnicalDefaults}
            onUpdateTeacher={handleUpdateTeacher}
            onUpdateRules={handleUpdateRules}
            onGenerateClick={() =>
              handleGenerateSchedule(
                schedule && totalLockedCount > 0 ? 'unlocked_only' : 'full'
              )
            }
          />
        )}

        {activeTab === 'professores' && schedule && matrix && (
          <TeacherMasterView
            schedule={schedule}
            teachers={matrix.teachers}
            rules={rules}
            onMoveTeacherLesson={handleExecuteClassMove}
            onMoveTeacherDuty={handleMoveTeacherDuty}
            onToggleLessonLock={handleToggleLessonLock}
            onToggleDutyLock={handleToggleDutyLock}
            onToggleBulkTeacherLock={handleToggleBulkTeacherLock}
            onOpenPrintTeachers={(teacherCode = '__ALL__') =>
              openPrintModal('teacher_card', teacherCode)
            }
          />
        )}

        {activeTab === 'turmas' && schedule && matrix && (
          <ClassGridView
            schedule={schedule}
            classes={matrix.classes}
            teachers={matrix.teachers}
            rules={rules}
            onExecuteClassMove={handleExecuteClassMove}
            onChangeLessonRoom={handleChangeLessonRoom}
            onToggleLessonLock={handleToggleLessonLock}
            onToggleBulkClassLock={handleToggleBulkClassLock}
          />
        )}

        {activeTab === 'salas' && schedule && matrix && (
          <RoomsOccupancyView
            schedule={schedule}
            classes={matrix.classes}
            rules={rules}
          />
        )}

        {activeTab === 'plantao' && schedule && matrix && (
          <DutyCoverageView
            schedule={schedule}
            teachers={matrix.teachers}
            classes={matrix.classes}
            rules={rules}
          />
        )}
      </main>

      {/* Print Modal rendered outside .no-print containers so .print-only prints cleanly on A4 */}
      {schedule && matrix && (
        <PrintReportModal
          isOpen={isPrintModalOpen}
          onClose={() => setIsPrintModalOpen(false)}
          schedule={schedule}
          teachers={matrix.teachers}
          classes={matrix.classes}
          rules={rules}
          initialLayoutMode={printLayoutMode}
          initialTeacherCode={printTeacherCode}
          initialClassId="__ALL__"
        />
      )}
    </div>
  );
}

export default App;
