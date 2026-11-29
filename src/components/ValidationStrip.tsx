import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import { ScheduleResult } from '../types/schedule';

interface ValidationStripProps {
  schedule: ScheduleResult;
}

export const ValidationStrip: React.FC<ValidationStripProps> = ({ schedule }) => {
  const [showDetails, setShowDetails] = useState(false);
  const v = schedule.validation;

  const metrics = [
    {
      label: 'Aulas Alocadas',
      value: `${v.totalPlaced}/${v.totalExpected}`,
      ok: v.unplacedCount === 0,
    },
    {
      label: 'Choques Turma / Prof.',
      value: String(v.classConflicts + v.teacherConflicts),
      ok: v.classConflicts === 0 && v.teacherConflicts === 0,
    },
    {
      label: 'Eletivas Sinc.',
      value: v.eletivaConflicts === 0 ? '100%' : `${v.eletivaConflicts} desvios`,
      ok: v.eletivaConflicts === 0,
    },
    {
      label: 'Máx. 2/Turma/Dia',
      value: v.teacherClassDayViolations === 0 ? '100%' : `${v.teacherClassDayViolations} desvios`,
      ok: v.teacherClassDayViolations === 0,
    },
    {
      label: '1h00 Refeição',
      value: `${v.mealCompliancePct}%`,
      ok: v.mealViolations === 0,
    },
    {
      label: 'Jornada Máx. 9h',
      value: v.spanViolations === 0 ? '100%' : `${v.spanViolations} desvios`,
      ok: v.spanViolations === 0,
    },
    {
      label: 'Dobradinhas',
      value: `${v.doubleRatePct}%`,
      ok: true,
    },
    ...(v.specificRuleViolations > 0
      ? [
          {
            label: 'Regras Específ.',
            value: `${v.specificRuleViolations} desvios`,
            ok: false,
          },
        ]
      : []),
  ];

  return (
    <section className="bg-white border border-slate-200 rounded-lg">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {v.isValid ? (
            <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-semibold text-slate-900">
              {v.isValid
                ? 'Grade validada sem conflitos rígidos'
                : 'Atenção: existem pendências ou violações'}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-slate-500 flex items-center gap-1 tabular-nums">
              <Clock className="w-3.5 h-3.5" />
              Gerada em {schedule.elapsedMs} ms · {v.totalTeacherGaps} janelas internas totais
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowDetails((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          {showDetails ? 'Ocultar auditoria' : 'Auditoria por docente'}
          {showDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      <div
        className={`border-t border-slate-100 px-4 py-2.5 grid grid-cols-2 sm:grid-cols-4 ${
          v.specificRuleViolations > 0 ? 'lg:grid-cols-8' : 'lg:grid-cols-7'
        } gap-3`}
      >
        {metrics.map((m) => (
          <div key={m.label} className="flex flex-col">
            <span className="text-[11px] font-medium text-slate-500 truncate">{m.label}</span>
            <div className="flex items-center gap-1.5 mt-0.5">
              {m.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
              )}
              <span
                className={`text-sm font-semibold font-mono tabular-nums ${
                  m.ok ? 'text-slate-900' : 'text-red-700'
                }`}
              >
                {m.value}
              </span>
            </div>
          </div>
        ))}
      </div>

      {showDetails && (
        <div className="border-t border-slate-200 p-4 space-y-4 bg-slate-50/50">
          {v.conflicts.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-md p-3">
              <h4 className="text-xs font-semibold text-red-900 mb-2">
                Ocorrências Detectadas ({v.conflicts.length})
              </h4>
              <ul className="space-y-1 text-xs text-red-800 max-h-40 overflow-y-auto">
                {v.conflicts.map((c, idx) => (
                  <li key={idx}>• {c.message}</li>
                ))}
              </ul>
            </div>
          )}

          {schedule.unplaced.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-md p-3">
              <h4 className="text-xs font-semibold text-amber-900 mb-2">
                Aulas Não Alocadas ({schedule.unplaced.reduce((s, u) => s + u.remainingCount, 0)})
              </h4>
              <ul className="space-y-1 text-xs text-amber-900">
                {schedule.unplaced.map((u) => (
                  <li key={u.attributionId}>
                    • {u.classId} — {u.discipline} ({u.teacherCode ?? 'Sem docente'}):{' '}
                    {u.remainingCount} aula(s) — {u.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="overflow-x-auto bg-white border border-slate-200 rounded-md">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2 px-3 font-semibold">Docente</th>
                  <th className="py-2 px-3 font-semibold">Área</th>
                  <th className="py-2 px-3 font-semibold">Turno</th>
                  <th className="py-2 px-3 font-semibold text-right">Aulas</th>
                  <th className="py-2 px-3 font-semibold text-right">ATPC/Alinh.</th>
                  <th className="py-2 px-3 font-semibold text-right">Tutoria</th>
                  <th className="py-2 px-3 font-semibold text-right">Int. Dir.</th>
                  <th className="py-2 px-3 font-semibold text-right">Janelas</th>
                  <th className="py-2 px-3 font-semibold text-right">Maior Jornada</th>
                  <th className="py-2 px-3 font-semibold">Refeição 1h00</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {v.teacherMetrics.map((m) => (
                  <tr key={m.teacherCode} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-medium text-slate-900">{m.teacherCode}</td>
                    <td className="py-2 px-3 text-slate-600">{m.area}</td>
                    <td className="py-2 px-3 text-slate-600">
                      {m.shiftMode === 'ambos'
                        ? 'Cruzado'
                        : m.shiftMode === 'diurno'
                        ? 'Diurno'
                        : 'Noturno'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {m.assignedLessons}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{m.atpcSlots}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {m.tutoriaSlots}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {m.intDirigidoSlots}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{m.gapsCount}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {(m.maxDailySpanMin / 60).toFixed(1)}h
                    </td>
                    <td className="py-2 px-3">
                      {m.mealOkAllDays ? (
                        <span className="text-emerald-700 font-medium">Garantida</span>
                      ) : (
                        <span className="text-red-700 font-medium" title={m.mealIssues.join('; ')}>
                          Violada ({m.mealIssues.length})
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
