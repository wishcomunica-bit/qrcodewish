import { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Smartphone, Tablet, Monitor, HelpCircle, Globe, BarChart3 } from 'lucide-react';
import type { QrCodeRecord, ScanEventRecord } from '../types';
import { formatDateTimeBr, toDayKey } from '../utils/validation';

interface ReportsPageProps {
  qrCodes: QrCodeRecord[];
  scanEvents: ScanEventRecord[];
  selectedQrId: string;
  onSelectQrId: (id: string) => void;
}

export function ReportsPage({
  qrCodes,
  scanEvents,
  selectedQrId,
  onSelectQrId,
}: ReportsPageProps) {
  const [daysWindow, setDaysWindow] = useState<7 | 30 | 90>(30);

  const visibleQrs = useMemo(() => qrCodes.filter((q) => q.status !== 'archived'), [qrCodes]);

  const filteredEvents = useMemo(() => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - daysWindow);
    return scanEvents.filter((ev) => {
      if (selectedQrId && ev.qrId !== selectedQrId) return false;
      if (ev.scannedAt && ev.scannedAt.getTime() < cutoff.getTime()) return false;
      return true;
    });
  }, [scanEvents, selectedQrId, daysWindow]);

  const dailySeries = useMemo(() => {
    const map = new Map<string, number>();
    const now = new Date();
    for (let i = daysWindow - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      map.set(toDayKey(d), 0);
    }
    for (const ev of filteredEvents) {
      if (map.has(ev.dayKey)) {
        map.set(ev.dayKey, (map.get(ev.dayKey) || 0) + 1);
      }
    }
    return Array.from(map.entries()).map(([k, count]) => ({
      dia: `${k.slice(8, 10)}/${k.slice(5, 7)}`,
      leituras: count,
    }));
  }, [filteredEvents, daysWindow]);

  const deviceBreakdown = useMemo(() => {
    const counts = { mobile: 0, tablet: 0, desktop: 0, unknown: 0 };
    for (const ev of filteredEvents) {
      counts[ev.deviceCategory] = (counts[ev.deviceCategory] || 0) + 1;
    }
    const total = Math.max(1, filteredEvents.length);
    return [
      { key: 'mobile', label: 'Smartphones', count: counts.mobile, pct: Math.round((counts.mobile / total) * 100), icon: Smartphone },
      { key: 'desktop', label: 'Computadores', count: counts.desktop, pct: Math.round((counts.desktop / total) * 100), icon: Monitor },
      { key: 'tablet', label: 'Tablets', count: counts.tablet, pct: Math.round((counts.tablet / total) * 100), icon: Tablet },
      { key: 'unknown', label: 'Outros / Não informado', count: counts.unknown, pct: Math.round((counts.unknown / total) * 100), icon: HelpCircle },
    ];
  }, [filteredEvents]);

  const geoBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ev of filteredEvents) {
      const label =
        ev.region && ev.region !== 'Não identificado'
          ? `${ev.country} · ${ev.region}`
          : ev.country || 'Não identificado';
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
  }, [filteredEvents]);

  const selectedQrObj = visibleQrs.find((q) => q.id === selectedQrId) || null;

  return (
    <div className="space-y-6">
      {/* Header & Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F1117] dark:text-white">
            Relatórios e estatísticas
          </h1>
          <p className="text-sm text-[#667085] dark:text-[#8E95A5] mt-1">
            Análise real de leituras sem armazenamento de dados pessoais sensíveis dos visitantes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Filtrar relatório por QR Code"
            value={selectedQrId}
            onChange={(e) => onSelectQrId(e.target.value)}
            className="px-3.5 py-2 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] bg-white dark:bg-[#111216] text-sm text-[#0F1117] dark:text-white min-w-[220px]"
          >
            <option value="">Todos os QR Codes</option>
            {visibleQrs.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name} (/q/{q.slug})
              </option>
            ))}
          </select>

          <div className="inline-flex p-1 rounded-lg bg-[#F2F4F7] dark:bg-[#181A22]">
            {([7, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDaysWindow(d)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                  daysWindow === d
                    ? 'bg-white dark:bg-[#23252E] text-[#0F1117] dark:text-white shadow-xs'
                    : 'text-[#667085] dark:text-[#8E95A5]'
                }`}
              >
                {d} dias
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Selected QR Summary */}
      {selectedQrObj && (
        <div className="p-4 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-bold text-[#0F1117] dark:text-white">{selectedQrObj.name}</p>
            <p className="text-xs font-mono text-[#1060F0]">
              /q/{selectedQrObj.slug} · Destino: {selectedQrObj.targetUrl || 'Sem destino'}
            </p>
          </div>
          <div className="flex items-center gap-6 text-right">
            <div>
              <span className="text-xs text-[#667085] block">Leituras no período</span>
              <span className="text-xl font-bold font-mono tabular-nums text-[#1060F0]">
                {filteredEvents.length.toLocaleString('pt-BR')}
              </span>
            </div>
            <div>
              <span className="text-xs text-[#667085] block">Acumulado histórico</span>
              <span className="text-xl font-bold font-mono tabular-nums text-[#0F1117] dark:text-white">
                {selectedQrObj.scanCount.toLocaleString('pt-BR')}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Daily Bar Chart */}
      <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
            Volume diário de leituras ({filteredEvents.length.toLocaleString('pt-BR')} no período)
          </h2>
        </div>

        {filteredEvents.length === 0 ? (
          <div className="h-60 flex flex-col items-center justify-center text-center border border-dashed border-[#E4E7EC] dark:border-[#23252E] rounded-xl px-6">
            <BarChart3 className="w-8 h-8 text-[#667085] mb-2" />
            <p className="text-sm font-semibold text-[#0F1117] dark:text-white">
              Sem leituras registradas neste recorte
            </p>
            <p className="text-xs text-[#667085] dark:text-[#8E95A5] mt-1 max-w-md">
              Acesse o link permanente de um QR Code ativo para validar o registro em tempo real de leituras, categoria de dispositivo e horário.
            </p>
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailySeries} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="dia" tick={{ fontSize: 11, fill: '#667085' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#667085' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '10px',
                    border: '1px solid #E4E7EC',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="leituras" name="Leituras" fill="#1060F0" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Devices + Geography */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
            Categoria de dispositivos
          </h2>
          <div className="space-y-3.5">
            {deviceBreakdown.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.key} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-2 font-medium text-[#0F1117] dark:text-white">
                      <Icon className="w-4 h-4 text-[#6030D0]" />
                      {item.label}
                    </span>
                    <span className="font-mono tabular-nums text-[#667085] dark:text-[#8E95A5]">
                      {item.count.toLocaleString('pt-BR')} ({filteredEvents.length > 0 ? item.pct : 0}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#F2F4F7] dark:bg-[#1C1E26] overflow-hidden">
                    <div
                      className="h-full bg-[#1060F0] rounded-full transition-all"
                      style={{ width: `${filteredEvents.length > 0 ? item.pct : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#C000C0]" />
            <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
              País e região (quando disponíveis via cabeçalhos de borda)
            </h2>
          </div>

          {geoBreakdown.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-[#8E95A5] py-8 text-center">
              Os dados regionais aparecem automaticamente quando os cabeçalhos de geolocalização da hospedagem (ex.: Vercel Edge) estiverem presentes.
            </p>
          ) : (
            <ul className="divide-y divide-[#EAECF0] dark:divide-[#23252E] text-sm">
              {geoBreakdown.map(([loc, cnt]) => (
                <li key={loc} className="py-2.5 flex items-center justify-between">
                  <span className="text-[#0F1117] dark:text-white">{loc}</span>
                  <span className="font-mono tabular-nums font-semibold text-[#1060F0]">
                    {cnt.toLocaleString('pt-BR')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Recent Scans Log */}
      <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
        <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
          Últimas leituras registradas
        </h2>

        {filteredEvents.length === 0 ? (
          <p className="text-xs text-[#667085] dark:text-[#8E95A5] py-4 text-center">
            Nenhum evento de leitura registrado para este filtro.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[640px] text-xs">
              <thead>
                <tr className="border-b border-[#EAECF0] dark:border-[#23252E] text-[#667085]">
                  <th className="py-2.5 pr-4">Data e hora</th>
                  <th className="py-2.5 px-4">QR Code</th>
                  <th className="py-2.5 px-4">Dispositivo</th>
                  <th className="py-2.5 pl-4">Origem regional</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAECF0] dark:divide-[#23252E]">
                {filteredEvents.slice(0, 25).map((ev) => {
                  const qr = qrCodes.find((q) => q.id === ev.qrId);
                  return (
                    <tr key={ev.id}>
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-[#0F1117] dark:text-white">
                        {formatDateTimeBr(ev.scannedAt)}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="font-medium text-[#0F1117] dark:text-white">
                          {qr?.name || 'QR Code'}
                        </span>{' '}
                        <span className="font-mono text-[#667085]">(/q/{ev.slug})</span>
                      </td>
                      <td className="py-2.5 px-4 capitalize text-[#475467] dark:text-[#A1A7B8]">
                        {ev.deviceCategory}
                      </td>
                      <td className="py-2.5 pl-4 text-[#475467] dark:text-[#A1A7B8]">
                        {ev.country}
                        {ev.region && ev.region !== 'Não identificado' ? ` · ${ev.region}` : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
