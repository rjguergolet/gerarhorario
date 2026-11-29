import React, { useMemo, useState } from 'react';
import {
  DAYS_OF_WEEK,
  DIURNO_CLASS_NAMES,
  NOTURNO_CLASS_NAMES,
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
  RoomCategory,
  RoomConfig,
  ScheduleResult,
} from '../types/schedule';

interface RoomsOccupancyViewProps {
  schedule: ScheduleResult;
  classes: ClassGroup[];
  rules: InstitutionalRulesConfig;
}

export const RoomsOccupancyView: React.FC<RoomsOccupancyViewProps> = ({
  schedule,
  classes,
  rules,
}) => {
  const [selectedDay, setSelectedDay] = useState<'all' | number>(0);
  const [categoryFilter, setCategoryFilter] = useState<'Todas' | RoomCategory | 'Salas Fixas'>(
    'Todas'
  );

  const timeSlots = useMemo(() => getTimeSlots(rules), [rules]);

  const displayedRooms = useMemo<Array<{ id: string; label: string; sub: string; isFixed: boolean }>>(() => {
    const fixedRoomsList = (classes.length > 0
      ? classes.map((c) => c.id)
      : [...DIURNO_CLASS_NAMES, ...NOTURNO_CLASS_NAMES]
    ).map((cid) => ({
      id: getFixedRoomForClass(cid),
      label: getFixedRoomForClass(cid),
      sub: `Turma ${cid}`,
      isFixed: true,
    }));

    const thematicRoomsList: Array<{ id: string; label: string; sub: string; isFixed: boolean }> =
      rules.rooms
        .filter((r: RoomConfig) =>
          categoryFilter === 'Todas'
            ? true
            : categoryFilter === 'Salas Fixas'
            ? false
            : r.category === categoryFilter
        )
        .map((r) => ({
          id: r.id,
          label: r.name,
          sub: r.category,
          isFixed: false,
        }));

    if (rules.roomMode === 'fixed') {
      return fixedRoomsList;
    }
    if (rules.roomMode === 'thematic') {
      return thematicRoomsList;
    }
    // Hybrid mode: thematic special rooms + fixed rooms
    if (categoryFilter === 'Salas Fixas') return fixedRoomsList;
    if (categoryFilter === 'Todas') return [...thematicRoomsList, ...fixedRoomsList];
    return thematicRoomsList;
  }, [rules.roomMode, rules.rooms, categoryFilter, classes]);

  const roomSlotMap = useMemo(() => {
    const map = new Map<string, LessonAssignment[]>();
    for (const l of schedule.lessons) {
      const key = `${l.roomId}__${l.day}__${l.slot}`;
      const list = map.get(key) ?? [];
      list.push(l);
      map.set(key, list);
    }
    return map;
  }, [schedule.lessons]);

  const roomTotals = useMemo(() => {
    const counts = new Map<string, { diurno: number; noturno: number }>();
    for (const r of displayedRooms) counts.set(r.id, { diurno: 0, noturno: 0 });
    for (const l of schedule.lessons) {
      const entry = counts.get(l.roomId);
      if (entry) {
        if (l.shift === 'diurno') entry.diurno++;
        else entry.noturno++;
      }
    }
    return counts;
  }, [displayedRooms, schedule.lessons]);

  const categories: Array<'Todas' | RoomCategory | 'Salas Fixas'> = [
    'Todas',
    'Exatas / Ciências',
    'Linguagens / Arte',
    'Humanas / PV',
    'Informática / Redação / Inglês',
    'Ed. Física / Práticas',
    ...(rules.roomMode === 'hybrid' ? (['Salas Fixas'] as const) : []),
  ];

  const daysToRender = selectedDay === 'all' ? [0, 1, 2, 3, 4] : [selectedDay];
  const activeSlots = timeSlots.filter((s) => !s.isDiurnoMealSlot && !s.isNoturnoMealSlot);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Mapa de Ocupação de Salas (
              {rules.roomMode === 'fixed'
                ? 'Modo Sala Fixa por Turma'
                : rules.roomMode === 'hybrid'
                ? 'Modo Híbrido — Salas Fixas + Ambientes Especiais'
                : 'Modo Salas Temáticas por Área'}
              )
            </h2>
            <p className="text-xs text-slate-500">
              Exibindo {displayedRooms.length} ambientes · Capacidade por turno: 35 aulas/semana (70
              no somatório Diurno + Vesp./Noturno).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {rules.roomMode !== 'fixed' && (
              <select
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(e.target.value as 'Todas' | RoomCategory | 'Salas Fixas')
                }
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-800"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === 'Todas' ? 'Todas as categorias' : cat}
                  </option>
                ))}
              </select>
            )}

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
              <button
                type="button"
                onClick={() => setSelectedDay('all')}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  selectedDay === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Semana
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          {displayedRooms.map((rm) => {
            const tot = roomTotals.get(rm.id) ?? { diurno: 0, noturno: 0 };
            const sum = tot.diurno + tot.noturno;
            const maxCap = rm.isFixed ? 35 : 70;
            const pct = Math.min(100, Math.round((sum / maxCap) * 100));
            return (
              <div
                key={rm.id}
                className="border border-slate-200 rounded-md px-2.5 py-2 bg-slate-50/50"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-xs font-bold text-slate-900 truncate">
                    {rm.label}
                  </span>
                  <span className="font-mono text-[11px] text-slate-600 tabular-nums">{pct}%</span>
                </div>
                <div className="mt-1 text-[10px] text-slate-500 font-mono tabular-nums">
                  {tot.diurno}D + {tot.noturno}N = {sum}/{maxCap}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Room Occupancy Matrix */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-auto matrix-scroll max-h-[68vh]">
          <table className="border-collapse text-[11px] w-max min-w-full">
            <thead className="sticky top-0 z-20 bg-slate-900 text-white">
              <tr>
                <th className="sticky left-0 z-30 bg-slate-900 border-b border-r border-slate-700 px-2.5 py-2 text-left font-semibold w-24 min-w-[96px]">
                  Dia
                </th>
                <th className="sticky left-[96px] z-30 bg-slate-900 border-b border-r border-slate-700 px-2.5 py-2 text-left font-semibold w-28 min-w-[112px]">
                  Horário
                </th>
                {displayedRooms.map((rm) => (
                  <th
                    key={rm.id}
                    className="border-b border-r border-slate-700 px-2 py-2 text-center font-semibold min-w-[136px]"
                  >
                    <div className="font-mono text-xs">{rm.label}</div>
                    <div className="text-[10px] font-normal text-slate-300 truncate max-w-[128px]">
                      {rm.sub}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {daysToRender.map((day) => (
                <React.Fragment key={day}>
                  {activeSlots.map((slotMeta) => (
                    <tr key={`${day}_${slotMeta.slotIndex}`} className="border-b border-slate-200">
                      <td className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 px-2.5 py-1.5 font-semibold text-slate-700 whitespace-nowrap">
                        {DAYS_OF_WEEK[day]}
                      </td>
                      <td className="sticky left-[96px] z-10 bg-slate-50 border-r border-slate-200 px-2.5 py-1.5 font-mono text-slate-700 whitespace-nowrap tabular-nums">
                        {slotMeta.label}
                      </td>
                      {displayedRooms.map((rm) => {
                        const list = roomSlotMap.get(`${rm.id}__${day}__${slotMeta.slotIndex}`) ?? [];
                        if (list.length === 0) {
                          return (
                            <td
                              key={rm.id}
                              className="border-r border-slate-200 px-2 py-1.5 text-center text-slate-300 bg-white"
                            >
                              Livre
                            </td>
                          );
                        }
                        const hasConflict =
                          list.length > 1 &&
                          list.some((item) => disciplineUsesThematicRoom(item.discipline, rules));
                        const l = list[0];
                        const area = inferDisciplineArea(l.discipline);
                        const st = getAreaVisualStyle(
                          l.discipline.toUpperCase().includes('ELETIVA') ? 'Eletiva' : area
                        );
                        return (
                          <td
                            key={rm.id}
                            className={`border-r border-slate-200 px-2 py-1.5 ${
                              hasConflict
                                ? 'bg-red-100 text-red-900 ring-1 ring-inset ring-red-400'
                                : `${st.bg} ${st.text}`
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1 font-mono font-bold text-[11px]">
                              <span>
                                {l.classId}
                                {list.length > 1 ? ` (+${list.length - 1})` : ''}
                              </span>
                              <span className="text-[10px] font-normal opacity-80">
                                {l.teacherCode ?? 'SEM DOC.'}
                              </span>
                            </div>
                            <div className="truncate max-w-[124px] text-[10px] font-medium">
                              {l.discipline}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
