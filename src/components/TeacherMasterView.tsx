import React, { useMemo, useState } from 'react';
import { Info, LayoutGrid, Lock, Printer, Search, Unlock, User, X } from 'lucide-react';
import {
  DAYS_OF_WEEK,
  disciplineUsesThematicRoom,
  getAreaVisualStyle,
  getTimeSlots,
  inferDisciplineArea,
} from '../constants/timetable';
import {
  ATPCArea,
  InstitutionalRulesConfig,
  LessonAssignment,
  ScheduleResult,
  SwapEvaluation,
  TeacherDuty,
  TeacherProfile,
  TeacherShiftMode,
} from '../types/schedule';
import {
  TeacherDayMealDisplay,
  evaluateTeacherSlotMove,
  getTeacherDayMealDisplaySlots,
} from '../utils/validator';

interface TeacherMasterViewProps {
  schedule: ScheduleResult;
  teachers: TeacherProfile[];
  rules: InstitutionalRulesConfig;
  onMoveTeacherLesson: (
    lessonId: string,
    targetDay: number,
    targetSlot: number,
    evalResult: SwapEvaluation
  ) => void;
  onMoveTeacherDuty: (
    dutyId: string,
    targetDay: number,
    targetSlot: number,
    swapDutyId?: string
  ) => void;
  onToggleLessonLock: (lessonId: string) => void;
  onToggleDutyLock: (dutyId: string) => void;
  onToggleBulkTeacherLock: (teacherCode: string, lock: boolean) => void;
  onOpenPrintTeachers?: (teacherCode?: string) => void;
}

interface SelectedTeacherCell {
  teacherCode: string;
  day: number;
  slot: number;
  lesson?: LessonAssignment;
  duty?: TeacherDuty;
}

type TeacherViewMode = 'all' | 'individual';

export const TeacherMasterView: React.FC<TeacherMasterViewProps> = ({
  schedule,
  teachers,
  rules,
  onMoveTeacherLesson,
  onMoveTeacherDuty,
  onToggleLessonLock,
  onToggleDutyLock,
  onToggleBulkTeacherLock,
  onOpenPrintTeachers,
}) => {
  const [viewMode, setViewMode] = useState<TeacherViewMode>('all');
  const [selectedTeacherCode, setSelectedTeacherCode] = useState<string>(teachers[0]?.code ?? '');
  const [search, setSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState<'Todas' | ATPCArea>('Todas');
  const [shiftFilter, setShiftFilter] = useState<'Todos' | TeacherShiftMode>('Todos');
  const [dayFilter, setDayFilter] = useState<'all' | number>('all');
  const [selected, setSelected] = useState<SelectedTeacherCell | null>(null);

  const timeSlots = useMemo(() => getTimeSlots(rules), [rules]);

  const filteredTeachers = useMemo(() => {
    const q = search.trim().toUpperCase();
    return teachers.filter((t) => {
      if (areaFilter !== 'Todas' && t.area !== areaFilter) return false;
      if (shiftFilter !== 'Todos' && t.shiftMode !== shiftFilter) return false;
      if (
        q &&
        !t.code.toUpperCase().includes(q) &&
        !(t.fullName?.toUpperCase().includes(q) ?? false) &&
        !t.disciplines.some((d) => d.toUpperCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [teachers, search, areaFilter, shiftFilter]);

  const activeIndividualTeacher = useMemo(() => {
    return (
      filteredTeachers.find((t) => t.code === selectedTeacherCode) ??
      teachers.find((t) => t.code === selectedTeacherCode) ??
      filteredTeachers[0] ??
      teachers[0]
    );
  }, [filteredTeachers, teachers, selectedTeacherCode]);

  const lessonMap = useMemo(() => {
    const m = new Map<string, LessonAssignment>();
    for (const l of schedule.lessons) {
      if (l.teacherCode) {
        m.set(`${l.teacherCode}__${l.day}__${l.slot}`, l);
      }
    }
    return m;
  }, [schedule.lessons]);

  const dutyMap = useMemo(() => {
    const m = new Map<string, TeacherDuty>();
    for (const d of schedule.duties) {
      m.set(`${d.teacherCode}__${d.day}__${d.slot}`, d);
    }
    return m;
  }, [schedule.duties]);

  const metricMap = useMemo(() => {
    const m = new Map(schedule.validation.teacherMetrics.map((item) => [item.teacherCode, item]));
    return m;
  }, [schedule.validation.teacherMetrics]);

  const mealDisplayMap = useMemo(() => {
    const m = new Map<string, TeacherDayMealDisplay>();
    for (const t of teachers) {
      for (let d = 0; d < 5; d++) {
        m.set(
          `${t.code}__${d}`,
          getTeacherDayMealDisplaySlots(
            t,
            d,
            (slotIdx) =>
              lessonMap.has(`${t.code}__${d}__${slotIdx}`) ||
              dutyMap.has(`${t.code}__${d}__${slotIdx}`),
            timeSlots
          )
        );
      }
    }
    return m;
  }, [teachers, lessonMap, dutyMap, timeSlots]);

  const evaluations = useMemo(() => {
    const map = new Map<string, SwapEvaluation>();
    if (!selected) return map;
    for (let d = 0; d < 5; d++) {
      for (const sMeta of timeSlots) {
        if (d === selected.day && sMeta.slotIndex === selected.slot) continue;
        const ev = evaluateTeacherSlotMove(
          schedule.lessons,
          schedule.duties,
          selected.teacherCode,
          selected.day,
          selected.slot,
          d,
          sMeta.slotIndex,
          teachers,
          rules
        );
        map.set(`${d}__${sMeta.slotIndex}`, ev);
      }
    }
    return map;
  }, [selected, schedule.lessons, schedule.duties, teachers, rules, timeSlots]);

  const visibleDays = dayFilter === 'all' ? [0, 1, 2, 3, 4] : [dayFilter];

  const handleCellClick = (
    teacherCode: string,
    day: number,
    slot: number,
    lesson?: LessonAssignment,
    duty?: TeacherDuty
  ) => {
    if (selected && selected.teacherCode === teacherCode) {
      if (selected.day === day && selected.slot === slot) {
        setSelected(null);
        return;
      }
      const ev = evaluations.get(`${day}__${slot}`);
      if (ev?.valid) {
        if (selected.lesson) {
          onMoveTeacherLesson(selected.lesson.id, day, slot, ev);
        } else if (selected.duty) {
          onMoveTeacherDuty(selected.duty.id, day, slot, ev.swapLessonId);
        }
        setSelected(null);
        return;
      }
      if (
        (lesson && !lesson.isLocked) ||
        (duty && (duty.type === 'TUTORIA' || duty.type === 'INT_DIRIGIDO') && !duty.isLocked)
      ) {
        setSelected({ teacherCode, day, slot, lesson, duty });
      } else {
        setSelected(null);
      }
      return;
    }

    if (
      (lesson && !lesson.isLocked) ||
      (duty && (duty.type === 'TUTORIA' || duty.type === 'INT_DIRIGIDO') && !duty.isLocked)
    ) {
      setSelected({ teacherCode, day, slot, lesson, duty });
    } else {
      setSelected(null);
    }
  };

  const individualTimeSlots = useMemo(() => {
    if (!activeIndividualTeacher) return timeSlots;
    return timeSlots.filter((s) => {
      const inRange =
        activeIndividualTeacher.shiftMode === 'diurno'
          ? s.slotIndex <= 9
          : activeIndividualTeacher.shiftMode === 'noturno'
          ? s.slotIndex >= 6
          : true;
      if (inRange) return true;
      return DAYS_OF_WEEK.some((_, dIdx) => {
        const meal = mealDisplayMap.get(`${activeIndividualTeacher.code}__${dIdx}`);
        return (
          lessonMap.has(`${activeIndividualTeacher.code}__${dIdx}__${s.slotIndex}`) ||
          dutyMap.has(`${activeIndividualTeacher.code}__${dIdx}__${s.slotIndex}`) ||
          meal?.almocoSlot === s.slotIndex ||
          meal?.jantarSlot === s.slotIndex
        );
      });
    });
  }, [activeIndividualTeacher, timeSlots, mealDisplayMap, lessonMap, dutyMap]);

  const activeTeacherLockedStats = useMemo(() => {
    if (!activeIndividualTeacher) return { total: 0, locked: 0 };
    const tLessons = schedule.lessons.filter(
      (l) => l.teacherCode === activeIndividualTeacher.code
    );
    const lockedCount = tLessons.filter((l) => l.isLocked).length;
    return { total: tLessons.length, locked: lockedCount };
  }, [activeIndividualTeacher, schedule.lessons]);

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => {
                setViewMode('individual');
                setSelected(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'individual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              Professor Individual
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('all');
                setSelected(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Todos os Professores ({teachers.length})
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar código, nome ou disciplina..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-900 w-56 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <select
            value={areaFilter}
            onChange={(e) => setAreaFilter(e.target.value as 'Todas' | ATPCArea)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-800"
          >
            <option value="Todas">Todas as áreas</option>
            <option value="Linguagens">Linguagens</option>
            <option value="Humanas">Humanas</option>
            <option value="Exatas">Exatas</option>
          </select>

          <select
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value as 'Todos' | TeacherShiftMode)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-800"
          >
            <option value="Todos">Todos os turnos</option>
            <option value="diurno">Exclusivo Diurno</option>
            <option value="noturno">Exclusivo Noturno</option>
            <option value="ambos">Cruzam Turnos</option>
          </select>

          {viewMode === 'all' && (
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => setDayFilter('all')}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  dayFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Semana
              </button>
              {DAYS_OF_WEEK.map((dName, dIdx) => (
                <button
                  key={dName}
                  type="button"
                  onClick={() => setDayFilter(dIdx)}
                  className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    dayFilter === dIdx ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {dName.slice(0, 3)}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="text-xs text-slate-500">
          {selected ? (
            <div className="flex items-center gap-2 text-blue-800 bg-blue-50 border border-blue-200 rounded px-2.5 py-1">
              <span>
                Editando <strong className="font-mono">{selected.teacherCode}</strong> ·{' '}
                {DAYS_OF_WEEK[selected.day]} {timeSlots[selected.slot]?.shortTime} — clique em uma
                célula verde para mover/trocar
              </span>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="p-0.5 hover:bg-blue-100 rounded"
                aria-label="Cancelar edição"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <span>
              Clique em aula destravada para mover ou no cadeado para fixar antes de regerar
            </span>
          )}
        </div>
      </div>

      {/* MODE 1: INDIVIDUAL TEACHER WEEKLY GRID */}
      {viewMode === 'individual' && activeIndividualTeacher && (
        <div className="grid grid-cols-1 lg:grid-cols-[250px_1fr] gap-5 items-start">
          <aside className="bg-white border border-slate-200 rounded-lg p-3 space-y-2 max-h-[72vh] overflow-y-auto">
            <div className="text-[11px] font-semibold text-slate-500 px-1.5">
              Docentes ({filteredTeachers.length})
            </div>
            <div className="space-y-1">
              {filteredTeachers.map((t) => {
                const isActive = t.code === activeIndividualTeacher.code;
                const m = metricMap.get(t.code);
                return (
                  <button
                    key={t.code}
                    type="button"
                    onClick={() => {
                      setSelectedTeacherCode(t.code);
                      setSelected(null);
                    }}
                    className={`w-full px-2.5 py-2 rounded text-left text-xs transition-colors flex items-center justify-between gap-2 ${
                      isActive
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-50 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold truncate">{t.code}</div>
                      {t.fullName && (
                        <div
                          className={`text-[10px] truncate ${
                            isActive ? 'text-slate-200' : 'text-slate-700'
                          }`}
                        >
                          {t.fullName}
                        </div>
                      )}
                      <div
                        className={`text-[10px] truncate ${
                          isActive ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {t.area} ·{' '}
                        {t.shiftMode === 'ambos'
                          ? 'Híbrido'
                          : t.shiftMode === 'diurno'
                          ? 'Diurno'
                          : 'Noturno'}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-[11px] tabular-nums shrink-0 ${
                        isActive ? 'text-slate-200' : 'text-slate-600'
                      }`}
                    >
                      {m ? m.assignedLessons : t.totalLessons}a
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>

          <div className="space-y-3 min-w-0">
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                <span className="font-mono text-base">{activeIndividualTeacher.code}</span>
                {activeIndividualTeacher.fullName && (
                  <>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-sm font-semibold text-slate-800">
                      {activeIndividualTeacher.fullName}
                    </span>
                  </>
                )}
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="font-medium text-slate-600">{activeIndividualTeacher.area}</span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="font-normal text-xs text-slate-500 tabular-nums">
                  {activeIndividualTeacher.diurnoLessons}D +{' '}
                  {activeIndividualTeacher.noturnoLessons}N = {activeIndividualTeacher.totalLessons}{' '}
                  aulas
                </span>
                {metricMap.get(activeIndividualTeacher.code) && (
                  <>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-xs font-normal text-slate-500 tabular-nums">
                      {metricMap.get(activeIndividualTeacher.code)!.gapsCount} janelas ·{' '}
                      {metricMap.get(activeIndividualTeacher.code)!.mealOkAllDays
                        ? '1h Refeição OK'
                        : 'Refeição violada'}
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onOpenPrintTeachers && (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenPrintTeachers('__ALL__')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Imprimir / PDF Todos ({teachers.length} págs.)
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenPrintTeachers(activeIndividualTeacher.code)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded transition-colors"
                    >
                      <Printer className="w-3.5 h-3.5 text-slate-500" />
                      Só este docente
                    </button>
                  </>
                )}
                {activeTeacherLockedStats.locked < activeTeacherLockedStats.total ? (
                  <button
                    type="button"
                    onClick={() => onToggleBulkTeacherLock(activeIndividualTeacher.code, true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded transition-colors"
                  >
                    <Lock className="w-3.5 h-3.5 text-amber-600" />
                    Travar Docente ({activeTeacherLockedStats.locked}/{activeTeacherLockedStats.total})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleBulkTeacherLock(activeIndividualTeacher.code, false)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded transition-colors"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Destravar Docente
                  </button>
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full border-collapse text-xs min-w-[760px]">
                <thead>
                  <tr className="bg-slate-900 text-white">
                    <th className="py-2.5 px-3 text-left font-semibold w-32 border-r border-slate-700">
                      Horário
                    </th>
                    {DAYS_OF_WEEK.map((dName) => (
                      <th
                        key={dName}
                        className="py-2.5 px-3 text-center font-semibold border-r border-slate-700 last:border-r-0"
                      >
                        {dName}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {individualTimeSlots.map((slotMeta) => {
                    const isMealRow = slotMeta.isDiurnoMealSlot || slotMeta.isNoturnoMealSlot;
                    return (
                      <React.Fragment key={slotMeta.slotIndex}>
                        {slotMeta.breakBefore && (
                          <tr className="bg-slate-100 border-b border-slate-200">
                            <td
                              colSpan={6}
                              className="py-1 px-3 text-[11px] font-medium text-slate-600 text-center"
                            >
                              {slotMeta.breakBefore}
                            </td>
                          </tr>
                        )}

                        <tr className="border-b border-slate-200 last:border-b-0">
                          <td
                            className={`px-3 py-2 font-mono text-[11px] border-r border-slate-200 whitespace-nowrap tabular-nums ${
                              isMealRow
                                ? 'bg-amber-50 text-amber-900 font-semibold'
                                : 'bg-slate-50 text-slate-700 font-medium'
                            }`}
                          >
                            {slotMeta.label}
                          </td>

                          {DAYS_OF_WEEK.map((_, dayIdx) => {
                            const k = `${activeIndividualTeacher.code}__${dayIdx}__${slotMeta.slotIndex}`;
                            const lesson = lessonMap.get(k);
                            const duty = dutyMap.get(k);
                            const isLockedCell = Boolean(lesson?.isLocked || duty?.isLocked);

                            const isSelectedCell =
                              selected?.teacherCode === activeIndividualTeacher.code &&
                              selected.day === dayIdx &&
                              selected.slot === slotMeta.slotIndex;

                            const ev =
                              selected?.teacherCode === activeIndividualTeacher.code &&
                              !isSelectedCell
                                ? evaluations.get(`${dayIdx}__${slotMeta.slotIndex}`)
                                : undefined;

                            const win = activeIndividualTeacher.dailyWindows?.[dayIdx];
                            const isBlockedSlot =
                              activeIndividualTeacher.slotAvailability?.[
                                `${dayIdx}_${slotMeta.slotIndex}`
                              ] === 'blocked';
                            const isOutsideWindow = Boolean(
                              isBlockedSlot ||
                                (win?.enabled &&
                                  (win.startMin < 0 ||
                                    win.endMin < 0 ||
                                    slotMeta.startMin < win.startMin ||
                                    slotMeta.endMin > win.endMin))
                            );

                            const dayMeal = mealDisplayMap.get(
                              `${activeIndividualTeacher.code}__${dayIdx}`
                            );
                            const isAlmocoCell =
                              !lesson && !duty && !isOutsideWindow && dayMeal?.almocoSlot === slotMeta.slotIndex;
                            const isJantarCell =
                              !lesson && !duty && !isOutsideWindow && dayMeal?.jantarSlot === slotMeta.slotIndex;

                            let cellClasses = 'bg-white hover:bg-slate-50/80';
                            let titleText = '';

                            if (isSelectedCell) {
                              cellClasses =
                                'bg-blue-100 ring-2 ring-inset ring-blue-600 cursor-pointer';
                              titleText = 'Selecionado — clique para cancelar';
                            } else if (ev) {
                              if (ev.valid) {
                                cellClasses =
                                  'bg-emerald-50 ring-2 ring-inset ring-emerald-500 cursor-pointer hover:bg-emerald-100';
                                titleText = ev.isSwap
                                  ? 'Válido para troca direta'
                                  : 'Válido para mover aula';
                              } else {
                                cellClasses = 'bg-red-50/70 opacity-75 cursor-not-allowed';
                                titleText = ev.reason ?? 'Horário indisponível';
                              }
                            } else if (lesson) {
                              const area = inferDisciplineArea(lesson.discipline);
                              const st = getAreaVisualStyle(
                                lesson.discipline.toUpperCase().includes('ELETIVA')
                                  ? 'Eletiva'
                                  : area
                              );
                              cellClasses = `${st.bg} ${st.text} ${
                                lesson.isLocked ? 'ring-1 ring-inset ring-amber-400' : 'cursor-pointer hover:brightness-95'
                              }`;
                              titleText = `${lesson.classId} · ${lesson.discipline}${
                                lesson.isLocked ? ' (Travada)' : ''
                              }`;
                            } else if (duty) {
                              const isMealDuty =
                                duty.type === 'TUTORIA' || duty.type === 'INT_DIRIGIDO';
                              cellClasses = isMealDuty
                                ? `bg-teal-50 text-teal-900 ${
                                    duty.isLocked ? 'ring-1 ring-inset ring-amber-400' : 'cursor-pointer hover:bg-teal-100'
                                  }`
                                : 'bg-indigo-50 text-indigo-900';
                              titleText = duty.label;
                            } else if (isOutsideWindow) {
                              cellClasses = 'bg-slate-100 text-slate-400';
                              titleText = isBlockedSlot
                                ? 'Horário bloqueado na matriz de disponibilidade'
                                : win && win.startMin < 0
                                ? 'Folga configurada neste dia'
                                : 'Fora do horário de trabalho configurado';
                            } else if (isAlmocoCell || isJantarCell) {
                              cellClasses = 'bg-amber-50/80 text-amber-900';
                              titleText = isAlmocoCell
                                ? 'Horário de Almoço do(a) Docente'
                                : 'Horário de Jantar do(a) Docente';
                            }

                            const canLockDuty =
                              duty && (duty.type === 'TUTORIA' || duty.type === 'INT_DIRIGIDO');

                            return (
                              <td
                                key={dayIdx}
                                title={titleText}
                                onClick={() =>
                                  handleCellClick(
                                    activeIndividualTeacher.code,
                                    dayIdx,
                                    slotMeta.slotIndex,
                                    lesson,
                                    duty
                                  )
                                }
                                className={`p-2 border-r border-slate-200 last:border-r-0 align-middle transition-colors group relative ${cellClasses}`}
                              >
                                {lesson ? (
                                  <div className="min-h-[38px] flex flex-col justify-between">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-mono font-bold text-xs text-slate-900">
                                        {lesson.classId}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onToggleLessonLock(lesson.id);
                                        }}
                                        title={lesson.isLocked ? 'Destravar aula' : 'Travar aula'}
                                        className={`p-0.5 rounded transition-opacity ${
                                          lesson.isLocked
                                            ? 'opacity-100 text-amber-700 bg-amber-100/80'
                                            : 'opacity-0 group-hover:opacity-100 text-slate-400 hover:text-slate-700'
                                        }`}
                                      >
                                        {lesson.isLocked ? (
                                          <Lock className="w-3 h-3" />
                                        ) : (
                                          <Unlock className="w-3 h-3" />
                                        )}
                                      </button>
                                    </div>
                                    <div className="text-[11px] font-medium leading-tight">
                                      {lesson.discipline}
                                    </div>
                                    {disciplineUsesThematicRoom(lesson.discipline, rules) && (
                                      <div className="text-[10px] font-mono opacity-75">
                                        {lesson.roomId}
                                      </div>
                                    )}
                                  </div>
                                ) : duty ? (
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-center font-semibold text-[11px] flex-1">
                                      {duty.label}
                                    </span>
                                    {canLockDuty && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onToggleDutyLock(duty.id);
                                        }}
                                        title={duty.isLocked ? 'Destravar dever' : 'Travar dever'}
                                        className={`p-0.5 rounded transition-opacity ${
                                          isLockedCell
                                            ? 'opacity-100 text-amber-700 bg-amber-100/80'
                                            : 'opacity-0 group-hover:opacity-100 text-teal-600'
                                        }`}
                                      >
                                        {isLockedCell ? (
                                          <Lock className="w-3 h-3" />
                                        ) : (
                                          <Unlock className="w-3 h-3" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                ) : isOutsideWindow ? (
                                  <div className="text-center text-[10px] text-slate-400">
                                    {isBlockedSlot
                                      ? 'BLOQ.'
                                      : win && win.startMin < 0
                                      ? 'FOLGA'
                                      : '—'}
                                  </div>
                                ) : isAlmocoCell ? (
                                  <div className="text-center text-[10px] font-semibold text-amber-900">
                                    ALMOÇO
                                  </div>
                                ) : isJantarCell ? (
                                  <div className="text-center text-[10px] font-semibold text-amber-900">
                                    JANTAR
                                  </div>
                                ) : (
                                  <div className="min-h-[38px] flex items-center justify-center text-[11px] text-slate-400">
                                    {ev?.valid ? 'Mover aqui' : ''}
                                  </div>
                                )}

                                {ev && !ev.valid && ev.reason && (
                                  <div className="mt-1 flex items-start gap-1 text-[10px] text-red-700 leading-tight">
                                    <Info className="w-3 h-3 shrink-0 mt-0.5" />
                                    <span className="line-clamp-2">{ev.reason}</span>
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODE 2: ALL TEACHERS MASTER MATRIX */}
      {viewMode === 'all' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-auto matrix-scroll max-h-[72vh]">
            <table className="border-collapse text-[11px] w-max min-w-full">
              <thead className="sticky top-0 z-20 bg-slate-900 text-white">
                <tr>
                  <th className="sticky left-0 z-30 bg-slate-900 border-b border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold w-24 min-w-[96px]">
                    Dia
                  </th>
                  <th className="sticky left-[96px] z-30 bg-slate-900 border-b border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold w-28 min-w-[112px]">
                    Horário
                  </th>
                  {filteredTeachers.map((t) => {
                    const hasCustomWin = Boolean(
                      t.dailyWindows && Object.values(t.dailyWindows).some((w) => w?.enabled)
                    );
                    return (
                      <th
                        key={t.code}
                        onClick={() => {
                          setSelectedTeacherCode(t.code);
                          setViewMode('individual');
                          setSelected(null);
                        }}
                        title={
                          t.fullName
                            ? `${t.fullName} — Clique para abrir visão individual`
                            : 'Clique para abrir visão individual deste docente'
                        }
                        className={`border-b border-r border-slate-700 px-2 py-2 text-center font-semibold min-w-[142px] cursor-pointer hover:bg-slate-800 transition-colors ${
                          selected?.teacherCode === t.code ? 'bg-blue-900' : 'bg-slate-900'
                        }`}
                      >
                        <div className="font-mono text-xs tracking-tight">{t.code}</div>
                        {t.fullName && (
                          <div className="text-[10px] font-medium text-slate-200 truncate max-w-[132px]">
                            {t.fullName}
                          </div>
                        )}
                        <div className="text-[10px] font-normal text-slate-400 mt-0.5">
                          {t.area} ·{' '}
                          {t.shiftMode === 'ambos'
                            ? 'Cruz.'
                            : t.shiftMode === 'diurno'
                            ? 'Diurno'
                            : 'Noturno'}
                          {hasCustomWin ? ' · Fixo' : ''}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody>
                {visibleDays.map((day) => (
                  <React.Fragment key={day}>
                    {timeSlots.map((slotMeta) => {
                      const isMealRow = slotMeta.isDiurnoMealSlot || slotMeta.isNoturnoMealSlot;

                      return (
                        <React.Fragment key={`${day}_${slotMeta.slotIndex}`}>
                          {slotMeta.breakBefore && (
                            <tr className="bg-slate-100 border-b border-slate-200">
                              <td className="sticky left-0 z-10 bg-slate-100 border-r border-slate-200 px-2.5 py-1 font-semibold text-slate-500 text-[10px]">
                                {DAYS_OF_WEEK[day].slice(0, 3).toUpperCase()}
                              </td>
                              <td
                                colSpan={1 + filteredTeachers.length}
                                className="px-2.5 py-1 text-[10px] font-medium text-slate-500"
                              >
                                {slotMeta.breakBefore}
                              </td>
                            </tr>
                          )}

                          <tr className="border-b border-slate-200">
                            <td className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 px-2.5 py-1.5 font-semibold text-slate-700 whitespace-nowrap">
                              {DAYS_OF_WEEK[day]}
                            </td>
                            <td
                              className={`sticky left-[96px] z-10 border-r border-slate-200 px-2.5 py-1.5 font-mono text-[11px] whitespace-nowrap tabular-nums ${
                                isMealRow
                                  ? 'bg-amber-50 text-amber-900 font-semibold'
                                  : 'bg-slate-50 text-slate-700'
                              }`}
                            >
                              {slotMeta.label}
                            </td>

                            {filteredTeachers.map((t) => {
                              const k = `${t.code}__${day}__${slotMeta.slotIndex}`;
                              const lesson = lessonMap.get(k);
                              const duty = dutyMap.get(k);

                              const isSelectedCell =
                                selected?.teacherCode === t.code &&
                                selected.day === day &&
                                selected.slot === slotMeta.slotIndex;

                              const ev =
                                selected?.teacherCode === t.code && !isSelectedCell
                                  ? evaluations.get(`${day}__${slotMeta.slotIndex}`)
                                  : undefined;

                              const win = t.dailyWindows?.[day];
                              const isBlocked =
                                t.slotAvailability?.[`${day}_${slotMeta.slotIndex}`] === 'blocked';
                              const isOutsideWindow = Boolean(
                                isBlocked ||
                                  (win?.enabled &&
                                    (win.startMin < 0 ||
                                      win.endMin < 0 ||
                                      slotMeta.startMin < win.startMin ||
                                      slotMeta.endMin > win.endMin))
                              );

                              const dayMeal = mealDisplayMap.get(`${t.code}__${day}`);
                              const isAlmocoCell =
                                !lesson && !duty && !isOutsideWindow && dayMeal?.almocoSlot === slotMeta.slotIndex;
                              const isJantarCell =
                                !lesson && !duty && !isOutsideWindow && dayMeal?.jantarSlot === slotMeta.slotIndex;

                              let cellClasses = 'bg-white hover:bg-slate-50/80';
                              let titleText = '';

                              if (isSelectedCell) {
                                cellClasses =
                                  'bg-blue-100 ring-2 ring-inset ring-blue-600 cursor-pointer';
                                titleText = 'Selecionado — clique para cancelar';
                              } else if (ev) {
                                if (ev.valid) {
                                  cellClasses =
                                    'bg-emerald-50 ring-2 ring-inset ring-emerald-500 cursor-pointer hover:bg-emerald-100';
                                  titleText = ev.isSwap
                                    ? 'Válido para troca direta'
                                    : 'Válido para mover aula';
                                } else {
                                  cellClasses = 'bg-red-50/70 opacity-75 cursor-not-allowed';
                                  titleText = ev.reason ?? 'Horário indisponível';
                                }
                              } else if (lesson) {
                                const area = inferDisciplineArea(lesson.discipline);
                                const st = getAreaVisualStyle(
                                  lesson.discipline.toUpperCase().includes('ELETIVA')
                                    ? 'Eletiva'
                                    : area
                                );
                                cellClasses = `${st.bg} ${st.text} ${
                                  lesson.isLocked
                                    ? 'ring-1 ring-inset ring-amber-400'
                                    : 'cursor-pointer hover:brightness-95'
                                }`;
                                titleText = `${lesson.classId} · ${lesson.discipline}${
                                  lesson.isLocked ? ' (Travada)' : ''
                                }`;
                              } else if (duty) {
                                const isMealDuty =
                                  duty.type === 'TUTORIA' || duty.type === 'INT_DIRIGIDO';
                                cellClasses = isMealDuty
                                  ? 'bg-teal-50 text-teal-900 cursor-pointer hover:bg-teal-100'
                                  : 'bg-indigo-50 text-indigo-900';
                                titleText = duty.label;
                              } else if (isOutsideWindow) {
                                cellClasses = 'bg-slate-100 text-slate-400';
                                titleText = isBlocked
                                  ? 'Horário bloqueado na matriz de disponibilidade'
                                  : win && win.startMin < 0
                                  ? 'Folga configurada neste dia'
                                  : 'Fora do horário de trabalho configurado';
                              } else if (isAlmocoCell || isJantarCell) {
                                cellClasses = 'bg-amber-50/80 text-amber-900';
                                titleText = isAlmocoCell
                                  ? 'Horário de Almoço do(a) Docente'
                                  : 'Horário de Jantar do(a) Docente';
                              }

                              return (
                                <td
                                  key={t.code}
                                  onClick={() =>
                                    handleCellClick(t.code, day, slotMeta.slotIndex, lesson, duty)
                                  }
                                  title={titleText}
                                  className={`border-r border-slate-200 px-1.5 py-1 align-middle transition-colors group ${cellClasses}`}
                                >
                                  {lesson ? (
                                    <div className="leading-tight">
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="font-mono font-bold text-[11px]">
                                          {lesson.classId}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onToggleLessonLock(lesson.id);
                                          }}
                                          title={lesson.isLocked ? 'Destravar' : 'Travar'}
                                          className={`p-0.5 rounded ${
                                            lesson.isLocked
                                              ? 'opacity-100 text-amber-700'
                                              : 'opacity-0 group-hover:opacity-100 text-slate-400 hover:text-slate-700'
                                          }`}
                                        >
                                          {lesson.isLocked ? (
                                            <Lock className="w-2.5 h-2.5" />
                                          ) : (
                                            <Unlock className="w-2.5 h-2.5" />
                                          )}
                                        </button>
                                      </div>
                                      <div className="truncate max-w-[126px] text-[10px] font-medium mt-0.5">
                                        {lesson.discipline}
                                      </div>
                                    </div>
                                  ) : duty ? (
                                    <div className="text-center font-semibold text-[10px] tracking-tight">
                                      {duty.label}
                                    </div>
                                  ) : isAlmocoCell ? (
                                    <div className="text-center text-[10px] font-semibold text-amber-900">
                                      ALMOÇO
                                    </div>
                                  ) : isJantarCell ? (
                                    <div className="text-center text-[10px] font-semibold text-amber-900">
                                      JANTAR
                                    </div>
                                  ) : null}
                                </td>
                              );
                            })}
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </React.Fragment>
                ))}

                {/* Summary Footer Rows */}
                <tr className="bg-slate-100 border-t-2 border-slate-300 font-semibold text-slate-900">
                  <td
                    colSpan={2}
                    className="sticky left-0 z-10 bg-slate-100 border-r border-slate-300 px-2.5 py-2 text-right"
                  >
                    Aulas / ATPC / Tut.+Int. / Janelas
                  </td>
                  {filteredTeachers.map((t) => {
                    const m = metricMap.get(t.code);
                    return (
                      <td
                        key={t.code}
                        className="border-r border-slate-200 px-2 py-2 text-center font-mono tabular-nums text-[11px]"
                      >
                        {m ? (
                          <div>
                            <span>
                              {m.assignedLessons}a · {m.atpcSlots}f ·{' '}
                              {m.tutoriaSlots + m.intDirigidoSlots}t · {m.gapsCount}j
                            </span>
                            <div
                              className={`text-[10px] ${
                                m.mealOkAllDays ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {m.mealOkAllDays ? '1h Refeição OK' : 'Refeição violada'}
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
