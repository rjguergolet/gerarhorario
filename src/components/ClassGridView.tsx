import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  DoorOpen,
  GripVertical,
  Info,
  LayoutGrid,
  Lock,
  Unlock,
  User,
  X,
} from 'lucide-react';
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
  LessonAssignment,
  ScheduleResult,
  Shift,
  SwapEvaluation,
  TeacherProfile,
} from '../types/schedule';
import {
  evaluateClassSlotMove,
  getAllowedRoomsForDiscipline,
  isSlotValidForShift,
} from '../utils/validator';

interface ClassGridViewProps {
  schedule: ScheduleResult;
  classes: ClassGroup[];
  teachers: TeacherProfile[];
  rules: InstitutionalRulesConfig;
  onExecuteClassMove: (
    lessonAId: string,
    targetDay: number,
    targetSlot: number,
    evaluation: SwapEvaluation
  ) => void;
  onChangeLessonRoom: (lessonId: string, newRoomId: string) => void;
  onToggleLessonLock: (lessonId: string) => void;
  onToggleBulkClassLock: (classId: string, lock: boolean) => void;
}

type ClassViewMode = 'individual' | 'all';

export const ClassGridView: React.FC<ClassGridViewProps> = ({
  schedule,
  classes,
  teachers,
  rules,
  onExecuteClassMove,
  onChangeLessonRoom,
  onToggleLessonLock,
  onToggleBulkClassLock,
}) => {
  const [viewMode, setViewMode] = useState<ClassViewMode>('individual');
  const [selectedClassId, setSelectedClassId] = useState<string>(classes[0]?.id ?? '6A');
  const [shiftFilter, setShiftFilter] = useState<'all' | Shift>('all');
  const [dayFilter, setDayFilter] = useState<'all' | number>('all');
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(null);
  const [draggedLessonId, setDraggedLessonId] = useState<string | null>(null);

  const timeSlots = useMemo(() => getTimeSlots(rules), [rules]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.code, t])), [teachers]);

  const activeClass = useMemo(
    () => classes.find((c) => c.id === selectedClassId) ?? classes[0],
    [classes, selectedClassId]
  );

  const diurnoClasses = useMemo(() => classes.filter((c) => c.shift === 'diurno'), [classes]);
  const noturnoClasses = useMemo(() => classes.filter((c) => c.shift === 'noturno'), [classes]);

  const visibleAllClasses = useMemo(() => {
    if (shiftFilter === 'all') return classes;
    return classes.filter((c) => c.shift === shiftFilter);
  }, [classes, shiftFilter]);

  const classLessons = useMemo(
    () => schedule.lessons.filter((l) => l.classId === activeClass?.id),
    [schedule.lessons, activeClass]
  );

  const activeClassLockedCount = useMemo(
    () => classLessons.filter((l) => l.isLocked).length,
    [classLessons]
  );

  const lessonByClassDaySlot = useMemo(() => {
    const map = new Map<string, LessonAssignment>();
    for (const l of schedule.lessons) {
      map.set(`${l.classId}__${l.day}__${l.slot}`, l);
    }
    return map;
  }, [schedule.lessons]);

  const activeLesson = useMemo(() => {
    const id = draggedLessonId ?? selectedLessonId;
    if (!id) return null;
    return schedule.lessons.find((l) => l.id === id) ?? null;
  }, [draggedLessonId, selectedLessonId, schedule.lessons]);

  const classSlotsMeta = useMemo(() => {
    if (!activeClass) return [];
    return timeSlots.filter((s) =>
      activeClass.shift === 'diurno'
        ? s.isDiurnoClassSlot || s.isDiurnoMealSlot
        : s.isNoturnoClassSlot || s.isNoturnoMealSlot
    );
  }, [activeClass, timeSlots]);

  const masterSlotsMeta = useMemo(() => {
    if (shiftFilter === 'diurno') {
      return timeSlots.filter((s) => s.isDiurnoClassSlot || s.isDiurnoMealSlot);
    }
    if (shiftFilter === 'noturno') {
      return timeSlots.filter((s) => s.isNoturnoClassSlot || s.isNoturnoMealSlot);
    }
    return timeSlots;
  }, [shiftFilter, timeSlots]);

  const evaluationsMap = useMemo(() => {
    const map = new Map<string, SwapEvaluation>();
    if (!activeLesson) return map;
    const validSlots = timeSlots.filter((s) =>
      activeLesson.shift === 'diurno' ? s.isDiurnoClassSlot : s.isNoturnoClassSlot
    );
    for (let day = 0; day < 5; day++) {
      for (const sMeta of validSlots) {
        if (day === activeLesson.day && sMeta.slotIndex === activeLesson.slot) continue;
        const ev = evaluateClassSlotMove(
          schedule.lessons,
          schedule.duties,
          activeLesson,
          day,
          sMeta.slotIndex,
          teachers,
          rules
        );
        map.set(`${day}__${sMeta.slotIndex}`, ev);
      }
    }
    return map;
  }, [activeLesson, schedule.lessons, schedule.duties, teachers, rules, timeSlots]);

  const availableRoomsForSelected = useMemo(() => {
    if (!activeLesson || !disciplineUsesThematicRoom(activeLesson.discipline, rules)) return [];
    const allowed = getAllowedRoomsForDiscipline(activeLesson.discipline, rules);
    const busyRooms = new Set(
      schedule.lessons
        .filter(
          (l) =>
            l.id !== activeLesson.id &&
            l.day === activeLesson.day &&
            l.slot === activeLesson.slot &&
            disciplineUsesThematicRoom(l.discipline, rules)
        )
        .map((l) => l.roomId)
    );
    return allowed.map((roomId) => ({
      roomId,
      free: !busyRooms.has(roomId),
    }));
  }, [activeLesson, rules, schedule.lessons]);

  const handleSlotClick = (
    targetClassId: string,
    day: number,
    slot: number,
    lessonInCell?: LessonAssignment
  ) => {
    if (activeLesson && activeLesson.classId === targetClassId) {
      if (activeLesson.day === day && activeLesson.slot === slot) {
        setSelectedLessonId(null);
        return;
      }
      const ev = evaluationsMap.get(`${day}__${slot}`);
      if (ev?.valid) {
        onExecuteClassMove(activeLesson.id, day, slot, ev);
        setSelectedLessonId(null);
        return;
      }
    }

    if (lessonInCell && !lessonInCell.isLocked) {
      setSelectedLessonId(lessonInCell.id);
    } else if (activeLesson && activeLesson.classId !== targetClassId) {
      setSelectedLessonId(null);
    }
  };

  const visibleDays = dayFilter === 'all' ? [0, 1, 2, 3, 4] : [dayFilter];

  const diurnoTimeRange = `${timeSlots[0]?.shortTime ?? '07:00'} às ${
    timeSlots[7]?.label.split('-')[1]?.trim() ?? '14:00'
  }`;
  const noturnoTimeRange = `${timeSlots[8]?.shortTime ?? '14:20'} às ${
    timeSlots[15]?.label.split('-')[1]?.trim() ?? '21:20'
  }`;

  return (
    <div className="space-y-4">
      {/* Mode Switcher Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => {
                setViewMode('individual');
                setSelectedLessonId(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'individual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              Turma Individual
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('all');
                setSelectedLessonId(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Todas as Turmas ({classes.length})
            </button>
          </div>

          {viewMode === 'all' && (
            <>
              <select
                value={shiftFilter}
                onChange={(e) => setShiftFilter(e.target.value as 'all' | Shift)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-800"
              >
                <option value="all">Todos os turnos ({classes.length} turmas)</option>
                <option value="diurno">Diurno · Fundamental ({diurnoClasses.length})</option>
                <option value="noturno">Vesp./Noturno · Médio ({noturnoClasses.length})</option>
              </select>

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
            </>
          )}
        </div>

        <div className="text-xs text-slate-500">
          {activeLesson ? (
            <div className="flex flex-wrap items-center gap-2 bg-blue-50 border border-blue-200 rounded-md px-3 py-1 text-blue-900">
              <ArrowLeftRight className="w-3.5 h-3.5 text-blue-700 shrink-0" />
              <span className="font-semibold">
                {activeLesson.classId} · {activeLesson.discipline} (
                {activeLesson.teacherCode ?? 'Sem doc.'})
              </span>
              {availableRoomsForSelected.length > 0 && (
                <>
                  <span className="text-blue-400">·</span>
                  <label className="inline-flex items-center gap-1">
                    <DoorOpen className="w-3.5 h-3.5" />
                    <select
                      value={activeLesson.roomId}
                      onChange={(e) => onChangeLessonRoom(activeLesson.id, e.target.value)}
                      className="px-1.5 py-0.5 text-xs font-mono bg-white border border-blue-300 rounded text-slate-900"
                    >
                      {availableRoomsForSelected.map((r) => (
                        <option key={r.roomId} value={r.roomId} disabled={!r.free}>
                          {r.roomId} {r.free ? '' : '(Ocupada)'}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <button
                type="button"
                onClick={() => setSelectedLessonId(null)}
                className="ml-1 p-0.5 text-blue-700 hover:bg-blue-100 rounded"
                aria-label="Cancelar seleção"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <span>
              Clique ou arraste aulas destravadas (cadeado fixa a aula para regeração parcial)
            </span>
          )}
        </div>
      </div>

      {/* MODE 1: INDIVIDUAL CLASS */}
      {viewMode === 'individual' && (
        <div className="grid grid-cols-1 lg:grid-cols-[230px_1fr] gap-5 items-start">
          <aside className="bg-white border border-slate-200 rounded-lg p-3 space-y-4">
            <div>
              <div className="text-[11px] font-semibold text-slate-500 px-1.5 mb-1.5">
                Ensino Fundamental · Diurno ({diurnoClasses.length})
              </div>
              <div className="grid grid-cols-3 lg:grid-cols-2 gap-1">
                {diurnoClasses.map((cls) => {
                  const count = schedule.lessons.filter((l) => l.classId === cls.id).length;
                  const isActive = cls.id === activeClass?.id;
                  return (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() => {
                        setSelectedClassId(cls.id);
                        setSelectedLessonId(null);
                      }}
                      className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center justify-between transition-colors ${
                        isActive
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="font-mono font-semibold">{cls.name}</span>
                      <span
                        className={`font-mono text-[10px] tabular-nums ${
                          isActive
                            ? 'text-slate-300'
                            : count === 35
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-[11px] font-semibold text-slate-500 px-1.5 mb-1.5">
                Ensino Médio · Vesp./Noturno ({noturnoClasses.length})
              </div>
              <div className="grid grid-cols-3 lg:grid-cols-2 gap-1">
                {noturnoClasses.map((cls) => {
                  const count = schedule.lessons.filter((l) => l.classId === cls.id).length;
                  const isActive = cls.id === activeClass?.id;
                  return (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() => {
                        setSelectedClassId(cls.id);
                        setSelectedLessonId(null);
                      }}
                      className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center justify-between transition-colors ${
                        isActive
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="font-mono font-semibold">{cls.name}</span>
                      <span
                        className={`font-mono text-[10px] tabular-nums ${
                          isActive
                            ? 'text-slate-300'
                            : count === 35
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>

          {activeClass && (
            <div className="space-y-3 min-w-0">
              <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                  <span className="font-mono text-base">Turma {activeClass.name}</span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-medium text-slate-600">{activeClass.level}</span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-normal text-xs text-slate-500 tabular-nums">
                    {activeClass.shift === 'diurno' ? diurnoTimeRange : noturnoTimeRange} (
                    {classLessons.length}/35 aulas)
                  </span>
                  {rules.roomMode !== 'thematic' && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-xs font-medium text-slate-600">
                        {getFixedRoomForClass(activeClass.id)} (
                        {rules.roomMode === 'hybrid' ? 'Fixa + Esp.' : 'Fixa'})
                      </span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {activeClassLockedCount < classLessons.length ? (
                    <button
                      type="button"
                      onClick={() => onToggleBulkClassLock(activeClass.id, true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded transition-colors"
                    >
                      <Lock className="w-3.5 h-3.5 text-amber-600" />
                      Travar Turma ({activeClassLockedCount}/{classLessons.length})
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onToggleBulkClassLock(activeClass.id, false)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded transition-colors"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      Destravar Turma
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
                      {DAYS_OF_WEEK.map((dayName) => (
                        <th
                          key={dayName}
                          className="py-2.5 px-3 text-center font-semibold border-r border-slate-700 last:border-r-0"
                        >
                          {dayName}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {classSlotsMeta.map((slotMeta) => {
                      const isMeal = slotMeta.isDiurnoMealSlot || slotMeta.isNoturnoMealSlot;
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
                              className={`px-3 py-2.5 font-mono text-[11px] border-r border-slate-200 whitespace-nowrap tabular-nums ${
                                isMeal
                                  ? 'bg-amber-50 text-amber-900 font-semibold'
                                  : 'bg-slate-50 text-slate-700 font-medium'
                              }`}
                            >
                              <div>{slotMeta.label}</div>
                              <div className="text-[10px] font-sans text-slate-500">
                                {activeClass.shift === 'diurno'
                                  ? slotMeta.diurnoLabel
                                  : slotMeta.noturnoLabel}
                              </div>
                            </td>

                            {isMeal ? (
                              <td
                                colSpan={5}
                                className="bg-amber-50/70 text-center py-2 text-xs font-medium text-amber-900"
                              >
                                {slotMeta.isDiurnoMealSlot
                                  ? `Almoço dos Estudantes (${rules.timeStructure?.mealDurationMin ?? 50} min)`
                                  : `Jantar dos Estudantes (${rules.timeStructure?.mealDurationMin ?? 50} min)`}
                              </td>
                            ) : (
                              DAYS_OF_WEEK.map((dName, dayIdx) => {
                                const lesson = lessonByClassDaySlot.get(
                                  `${activeClass.id}__${dayIdx}__${slotMeta.slotIndex}`
                                );
                                const isSelected = activeLesson?.id === lesson?.id;
                                const ev =
                                  activeLesson &&
                                  activeLesson.classId === activeClass.id &&
                                  !isSelected
                                    ? evaluationsMap.get(`${dayIdx}__${slotMeta.slotIndex}`)
                                    : undefined;

                                const tProfile = lesson?.teacherCode
                                  ? teacherMap.get(lesson.teacherCode)
                                  : undefined;
                                const showThematicRoom =
                                  lesson && disciplineUsesThematicRoom(lesson.discipline, rules);

                                let cellStyle = 'bg-white hover:bg-slate-50';
                                let tooltip = '';

                                if (isSelected) {
                                  cellStyle =
                                    'bg-blue-100 ring-2 ring-inset ring-blue-600 cursor-grab';
                                  tooltip = 'Aula selecionada para troca ou arraste';
                                } else if (ev) {
                                  if (ev.valid) {
                                    cellStyle =
                                      'bg-emerald-50 ring-2 ring-inset ring-emerald-500 hover:bg-emerald-100 cursor-pointer';
                                    tooltip = ev.isSwap
                                      ? `Troca válida com ${lesson?.discipline} (${lesson?.teacherCode ?? 'Sem doc.'})`
                                      : `Mover para ${dName} ${slotMeta.shortTime}`;
                                  } else {
                                    cellStyle =
                                      'bg-red-50 ring-1 ring-inset ring-red-300 opacity-80';
                                    tooltip = ev.reason ?? 'Conflito detectado';
                                  }
                                } else if (lesson) {
                                  const area = inferDisciplineArea(lesson.discipline);
                                  const visual = getAreaVisualStyle(
                                    lesson.discipline.toUpperCase().includes('ELETIVA')
                                      ? 'Eletiva'
                                      : area
                                  );
                                  cellStyle = `${visual.bg} ${visual.text} ${
                                    lesson.isLocked
                                      ? 'ring-1 ring-inset ring-amber-400'
                                      : 'cursor-pointer hover:brightness-95'
                                  }`;
                                  tooltip = `${lesson.discipline} · ${
                                    tProfile?.fullName
                                      ? `${lesson.teacherCode} (${tProfile.fullName})`
                                      : lesson.teacherCode ?? 'Sem docente'
                                  }${lesson.isLocked ? ' [Travada]' : ''}`;
                                }

                                return (
                                  <td
                                    key={dayIdx}
                                    title={tooltip}
                                    draggable={Boolean(lesson && !lesson.isLocked)}
                                    onDragStart={() => {
                                      if (lesson && !lesson.isLocked) {
                                        setDraggedLessonId(lesson.id);
                                        setSelectedLessonId(lesson.id);
                                      }
                                    }}
                                    onDragEnd={() => setDraggedLessonId(null)}
                                    onDragOver={(e) => {
                                      if (activeLesson) e.preventDefault();
                                    }}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      if (activeLesson && ev?.valid) {
                                        onExecuteClassMove(
                                          activeLesson.id,
                                          dayIdx,
                                          slotMeta.slotIndex,
                                          ev
                                        );
                                        setSelectedLessonId(null);
                                        setDraggedLessonId(null);
                                      }
                                    }}
                                    onClick={() =>
                                      handleSlotClick(
                                        activeClass.id,
                                        dayIdx,
                                        slotMeta.slotIndex,
                                        lesson
                                      )
                                    }
                                    className={`p-2 border-r border-slate-200 last:border-r-0 align-top transition-colors relative group ${cellStyle}`}
                                  >
                                    {lesson ? (
                                      <div className="space-y-1 min-h-[48px] flex flex-col justify-between">
                                        <div className="flex items-start justify-between gap-1">
                                          <span className="font-semibold leading-tight text-slate-900">
                                            {lesson.discipline}
                                          </span>
                                          <div className="flex items-center gap-0.5 shrink-0">
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                onToggleLessonLock(lesson.id);
                                              }}
                                              title={
                                                lesson.isLocked
                                                  ? 'Destravar aula'
                                                  : 'Travar aula'
                                              }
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
                                            {!lesson.isLocked && (
                                              <GripVertical className="w-3.5 h-3.5 text-slate-400 opacity-0 group-hover:opacity-100" />
                                            )}
                                          </div>
                                        </div>
                                        <div className="flex items-center justify-between gap-1 text-[11px] font-mono">
                                          <span className="font-medium text-slate-700 truncate">
                                            {tProfile?.fullName
                                              ? `${lesson.teacherCode} (${tProfile.fullName.split(' ')[0]})`
                                              : lesson.teacherCode ?? 'SEM DOC.'}
                                          </span>
                                          {showThematicRoom && (
                                            <span className="px-1.5 py-0.5 rounded bg-white/80 border border-black/10 text-[10px] font-semibold text-slate-800 shrink-0">
                                              {lesson.roomId}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="min-h-[48px] flex items-center justify-center text-[11px] text-slate-400">
                                        {ev?.valid ? 'Mover aqui' : 'Livre'}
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
                              })
                            )}
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODE 2: ALL CLASSES TOGETHER */}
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
                  {visibleAllClasses.map((cls) => (
                    <th
                      key={cls.id}
                      onClick={() => {
                        setSelectedClassId(cls.id);
                        setViewMode('individual');
                        setSelectedLessonId(null);
                      }}
                      title="Clique para abrir visão individual desta turma"
                      className={`border-b border-r border-slate-700 px-2 py-2 text-center font-semibold min-w-[144px] cursor-pointer hover:bg-slate-800 transition-colors ${
                        activeLesson?.classId === cls.id ? 'bg-blue-900' : 'bg-slate-900'
                      }`}
                    >
                      <div className="font-mono text-xs tracking-tight">{cls.name}</div>
                      <div className="text-[10px] font-normal text-slate-300 mt-0.5">
                        {cls.shift === 'diurno' ? 'Diurno' : 'Noturno'} ·{' '}
                        {getFixedRoomForClass(cls.id)}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {visibleDays.map((day) => (
                  <React.Fragment key={day}>
                    {masterSlotsMeta.map((slotMeta) => {
                      const isMealRow = slotMeta.isDiurnoMealSlot || slotMeta.isNoturnoMealSlot;

                      return (
                        <React.Fragment key={`${day}_${slotMeta.slotIndex}`}>
                          {slotMeta.breakBefore && (
                            <tr className="bg-slate-100 border-b border-slate-200">
                              <td className="sticky left-0 z-10 bg-slate-100 border-r border-slate-200 px-2.5 py-1 font-semibold text-slate-500 text-[10px]">
                                {DAYS_OF_WEEK[day].slice(0, 3).toUpperCase()}
                              </td>
                              <td
                                colSpan={1 + visibleAllClasses.length}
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

                            {visibleAllClasses.map((cls) => {
                              const validSlotForCls = isSlotValidForShift(
                                slotMeta.slotIndex,
                                cls.shift
                              );
                              const isClsMeal =
                                (cls.shift === 'diurno' && slotMeta.isDiurnoMealSlot) ||
                                (cls.shift === 'noturno' && slotMeta.isNoturnoMealSlot);

                              const lesson = lessonByClassDaySlot.get(
                                `${cls.id}__${day}__${slotMeta.slotIndex}`
                              );

                              const isSelectedCell =
                                activeLesson?.classId === cls.id &&
                                activeLesson.day === day &&
                                activeLesson.slot === slotMeta.slotIndex;

                              const ev =
                                activeLesson &&
                                activeLesson.classId === cls.id &&
                                !isSelectedCell &&
                                validSlotForCls
                                  ? evaluationsMap.get(`${day}__${slotMeta.slotIndex}`)
                                  : undefined;

                              let cellClasses = 'bg-white';
                              let titleText = '';

                              if (isClsMeal) {
                                cellClasses = 'bg-amber-50/70 text-amber-800';
                              } else if (!validSlotForCls) {
                                cellClasses = 'bg-slate-50 text-slate-300';
                              } else if (isSelectedCell) {
                                cellClasses =
                                  'bg-blue-100 ring-2 ring-inset ring-blue-600 cursor-pointer';
                                titleText = 'Selecionado — clique para cancelar';
                              } else if (ev) {
                                if (ev.valid) {
                                  cellClasses =
                                    'bg-emerald-50 ring-2 ring-inset ring-emerald-500 cursor-pointer hover:bg-emerald-100';
                                  titleText = ev.isSwap ? 'Troca válida' : 'Mover aula aqui';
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
                                titleText = `${cls.name} · ${lesson.discipline} · ${
                                  lesson.teacherCode ?? 'Sem doc.'
                                }`;
                              }

                              return (
                                <td
                                  key={cls.id}
                                  title={titleText}
                                  onClick={() => {
                                    if (!validSlotForCls) return;
                                    handleSlotClick(cls.id, day, slotMeta.slotIndex, lesson);
                                  }}
                                  className={`border-r border-slate-200 px-1.5 py-1 align-middle transition-colors group ${cellClasses}`}
                                >
                                  {isClsMeal ? (
                                    <div className="text-center text-[10px] italic text-amber-800">
                                      {cls.shift === 'diurno' ? 'ALMOÇO' : 'JANTAR'}
                                    </div>
                                  ) : !validSlotForCls ? (
                                    <div className="text-center text-[10px] text-slate-300">—</div>
                                  ) : lesson ? (
                                    <div className="leading-tight">
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="truncate max-w-[116px] font-semibold text-[11px] text-slate-900">
                                          {lesson.discipline}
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
                                      <div className="font-mono text-[10px] text-slate-700 mt-0.5 truncate">
                                        {lesson.teacherCode ?? 'SEM DOC.'}
                                        {disciplineUsesThematicRoom(lesson.discipline, rules)
                                          ? ` · ${lesson.roomId}`
                                          : ''}
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="text-center text-[10px] text-slate-400">
                                      {ev?.valid ? 'Mover aqui' : ''}
                                    </div>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
