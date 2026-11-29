import React, { useMemo, useState } from 'react';
import { DoorOpen, ShieldCheck, Users } from 'lucide-react';
import {
  DAYS_OF_WEEK,
  getFixedRoomForClass,
  getTimeSlots,
} from '../constants/timetable';
import {
  ATPCArea,
  ClassGroup,
  InstitutionalRulesConfig,
  LessonAssignment,
  ScheduleResult,
  TeacherDuty,
  TeacherProfile,
} from '../types/schedule';

interface DutyCoverageViewProps {
  schedule: ScheduleResult;
  teachers: TeacherProfile[];
  classes: ClassGroup[];
  rules: InstitutionalRulesConfig;
}

export const DutyCoverageView: React.FC<DutyCoverageViewProps> = ({
  schedule,
  teachers,
  classes,
  rules,
}) => {
  const timeSlots = useMemo(() => getTimeSlots(rules), [rules]);
  const [selectedDay, setSelectedDay] = useState<number>(0);
  const [selectedSlot, setSelectedSlot] = useState<number>(2);
  const [areaFilter, setAreaFilter] = useState<'Todas' | ATPCArea>('Todas');

  const slotMeta = timeSlots.find((s) => s.slotIndex === selectedSlot) ?? timeSlots[0];

  const lessonByTeacherSlot = useMemo(() => {
    const map = new Map<string, LessonAssignment>();
    for (const l of schedule.lessons) {
      if (l.teacherCode) map.set(`${l.teacherCode}__${l.day}__${l.slot}`, l);
    }
    return map;
  }, [schedule.lessons]);

  const dutyByTeacherSlot = useMemo(() => {
    const map = new Map<string, TeacherDuty>();
    for (const d of schedule.duties) {
      map.set(`${d.teacherCode}__${d.day}__${d.slot}`, d);
    }
    return map;
  }, [schedule.duties]);

  const teacherDailyLoad = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of schedule.lessons) {
      if (l.teacherCode && l.day === selectedDay) {
        counts.set(l.teacherCode, (counts.get(l.teacherCode) ?? 0) + 1);
      }
    }
    return counts;
  }, [schedule.lessons, selectedDay]);

  const coverageSnapshot = useMemo(() => {
    const freeInWindow: Array<{ teacher: TeacherProfile; dailyCount: number; onShift: boolean }> = [];
    const inClass: Array<{ teacher: TeacherProfile; lesson: LessonAssignment }> = [];
    const inAtpc: Array<{ teacher: TeacherProfile; duty: TeacherDuty }> = [];
    const inMealDuty: Array<{ teacher: TeacherProfile; duty: TeacherDuty }> = [];
    const onMealBreak: TeacherProfile[] = [];
    const offWindow: TeacherProfile[] = [];

    for (const t of teachers) {
      const lesson = lessonByTeacherSlot.get(`${t.code}__${selectedDay}__${selectedSlot}`);
      const duty = dutyByTeacherSlot.get(`${t.code}__${selectedDay}__${selectedSlot}`);

      if (lesson) {
        inClass.push({ teacher: t, lesson });
        continue;
      }
      if (duty) {
        if (duty.type === 'TUTORIA' || duty.type === 'INT_DIRIGIDO') {
          inMealDuty.push({ teacher: t, duty });
        } else {
          inAtpc.push({ teacher: t, duty });
        }
        continue;
      }

      if (
        (slotMeta.isDiurnoMealSlot && t.shiftMode !== 'noturno') ||
        (slotMeta.isNoturnoMealSlot && t.shiftMode !== 'diurno')
      ) {
        onMealBreak.push(t);
        continue;
      }

      const win = t.dailyWindows?.[selectedDay];
      const isOffDay = win?.enabled && (win.startMin < 0 || win.endMin < 0);
      const outsideCustomWin =
        win?.enabled &&
        !isOffDay &&
        (slotMeta.startMin < win.startMin || slotMeta.endMin > win.endMin);
      const isBlockedMatrix = t.slotAvailability?.[`${selectedDay}_${selectedSlot}`] === 'blocked';
      const wrongShift =
        (t.shiftMode === 'diurno' && selectedSlot > 9) ||
        (t.shiftMode === 'noturno' && selectedSlot < 6);

      if (isOffDay || outsideCustomWin || isBlockedMatrix || wrongShift) {
        offWindow.push(t);
        continue;
      }

      // Teacher has classes or duties on this day, or belongs to this shift -> available for substitution / study!
      const dailyCount = teacherDailyLoad.get(t.code) ?? 0;
      const onShift =
        (t.shiftMode === 'diurno' && slotMeta.isDiurnoClassSlot) ||
        (t.shiftMode === 'noturno' && slotMeta.isNoturnoClassSlot) ||
        t.shiftMode === 'ambos';
      freeInWindow.push({ teacher: t, dailyCount, onShift });
    }

    // Sort free teachers: active shift first, matching area filter first, lowest daily load first
    freeInWindow.sort((a, b) => {
      if (a.onShift !== b.onShift) return a.onShift ? -1 : 1;
      if (areaFilter !== 'Todas') {
        const aMatch = a.teacher.area === areaFilter;
        const bMatch = b.teacher.area === areaFilter;
        if (aMatch !== bMatch) return aMatch ? -1 : 1;
      }
      if (a.dailyCount !== b.dailyCount) return a.dailyCount - b.dailyCount;
      return a.teacher.code.localeCompare(b.teacher.code);
    });

    return {
      freeInWindow:
        areaFilter === 'Todas'
          ? freeInWindow
          : freeInWindow.filter((f) => f.teacher.area === areaFilter),
      allFreeCount: freeInWindow.length,
      inClass,
      inAtpc,
      inMealDuty,
      onMealBreak,
      offWindow,
    };
  }, [
    teachers,
    lessonByTeacherSlot,
    dutyByTeacherSlot,
    selectedDay,
    selectedSlot,
    slotMeta,
    teacherDailyLoad,
    areaFilter,
  ]);

  const emptyRooms = useMemo(() => {
    const busyRooms = new Set(
      schedule.lessons
        .filter((l) => l.day === selectedDay && l.slot === selectedSlot)
        .map((l) => l.roomId)
    );
    const allRooms =
      rules.roomMode === 'fixed'
        ? classes.map((c) => getFixedRoomForClass(c.id))
        : rules.rooms.map((r) => r.id);
    return allRooms.filter((r) => !busyRooms.has(r));
  }, [schedule.lessons, selectedDay, selectedSlot, rules.roomMode, rules.rooms, classes]);

  const mealPatioSummary = useMemo(() => {
    const rows: Array<{
      dayIdx: number;
      dayName: string;
      almocoTutoria: TeacherDuty[];
      almocoIntDir: TeacherDuty[];
      jantarTutoria: TeacherDuty[];
      jantarIntDir: TeacherDuty[];
    }> = [];
    for (let d = 0; d < 5; d++) {
      rows.push({
        dayIdx: d,
        dayName: DAYS_OF_WEEK[d],
        almocoTutoria: schedule.duties.filter(
          (x) => x.day === d && x.slot === 5 && x.type === 'TUTORIA'
        ),
        almocoIntDir: schedule.duties.filter(
          (x) => x.day === d && x.slot === 5 && x.type === 'INT_DIRIGIDO'
        ),
        jantarTutoria: schedule.duties.filter(
          (x) => x.day === d && x.slot === 13 && x.type === 'TUTORIA'
        ),
        jantarIntDir: schedule.duties.filter(
          (x) => x.day === d && x.slot === 13 && x.type === 'INT_DIRIGIDO'
        ),
      });
    }
    return rows;
  }, [schedule.duties]);

  return (
    <div className="space-y-4">
      {/* Controls & Instant Snapshot */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              Plantão, Substituição Eventual e Cobertura de Pátio
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Selecione o dia e o horário para localizar docentes livres em estudo/janela ordenados
              por menor carga diária e mesma área.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              {DAYS_OF_WEEK.map((dName, idx) => (
                <button
                  key={dName}
                  type="button"
                  onClick={() => setSelectedDay(idx)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    selectedDay === idx ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {dName.slice(0, 3)}
                </button>
              ))}
            </div>

            <select
              value={selectedSlot}
              onChange={(e) => setSelectedSlot(Number(e.target.value))}
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-900"
            >
              {timeSlots.map((s) => (
                <option key={s.slotIndex} value={s.slotIndex}>
                  {s.label} —{' '}
                  {s.isDiurnoMealSlot
                    ? 'Almoço Estudantes'
                    : s.isNoturnoMealSlot
                    ? 'Jantar Estudantes'
                    : s.isDiurnoClassSlot && s.isNoturnoFormacaoSlot
                    ? '6ª/7ª Diurno · Form. Not.'
                    : s.isNoturnoClassSlot && s.isDiurnoFormacaoSlot
                    ? 'Form. Diurno · 1ª/2ª Not.'
                    : s.isDiurnoClassSlot
                    ? s.diurnoLabel
                    : s.noturnoLabel}
                </option>
              ))}
            </select>

            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value as 'Todas' | ATPCArea)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-800"
            >
              <option value="Todas">Todas as áreas ({coverageSnapshot.allFreeCount} livres)</option>
              <option value="Linguagens">Área: Linguagens</option>
              <option value="Humanas">Área: Humanas</option>
              <option value="Exatas">Área: Exatas</option>
            </select>
          </div>
        </div>

        {/* 5-metric quick status strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="border border-emerald-200 bg-emerald-50/60 rounded-md p-3">
            <div className="text-[11px] font-medium text-emerald-800">Livres / Estudo</div>
            <div className="text-xl font-bold font-mono tabular-nums text-emerald-900 mt-0.5">
              {coverageSnapshot.freeInWindow.length}
            </div>
          </div>
          <div className="border border-slate-200 bg-slate-50 rounded-md p-3">
            <div className="text-[11px] font-medium text-slate-600">Em Aula</div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {coverageSnapshot.inClass.length}
            </div>
          </div>
          <div className="border border-indigo-200 bg-indigo-50/50 rounded-md p-3">
            <div className="text-[11px] font-medium text-indigo-800">ATPC / Blocos</div>
            <div className="text-xl font-bold font-mono tabular-nums text-indigo-900 mt-0.5">
              {coverageSnapshot.inAtpc.length}
            </div>
          </div>
          <div className="border border-teal-200 bg-teal-50/60 rounded-md p-3">
            <div className="text-[11px] font-medium text-teal-800">Tutoria / Int. Dir.</div>
            <div className="text-xl font-bold font-mono tabular-nums text-teal-900 mt-0.5">
              {coverageSnapshot.inMealDuty.length}
            </div>
          </div>
          <div className="border border-slate-200 bg-white rounded-md p-3">
            <div className="text-[11px] font-medium text-slate-500">Salas Vazias</div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {emptyRooms.length}
            </div>
          </div>
        </div>
      </div>

      {/* Main Split: Free Teachers vs Active Duties/Rooms */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] gap-4 items-start">
        {/* Free Teachers Table */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-700" />
              Docentes Disponíveis para Substituição ({DAYS_OF_WEEK[selectedDay]} · {slotMeta.label})
            </h3>
            <span className="text-[11px] text-slate-500">
              Ordenados por menor carga no dia
            </span>
          </div>

          {coverageSnapshot.freeInWindow.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 text-center">
              Nenhum docente disponível em janela livre neste critério.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3 font-semibold">Docente</th>
                    <th className="py-2 px-3 font-semibold">Área</th>
                    <th className="py-2 px-3 font-semibold">Disciplinas</th>
                    <th className="py-2 px-3 font-semibold text-right">Aulas Hoje</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {coverageSnapshot.freeInWindow.map(({ teacher, dailyCount, onShift }) => (
                    <tr key={teacher.code} className="hover:bg-emerald-50/40">
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900">{teacher.code}</div>
                        {teacher.fullName && (
                          <div className="text-[11px] text-slate-500">{teacher.fullName}</div>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-700 whitespace-nowrap">
                        {teacher.area}
                        {!onShift && (
                          <span className="ml-1 text-[10px] text-amber-700">(contraturno)</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-600 max-w-[260px] truncate">
                        {teacher.disciplines.join(', ')}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {dailyCount} aulas
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Side: Active Duties + Empty Rooms */}
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-2">
              <DoorOpen className="w-4 h-4 text-slate-500" />
              Salas Livres em {DAYS_OF_WEEK[selectedDay]} ({slotMeta.shortTime})
            </h3>
            {emptyRooms.length === 0 ? (
              <div className="text-xs text-slate-500">Todas as salas ocupadas neste horário.</div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {emptyRooms.map((r) => (
                  <span
                    key={r}
                    className="px-2 py-1 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded text-slate-700"
                  >
                    {r}
                  </span>
                ))}
              </div>
            )}
          </div>

          {coverageSnapshot.inMealDuty.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <h3 className="text-xs font-semibold text-teal-900">
                Escalados em Tutoria / Intervalo Dirigido ({slotMeta.shortTime})
              </h3>
              <div className="divide-y divide-slate-100 text-xs">
                {coverageSnapshot.inMealDuty.map(({ teacher, duty }) => (
                  <div key={duty.id} className="py-1.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-slate-900">
                        {teacher.code}
                      </span>
                      {teacher.fullName && (
                        <span className="text-slate-500 ml-1.5">{teacher.fullName}</span>
                      )}
                    </div>
                    <span className="font-semibold text-teal-800">{duty.label}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {coverageSnapshot.inAtpc.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <h3 className="text-xs font-semibold text-indigo-900">
                Em Formação / ATPC / Blocos ({coverageSnapshot.inAtpc.length})
              </h3>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {coverageSnapshot.inAtpc.map(({ teacher, duty }) => (
                  <span
                    key={duty.id}
                    className="px-2 py-0.5 bg-indigo-50 border border-indigo-200 rounded font-mono text-indigo-900"
                  >
                    {teacher.code} · {duty.label}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Weekly Patio Coverage Summary (Tutoria + Int. Dirigido) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
          <h3 className="text-xs font-semibold text-slate-900">
            Escala Semanal Consolidada de Pátio e Refeição (Tutoria & Intervalo Dirigido)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2 px-3 font-semibold w-28">Dia</th>
                <th className="py-2 px-3 font-semibold">
                  Almoço ({timeSlots[5]?.label}) · Tutoria
                </th>
                <th className="py-2 px-3 font-semibold">
                  Almoço ({timeSlots[5]?.label}) · Int. Dirigido
                </th>
                <th className="py-2 px-3 font-semibold">
                  Jantar ({timeSlots[13]?.label}) · Tutoria
                </th>
                <th className="py-2 px-3 font-semibold">
                  Jantar ({timeSlots[13]?.label}) · Int. Dirigido
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {mealPatioSummary.map((row) => (
                <tr key={row.dayIdx} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3 font-semibold text-slate-900">{row.dayName}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                    {row.almocoTutoria.map((d) => d.teacherCode).join(', ') || '—'}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                    {row.almocoIntDir.map((d) => d.teacherCode).join(', ') || '—'}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                    {row.jantarTutoria.map((d) => d.teacherCode).join(', ') || '—'}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                    {row.jantarIntDir.map((d) => d.teacherCode).join(', ') || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
