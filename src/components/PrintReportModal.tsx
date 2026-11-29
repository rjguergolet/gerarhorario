import React, { useEffect, useMemo, useState } from 'react';
import { Printer, X } from 'lucide-react';
import {
  DAYS_OF_WEEK,
  disciplineUsesThematicRoom,
  getFixedRoomForClass,
  getTimeSlots,
} from '../constants/timetable';
import {
  ClassGroup,
  InstitutionalRulesConfig,
  ScheduleResult,
  TeacherProfile,
} from '../types/schedule';
import { getTeacherDayMealDisplaySlots } from '../utils/validator';

export type PrintLayoutMode = 'door_card' | 'teacher_card' | 'patio_scale';

interface PrintReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  schedule: ScheduleResult;
  teachers: TeacherProfile[];
  classes: ClassGroup[];
  rules: InstitutionalRulesConfig;
  initialLayoutMode?: PrintLayoutMode;
  initialTeacherCode?: string;
  initialClassId?: string;
}

export const PrintReportModal: React.FC<PrintReportModalProps> = ({
  isOpen,
  onClose,
  schedule,
  teachers,
  classes,
  rules,
  initialLayoutMode = 'door_card',
  initialTeacherCode = '__ALL__',
  initialClassId = '__ALL__',
}) => {
  const [layoutMode, setLayoutMode] = useState<PrintLayoutMode>(initialLayoutMode);
  const [selectedClassId, setSelectedClassId] = useState<string>(initialClassId);
  const [selectedTeacherCode, setSelectedTeacherCode] = useState<string>(initialTeacherCode);

  useEffect(() => {
    if (isOpen) {
      setLayoutMode(initialLayoutMode);
      setSelectedTeacherCode(initialTeacherCode || '__ALL__');
      setSelectedClassId(initialClassId || '__ALL__');
    }
  }, [isOpen, initialLayoutMode, initialTeacherCode, initialClassId]);

  const timeSlots = useMemo(() => getTimeSlots(rules), [rules]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.code, t])), [teachers]);

  if (!isOpen) return null;

  const schoolName = rules.schoolProfile?.schoolName || 'E.E. Clovis de Lucca';
  const year = rules.schoolProfile?.academicYear || '2027';
  const scenario = rules.schoolProfile?.scenarioName || 'Proposta Oficial';

  const classesToPrint =
    selectedClassId === '__ALL__'
      ? classes
      : classes.filter((c) => c.id === selectedClassId);

  const teachersToPrint =
    selectedTeacherCode === '__ALL__'
      ? teachers
      : teachers.filter((t) => t.code === selectedTeacherCode);

  const handleTriggerPrint = () => {
    window.print();
  };

  return (
    <>
      {/* Screen Modal Overlay */}
      <div className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Impressão Institucional A4 / Gerar PDF
              </h2>
              <p className="text-xs text-slate-500">
                {schoolName} · Ano Letivo {year} · {scenario}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTriggerPrint}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
                Imprimir / Salvar PDF (A4)
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Controls */}
          <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
              <button
                type="button"
                onClick={() => setLayoutMode('door_card')}
                className={`px-3 py-1.5 font-medium rounded transition-colors ${
                  layoutMode === 'door_card' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Cartão de Porta de Sala
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('teacher_card')}
                className={`px-3 py-1.5 font-medium rounded transition-colors ${
                  layoutMode === 'teacher_card'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Horário Individual do Docente
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('patio_scale')}
                className={`px-3 py-1.5 font-medium rounded transition-colors ${
                  layoutMode === 'patio_scale'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Escala Semanal de Pátio
              </button>
            </div>

            {layoutMode === 'door_card' && (
              <select
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
              >
                <option value="__ALL__">Todas as Turmas ({classes.length} páginas)</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    Turma {c.name}
                  </option>
                ))}
              </select>
            )}

            {layoutMode === 'teacher_card' && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedTeacherCode('__ALL__')}
                  className={`px-2.5 py-1.5 rounded border font-medium transition-colors ${
                    selectedTeacherCode === '__ALL__'
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  Todos de uma vez ({teachers.length} páginas)
                </button>
                <select
                  value={selectedTeacherCode}
                  onChange={(e) => setSelectedTeacherCode(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
                >
                  <option value="__ALL__">
                    Todos os Docentes ({teachers.length} páginas separadas)
                  </option>
                  {teachers.map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.code} {t.fullName ? `— ${t.fullName}` : ''}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-slate-500">
                  {selectedTeacherCode === '__ALL__'
                    ? `1 docente por folha A4 (${teachersToPrint.length} páginas no PDF)`
                    : '1 página A4 selecionada'}
                </span>
              </div>
            )}
          </div>

          {/* Preview Body */}
          <div className="flex-1 overflow-y-auto p-6 bg-slate-100 space-y-6">
            {layoutMode === 'door_card' &&
              classesToPrint.slice(0, 3).map((cls) => (
                <DoorCardSheet
                  key={cls.id}
                  cls={cls}
                  schedule={schedule}
                  rules={rules}
                  timeSlots={timeSlots}
                  teacherMap={teacherMap}
                  schoolName={schoolName}
                  year={year}
                  scenario={scenario}
                />
              ))}
            {layoutMode === 'door_card' && classesToPrint.length > 3 && (
              <div className="text-center text-xs text-slate-500">
                Pré-visualização exibindo 3 de {classesToPrint.length} turmas. Todas serão incluídas
                na impressão A4 / PDF (1 por página).
              </div>
            )}

            {layoutMode === 'teacher_card' &&
              teachersToPrint.map((t) => (
                <TeacherCardSheet
                  key={t.code}
                  teacher={t}
                  schedule={schedule}
                  rules={rules}
                  timeSlots={timeSlots}
                  schoolName={schoolName}
                  year={year}
                  scenario={scenario}
                />
              ))}

            {layoutMode === 'patio_scale' && (
              <PatioScaleSheet
                schedule={schedule}
                rules={rules}
                timeSlots={timeSlots}
                teacherMap={teacherMap}
                schoolName={schoolName}
                year={year}
                scenario={scenario}
              />
            )}
          </div>
        </div>
      </div>

      {/* Actual Print-Only Full Document Output */}
      <div className="print-only">
        {layoutMode === 'door_card' &&
          classesToPrint.map((cls, idx) => (
            <div
              key={cls.id}
              className={
                idx < classesToPrint.length - 1
                  ? 'print-page-break print-avoid-break'
                  : 'print-avoid-break'
              }
            >
              <DoorCardSheet
                cls={cls}
                schedule={schedule}
                rules={rules}
                timeSlots={timeSlots}
                teacherMap={teacherMap}
                schoolName={schoolName}
                year={year}
                scenario={scenario}
              />
            </div>
          ))}

        {layoutMode === 'teacher_card' &&
          teachersToPrint.map((t, idx) => (
            <div
              key={t.code}
              className={
                idx < teachersToPrint.length - 1
                  ? 'print-page-break print-avoid-break'
                  : 'print-avoid-break'
              }
            >
              <TeacherCardSheet
                teacher={t}
                schedule={schedule}
                rules={rules}
                timeSlots={timeSlots}
                schoolName={schoolName}
                year={year}
                scenario={scenario}
              />
            </div>
          ))}

        {layoutMode === 'patio_scale' && (
          <PatioScaleSheet
            schedule={schedule}
            rules={rules}
            timeSlots={timeSlots}
            teacherMap={teacherMap}
            schoolName={schoolName}
            year={year}
            scenario={scenario}
          />
        )}
      </div>
    </>
  );
};

const DoorCardSheet: React.FC<{
  cls: ClassGroup;
  schedule: ScheduleResult;
  rules: InstitutionalRulesConfig;
  timeSlots: ReturnType<typeof getTimeSlots>;
  teacherMap: Map<string, TeacherProfile>;
  schoolName: string;
  year: string;
  scenario: string;
}> = ({ cls, schedule, rules, timeSlots, teacherMap, schoolName, year, scenario }) => {
  const classSlots = timeSlots.filter((s) =>
    cls.shift === 'diurno'
      ? s.isDiurnoClassSlot || s.isDiurnoMealSlot
      : s.isNoturnoClassSlot || s.isNoturnoMealSlot
  );

  return (
    <div className="bg-white border border-slate-300 rounded p-6 print:p-3 print:border-0 print:shadow-none text-slate-900 shadow-xs">
      <div className="border-b-2 border-slate-900 pb-3 print:pb-2 mb-4 print:mb-2 flex items-end justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            {schoolName} · Ensino Integral PEI 7 Horas ({year})
          </div>
          <h3 className="text-xl font-bold text-slate-900 mt-0.5">
            TURMA {cls.name} — {cls.level}
          </h3>
        </div>
        <div className="text-right text-xs">
          <div className="font-mono font-bold text-slate-900">{getFixedRoomForClass(cls.id)}</div>
          <div className="text-slate-500">{scenario}</div>
        </div>
      </div>

      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="bg-slate-900 text-white">
            <th className="py-2 px-2.5 text-left border border-slate-700 w-28">Horário</th>
            {DAYS_OF_WEEK.map((d) => (
              <th key={d} className="py-2 px-2 text-center border border-slate-700">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {classSlots.map((sm) => {
            const isMeal = sm.isDiurnoMealSlot || sm.isNoturnoMealSlot;
            return (
              <React.Fragment key={sm.slotIndex}>
                {sm.breakBefore && (
                  <tr className="bg-slate-100">
                    <td
                      colSpan={6}
                      className="py-1 px-2 text-[10px] font-medium text-slate-600 text-center border border-slate-300"
                    >
                      {sm.breakBefore}
                    </td>
                  </tr>
                )}
                <tr>
                  <td className="py-2 px-2.5 font-mono text-[11px] font-semibold bg-slate-50 border border-slate-300 whitespace-nowrap">
                    {sm.label}
                  </td>
                  {isMeal ? (
                    <td
                      colSpan={5}
                      className="py-1.5 text-center font-semibold text-amber-900 bg-amber-50 border border-slate-300"
                    >
                      {sm.isDiurnoMealSlot ? 'ALMOÇO DOS ESTUDANTES' : 'JANTAR DOS ESTUDANTES'}
                    </td>
                  ) : (
                    DAYS_OF_WEEK.map((_, dIdx) => {
                      const lesson = schedule.lessons.find(
                        (l) => l.classId === cls.id && l.day === dIdx && l.slot === sm.slotIndex
                      );
                      const prof = lesson?.teacherCode
                        ? teacherMap.get(lesson.teacherCode)
                        : undefined;
                      const showRoom =
                        lesson && disciplineUsesThematicRoom(lesson.discipline, rules);
                      return (
                        <td
                          key={dIdx}
                          className="p-2 border border-slate-300 text-center align-middle"
                        >
                          {lesson ? (
                            <div>
                              <div className="font-bold text-[11px] leading-tight">
                                {lesson.discipline}
                              </div>
                              <div className="text-[10px] font-mono text-slate-600 mt-0.5">
                                {prof?.fullName || lesson.teacherCode || 'Sem docente'}
                                {showRoom ? ` · ${lesson.roomId}` : ''}
                              </div>
                            </div>
                          ) : (
                            '—'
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
  );
};

const TeacherCardSheet: React.FC<{
  teacher: TeacherProfile;
  schedule: ScheduleResult;
  rules: InstitutionalRulesConfig;
  timeSlots: ReturnType<typeof getTimeSlots>;
  schoolName: string;
  year: string;
  scenario: string;
}> = ({ teacher, schedule, rules, timeSlots, schoolName, year, scenario }) => {
  const teacherLessons = schedule.lessons.filter((l) => l.teacherCode === teacher.code);
  const teacherDuties = schedule.duties.filter((d) => d.teacherCode === teacher.code);

  const lessonByDaySlot = new Map<string, typeof teacherLessons[number]>();
  for (const l of teacherLessons) {
    lessonByDaySlot.set(`${l.day}__${l.slot}`, l);
  }
  const dutyByDaySlot = new Map<string, typeof teacherDuties[number]>();
  for (const d of teacherDuties) {
    dutyByDaySlot.set(`${d.day}__${d.slot}`, d);
  }

  const mealByDay = DAYS_OF_WEEK.map((_, dIdx) =>
    getTeacherDayMealDisplaySlots(
      teacher,
      dIdx,
      (slotIdx) =>
        lessonByDaySlot.has(`${dIdx}__${slotIdx}`) || dutyByDaySlot.has(`${dIdx}__${slotIdx}`),
      timeSlots
    )
  );

  const slotsToShow = timeSlots.filter((s) => {
    const inShiftRange =
      teacher.shiftMode === 'diurno'
        ? s.slotIndex <= 9
        : teacher.shiftMode === 'noturno'
        ? s.slotIndex >= 6
        : true;
    if (inShiftRange) return true;
    return DAYS_OF_WEEK.some(
      (_, dIdx) =>
        lessonByDaySlot.has(`${dIdx}__${s.slotIndex}`) ||
        dutyByDaySlot.has(`${dIdx}__${s.slotIndex}`) ||
        mealByDay[dIdx]?.almocoSlot === s.slotIndex ||
        mealByDay[dIdx]?.jantarSlot === s.slotIndex
    );
  });

  return (
    <div className="bg-white border border-slate-300 rounded p-6 print:p-2 print:border-0 print:shadow-none text-slate-900 shadow-xs">
      <div className="border-b-2 border-slate-900 pb-3 print:pb-1.5 mb-4 print:mb-2 flex items-end justify-between gap-4">
        <div>
          <div className="text-xs print:text-[10px] font-semibold uppercase tracking-wide text-slate-600">
            {schoolName} · Horário Individual Docente ({year})
          </div>
          <h3 className="text-lg print:text-base font-bold text-slate-900 mt-0.5 leading-tight">
            {teacher.code}
            {teacher.fullName ? ` — ${teacher.fullName}` : ''}
          </h3>
          <div className="text-xs print:text-[10px] text-slate-600 mt-0.5">
            Área: {teacher.area} · Carga: {teacher.totalLessons} aulas semanais · {scenario}
          </div>
        </div>
        <div className="text-right text-[11px] print:text-[10px] text-slate-500">
          {rules.schoolProfile?.principalName && (
            <div>Dir.: {rules.schoolProfile.principalName}</div>
          )}
          {rules.schoolProfile?.coordinators && (
            <div>Coord.: {rules.schoolProfile.coordinators}</div>
          )}
        </div>
      </div>

      <table className="w-full border-collapse text-[11px] print:text-[10px]">
        <thead>
          <tr className="bg-slate-900 text-white">
            <th className="py-1.5 px-2 print:py-1 print:px-1.5 text-left border border-slate-700 w-28 print:w-24">
              Horário
            </th>
            {DAYS_OF_WEEK.map((d) => (
              <th
                key={d}
                className="py-1.5 px-2 print:py-1 print:px-1.5 text-center border border-slate-700"
              >
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {slotsToShow.map((sm) => (
            <tr key={sm.slotIndex}>
              <td className="py-1.5 px-2 print:py-1 print:px-1.5 font-mono font-semibold bg-slate-50 border border-slate-300 whitespace-nowrap">
                {sm.label}
              </td>
              {DAYS_OF_WEEK.map((_, dIdx) => {
                const lesson = lessonByDaySlot.get(`${dIdx}__${sm.slotIndex}`);
                const duty = dutyByDaySlot.get(`${dIdx}__${sm.slotIndex}`);
                const dayMeal = mealByDay[dIdx];
                const isAlmoco = !lesson && !duty && dayMeal?.almocoSlot === sm.slotIndex;
                const isJantar = !lesson && !duty && dayMeal?.jantarSlot === sm.slotIndex;

                return (
                  <td
                    key={dIdx}
                    className={`p-1.5 print:py-1 print:px-1 border border-slate-300 text-center align-middle ${
                      isAlmoco || isJantar ? 'bg-amber-50/80' : ''
                    }`}
                  >
                    {lesson ? (
                      <div className="leading-tight">
                        <span className="font-mono font-bold">{lesson.classId}</span> ·{' '}
                        <span className="font-medium">{lesson.discipline}</span>
                        {disciplineUsesThematicRoom(lesson.discipline, rules) && (
                          <div className="text-[10px] print:text-[9px] font-mono text-slate-500">
                            {lesson.roomId}
                          </div>
                        )}
                      </div>
                    ) : duty ? (
                      <span className="font-semibold text-indigo-900">{duty.label}</span>
                    ) : isAlmoco ? (
                      <span className="text-[10px] print:text-[9px] font-semibold text-amber-900">
                        ALMOÇO
                      </span>
                    ) : isJantar ? (
                      <span className="text-[10px] print:text-[9px] font-semibold text-amber-900">
                        JANTAR
                      </span>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-8 print:mt-4 pt-4 print:pt-2 grid grid-cols-2 gap-10 text-xs print:text-[10px] text-slate-600">
        <div className="border-t border-slate-400 pt-1 text-center">
          Assinatura do(a) Docente ({teacher.fullName || teacher.code})
        </div>
        <div className="border-t border-slate-400 pt-1 text-center">
          Coordenação Pedagógica / Direção ({schoolName})
        </div>
      </div>
    </div>
  );
};

const PatioScaleSheet: React.FC<{
  schedule: ScheduleResult;
  rules: InstitutionalRulesConfig;
  timeSlots: ReturnType<typeof getTimeSlots>;
  teacherMap: Map<string, TeacherProfile>;
  schoolName: string;
  year: string;
  scenario: string;
}> = ({ schedule, timeSlots, teacherMap, schoolName, year, scenario }) => {
  const formatDutyList = (day: number, slot: number, type: 'TUTORIA' | 'INT_DIRIGIDO') => {
    const items = schedule.duties.filter(
      (d) => d.day === day && d.slot === slot && d.type === type
    );
    if (items.length === 0) return '—';
    return items
      .map((d) => {
        const tp = teacherMap.get(d.teacherCode);
        return tp?.fullName ? `${d.teacherCode} (${tp.fullName})` : d.teacherCode;
      })
      .join(' · ');
  };

  return (
    <div className="bg-white border border-slate-300 rounded p-6 text-slate-900 shadow-xs">
      <div className="border-b-2 border-slate-900 pb-3 mb-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
          {schoolName} · Ensino Integral PEI ({year})
        </div>
        <h3 className="text-lg font-bold text-slate-900 mt-0.5">
          Escala Semanal de Pátio — Tutoria e Intervalo Dirigido ({scenario})
        </h3>
      </div>

      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="bg-slate-900 text-white">
            <th className="py-2 px-2.5 text-left border border-slate-700 w-24">Dia</th>
            <th className="py-2 px-2.5 text-left border border-slate-700">
              Almoço ({timeSlots[5]?.label}) · Tutoria
            </th>
            <th className="py-2 px-2.5 text-left border border-slate-700">
              Almoço ({timeSlots[5]?.label}) · Int. Dirigido
            </th>
            <th className="py-2 px-2.5 text-left border border-slate-700">
              Jantar ({timeSlots[13]?.label}) · Tutoria
            </th>
            <th className="py-2 px-2.5 text-left border border-slate-700">
              Jantar ({timeSlots[13]?.label}) · Int. Dirigido
            </th>
          </tr>
        </thead>
        <tbody>
          {DAYS_OF_WEEK.map((dName, dIdx) => (
            <tr key={dName}>
              <td className="py-2.5 px-2.5 font-semibold border border-slate-300 bg-slate-50">
                {dName}
              </td>
              <td className="py-2.5 px-2.5 border border-slate-300 align-top">
                {formatDutyList(dIdx, 5, 'TUTORIA')}
              </td>
              <td className="py-2.5 px-2.5 border border-slate-300 align-top">
                {formatDutyList(dIdx, 5, 'INT_DIRIGIDO')}
              </td>
              <td className="py-2.5 px-2.5 border border-slate-300 align-top">
                {formatDutyList(dIdx, 13, 'TUTORIA')}
              </td>
              <td className="py-2.5 px-2.5 border border-slate-300 align-top">
                {formatDutyList(dIdx, 13, 'INT_DIRIGIDO')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
